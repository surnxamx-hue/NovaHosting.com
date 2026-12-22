import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
 validateStagingSubdomainResponse, validateStagingSchedulesResponse,
 validateStagingZonesResponse, validateStagingRoutesResponse, validateStagingRouteCoverage,
 validateStagingWorkerDomainsResponse, validateStagingWorkerDomainsHttpStatus,
} from './staging-worker-runtime';
test('accepts workers.dev enabled or disabled while Preview URLs remain enabled',()=>{
 assert.deepEqual(validateStagingSubdomainResponse({success:true,result:{enabled:false,previews_enabled:true}}),[]);
 assert.deepEqual(validateStagingSubdomainResponse({success:true,result:{enabled:true,previews_enabled:true}}),[]);
});
test('fails closed on missing subdomain fields or wrong policy',()=>{
 assert.ok(validateStagingSubdomainResponse({success:true,result:{enabled:false}}).length>0);
 assert.deepEqual(validateStagingSubdomainResponse({success:true,result:{enabled:true,previews_enabled:true}}),[]);
 assert.ok(validateStagingSubdomainResponse({success:true,result:{enabled:false,previews_enabled:false}}).length>0);
});
test('requires schedules array and rejects any cron schedule',()=>{
 assert.deepEqual(validateStagingSchedulesResponse({success:true,result:{schedules:[]}}),[]);
 assert.ok(validateStagingSchedulesResponse({success:true,result:{}}).length>0);
 assert.ok(validateStagingSchedulesResponse({success:true,result:{schedules:[{cron:'*/5 * * * *'}]}}).length>0);
});
test('requires complete zone pagination metadata and valid zone IDs',()=>{
 assert.deepEqual(validateStagingZonesResponse({success:true,result:[],result_info:{page:1,per_page:50,count:0,total_count:0,total_pages:0}}).errors,[]);
 assert.deepEqual(validateStagingZonesResponse({success:true,result:[{id:'zone-1'}],result_info:{page:1,per_page:50,count:1,total_count:1,total_pages:1}}).zones,[{id:'zone-1'}]);
 assert.ok(validateStagingZonesResponse({success:true,result:[],result_info:{page:1,per_page:50,count:0,total_count:2,total_pages:1}}).errors.length>0);
 assert.ok(validateStagingZonesResponse({success:true,result:[{id:'zone-1'}],result_info:{page:2,per_page:50,count:1,total_count:1,total_pages:1}},1).errors.length>0);
 assert.ok(validateStagingZonesResponse({success:true,result:[]}).errors.length>0);
 assert.ok(validateStagingZonesResponse({success:true,result:[{}],result_info:{total_pages:1}}).errors.length>0);
 assert.ok(validateStagingZonesResponse({success:true,result:[],result_info:{page:1,per_page:50,count:0,total_count:2,total_pages:1}}).errors.length>0);
 assert.ok(validateStagingZonesResponse({success:true,result:[{id:'zone-1'}],result_info:{page:1,per_page:50,count:1,total_count:51,total_pages:1}}).errors.length>0);
 assert.ok(validateStagingZonesResponse({success:true,result:[{id:'zone-1'}],result_info:{page:1,per_page:50,count:1,total_count:1,total_pages:2}}).errors.length>0);
 assert.deepEqual(validateStagingZonesResponse({success:true,result:[{id:'zone-1'}],result_info:{page:2,per_page:50,count:1,total_count:51,total_pages:2}},2).errors,[]);
});
test('requires route array and rejects routes targeting the Staging Worker',()=>{
 assert.deepEqual(validateStagingRoutesResponse({success:true,result:[]}),[]);
 assert.ok(validateStagingRoutesResponse({success:true,result:[{id:'r1',pattern:'example.com/*',script:'nstg'}]}).length>0);
 assert.ok(validateStagingRoutesResponse({success:true,result:[{id:'r1'}]}).length>0);
 assert.ok(validateStagingRoutesResponse({success:true,result:{not:'an array'}}).length>0);
});

test('fails closed when no zones exist because zone-scoped route state is unconfirmed',()=>{
 assert.ok(validateStagingRouteCoverage([]).some(x=>/unconfirmed/.test(x)));
 assert.deepEqual(validateStagingRouteCoverage([{id:'zone-1'}]),[]);
});

