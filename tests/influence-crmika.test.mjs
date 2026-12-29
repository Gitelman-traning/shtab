import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { onRequestGet, onRequestPost } from '../site/functions/api/influence-links.js';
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
function fixture(t) {
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength:2048});
  const db = {prepare(){return {bind(){return this;},async first(){return {login:'marketing-test',role:'admin'};},async all(){return {results:[]};},async run(){}};}};
  const env = {...relay, DB:db, GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify({
    client_email:'fixture@example.test',private_key:privateKey.export({type:'pkcs8',format:'pem'})
  })};
  const real = globalThis.fetch;
  t.after(()=>{globalThis.fetch=real;});
  let accept = false, sent = 0;
  const requests = [], registry = [], errors = [], tags = [], cleared = [];
  globalThis.fetch = async (url, opts={})=>{
    const path = decodeURIComponent(String(url)), out = value => Response.json(value);
    if(path === 'https://oauth2.googleapis.com/token')return out({access_token:'mock',expires_in:3600});
    const data = JSON.parse(opts.body || '{}');
    if(path === 'https://crm.gitelman.team/api/influence-links/refresh'){
      sent++;
      const derived = createHmac('sha256',key).update('shtab/CRMika/influence-links/v1').digest();
      const signature = createHmac('sha256',derived).update(opts.body).digest('hex');
      const request = requests.find(r => createHash('sha256').update(JSON.stringify(['=',r[5],'интеграции',r[1],phone])).digest('hex') === data.hashes[0]);
      const row = ['=',request?.[5],'интеграции',request?.[1],phone];
      const hash = createHash('sha256').update(JSON.stringify(row)).digest('hex');
      if(signature!==opts.headers['X-CRMika-Signature'] || data.hashes[0]!==hash || opts.body.includes(tag))errors.push('envelope');
      const present = registry.some(r => JSON.stringify(r?.slice(0,5))===JSON.stringify(row));
      if(data.action==='save' && !present)errors.push('before append');
      if(data.action==='delete' && present)errors.push('before removal');
      return accept ? out({...data,ok:true}) : new Response(null,{status:403});
    }
    if(!path.startsWith('https://sheets.googleapis.com/'))throw new Error('unexpected service');
    if(path.includes('?fields=sheets.properties'))return out({sheets:[{properties:{title:'Заявки',sheetId:1}}]});
    if(path.includes("'Заявки'!A2:"))return out({values:requests});
    if(path.includes('append?')){
      const n = (path.includes("'Заявки'")?requests:registry).push(data.values[0]) + 1;
      return out({updates:{updatedRange:'sheet!A'+n+':R'+n}});
    }
    if(path.includes('values:batchUpdate')){
      for(const d of data.data){
        if(d.range.startsWith('Заявки!'))requests[Number(d.range.slice(8))-2][d.range[7].charCodeAt(0)-65]=d.values[0][0];
        if(d.range.startsWith('Лист1!F'))tags.push(d.values[0][0]);
      }
    }
    if(path.includes('values:batchClear'))for(const range of data.ranges){
      cleared.push(range);
      if(range.includes('фраз'))registry[Number(/!A(\d+)/.exec(range)[1])-2]=null;
    }
    if(data.requests?.[0].deleteDimension)requests.splice(data.requests[0].deleteDimension.range.startIndex-1,1);
    if(path.includes('!A1:A400'))return out({values:[['=IMPORTRANGE("fixture";"Лист1!F2:F")']]});
    if(path.includes('!D2:D'))return out({values:[['Заказчик'],['Другой']]});
    if(path.includes('!F1:F'))return out({values:[['тег']]});
    return out({});
  };
  const post = body=>onRequestPost({env,request:new Request('https://test.invalid/api/influence-links',{method:'POST',headers:{Cookie:'shtab_s=fixture'},body:JSON.stringify(body)})});
  const save = {action:'save',customer:'Заказчик',name:'Тест',types:['wa'],tag,text,phone,long:true};
  const get = async ()=>(await onRequestGet({env,request:new Request('https://test.invalid/api/influence-links',{headers:{Cookie:'shtab_s=fixture'}})})).json();
  return {get,post,save,requests,registry,errors,tags,cleared,accept:()=>{accept=true;},sent:()=>sent};
}
test('marketing saves once, CRMika verifies the committed row, retry without duplicate, delete refreshes', async t => {
  const {post,save,requests,registry,errors,accept,sent} = fixture(t);
  const res = await (await post(save)).json();
  assert.equal(res.ok,true,JSON.stringify(res));assert.equal(res.crmika,false);
  assert.match(requests[0][16],/CRMika ждёт проверки/);
  assert.doesNotMatch(requests[0][16],/ошибка/);
  assert.equal(requests[0][17],'');
  assert.equal((await post(save)).ok,false);
  accept();
  assert.equal((await (await post({action:'sync',row:2,tag})).json()).crmika,true);
  assert.match(requests[0][16],/CRMika подключена/);
  assert.equal(registry.length,1);
  assert.equal((await post({action:'amo',row:2,op:'restore'})).ok,false);
  assert.equal((await post({action:'amo',row:2,op:'delete'})).ok,true);
  assert.equal(sent(),3);
  assert.equal(requests.length,0);
  const saved=await (await post(save)).json();
  assert.equal(saved.crmika,true);
  assert.match(requests[0][16],/CRMika подключена/);
  assert.equal(requests[0][17],'');
  assert.equal(sent(),4);
  assert.deepEqual(errors,[]);
});

