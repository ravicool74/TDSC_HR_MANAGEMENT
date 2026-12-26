/* ---------- leave management ---------- */
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1)};
const todayStr=()=>ymd(new Date());
const nice=s=>s?parse(s).toLocaleDateString('en-IN',{day:'numeric',month:'short'}):'';
const dn=n=>(n===1?'1 day':n+' days');
const CODES=['CL','SL','PL','LWP'];
const TYPES0={
  CL:{name:'Casual leave',paid:true,quota:12,carry:false,maxCarry:0},
  SL:{name:'Sick leave',paid:true,quota:12,carry:false,maxCarry:0},
  PL:{name:'Paid leave',paid:true,quota:15,carry:true,maxCarry:30},
  LWP:{name:'Unpaid leave',paid:false,quota:0,carry:false,maxCarry:0}};
const STATUS={pending:'Waiting',approved:'Approved',rejected:'Rejected',cancelled:'Cancelled'};
const L={tab:'req',year:new Date().getFullYear(),ask:null};
let T=null,db=null,types={},reqs=new Map(),opening=new Map(),hol=new Map(),started=false,loaded=false,setDirty=false;
window.tdscLeave={reqs,approve:(...a)=>approve(...a),decide:(...a)=>decide(...a)};
const typeOf=c=>({code:c,...TYPES0[c],...(types[c]||{})});
const empName=id=>T?.staff.get(id)?.name||'Former staff';
function msg(t){const b=$('lvMsg');b.textContent=t||'';b.style.display=t?'block':'none'}

/* ---------- data ---------- */
function start(){
  if(started||!window.tdsc)return;
  started=true;T=window.tdsc;db=T.db;
  if(!db){loaded=true;return}
  const tm=setTimeout(()=>msg('Leave records cannot be reached yet. What you see may be out of date.'),10000);
  const sub=(col,fn)=>db.collection(col).onSnapshot(s=>{
    fn(s.docs);if(!s.metadata.fromCache){clearTimeout(tm);loaded=true;if($('lvMsg').textContent.startsWith('Leave records'))msg('')}
    // Home and the staff member's own screen list leave requests too.
    if(T.S.view==='home'||T.S.view==='me')T.render();else draw();
  },e=>{clearTimeout(tm);loaded=true;msg('Leave records could not load ('+e.code+').');draw()});
  sub('leaveTypes',ds=>{types={};for(const d of ds)types[d.id]=d.data()});
  sub('leaveRequests',ds=>{reqs.clear();for(const d of ds)reqs.set(d.id,{id:d.id,...d.data()})});
  sub('leaveOpening',ds=>{opening.clear();for(const d of ds)opening.set(d.id,d.data())});
  sub('leaveHolidays',ds=>{hol.clear();for(const d of ds)hol.set(d.id,d.data())});
  T.watchMonth(todayStr().slice(0,7));
}
const isOff=(d,emp)=>window.tdscX.isWeekOff(emp,d)||hol.has(d);
function datesIn(from,to,emp){
  const out=[];if(!from||!to||to<from)return out;
  const d=parse(from);
  for(let i=0;i<370;i++){const s=ymd(d);if(s>to)break;if(!isOff(s,emp))out.push(s);d.setDate(d.getDate()+1)}
  return out;
}
function quota(emp,c,y){
  const t=typeOf(c);if(!t.paid)return 0;
  let q=+t.quota||0;const j=T.staff.get(emp)?.joinDate;
  if(j){const jy=+j.slice(0,4);if(jy>y)return 0;if(jy===y)q=Math.floor(q*(13-+j.slice(5,7))/12*2)/2}
  return q;
}
const openBal=(emp,c,y)=>+(opening.get(emp+'_'+c+'_'+y)?.openingBalance||0);
function used(emp,c,y,skip){
  let u=0;
  for(const r of reqs.values())if(r.employeeId===emp&&r.status==='approved'&&r.id!==skip&&String(r.from).startsWith(String(y)))
    for(const p of r.plan||[])if(p.lt===c)u+=r.half?0.5:1;
  return u;
}
const total=(emp,c,y)=>quota(emp,c,y)+openBal(emp,c,y);
const remaining=(emp,c,y,skip)=>total(emp,c,y)-used(emp,c,y,skip);
function makePlan(r){
  const ds=datesIn(r.from,r.half?r.from:r.to,r.employeeId),f=r.half?0.5:1,t=typeOf(r.type);
  let left=t.paid?Math.max(0,remaining(r.employeeId,r.type,+r.from.slice(0,4),r.id)):0;
  return ds.map(d=>{let lt='LWP';if(t.paid&&left>=f){lt=r.type;left-=f}return{d,lt}});
}
const planDays=(plan,half)=>{const f=half?0.5:1,paid=plan.filter(p=>p.lt!=='LWP').length*f;return{all:plan.length*f,paid,unpaid:plan.length*f-paid}};
function overlaps(emp,from,to,skip){return [...reqs.values()].find(r=>r.id!==skip&&r.employeeId===emp&&(r.status==='pending'||r.status==='approved')&&r.from<=to&&r.to>=from)}

