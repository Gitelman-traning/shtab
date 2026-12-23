// Positive IDs are amoCRM. Negative ones are internal CRMika deal keys only.
const mskDay = ts => new Date((ts + 10800) * 1000).toISOString().slice(0,10);
const id = n => Number.isSafeInteger(n) && n !== 0;
const tagsOK = r => ['utm_source','utm_medium','utm_campaign'].every(k=>typeof r[k]==='string' && r[k].length<=120);
const sum = entries => entries.reduce((n,v)=>n+v,0);
export function validMonth(pack) {
  if (!pack || !/^20\d\d-\d\d-\d\d$/.test(pack.through) || pack.through < '2026-12-01' ||
      !Number.isFinite(Date.parse(pack.through)) || new Date(pack.through).toISOString().slice(0,10)!==pack.through ||
      !Array.isArray(pack.days) || pack.days.length!==Number(pack.through.slice(8)) ||
      !Array.isArray(pack.leads) || !Array.isArray(pack.crm)) return false;
  const keys=new Set(), daily=pack.days.map(()=>0), crm=new Map();
  for(const r of pack.crm) {
    if(!r || !id(r.id) || r.id>0 || crm.has(r.id) || !id(r.group) || r.group>0 ||
      ![8733326,9701010].includes(r.pipeline_id) || !Array.isArray(r.via) || !r.via.every(i=>id(i)&&i>0) ||
      ![r.created_at,r.closed_at,r.receipt,r.price,r.status_id].every(x=>Number.isSafeInteger(x)&&x>=0) ||
      !r.created_at || [r.created_at,r.closed_at,r.receipt].some(t=>t>4102444800 || mskDay(t)>pack.through) ||
      !tagsOK(r) || !['youtube','shorts youtube','utm_source','utm_medium',''].includes(String(r.src).toLowerCase()) ||
      (!r.src && !(r.closed_at && r.pipeline_id===9701010)) || (r.closed_at && r.status_id!==142)) return false;
    crm.set(r.id,r);
  }
  for(const r of pack.leads) {
    if(!r || !id(r.id) || keys.has(r.id) || !Number.isInteger(r.d) || r.d<1 || r.d>daily.length ||
       !tagsOK(r) || (r.id<0 && (crm.get(r.id)?.pipeline_id!==8733326 || crm.get(r.id).src!=='YouTube'))) return false;
    keys.add(r.id);
    daily[r.d-1]++;
  }
  return pack.days.every((counts,i)=>counts && !Array.isArray(counts) && typeof counts==='object' &&
    Object.entries(counts).every(([k,v])=>k && !/^(tag|utm):/.test(k) && Number.isSafeInteger(v) && v>0) &&
    (counts.YouTube||0)===daily[i]);
}

export async function verifySources(db, pack) {
  const rows=(await db.prepare("SELECT period,dim,value FROM points WHERE metric='mkt.leads' AND ptype='day' AND asof='' AND period BETWEEN ? AND ?")
      .bind(pack.through.slice(0,8)+'01',pack.through).all()).results;
  const actual=pack.days.map(()=>new Map());
  for(const {period,dim,value} of rows) {
    if(!/^(tag|utm):/.test(dim)) actual[Number(period.slice(8))-1].set(dim,value);
  }
  return pack.days.every((counts,i)=>{
    const values=actual[i];
    return values.get('')===sum(Object.values(counts)) &&
      Object.entries(counts).every(([name,n])=>values.get(name)===n) &&
      [...values].every(([name,n])=>!name || !n || counts[name]===n);
  });
}

export async function monthlyReports(db) {
  const rows=(await db.prepare("SELECT payload,updated_at FROM yt_report_month ORDER BY month").all()).results;
  return rows.map(r=>({...JSON.parse(r.payload),updated:r.updated_at}));
}

// Check amo before adding CRMika. The nightly job replaces all payments and
// receipt timestamps but normally refreshes just the changed YouTube deals.
export function verifyAmo(check,leads,paid,receipts) {
  const match=(items,expected,full)=>{
    const rows=new Map(items.map(([key,...rest])=>[key,JSON.stringify(rest)]));
    if(!Array.isArray(expected) || (full && rows.size!==expected.length)) return false;
    return expected.every(([key,...rest])=>rows.get(key)===JSON.stringify(rest));
  };
  return match(paid.map(r=>[r.id,r.price,r.closed_at||0]),check.payments,true) &&
    match(Object.entries(receipts).map(([id,t])=>[Number(id),t]),check.receipts,true) &&
    match(leads.map(r=>[r.id,r.meeting,r.paid,r.price,r.closed_at||0]),check.changes,false);
}

export function combine(leads, paid, receipts, packs) {
  const latest=new Map(), byId=new Map(leads.map(r=>[r.id,r]));
  const contacts=new Map([...leads,...paid].filter(r=>r.contact_id).map(r=>[r.id,r.contact_id]));
  const groups=new Map(), memberships=new Map();
  for(const pack of packs) {
    for(const r of pack.crm) latest.set(r.id,r);
    for(const r of pack.leads) {
      const d=pack.through.slice(0,8)+String(r.d).padStart(2,'0');
      if(!memberships.has(r.id)) memberships.set(r.id,[]);
      memberships.get(r.id).push(d);
      if(r.id>0 && !byId.has(r.id)) {
        // The CRM export can be newer than the separate nightly amo API refresh.
        const stub={...r,src:'YouTube',pipeline_id:8733326,created_at:Date.parse(d+'T00:00:00+03:00')/1000};
        leads.push(stub);
        byId.set(r.id,stub);
      }
    }
  }
  for(const r of latest.values()) {
    if(!groups.has(r.group)) groups.set(r.group,new Set());
    for(const via of r.via) if(contacts.has(via)) groups.get(r.group).add(contacts.get(via));
  }
  for(const r of latest.values()) {
    const linked=groups.get(r.group);
    const contact_id=linked.size===1 ? [...linked][0] : r.group;
    const meeting=!!r.closed_at && r.pipeline_id===8733326, won=!!r.closed_at && r.pipeline_id===9701010;
    const stage=meeting ? 'Встреча проведена' : won ? '100% оплаты получено' :
      r.status_id===77665974 ? 'Клиент прислал чек' : r.status_id===143 ? 'Закрыто и не реализовано' : '';
    const row={...r,contact_id,meeting,paid:won,stage:(r.pipeline_id===8733326?'Первая линия':'Вторая линия')+(stage?' / '+stage:'')};
    if(r.src) leads.push(row);
    if(won) paid.push(row);
    if(r.receipt) receipts[r.id]=r.receipt;
  }
  return memberships;
}
