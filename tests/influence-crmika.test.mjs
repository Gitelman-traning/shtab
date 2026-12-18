import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { onRequestPost } from '../site/functions/api/influence-links.js';
import { syncInfluence, markSync, crmPending, crmReady } from '../site/functions/api/_influence-crmika.js';

const key = randomBytes(32).toString('hex');
const relay = { CRM_STAFF_TELEGRAM_WEBHOOK_SECRET: key, CRM_STAFF_TELEGRAM_URL: 'https://crm.gitelman.team/api/staff-telegram/webhook' };
const text = 'Я от Насти Полянской, тренинг Команда.', tag = '18.12_Анастасия_Полянская', phone = '77010439135';
const item = { tag, waText: text, wa: 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text) };
test('copies never send, no redirects, a generic OK is not a receipt', async () => {
  let calls = 0;
  const fake = async (_, req) => { calls++; assert.equal(req.redirect, 'manual'); return Response.json({ok:true}); };
  assert.equal(await syncInfluence({...relay, GO_WORK_SHEET_ID:'test'},item,'save',fake),false);
  assert.equal(await syncInfluence({},item,'save',fake),false);
  assert.equal(calls,0);
  assert.equal(await syncInfluence(relay,item,'save',fake),false);
  assert.equal(calls,1);
  assert.equal(markSync(crmPending,true),crmReady);
  assert.equal(markSync(markSync('фразы!A12',true),true),'фразы!A12 · '+crmReady);
});
test('marketing saves once, CRMika verifies the committed row, retry without duplicate, delete refreshes', async t => {
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength:2048});
  const db = {prepare(){return {bind(){return this;},async first(){return {login:'marketing-test',role:'admin'};},async all(){return {results:[]};},async run(){}};}};
  const env = {...relay, DB:db, GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify({
    client_email:'fixture@example.test',private_key:privateKey.export({type:'pkcs8',format:'pem'})
  })};
  const real = globalThis.fetch;
  t.after(()=>{globalThis.fetch=real;});
  let accept = false, sent = 0;
  const requests = [], registry = [], errors = [];
  globalThis.fetch = async (url, opts={})=>{
    const path = decodeURIComponent(String(url)), out = value => Response.json(value);
    if(path === 'https://oauth2.googleapis.com/token')return out({access_token:'mock',expires_in:3600});
    const data = JSON.parse(opts.body || '{}');
    if(path === 'https://crm.gitelman.team/api/influence-links/refresh'){
      sent++;
      const derived = createHmac('sha256',key).update('shtab/CRMika/influence-links/v1').digest();
      const signature = createHmac('sha256',derived).update(opts.body).digest('hex');
      const row = ['=',text,'интеграции',tag,phone];
      const hash = createHash('sha256').update(JSON.stringify(row)).digest('hex');
      if(signature!==opts.headers['X-CRMika-Signature'] || data.hashes[0]!==hash || opts.body.includes(tag))errors.push('envelope');
      if(data.action==='save' && JSON.stringify(registry[0]?.slice(0,5))!==JSON.stringify(row))errors.push('before append');
      if(data.action==='delete' && registry.length)errors.push('before removal');
      return accept ? out({...data,ok:true}) : new Response(null,{status:403});
    }
    if(!path.startsWith('https://sheets.googleapis.com/'))throw new Error('unexpected service');
    if(path.includes('?fields=sheets.properties'))return out({sheets:[{properties:{title:'Заявки',sheetId:1}}]});
    if(path.includes("'Заявки'!A2:"))return out({values:requests});
    if(path.includes('append?')){
      (path.includes("'Заявки'")?requests:registry).push(data.values[0]);
      return out({updates:{updatedRange:'sheet!A2:R2'}});
    }
    if(path.includes('values:batchUpdate')){
      for(const d of data.data)if(d.range.startsWith('Заявки!'))requests[0][d.range[7].charCodeAt(0)-65]=d.values[0][0];
    }
    if(path.includes('values:batchClear')&&data.ranges.some(s=>s.includes('фраз')))registry.length=0;
    if(path.includes('!A1:A400'))return out({values:[['=IMPORTRANGE("fixture";"Лист1!F2:F")']]});
    if(path.includes('!D2:D'))return out({values:[['Заказчик']]});
    if(path.includes('!F1:F'))return out({values:[['тег']]});
    return out({});
  };
  const post = body=>onRequestPost({env,request:new Request('https://test.invalid/api/influence-links',{method:'POST',headers:{Cookie:'shtab_s=fixture'},body:JSON.stringify(body)})});
  const save = {action:'save',customer:'Заказчик',name:'Тест',types:['wa'],tag,text,phone,long:true};
  const res = await (await post(save)).json();
  assert.equal(res.ok,true,JSON.stringify(res));assert.equal(res.crmika,false);
  assert.match(requests[0][16],/CRMika ждёт проверки/);
  assert.doesNotMatch(requests[0][16],/ошибка/);
  assert.equal(requests[0][17],'');
  assert.equal((await post(save)).ok,false);
  accept=true;
  assert.equal((await (await post({action:'sync',row:2,tag})).json()).crmika,true);
  assert.match(requests[0][16],/CRMika подключена/);
  assert.equal(registry.length,1);
  assert.equal((await post({action:'amo',row:2,op:'restore'})).ok,false);
  assert.equal((await post({action:'amo',row:2,op:'delete'})).ok,true);
  assert.equal(sent,3);
  requests.length=0;
  const saved=await (await post(save)).json();
  assert.equal(saved.crmika,true);
  assert.match(requests[0][16],/CRMika подключена/);
  assert.equal(requests[0][17],'');
  assert.equal(sent,4);
  assert.deepEqual(errors,[]);
});