/* ---------- actions ---------- */
async function approve(id,note){
  const r=reqs.get(id);if(!r||r.status!=='pending')return;
  const plan=makePlan(r);if(!plan.length){msg('That request has no working days in it, so there is nothing to approve.');return}
  const d=planDays(plan,r.half),me=window.tdscX.auth,rule=T.staff.get(r.employeeId)?.approval||'any';
  if(me.role!=='admin'&&rule==='admin'){msg('Only an admin can approve leave for '+empName(r.employeeId)+'.');return}
  if(me.role!=='admin'&&rule==='two'){
    try{await db.doc('leaveRequests/'+id).update({firstOk:{by:me.name,on:todayStr()}});msg('Your approval is saved. An admin gives the final approval.')}
    catch(e){msg('Could not save ('+(e?.code||'error')+'). Please try again.')}
    return;
  }
  try{await db.doc('leaveRequests/'+id).update({status:'approved',plan,paidDays:d.paid,unpaidDays:d.unpaid,decidedOn:todayStr(),note:note||''})}
  catch(e){msg('Could not approve ('+(e?.code||'error')+'). Please try again.');return}
  for(const p of plan)T.writeMarks(p.d,{[r.employeeId]:{s:'L',lt:p.lt,half:!!r.half,req:id}});
  msg(`Approved ${dn(d.all)} for ${empName(r.employeeId)} and marked them on the attendance calendar.`+(d.unpaid?` ${dn(d.unpaid)} will be unpaid (LWP) because the ${r.type} balance ran out.`:''));
}
async function decide(id,status,note){
  const r=reqs.get(id);if(!r)return;
  try{await db.doc('leaveRequests/'+id).update({status,decidedOn:todayStr(),note:note||''})}
  catch(e){msg('Could not save ('+(e?.code||'error')+'). Please try again.');return}
  if(status==='cancelled'&&r.status==='approved'){
    for(const p of r.plan||[]){
      try{const s=await db.doc('attendance/'+p.d).get();const m=s.exists?s.data().marks?.[r.employeeId]:null;if(m&&m.req===id)T.writeMarks(p.d,{[r.employeeId]:null})}
      catch(e){msg('The request is cancelled, but the attendance mark for '+nice(p.d)+' could not be removed. Clear it on the calendar.')}
    }
    msg('Cancelled. The leave marks were taken off the attendance calendar.');
  }else msg(status==='rejected'?'Request rejected.':'Request cancelled.');
}
async function removeReq(id){try{await db.doc('leaveRequests/'+id).delete();msg('Request deleted.')}catch(e){msg('Could not delete ('+(e?.code||'error')+').')}}

