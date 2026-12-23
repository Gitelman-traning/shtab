// Collector-only. Read the same report as the dashboard, return counts, never customer rows.
import {bad, json, hasIngestToken, now, tgSend} from './_lib.js';
import {monthlyReports, validMonth, verifySources} from './_youtube-month.js';
import {report} from './youtube.js';

async function target(env) {
  return env.TG_ADMIN_CHAT || (await env.DB.prepare("SELECT tg_id FROM users WHERE role='admin' AND active=1 AND login=?")
    .bind(env.DASH_OWNER || 'nikita').first())?.tg_id;
}

async function alert(env, date, state) {
  const dest=await target(env);
  if(!dest || !env.TG_BOT_TOKEN) return bad('Оповещения не настроены',503);
  const at=now();
  const {meta}=await env.DB.prepare('INSERT OR IGNORE INTO yt_report_alert(day,sent_at) VALUES(?,?)').bind(date,at).run();
  if(!meta.changes) return json({ok:true,status:'уже отправлено'});
  const problem=state==='failed' ? 'Выгрузка не прошла проверку до записи.' :
    'Не подтверждено совпадение опубликованных данных с выгрузкой.';
  if(!await tgSend(env,dest,'Штаб · '+date+' · YouTube и сводка по источникам. '+problem+
    ' Проверьте сборку https://github.com/Gitelman-traning/shtab/actions/workflows/shtab-collect.yml')) {
    await env.DB.prepare('DELETE FROM yt_report_alert WHERE day=? AND sent_at=?').bind(date,at).run();
    return bad('Сбой оповещения',502);
  }
  return json({ok:true,status:'отправлено'});
}

export async function onRequestPost({request,env}) {
  if(!hasIngestToken(request,env)) return bad('нет доступа',401);
  const body=await request.json().catch(()=>null);
  if(/^20\d\d-\d\d-\d\d$/.test(body?.alert) && ['failed','partial'].includes(body.state))
    return alert(env,body.alert,body.state);
  const pack=body?.check ? (await monthlyReports(env.DB)).at(-1) : body?.report;
  if(!validMonth(pack)) return bad('Некорректная выгрузка YouTube');
  if(!await verifySources(env.DB,pack)) return bad('Сводка по источникам расходится с выгрузкой',409);
  const key=pack.through.slice(0,7);
  if(!body.check) {
    const saved=await env.DB.prepare('INSERT INTO yt_report_month(month,through,payload,updated_at) VALUES(?,?,?,?) '+
      'ON CONFLICT(month) DO UPDATE SET through=excluded.through,payload=excluded.payload,updated_at=excluded.updated_at '+
      'WHERE excluded.through>=yt_report_month.through').bind(key,pack.through,JSON.stringify(pack),now()).run();
    if(!saved.meta.changes) return bad('Уже есть более свежая выгрузка',409);
  }
  const u=new URL(request.url);
  u.searchParams.set('from',key);
  u.searchParams.set('to',key);
  const audit=[];
  const data=await (await report(env,u,audit,body.amo)).json();
  if(!data.ok) return bad(data.error,409);
  const actual=new Set(audit.map(([day,id])=>Number(day.slice(8))+'/'+id));
  if(data.total.leads!==pack.leads.length || actual.size!==audit.length ||
      pack.leads.some(r=>!actual.has(r.d+'/'+r.id))) return bad('Не совпали лиды YouTube по датам и сделкам',409);
  const daily=pack.days.map(()=>0);
  for(const [day] of audit) daily[Number(day.slice(8))-1]++;
  return json({ok:true,through:pack.through,daily,total:data.total,receipts:data.receipts_ready,
    alerts:!!(env.TG_BOT_TOKEN && await target(env))});
}