const english = name => 'Hi, I’m writing on the recommendation of ' + name + ' regarding the "Team" training.';
const waName = 'Anastasia Balabanovich';
for (const enFirst of [false,true]) test('WA languages share one tag, keep distinct triggers and delete independently, EN first: '+enFirst, async t=>{
  const {get,post,save,requests,registry,errors,tags,cleared,accept} = fixture(t);
  accept();
  const {config} = await get();
  assert.equal(config.waEnTemplate.replace('{имя}',waName),english(waName));
  const en = {...save,waLang:'en',waName,text:english(waName),long:false};
  const [first,second] = enFirst ? [en,save] : [save,en];
  const a = await (await post(first)).json();
  assert.equal(a.crmika,true);
  assert.equal((await post({...second,customer:'Другой'})).ok,false);
  const b = await (await post(second)).json();
  assert.equal(b.crmika,true,JSON.stringify(b));
  const link = enFirst ? a : b;
  assert.equal(link.waLen,163);
  assert.equal(link.wa.length,163);
  assert.equal(new URL(link.wa).searchParams.get('text'),english(waName));
  for (const body of [save,en]) assert.equal((await post(body)).ok,false);
  assert.deepEqual(tags,[tag]);
  assert.equal(requests.length,2);
  assert.deepEqual(registry.map(r=>r[1]),[first.text,second.text]);
  for (const r of requests) assert.match(r[16],/Лист1!F2, справочник!B\d+.*CRMika подключена/);
  assert.equal((await post({action:'amo',row:2,op:'delete'})).ok,true);
  assert.equal(cleared.length,1);
  assert.equal(registry[0],null);
  assert.equal(registry[1][1],second.text);
  assert.equal((await post({action:'sync',row:2,tag})).ok,true);
  assert.equal((await post({action:'amo',row:2,op:'delete'})).ok,true);
  assert.equal(cleared.filter(s=>s.includes('Лист1') && s.endsWith('!F2')).length,1);
  assert.equal(cleared.filter(s=>s.includes('справочник')).length,1);
  assert.deepEqual(registry,[null,null]);
  assert.deepEqual(errors,[]);
});
test('EN uses the full encoded URL, validates the name and rejects overflow even with long=true',async t=>{
  const {post,save,requests,accept} = fixture(t);
  accept();
  const en = name=>({...save,waLang:'en',waName:name,text:english(name)});
  const boundary = 'É'.repeat(17)+'John';
  for(const body of [en(''),en('Имя'),{...en(waName),waLang:'ru'},{...en(waName),waLang:'xx'},{...en(waName),text},en(boundary+'s')]){
    assert.equal((await post(body)).ok,false);
  }
  assert.equal(requests.length,0);
  const link=await (await post(en(boundary))).json();
  assert.equal(link.waLen,245);
  assert.equal(link.wa.length,245);
});