function formReq(){
  const half=$('laHalf').checked,from=$('laFrom').value;
  return{employeeId:$('laEmp').value,type:$('laType').value,from,to:half?from:($('laTo').value||from),half,reason:$('laReason').value.trim()};
}
function checkReq(r){
  if(!r.employeeId)return'Pick an employee.';
  if(!r.from)return'Pick the first day of leave.';
  if(r.to<r.from)return'The last day is before the first day.';
  if(r.from.slice(0,4)!==r.to.slice(0,4))return'Split leave that crosses into a new year into two requests, one for each year.';
  if(!datesIn(r.from,r.half?r.from:r.to,r.employeeId).length)return'Those dates are all weekly offs or holidays, so no leave is needed.';
  return'';
}
function preview(){
  if(!T)return;
  const r=formReq();if(!r.employeeId||!r.from){$('laPrev').textContent='Pick an employee and dates to see the day count and balance.';return}
  const err=checkReq(r);if(err){$('laPrev').innerHTML=`<span class="warn">${esc(err)}</span>`;return}
  const ds=datesIn(r.from,r.to,r.employeeId),all=r.half?0.5:ds.length,skipped=Math.round((parse(r.to)-parse(r.from))/864e5)+1-ds.length;
  const t=typeOf(r.type),y=+r.from.slice(0,4);
  let h=`<b>${esc(dn(all))}</b> of ${esc(t.name)}${skipped&&!r.half?` (${esc(dn(skipped))} of weekly offs or holidays not counted)`:''}.`;
  if(t.paid){const left=remaining(r.employeeId,r.type,y);h+=` ${esc(r.type)} left for ${y}: <b>${left}</b> of ${total(r.employeeId,r.type,y)}.`;if(all>left)h+=` <span class="warn">${esc(dn(all-Math.max(0,left)))} would be unpaid (LWP) if approved.</span>`}
  else h+=' Unpaid: these days are cut from salary.';
  const ov=overlaps(r.employeeId,r.from,r.to);if(ov)h+=` <span class="warn">This overlaps another ${esc(STATUS[ov.status].toLowerCase())} request (${esc(nice(ov.from))} to ${esc(nice(ov.to))}).</span>`;
  $('laPrev').innerHTML=h;
}
async function saveReq(andApprove){
  if(!db){msg('Saving is not available in this view.');return}
  const r=formReq(),err=checkReq(r);if(err){preview();return}
  const ds=datesIn(r.from,r.to,r.employeeId);
  const rec={...r,days:r.half?0.5:ds.length,status:'pending',appliedOn:todayStr()};
  $('laSave').disabled=$('laApprove').disabled=true;
  try{
    const ref=db.collection('leaveRequests').doc();await ref.set(rec);
    reqs.set(ref.id,{id:ref.id,...rec});
    if(andApprove)await approve(ref.id,'');else msg(`Saved a request for ${empName(r.employeeId)}. It is waiting for approval.`);
    $('lvApply').reset();$('laTo').disabled=false;setTab('req');$('lvFStatus').value=andApprove?'approved':'pending';
  }catch(e){msg('Could not save the request ('+(e?.code||'error')+').')}
  $('laSave').disabled=$('laApprove').disabled=false;draw();
}
async function carryForward(){
  const y=L.year,ny=y+1;let n=0;
  for(const s of T.staffList(false))for(const c of CODES){
    const t=typeOf(c);if(!t.paid||!t.carry)continue;
    const amt=Math.min(Math.max(0,remaining(s.id,c,y)),+t.maxCarry||0);
    try{await db.doc('leaveOpening/'+s.id+'_'+c+'_'+ny).set({employeeId:s.id,typeId:c,year:ny,openingBalance:amt});n++}
    catch(e){msg('Could not save carried-forward days ('+(e?.code||'error')+').');return}
  }
  msg(`Carried unused days into ${ny} for ${n} balances.`);
}

