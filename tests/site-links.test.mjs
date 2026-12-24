import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, request, root, rows } from './helpers.mjs';
import { onRequestGet, onRequestPost } from '../site/functions/api/site-links.js';
import { onRequestPost as editArticle } from '../site/functions/api/articles.js';
import { currentUser, effectivePerms } from '../site/functions/api/_lib.js';

const path = '/api/site-links';
const editor = () => fixture({'marketing.site': 2});
const get = (env, query='', auth='personal') => onRequestGet({env,request:request(path+query,undefined,{auth})});
const create = (env,url,auth='personal') => onRequestPost({env,request:request(path,{url},{auth})});

test('link editors can shorten and search without other site editing rights',async()=>{
  const env=fixture({'marketing.telegram':2,'marketing.site.links':2});
  const before=fixture({'marketing.telegram':2});
  const permissions=async e=>effectivePerms(await currentUser(request('/'),e));
  assert.deepEqual(await permissions(env),{...await permissions(before),'marketing.site.links':2});
  assert.equal((await (await get(env)).json()).can_create,true);
  const url='https://example.com/pdf';
  const made=await (await create(env,url)).json();
  assert.equal(made.created,true);
  assert.deepEqual((await (await get(env,'?q=pdf')).json()).items,[made.item]);
  assert.equal((await editArticle({env,request:request('/api/articles',{action:'save'})})).status,403);
});

test('links inherit site access and respect restrictions on either level',async()=>{
  for(const [site,links,role,read] of [[2,0,'member',false],[2,1,'member',true],[1,2,'viewer',true],[0,2,'member',false]]){
    const env=fixture({'marketing.site':site,'marketing.site.links':links},role);
    const list=await get(env);
    assert.equal(list.status,read?200:403);
    if(read) assert.equal((await list.json()).can_create,false);
    assert.equal((await create(env,'https://example.com')).status,403);
  }
});

test('without dedicated grants only site editors create links and history stays private',async()=>{
  for (const [perms,role,read] of [[{'marketing.site':2},'viewer',true],[{'marketing.site':1},'member',true],[{'marketing.site':0,'marketing.youtube':2},'member',false]]) {
    const env=fixture(perms,role);
    assert.equal((await create(env,'https://example.com')).status,403);
    const list=await get(env);
    assert.equal(list.status,read?200:403);
    if(read)assert.equal((await list.json()).can_create,false);
    assert.equal(rows(env,'site_short_links').length,6);
  }
  const env=editor();
  for(const auth of ['none','shared','collector']){
    assert.equal((await get(env,'',auth)).status,403);
    assert.equal((await create(env,'https://example.com',auth)).status,403);
  }
});

test('legacy URLs keep their numbers and the first free number is 18',async()=>{
  const env=editor();
  const list=await (await get(env)).json();
  assert.equal(list.can_create,true);
  assert.equal(list.items.length,6);
  for(const it of list.items){
    const data=await (await create(env,it.url)).json();
    assert.equal(data.created,false);
    assert.deepEqual(data.item,it);
  }
  const target='https://t.me/PotokGitelmanabot?start=partnershipguide';
  assert.equal((await (await create(env,target)).json()).item.short,'https://gitelman.team/17');
  const url='https://wa.me/123?text=%D0%AF%20test&src=a+b#top';
  const make=async u=>(await create(env,u)).json();
  const [a,b,c]=await Promise.all([make(url),make(url),make('https://example.com/?x=1&y=2')]);
  assert.equal(a.item.short,'https://gitelman.team/18');
  assert.equal(a.item.url,url);
  assert.equal(a.created,true);
  assert.equal(b.created,false);
  assert.deepEqual(a.item,b.item);
  assert.equal(c.item.short,'https://gitelman.team/19');
  assert.deepEqual(await (await get(env,'?code=18','none')).json(),{ok:true,url});
  assert.equal(rows(env,'audit').filter(a=>a.action==='site-links.create').length,2);
  assert.equal(env.kvCalls.length,0);
  env.sqlite.exec(readFileSync(new URL('schema47.sql',root),'utf8'));
  assert.equal(rows(env,'site_short_links').length,8);
});

test('no loop, credentials, active content or invalid numeric IDs',async()=>{
  const env=editor();
  for(const url of ['','/hello','http:foo','javascript:alert(1)','data:text/html,x','ftp://example.net','https://me:pass@example.net','https://gitelman.team/17?foo=1','https://www.gitelman.team/18/','https://x.com/\r\nfoo','https://x.com/'+'x'.repeat(4096)]){
    assert.equal((await create(env,url)).status,400,url);
  }
  for(const code of ['','00018','18','a','-1','1.5','1%20OR%201']){
    assert.equal((await get(env,'?code='+code,'none')).status,404);
  }
  assert.equal(rows(env,'site_short_links').length,6);
});

test('the allocator skips pre-existing numbers and search includes old links',async()=>{
  const env=editor();
  env.sqlite.exec("INSERT INTO site_short_links(code,url) VALUES (19,'https://example.com/old')");
  for(let i=0;i<11;i++)await create(env,'https://example.com/new/'+i);
  const recent=await (await get(env)).json();
  assert.equal(recent.items.length,10);
  assert.equal(recent.more,true);
  assert.equal((await (await get(env,'?code=20','none')).json()).url,'https://example.com/new/1');
  assert.equal((await (await get(env,'?q=PARTNERSHIPGUIDE')).json()).items[0].short,'https://gitelman.team/17');
  assert.equal((await (await get(env,'?q=https%3A%2F%2Fgitelman.team%2F19')).json()).items[0].url,'https://example.com/old');
});

test('generator is only on the existing homepage analytics screen',()=>{
  for(const name of ['main','journal']){
    const html=readFileSync(new URL('site/public/marketing/site/'+name+'/index.html',root),'utf8');
    assert.equal(html.includes('id="site-links"'),name==='main');
    assert.equal(html.includes('/marketing/site/main/links.js'),name==='main');
    assert.ok(!html.includes('{{SITE_LINKS}}'));
  }
});
