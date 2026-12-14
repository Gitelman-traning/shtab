import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture, request} from './helpers.mjs';
import {onRequest as serve} from '../site/functions/_middleware.js';
import {onRequest as telegram} from '../site/functions/api/tgbots-admin/[[path]].js';
import {onRequestPatch as users} from '../site/functions/api/users.js';
import {onRequestGet as tasks} from '../site/functions/api/tasks/index.js';
import {currentUser, effectivePerms, level, sectionOf} from '../site/functions/api/_lib.js';

const materials = 'marketing.telegram.materials';
const analytics = 'marketing.telegram.analytics';

function open(env, path, body, method) {
  return serve({env, request:request(path,body,{method}), next:async () => new Response('open')});
}

test('approval and saving a restricted viewer keep just the chosen pages readable', async () => {
  const env = fixture({}, 'admin');
  env.sqlite.exec("INSERT INTO users(login,pass_hash,salt,role,active) VALUES ('newbie','','','pending',0)");
  async function patch(fields) {
    const req = request('/api/users',{login:'newbie',role:'viewer',...fields},{method:'PATCH'});
    assert.equal((await users({request:req,env})).status,200);
  }
  await patch({action:'approve',sections:materials+','+analytics});
  env.sqlite.exec("UPDATE sessions SET login='newbie'");
  const viewer = await currentUser(request('/'),env);
  const allowed = Object.fromEntries(Object.entries(effectivePerms(viewer)).filter(([,value]) => value));
  assert.deepEqual(allowed,{[materials]:1,[analytics]:1});
  assert.equal((await open(env,'/')).headers.get('Location'),'/marketing/telegram/materials/');
  for (const path of ['materials/','materials/index.html','materials/post-delivery.js','analytics/']) {
    assert.equal((await open(env,'/marketing/telegram/'+path)).status,200);
  }
  for (const path of ['/marketing/telegram/','/marketing/telegram/broadcasts/','/marketing/telegram/bots/',
    '/marketing/telegram/scenarios/','/sales/','/users','/hr/team/','/tasks/']) {
    assert.equal((await open(env,path)).status,403,path);
  }
  assert.equal((await tasks({request:request('/api/tasks'),env})).status,401);
  env.sqlite.exec("UPDATE sessions SET login='reader'");
  await patch({action:'perms',perms:{...viewer.perms,[materials]:2}});
  env.sqlite.exec("UPDATE sessions SET login='newbie'");
  assert.deepEqual(effectivePerms(await currentUser(request('/'),env)),effectivePerms(viewer));
});

test('a viewer can read business sections but never write even with old edit grants',async () => {
  const env=fixture({'marketing':2,'sales':2,'hr':2},'viewer');
  const user=await currentUser(request('/'),env);
  for (const [sec,value] of Object.entries(effectivePerms(user))) {
    assert.equal(value,['users','tags','dashboard','budget'].includes(sec)?0:1,sec);
  }
  for (const endpoint of ['tasks','tasks/file','tgbots-admin/materials','prep','pings','short-links','users','influence-links']) {
    assert.equal((await open(env,'/api/'+endpoint,{})).status,403,endpoint);
  }
  assert.equal((await open(env,'/api/users',{},'PATCH')).status,403);
  assert.equal((await open(env,'/__ask',{})).status,403);
  assert.equal(level({role:'viewer',perms:{hr:0}},'hr.team'),0);
  assert.equal(level({role:'viewer',perms:{'*':0,hr:1}},'hr.team'),0);
  assert.equal((await open(env,'/api/me',{},'PUT')).status,200);
  assert.equal(level({role:'member',perms:{'marketing.telegram':2}},sectionOf('/marketing/telegram/materials/')),2);
  assert.equal(level({role:'member',perms:{marketing:0}},analytics),0);
});

test('Telegram sections have independent reads, restricted bot options and no write endpoints',async t => {
  const env=fixture({'*':0,[materials]:1},'viewer');
  env.TG_CORE_API_TOKEN='fixture';
  const before=globalThis.fetch;
  t.after(() => {globalThis.fetch=before;});
  globalThis.fetch=async () => Response.json({rows:[{key:'bot',title:'Title',default_buttons:'private'}]});
  const run=(path,body)=>telegram({request:request('/api/tgbots-admin/'+path,body),env,params:{path:path.split('/')}});
  for (const path of ['materials','polls','lists','post-cover']) assert.equal((await run(path)).status,200);
  for (const path of ['analytics','manager-delivery','broadcasts','templates','crm-audiences']) assert.equal((await run(path)).status,403);
  assert.deepEqual((await (await run('bots')).json()).rows,[{key:'bot',title:'Title'}]);
  for (const path of ['materials','polls','material-file','post-cover','delete','broadcasts/start','bot-buttons']) {
    assert.equal((await run(path,{})).status,403);
  }
  env.sqlite.prepare('UPDATE perms SET section=? WHERE section=?').run(analytics,materials);
  assert.equal((await run('analytics')).status,200);
  assert.equal((await run('materials')).status,403);
});