const workerDomain = (service = 'unrelated-worker', environment = 'production') => ({
 id:'domain-id', cert_id:'cert-id', environment, zone_id:'zone-id', zone_name:'example.com',
 hostname:'app.example.com', service, previews_enabled:false, enabled:true,
});
const workerDomainsPage = (result: unknown[], page: number, totalCount: number, perPage = 50) => ({
 success:true, errors:[], messages:[], result,
 result_info:{page,per_page:perPage,count:result.length,total_count:totalCount,total_pages:totalCount === 0 ? 0 : Math.ceil(totalCount/perPage)},
});
test('Worker Domains API: zero custom domains passes',()=>{
 assert.deepEqual(validateStagingWorkerDomainsResponse({success:true,result:[],result_info:{page:1,per_page:100,count:0,total_count:0}}),{errors:[],totalPages:0,matchingDomains:0});
});
test('Worker Domains API: one enabled domain targeting nova-hosting-stg is allowed',()=>{
 const result=validateStagingWorkerDomainsResponse(workerDomainsPage([workerDomain('nstg','production')],1,1));
 assert.equal(result.matchingDomains,1);
 assert.deepEqual(result.errors,[]);
});
test('Worker Domains API: multiple enabled Staging custom domains are allowed',()=>{
 const result=validateStagingWorkerDomainsResponse(workerDomainsPage([
  workerDomain('nstg','production'),workerDomain('nstg','staging'),
 ],1,2));
 assert.equal(result.matchingDomains,2);
 assert.deepEqual(result.errors,[]);
});
test('Worker Domains API: validates every page and counts a match on a later page',()=>{
 const first=Array.from({length:50},(_,i)=>workerDomain(`other-worker-${i}`));
 const pageOne=validateStagingWorkerDomainsResponse(workerDomainsPage(first,1,51),1);
 assert.deepEqual(pageOne.errors,[]);
 assert.equal(pageOne.totalPages,2);
 const pageTwo=validateStagingWorkerDomainsResponse(workerDomainsPage([workerDomain('nstg','staging')],2,51),2);
 assert.equal(pageTwo.totalPages,2);
 assert.equal(pageTwo.matchingDomains,1);
 assert.deepEqual(pageTwo.errors,[]);
});
test('Worker Domains API: rejects disabled Staging custom domains',()=>{
 const disabled={...workerDomain('nstg','production'),enabled:false};
 const result=validateStagingWorkerDomainsResponse(workerDomainsPage([disabled],1,1));
 assert.equal(result.matchingDomains,1);
 assert.ok(result.errors.some(x=>/must be enabled/.test(x)));
});
test('Worker Domains API: rejects incomplete or inconsistent pagination',()=>{
 assert.ok(validateStagingWorkerDomainsResponse(workerDomainsPage([workerDomain()],1,51),1).errors.length>0);
 assert.ok(validateStagingWorkerDomainsResponse({...workerDomainsPage([],1,0),result_info:{page:1,per_page:50,count:0,total_count:0,total_pages:1}},1).errors.length>0);
 assert.ok(validateStagingWorkerDomainsResponse(workerDomainsPage([],2,0),2).errors.length>0);
 // Cloudflare may omit total_pages; derive from total_count/per_page and accept.
 assert.deepEqual(validateStagingWorkerDomainsResponse({success:true,result:[workerDomain()],result_info:{page:1,per_page:50,count:1,total_count:1}},1).errors,[]);
 assert.ok(validateStagingWorkerDomainsResponse({...workerDomainsPage([],1,0),result_info:{page:1,per_page:50,count:1,total_count:0,total_pages:0}},1).errors.length>0);
});
test('Worker Domains API: HTTP 4xx and 5xx fail closed',()=>{
 for(const status of [400,401,403,404,429,500,502,503]) {
  assert.ok(validateStagingWorkerDomainsHttpStatus(status).length>0);
 }
 assert.deepEqual(validateStagingWorkerDomainsHttpStatus(200),[]);
});
test('Worker Domains API: malformed, unknown, and non-success schemas fail closed',()=>{
 assert.ok(validateStagingWorkerDomainsResponse({success:false,result:[],result_info:{page:1,per_page:50,count:0,total_count:0,total_pages:0}}).errors.length>0);
 assert.ok(validateStagingWorkerDomainsResponse({success:true,result:{not:'an array'},result_info:{page:1,per_page:50,count:0,total_count:0,total_pages:0}}).errors.length>0);
 assert.ok(validateStagingWorkerDomainsResponse(workerDomainsPage([{service:'nstg'}],1,1)).errors.length>0);
 assert.ok(validateStagingWorkerDomainsResponse(workerDomainsPage([{...workerDomain(),enabled:'true'}],1,1)).errors.length>0);
});

test('runtime verifier scans account-level Worker Domains with GET only and fails closed',()=>{
 const script=readFileSync(new URL('../../scripts/verify-staging-worker-runtime.ts',import.meta.url),'utf8');
 assert.ok(script.includes('/workers/domains?per_page=50&page='));
 assert.match(script,/validateStagingWorkerDomainsResponse/);
 assert.match(script,/validateStagingWorkerDomainsHttpStatus/);
 assert.match(script,/method: 'GET'/);
 assert.doesNotMatch(script,/method: 'POST'|method: 'PUT'|method: 'PATCH'|method: 'DELETE'/);
});
