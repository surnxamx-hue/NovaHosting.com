import test from 'node:test';
import assert from 'node:assert/strict';
import {
 validateStagingSubdomainResponse, validateStagingSchedulesResponse,
 validateStagingZonesResponse, validateStagingRoutesResponse, validateStagingRouteCoverage,
} from './staging-worker-runtime';
test('accepts workers.dev disabled while Preview URLs remain enabled',()=>{
 assert.deepEqual(validateStagingSubdomainResponse({success:true,result:{enabled:false,previews_enabled:true}}),[]);
});
test('fails closed on missing subdomain fields or wrong policy',()=>{
 assert.ok(validateStagingSubdomainResponse({success:true,result:{enabled:false}}).length>0);
 assert.ok(validateStagingSubdomainResponse({success:true,result:{enabled:true,previews_enabled:true}}).length>0);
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
 assert.ok(validateStagingRoutesResponse({success:true,result:[{id:'r1',pattern:'example.com/*',script:'nova-hosting-stg'}]}).length>0);
 assert.ok(validateStagingRoutesResponse({success:true,result:[{id:'r1'}]}).length>0);
 assert.ok(validateStagingRoutesResponse({success:true,result:{not:'an array'}}).length>0);
});

test('fails closed when no zones exist because zone-scoped route state is unconfirmed',()=>{
 assert.ok(validateStagingRouteCoverage([]).some(x=>/unconfirmed/.test(x)));
 assert.deepEqual(validateStagingRouteCoverage([{id:'zone-1'}]),[]);
});
