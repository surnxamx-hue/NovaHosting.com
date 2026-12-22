import test from 'node:test';
import assert from 'node:assert/strict';
import { validateStagingWorkerVersionPayload } from './staging-worker-version';
type VersionBinding = { name: string; type: string; database_id?: string; text?: string };
const appUrl = 'https://nstg.novahost-6b5.workers.dev';
const baseBindings = (): VersionBinding[] => [
 {name:'DB',type:'d1',database_id:'c736292f-95c3-48c9-bcdd-afa891c416f8'},
 {name:'ASSETS',type:'assets'}, {name:'APP_URL',type:'plain_text',text:appUrl},
 {name:'SUPABASE_S3_ENDPOINT',type:'plain_text',text:'https://yplqkaoyrontgfqbkhud.storage.supabase.co/storage/v1/s3'},
 {name:'SUPABASE_S3_REGION',type:'plain_text',text:'ap-northeast-1'},
 {name:'SUPABASE_S3_BUCKET',type:'plain_text',text:'nova-hosting-files-stg'},
 {name:'MAIL_PROVIDER',type:'plain_text',text:'log'},
 {name:'PAYMENTS_ENABLED',type:'plain_text',text:'false'},
 {name:'HOSTING_PROVISIONING_ENABLED',type:'plain_text',text:'false'},
 {name:'DNS_PROVISIONING_ENABLED',type:'plain_text',text:'false'},
 {name:'NODE_AGENT_ENABLED',type:'plain_text',text:'false'},
 {name:'NOVA_SESSION_SECRET',type:'secret_text'},
 {name:'SUPABASE_S3_ACCESS_KEY_ID',type:'secret_text'},
 {name:'SUPABASE_S3_SECRET_ACCESS_KEY',type:'secret_text'},
];
const payload = (bindings: unknown) => ({success:true,errors:[],messages:[],result:{id:'version-fixture',bindings}});
test('accepts allowlisted Version API bindings and permitted secret names',()=>assert.deepEqual(validateStagingWorkerVersionPayload(payload(baseBindings()),appUrl),[]));
test('fails closed when success:true but result.bindings is missing',()=>assert.ok(validateStagingWorkerVersionPayload({success:true,result:{}},appUrl).some(x=>/schema mismatch/.test(x))));
test('fails closed when success:true but result.bindings has the wrong schema',()=>assert.ok(validateStagingWorkerVersionPayload(payload({DB:'not-an-array'}),appUrl).some(x=>/schema mismatch/.test(x))));
test('rejects unexpected binding name, type, duplicate, or malformed entry',()=>{
 const mutations: Array<(bindings: VersionBinding[]) => void> = [b=>b.push({name:'UNAPPROVED_KV',type:'kv_namespace'}),b=>{b[0].type='plain_text';},b=>b.push({name:'APP_URL',type:'plain_text',text:appUrl}),b=>b.push({} as VersionBinding)];
 for(const mutate of mutations){
  const b=baseBindings();mutate(b);assert.notDeepEqual(validateStagingWorkerVersionPayload(payload(b),appUrl),[]);
 }
});
test('rejects Production D1 and missing required bindings',()=>{
 const wrong=baseBindings();wrong[0].database_id='93135e98-d2c6-4986-9aa1-610ee06243da';assert.ok(validateStagingWorkerVersionPayload(payload(wrong),appUrl).some(x=>/D1/.test(x)));
 assert.ok(validateStagingWorkerVersionPayload(payload(baseBindings().filter(x=>x.name!=='ASSETS')),appUrl).some(x=>/ASSETS/.test(x)));
});
test('accepts only the pinned Free Edition workers.dev hostname',()=>{
 const b=baseBindings();
 assert.deepEqual(validateStagingWorkerVersionPayload(payload(b),appUrl),[]);
 const wrong=baseBindings();
 wrong.find(x=>x.name==='APP_URL')!.text='https://stg.novahosting.com';
 assert.ok(validateStagingWorkerVersionPayload(payload(wrong),'https://stg.novahosting.com').length>0);
});
test('rejects invalid or mismatched APP_URL',()=>{
 for(const value of ['http://nstg.somwang4874.workers.dev','https://user:pass@nstg.somwang4874.workers.dev','https://nstg.somwang4874.workers.dev:443','https://nstg.somwang4874.workers.dev/path','https://nstg.somwang4874.workers.dev/','https://example.com']){
  const b=baseBindings();b.find(x=>x.name==='APP_URL')!.text=value;assert.ok(validateStagingWorkerVersionPayload(payload(b),appUrl).some(x=>/APP_URL/.test(x)));
 }
});
test('rejects secret names outside allowlist and secret text exposure',()=>{
 const unknown=baseBindings();unknown.push({name:'PRODUCTION_TOKEN',type:'secret_text'});assert.ok(validateStagingWorkerVersionPayload(payload(unknown),appUrl).some(x=>/not allowlisted/.test(x)));
 const exposed=baseBindings();exposed.find(x=>x.name==='NOVA_SESSION_SECRET')!.text='must-not-be-returned';assert.ok(validateStagingWorkerVersionPayload(payload(exposed),appUrl).some(x=>/unexpectedly exposed/.test(x)));
});
test('rejects non-success envelopes and missing expected APP_URL',()=>{
 assert.ok(validateStagingWorkerVersionPayload({success:false,result:{bindings:baseBindings()}},appUrl).length>0);
 assert.ok(validateStagingWorkerVersionPayload(payload(baseBindings()),'').length>0);
});

test('Staging mail is log-only: rejects resend provider, sender, and mail API key bindings', () => {
 const wrongProvider=baseBindings();wrongProvider.find(x=>x.name==='MAIL_PROVIDER')!.text='resend';
 assert.ok(validateStagingWorkerVersionPayload(payload(wrongProvider),appUrl).some(x=>/MAIL_PROVIDER/.test(x)));
 const withSender=baseBindings();withSender.push({name:'MAIL_FROM',type:'plain_text',text:'no-reply@example.test'});
 assert.ok(validateStagingWorkerVersionPayload(payload(withSender),appUrl).some(x=>/MAIL_FROM/.test(x)));
 const withKey=baseBindings();withKey.push({name:'MAIL_API_KEY',type:'secret_text'});
 assert.ok(validateStagingWorkerVersionPayload(payload(withKey),appUrl).some(x=>/MAIL_API_KEY/.test(x)));
});