/* ---------- render ---------- */
function setTab(t){L.tab=t;if(t!=='set')setDirty=false;draw()}
function opts(sel,html){if(sel.dataset.h!==html){const v=sel.value;sel.innerHTML=html;sel.dataset.h=html;if([...sel.options].some(o=>o.value===v))sel.value=v}}
function draw(){
  if(!T||T.S.view!=='leave')return;
  const staffAll=T.staffList(true),act=T.staffList(false),today=todayStr();
  for(const b of document.querySelectorAll('[data-lvtab]'))b.setAttribute('aria-pressed',b.dataset.lvtab===L.tab);
  $('lvReq').hidden=L.tab!=='req';$('lvApply').hidden=L.tab!=='apply';$('lvBal').hidden=L.tab!=='bal';$('lvSet').hidden=L.tab!=='set';
  const pend=[...reqs.values()].filter(r=>r.status==='pending').length;
  const onLeave=act.filter(s=>T.markOf(today,s.id)?.s==='L').length;
  const mon=today.slice(0,7);let mDays=0,mUnpaid=0;
  for(const r of reqs.values())if(r.status==='approved')for(const p of r.plan||[])if(p.d.startsWith(mon)){const f=r.half?0.5:1;mDays+=f;if(p.lt==='LWP')mUnpaid+=f}
  $('lvSum').innerHTML=`<div class="pk"><b>${pend}</b><span>Waiting for approval</span></div><div><b>${onLeave}</b><span>On leave today</span></div><div><b>${mDays}</b><span>Leave days this month</span></div><div><b>${mUnpaid}</b><span>Unpaid this month</span></div>`;
  if(!loaded){$('lvList').innerHTML='<p class="note">Loading leave records…</p>';return}
  const empOpts=staffAll.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.code)}</option>`).join('');
  opts($('lvFEmp'),'<option value="">All staff</option>'+empOpts);
  if(L.tab==='req')drawReq();
  else if(L.tab==='apply'){
    opts($('laEmp'),'<option value="">Choose…</option>'+act.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.code)}</option>`).join(''));
    opts($('laType'),CODES.map(c=>`<option value="${c}">${esc(typeOf(c).name)} (${c})</option>`).join(''));
    if(!$('laFrom').value)$('laFrom').value=today;
    preview();
  }
  else if(L.tab==='bal')drawBal();
  else if(L.tab==='set'&&!setDirty)drawSet();
}
function drawReq(){
  const st=$('lvFStatus').value,emp=$('lvFEmp').value;
  if(!T.staffList(true).length){$('lvList').innerHTML='<div class="empty"><b>No staff yet</b><p class="note">Add your team in the Staff tab first.</p></div>';return}
  const list=[...reqs.values()].filter(r=>(!st||r.status===st)&&(!emp||r.employeeId===emp)).sort((a,b)=>st==='pending'?a.from.localeCompare(b.from):b.from.localeCompare(a.from));
  if(!list.length){$('lvList').innerHTML=`<div class="empty"><b>${st==='pending'?'Nothing waiting for approval':'No requests here'}</b><p class="note">Use Apply leave to record a request for someone.</p><button class="btn pri" type="button" data-lvtab="apply">Apply leave</button></div>`;return}
  $('lvList').innerHTML='<div class="list">'+list.map(r=>{
    const t=typeOf(r.type),y=+r.from.slice(0,4);
    const dates=r.half?`${nice(r.from)}, half day`:r.from===r.to?nice(r.from):`${nice(r.from)} to ${nice(r.to)}`;
    let days=r.status==='approved'?planDays(r.plan||[],r.half).all:(r.days??0);
    let info='';
    if(r.status==='pending'&&t.paid){const p=planDays(makePlan(r),r.half);if(p.unpaid)info=`<span class="warn">Only ${Math.max(0,remaining(r.employeeId,r.type,y))} ${esc(r.type)} left: ${esc(dn(p.unpaid))} would be unpaid.</span>`;else info=`<span>${remaining(r.employeeId,r.type,y)} ${esc(r.type)} left before this.</span>`}
    if(r.status==='approved'&&r.unpaidDays)info=`<span class="warn">${esc(dn(r.unpaidDays))} unpaid (LWP).</span>`;
    const acts=r.status==='pending'?`<button class="btn em" type="button" data-lvact="approve" data-id="${esc(r.id)}">Approve</button><button class="btn danger" type="button" data-lvact="reject" data-id="${esc(r.id)}">Reject</button>`
      :r.status==='approved'?`<button class="btn" type="button" data-lvact="cancel" data-id="${esc(r.id)}">Cancel leave</button>`
      :`<button class="btn" type="button" data-lvact="delete" data-id="${esc(r.id)}">Delete</button>`;
    return `<div class="emp lvrow"><div class="who"><b>${esc(empName(r.employeeId))}</b><span>${esc(t.name)} (${esc(r.type)}) · ${esc(dates)} · ${esc(dn(days))}</span>${r.reason?`<span>Reason: ${esc(r.reason)}</span>`:''}${r.note?`<span>Note: ${esc(r.note)}</span>`:''}${r.firstOk&&r.status==='pending'?`<span>First approval by ${esc(r.firstOk.by)}. An admin's approval is needed.</span>`:''}${info}</div><div class="row"><span class="tag" data-st="${esc(r.status)}">${esc(STATUS[r.status]||r.status)}</span>${acts}</div></div>`;
  }).join('')+'</div>';
}
function drawBal(){
  const years=new Set([L.year,new Date().getFullYear()-1,new Date().getFullYear(),new Date().getFullYear()+1]);
  for(const r of reqs.values())years.add(+String(r.from).slice(0,4));
  opts($('lbYear'),[...years].filter(Boolean).sort().map(y=>`<option value="${y}"${y===L.year?' selected':''}>${y}</option>`).join(''));
  $('lbYear').value=L.year;
  const carry=CODES.filter(c=>typeOf(c).paid&&typeOf(c).carry);
  $('lbCarry').hidden=!carry.length;$('lbCarry').textContent=`Carry unused ${carry.join(', ')} into ${L.year+1}`;
  const act=T.staffList(false);
  if(!act.length){$('lbTable').innerHTML='<div class="empty"><b>No staff yet</b><p class="note">Add your team in the Staff tab first.</p></div>';return}
  $('lbTable').innerHTML=`<div class="scroll"><table class="stack"><thead><tr><th>Employee</th>${CODES.map(c=>`<th style="text-align:end">${esc(typeOf(c).name)} (${c})</th>`).join('')}</tr></thead><tbody>${
    act.map(s=>`<tr><td><b>${esc(s.name)}</b> ${esc(s.code)}</td>${CODES.map(c=>{
      if(!typeOf(c).paid)return `<td class="num">${used(s.id,c,L.year)} taken</td>`;
      const left=remaining(s.id,c,L.year),tot=total(s.id,c,L.year);
      return `<td class="num"><b class="${left<=0?'warn':''}">${left}</b> of ${tot}</td>`}).join('')}</tr>`).join('')
  }</tbody></table></div>`;
}
function drawSet(){
  $('lsTypes').innerHTML=`<div class="scroll"><table class="stack"><thead><tr><th>Code</th><th>Name</th><th>Paid</th><th>Days a year</th><th>Carry forward</th><th>Most days carried</th></tr></thead><tbody>${
    CODES.map(c=>{const t=typeOf(c);return `<tr><td><b>${c}</b></td><td><input id="ls_n_${c}" value="${esc(t.name)}" maxlength="40" aria-label="${c} name"></td><td>${c==='LWP'?'No':'Yes'}</td><td>${c==='LWP'?'No limit':`<input class="lsnum" id="ls_q_${c}" type="number" min="0" max="365" step="0.5" value="${esc(t.quota)}" aria-label="${c} days a year">`}</td><td>${c==='LWP'?'':`<input type="checkbox" id="ls_c_${c}"${t.carry?' checked':''} aria-label="${c} carries forward" style="min-height:auto;width:20px;height:20px">`}</td><td>${c==='LWP'?'':`<input class="lsnum" id="ls_m_${c}" type="number" min="0" max="365" step="0.5" value="${esc(t.maxCarry)}" aria-label="${c} most days carried">`}</td></tr>`}).join('')
  }</tbody></table></div>`;
  const hs=[...hol.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  $('lhList').innerHTML=hs.length?`<div class="list">${hs.map(([d,h])=>`<div class="emp"><div class="who"><b>${esc(parse(d).toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric'}))}</b><span>${esc(h.name)}</span></div><button class="btn" type="button" data-lhdel="${esc(d)}">Remove</button></div>`).join('')}</div>`:'<p class="note">No holidays added yet.</p>';
}

/* ---------- events ---------- */
addEventListener('tdsc:render',()=>{start();draw()});
const sec=$('view-leave');
sec.addEventListener('click',async e=>{
  const tb=e.target.closest('[data-lvtab]');if(tb){setTab(tb.dataset.lvtab);return}
  const a=e.target.closest('[data-lvact]');
  if(a){const id=a.dataset.id,act=a.dataset.lvact,r=reqs.get(id);if(!r)return;
    if(act==='approve'){a.disabled=true;await approve(id,'');return}
    L.ask={id,act};$('lvNote').value='';
    $('lvAskT').textContent=act==='reject'?`Reject leave for ${empName(r.employeeId)}?`:act==='cancel'?`Cancel approved leave for ${empName(r.employeeId)} and remove it from attendance?`:`Delete this request for ${empName(r.employeeId)}?`;
    $('lvNote').hidden=act==='delete';$('lvAsk').classList.add('on');$('lvAsk').scrollIntoView({block:'nearest'});return}
  const hd=e.target.closest('[data-lhdel]');
  if(hd){try{await db.doc('leaveHolidays/'+hd.dataset.lhdel).delete()}catch(err){msg('Could not remove the holiday ('+(err?.code||'error')+').')}}
});
$('lvAskNo').onclick=()=>{L.ask=null;$('lvAsk').classList.remove('on')};
$('lvAskYes').onclick=async()=>{const k=L.ask;if(!k)return;L.ask=null;$('lvAsk').classList.remove('on');const note=$('lvNote').value.trim();
  if(k.act==='reject')await decide(k.id,'rejected',note);else if(k.act==='cancel')await decide(k.id,'cancelled',note);else await removeReq(k.id)};
$('lvFStatus').onchange=drawReq;$('lvFEmp').onchange=drawReq;
$('lvApply').addEventListener('input',preview);$('lvApply').addEventListener('change',()=>{$('laTo').disabled=$('laHalf').checked;if($('laFrom').value&&(!$('laTo').value||$('laTo').value<$('laFrom').value))$('laTo').value=$('laFrom').value;preview()});
$('lvApply').addEventListener('submit',e=>{e.preventDefault();saveReq(false)});
$('laApprove').onclick=()=>saveReq(true);
$('lbYear').onchange=e=>{L.year=+e.target.value;drawBal()};
$('lbCarry').onclick=()=>{$('lbAskT').textContent=`Copy each person's unused days from ${L.year} into ${L.year+1}, up to each type's limit? Running it again replaces the earlier numbers.`;$('lbAsk').classList.add('on')};
$('lbAskNo').onclick=()=>$('lbAsk').classList.remove('on');
$('lbAskYes').onclick=async()=>{$('lbAsk').classList.remove('on');await carryForward()};
$('lsTypes').addEventListener('input',()=>{setDirty=true;$('lsSaved').textContent=''});
$('lsSave').onclick=async()=>{
  if(!db){msg('Saving is not available in this view.');return}
  try{for(const c of CODES){const rec={name:$('ls_n_'+c).value.trim()||TYPES0[c].name,paid:c!=='LWP'};
      if(c!=='LWP'){rec.quota=Math.max(0,+$('ls_q_'+c).value||0);rec.carry=$('ls_c_'+c).checked;rec.maxCarry=Math.max(0,+$('ls_m_'+c).value||0)}else{rec.quota=0;rec.carry=false;rec.maxCarry=0}
      await db.doc('leaveTypes/'+c).set(rec)}
    setDirty=false;$('lsSaved').textContent='Saved.';
  }catch(e){msg('Could not save leave rules ('+(e?.code||'error')+').')}
};
$('lhAdd').onclick=async()=>{const d=$('lhDate').value;if(!d||!db)return;
  try{await db.doc('leaveHolidays/'+d).set({date:d,name:$('lhName').value.trim()||'Holiday'});$('lhDate').value='';$('lhName').value=''}
  catch(e){msg('Could not add the holiday ('+(e?.code||'error')+').')}};
}
