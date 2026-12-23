import { test } from 'node:test';
import assert from 'node:assert/strict';
import {fixture,request} from './helpers.mjs';
import {onRequestGet} from '../site/functions/api/youtube.js';
import {onRequestPost} from '../site/functions/api/youtube-month.js';

const tags={utm_source:'',utm_medium:'',utm_campaign:''};
const at=Date.parse('2026-12-01T12:00:00Z')/1000;
function setup(t) {
  const env=fixture({'marketing.youtube.deals':1});
  t.after(()=>env.sqlite.close());
  const post=(body,auth='collector')=>onRequestPost({request:request('/api/youtube-month',body,{auth}),env});
  const get=async(q='')=>(await onRequestGet({request:request('/api/youtube?from=2026-12&to=2026-12'+q),env})).json();
  for (const [d,dim,n] of [[1,'',3],[1,'YouTube',2],[1,'Сайт',1],[1,'tag:test',1],[2,'',0]])
    env.sqlite.prepare("INSERT INTO points(metric,ptype,period,dim,value,updated_at) VALUES('mkt.leads','day',?,?,?,'now')").run('2026-12-0'+d,dim,n);
  env.sqlite.exec(`
    INSERT INTO yt_leads(id,created_at,pipeline_id,status_id,contact_id,src,updated_at) VALUES
    (1,${at},8733326,142,11,'YouTube','now'),(2,${at},8733326,143,22,'utm_source','now'),
    (3,${at},9701010,143,33,'YouTube','now');
    INSERT INTO yt_paid(id,created_at,closed_at,pipeline_id,price,contact_id,updated_at)
    VALUES(4,${at},${at},9701010,900,44,'now')`);
  const crm={...tags,id:-1,group:-1,created_at:at,closed_at:at+60,price:0,src:'YouTube',status_id:142,pipeline_id:8733326,via:[4],receipt:0};
  const pack={through:'2026-12-02',days:[{YouTube:2,'Сайт':1},{}],leads:[{...tags,id:1,d:1},{...tags,id:-1,d:1}],
    crm:[crm,{...crm,id:-2,via:[],pipeline_id:9701010,price:600,receipt:at+30}]};
  return {env,post,get,pack};
}
test('one cohort for both sections, live CRMika meetings, receipts and contact attribution, distinct deal IDs',async t=>{
  const {post,get,pack}=setup(t);
  assert.equal((await get()).total.leads,3);
  assert.equal((await post({report:pack},'personal')).status,401);
  const checked=await (await post({report:pack})).json();
  assert.deepEqual(checked.daily,[2,0]);
  assert.deepEqual(checked.total,{leads:2,meetings:1,receipts:1,paid:1,revenue:600,cpaid:2,crevenue:1500});
  assert.equal((await post({report:pack})).status,200);
  const amo={payments:[[4,900,at]],receipts:[],changes:[]};
  assert.equal((await post({check:true,amo})).status,200);
  amo.payments[0][1]=899;
  assert.equal((await post({check:true,amo})).status,409);
  assert.deepEqual((await get()).total,checked.total);
  const {items}=await get('&detail=leads');
  assert.deepEqual(items.map(r=>r.url).sort(),['https://crm.gitelman.team/#deal/1','https://pavelgitelman.amocrm.ru/leads/detail/1']);
  assert.equal((await get('&detail=receipts')).items[0].id,2);
  assert.equal((await get('&detail=cpaid')).items.length,2);
});
test('source drift, stale dates and duplicate leads cannot replace a verified month',async t=>{
  const {env,post,pack,get}=setup(t);
  assert.equal((await post({report:pack})).status,200);
  assert.equal((await post({report:{...pack,through:'2026-12-01',days:pack.days.slice(0,1)}})).status,409);
  assert.equal((await post({report:{...pack,leads:[pack.leads[0],pack.leads[0]]}})).status,400);
  env.sqlite.exec("UPDATE points SET value=4 WHERE dim='Сайт'");
  assert.equal((await post({check:true})).status,409);
  assert.equal((await post({report:pack})).status,409);
  assert.equal((await get()).total.leads,2);
});
test('discrepancy sends only one notification per day and no private record',async t=>{
  const {env,post}=setup(t);
  env.TG_ADMIN_CHAT='test';env.TG_BOT_TOKEN='mock';
  let sent=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{assert.match(JSON.parse(opts.body).text,/2026-12-02/);sent++;return new Response('{}');});
  for(const state of ['partial','failed']) assert.equal((await post({alert:'2026-12-02',state})).status,200);
  assert.equal(sent,1);
});
