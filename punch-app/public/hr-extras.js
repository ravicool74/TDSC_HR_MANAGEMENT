/* ---------- extras: check-in, shifts, payments, reports, settings, documents, reviews ---------- */
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1)};
const todayStr=()=>ymd(new Date());
const num=v=>{const n=Number(v);return isFinite(n)?n:0};
const rs=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2});
const mName=M=>parse(M+'-01').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
const nice=d=>parse(d).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
const toMin=t=>{if(!t)return null;const [h,m]=String(t).split(':').map(Number);return isFinite(h)?h*60+(m||0):null};
const dur=m=>{m=Math.round(m||0);const h=Math.floor(m/60),r=m%60;return h?h+'h'+(r?' '+r+'m':''):r+'m'};
const nowHM=()=>{const d=new Date();return pad(d.getHours())+':'+pad(d.getMinutes())};
const addDays=(d,n)=>{const x=parse(d);x.setDate(x.getDate()+n);return ymd(x)};
const MONTHS=M=>{const [y,m]=M.split('-').map(Number);return new Date(y,m,0).getDate()};

const R0={branches:[],otOn:true,otMult:1.5,otMin:30,fineOn:false,lateGrace:10,lateFree:3,lateFineDay:50,lateFineMin:0,earlyGrace:10,earlyFineDay:50,earlyFineMin:0,
  earlyFree:0,otWeekOff:0,otHoliday:0,halfLate:0,halfHours:0,fullHours:0,autoPresent:false,lwfEe:0,lwfEr:0,breaks:[],customFields:[],
  holidayPaidDaily:true,pfRate:12,pfEr:12,pfCap:15000,esiRate:0.75,esiEr:3.25,esiLimit:21000,ptAmt:200,ptMin:15000,...window.tdscSheet.RATES};
const SH0={id:'',name:'General',start:'09:00',end:'18:00',break:60,grace:''};
const X={notes:new Map(),rules:{...R0},shifts:new Map(),roster:{},hol:new Map(),payments:new Map(),docs:new Map(),reviews:new Map()};
window.tdscX=X;
const person=sid=>window.tdsc?.staff.get(sid);
/* Weekly off: Sunday, unless the person has their own week. */
X.isWeekOff=(sid,date)=>{const w=person(sid)?.week,d=parse(date).getDay();return w?w[d]==='off':d===0};
/* Company rules with this person's own fine and overtime amounts on top. */
X.rulesFor=sid=>({...X.rules,...person(sid)?.penalty});
const autoFor=sid=>{const {halfLate,halfHours,fullHours}=X.rules;return {halfLate,halfHours,fullHours,...person(sid)?.auto}};
X.hasAuto=sid=>{const a=autoFor(sid);return !!(num(a.halfLate)||num(a.halfHours)||num(a.fullHours))};
/* The status a day gets from its times. Mirrors statusFor in lib/attendance.js. */
X.autoStatus=(sid,date,m)=>{
  if(!m.in||!['P','LT','H','A'].includes(m.s))return m.s;
  const a=autoFor(sid),w=X.dayWork(sid,date,{...m,s:'P'});
  if(!X.hasAuto(sid)&&!['P','LT'].includes(m.s))return m.s;
  let s=w.late?'LT':'P';if(w.late&&num(a.halfLate)&&w.late>=num(a.halfLate))s='H';
  if(w.worked!=null){const h=w.worked/60;if(num(a.halfHours)&&h<num(a.halfHours))s='A';else if(num(a.fullHours)&&h<num(a.fullHours))s='H'}
  return s;
};
X.modesOf=s=>({app:true,face:true,qr:false,gps:true,anywhere:false,...s?.modes});
X.ROLES={admin:'Admin',branch:'Branch manager',assistant:'Assistant manager',manager:'Attendance and leave manager',marker:'Attendance manager',accountant:'Chartered accountant',staff:'Employee'};
X.proof=p=>[p.place,p.distance!=null&&p.distance+' m from the office point',p.match!=null&&'face '+p.match+'%'].filter(Boolean).join(', ');
/* Small face photos for the attendance screens. The registered one opens the box to change it. */
X.faceTile=s=>{const see=AUTH.role!=='accountant'&&(s.hasFace||X.canFace());if(!see||!X.modesOf(s).face)return '';
  const what=s.facePhoto?`<img src="/_blob/${esc(s.facePhoto)}" alt="" loading="lazy">`:`<span>${s.hasFace?(X.canFace()?'Take photo':'No photo'):'Add face'}</span>`;
  const tag=s.facePhoto||X.canFace()?'button':'span';
  return `<${tag} class="fpic"${tag==='button'?` type="button" data-facecard="${esc(s.id)}"`:''} title="Registered face" aria-label="${esc(s.name)}: registered face">${what}</${tag}>`};
X.punchPics=(s,m)=>AUTH.role==='accountant'?'':[['In',m?.inAt,m?.in],['Out',m?.outAt,m?.out]].filter(([,p])=>p?.photo).map(([k,p,t])=>`<button class="fpic" type="button" data-facepic="${esc(p.photo)}" data-title="${esc(s.name)}, ${k} ${esc(t||'')}" aria-label="${k} photo of ${esc(s.name)}"><img src="/_blob/${esc(p.photo)}" alt="" loading="lazy"><i>${k}</i></button>`).join('');
/* Keeps the old pay when pay changes, so there is a history to look at. */
const PAYKEYS=['payType','monthlySalary','payRate','sheet','breakup','addPay','addCut'];
X.logPay=(old,rec)=>{
  const pick=o=>Object.fromEntries(PAYKEYS.map(k=>[k,o?.[k]??null]));
  if(old?.name&&JSON.stringify(pick(old))!==JSON.stringify(pick(rec)))rec.payHistory=[...(old.payHistory||[]),{until:todayStr(),...pick(old)}].slice(-40);
};
X.shiftOf=(sid,date)=>{const o=X.roster[date]?.[sid],s=person(sid);return X.shifts.get(o)||X.shifts.get(s?.week?.[parse(date).getDay()])||X.shifts.get(s?.shiftId)||[...X.shifts.values()][0]||SH0};
/* One day's punch maths: late, early, worked and overtime minutes. */
X.dayWork=(sid,date,m)=>{
  const R=X.rulesFor(sid),sh=X.shiftOf(sid,date),own=person(sid)?.penalty?.lateGrace;let st=toMin(sh.start)??540,en=toMin(sh.end)??1080;if(en<=st)en+=1440;
  const brk=num(sh.break)+(X.rules.breaks||[]).filter(b=>!b.paid&&(!b.shift||b.shift===sh.id)).reduce((a,b)=>a+num(b.min),0),len=Math.max(0,en-st-brk),g=own!=null?num(own):sh.grace!==''&&sh.grace!=null?num(sh.grace):num(R.lateGrace);
  const o={shift:sh,len,late:0,early:0,worked:null,ot:0,lateDay:false,earlyDay:false};
  if(!m)return o;
  let i=toMin(m.in),out=toMin(m.out);
  if(i!=null){if(en>1440&&i<=en-1440+180)i+=1440;if(i-st>g)o.late=i-st}
  if(i!=null&&out!=null){while(out<i)out+=1440;o.worked=Math.max(0,out-i-brk);
    if(m.s!=='H'&&m.s!=='L'&&en-out>num(R.earlyGrace))o.early=en-out;
    const ex=o.worked-len;if((m.s==='P'||m.s==='LT')&&ex>=num(R.otMin)&&ex>0)o.ot=ex}
  o.lateDay=(m.s==='P'||m.s==='LT'||m.s==='H')&&(o.late>0||(m.s==='LT'&&i==null));o.earlyDay=o.early>0;
  return o;
};

let T=null,db=null,assets=null,dl=null,started=false;
const rosterSubs={};X.watchRoster=M=>watchRoster(M);
const loaders={};
function loadLib(src,name){return loaders[src]||(loaders[src]=new Promise((ok,no)=>{if(name&&window[name])return ok(window[name]);const s=document.createElement('script');s.src=src;s.onload=()=>(!name||window[name])?ok(window[name]):no(new Error('missing'));s.onerror=()=>{delete loaders[src];no(new Error('load'))};document.head.appendChild(s)}))}
X.loadLib=loadLib;
function say(id,t){const b=$(id);if(!b)return;b.textContent=t||'';b.style.display=t?'block':'none'}
const opts=(sel,html,keep)=>{if(sel.dataset.h!==html){const v=sel.value;sel.innerHTML=html;sel.dataset.h=html;if([...sel.options].some(o=>o.value===v))sel.value=v}};
const brOpts=()=>'<option value="">All branches</option>'+X.rules.branches.map(b=>`<option>${esc(b)}</option>`).join('');
function brSel(id){const s=$(id);opts(s,brOpts());s.hidden=!X.rules.branches.length;if(!X.rules.branches.includes(s.value))s.value='';return s.value}
const staffIn=(br,all)=>T.staffList(!!all).filter(s=>!br||s.branch===br);
const err=e=>e?.code||'error';
function redraw(){if(!T)return;T.render()}

function start(){
  if(started||!window.tdsc)return;started=true;T=window.tdsc;db=T.db;
  assets=window.tdscHost.files;dl=window.tdscHost.downloads;
  if(!db)return;
  db.doc('settings/rules').onSnapshot(s=>{X.rules={...R0,...(s.exists?s.data():{})};if(!s.metadata.fromCache)X.rulesLoaded=true;X.rules.branches=[...(X.rules.branches||[])];stDirty||fillSettings();redraw();window.tdscPay?.draw()},e=>say('stMsg','Settings could not load ('+err(e)+').'));
  const col=(name,map,msgId)=>db.collection(name).onSnapshot(s=>{map.clear();for(const d of s.docs)map.set(d.id,{id:d.id,...d.data()});redraw();window.tdscPay?.draw()},e=>say(msgId,name+' could not load ('+err(e)+').'));
  col('shifts',X.shifts,'shMsg');col('leaveHolidays',X.hol,'stMsg');col('payments',X.payments,'pyMsg');col('staffDocs',X.docs,'banner');col('reviews',X.reviews,'banner');col('staffNotes',X.notes,'banner');
  window.tdscPay?.watch();
}
function watchRoster(M){
  if(!db||rosterSubs[M])return;
  rosterSubs[M]=db.collection('roster').where('month','==',M).onSnapshot(s=>{for(const d of s.docs)X.roster[d.id]={...(d.data().map||{})};redraw();window.tdscPay?.draw()},e=>{delete rosterSubs[M];say('shMsg','Roster could not load ('+err(e)+').')});
}
async function upsert(path,patch,full){
  const ref=db.doc(path);
  try{await ref.update(patch)}catch(e){if(e?.code!=='invalid_argument')throw e;const s=await ref.get();if(s.exists)await ref.update(patch);else await ref.set(full)}
}

/* ================= Check-in kiosk ================= */
const K={sid:null,step:'pick',pin:'',busy:false,msg:'',timer:null};
function kReset(){clearTimeout(K.timer);Object.assign(K,{sid:null,step:'pick',pin:'',busy:false,msg:''});$('kCode').value='';drawKiosk()}
function kFind(code){code=code.trim().toLowerCase();return T.staffList(false).find(s=>String(s.code).toLowerCase()===code)}
function kOpen(sid){const s=T.staff.get(sid);if(!s)return;K.sid=sid;K.pin='';K.step=s.hasPin?'pin':'act';drawKiosk()}
function openShiftDate(sid){
  // a night shift that started yesterday and has no punch-out yet
  const y=addDays(todayStr(),-1),m=T.markOf(y,sid),sh=X.shiftOf(sid,y);
  if(m?.in&&!m.out&&toMin(sh.end)<=toMin(sh.start)&&!T.markOf(todayStr(),sid)?.in)return y;
  return todayStr();
}
function drawKiosk(){
  if(T.S.view!=='checkin')return;
  if(K.step==='leave'&&$('kLv')&&!K.force)return;K.force=false;
  const d=new Date();$('kClock').textContent=nowHM();$('kDate').textContent=d.toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const br=brSel('kBranch'),today=todayStr();
  $('kFull').textContent=document.body.classList.contains('kiosk')?'Leave kiosk mode':'Kiosk mode';
  const body=$('kBody');
  if(K.step==='pick'){
    const list=staffIn(br);
    if(!list.length){body.innerHTML='<div class="empty"><b>No staff yet</b><p class="note">Add staff in the Staff tab first.</p></div>';return}
    body.innerHTML=`<div class="tiles">${list.map(s=>{const m=T.markOf(today,s.id);const st=m?.out?'out':m?.in?'in':'';
      const t=m?.out?'Out at '+m.out:m?.in?'In since '+m.in:m?.s==='L'?'On leave':m?.s==='WO'?'Weekly off':m?.s==='HL'?'Holiday':'Not in yet';
      return `<button class="tile" type="button" data-kid="${esc(s.id)}" data-st="${st}"><b>${esc(s.name)}</b><span>${esc(s.code)} · ${esc(t)}</span></button>`}).join('')}</div>`;
    return;
  }
  const s=T.staff.get(K.sid);if(!s){kReset();return}
  if(K.step==='pin'){
    body.innerHTML=`<p class="kname">${esc(s.name)}</p><p class="note">Enter your PIN</p><div class="dots" aria-live="polite">${'●'.repeat(K.pin.length)||'&nbsp;'}</div>${K.msg?`<p class="warn">${esc(K.msg)}</p>`:''}
      <div class="pinpad">${[1,2,3,4,5,6,7,8,9].map(n=>`<button type="button" data-pin="${n}">${n}</button>`).join('')}<button type="button" data-pin="back" aria-label="Delete">⌫</button><button type="button" data-pin="0">0</button><button type="button" data-pin="ok">OK</button></div>
      <p><button class="btn" type="button" data-kback="1">Back</button></p>`;
    return;
  }
  if(K.step==='done'){body.innerHTML=`<p class="kdone">${esc(K.msg)}</p><button class="btn pri" type="button" data-kback="1">Done</button>`;return}
  if(K.step==='leave'){
    body.innerHTML=`<form id="kLv" autocomplete="off"><p class="kname">${esc(s.name)}</p><h3>Ask for leave</h3><div class="grid">
      <label>Leave type<select id="klType"><option value="CL">Casual leave (CL)</option><option value="SL">Sick leave (SL)</option><option value="PL">Paid leave (PL)</option><option value="LWP">Unpaid leave (LWP)</option></select></label>
      <label>From<input type="date" id="klFrom" required value="${today}"></label><label>To<input type="date" id="klTo" value="${today}"></label>
      <label class="chk" style="align-self:end;min-height:44px"><input type="checkbox" id="klHalf"> Half day</label>
      <label style="grid-column:1/-1">Reason<input id="klReason" maxlength="200"></label></div>
      <div class="row"><button class="btn pri" type="submit">Send request</button><button class="btn" type="button" data-kstep="act">Back</button></div></form>`;
    return;
  }
  // act
  const date=openShiftDate(s.id),m=T.markOf(date,s.id),sh=X.shiftOf(s.id,date),w=X.dayWork(s.id,date,m);
  body.innerHTML=`<div class="kact"><div>
      <p class="kname">${esc(s.name)}</p>
      <p class="note" style="margin:0 0 12px">${esc(s.code)} · Shift ${esc(sh.name)}, ${esc(sh.start)} to ${esc(sh.end)}${date!==today?' · finishing yesterday\'s night shift':''}</p>
      <p>${m?.in?`Punched in at <b>${esc(m.in)}</b>${w.lateDay?` <span class="chip warn">Late ${esc(dur(w.late))}</span>`:''}`:'Not punched in yet.'}${m?.out?`<br>Punched out at <b>${esc(m.out)}</b>, worked ${esc(dur(w.worked))}${w.ot?` <span class="chip ok">Overtime ${esc(dur(w.ot))}</span>`:''}`:''}</p>
      ${K.msg?`<p class="warn">${esc(K.msg)}</p>`:''}
    </div><div class="kgrid">
      ${!m?.in?`<button class="btn em kbig" type="button" data-kpunch="in"${K.busy?' disabled':''}>Punch in</button>`:''}
      ${m?.in&&!m.out?`<button class="btn pri kbig" type="button" data-kpunch="out"${K.busy?' disabled':''}>Punch out</button>`:''}
      ${m?.in&&m.out?`<p class="note">You have punched in and out today.</p>`:''}
      <button class="btn kbig" type="button" data-kstep="leave">Ask for leave</button>
      <button class="btn" type="button" data-kback="1">Back</button>
    </div></div>`;
}
async function kPunch(){
  const s=T.staff.get(K.sid);if(!s||K.busy)return;K.busy=true;
  const r=await window.tdscPunch.punch(s);
  K.busy=false;if(!r){drawKiosk();return}
  const w=X.dayWork(s.id,r.date,T.markOf(r.date,s.id));
  K.step='done';
  K.msg=r.kind==='in'?`Good ${new Date().getHours()<12?'morning':'day'}, ${s.name}. Punched in at ${r.clock}${r.late?', late':''}.`:`Bye, ${s.name}. Punched out at ${r.clock}.${w.worked!=null?` You worked ${dur(w.worked)} today${w.ot?`, including ${dur(w.ot)} overtime`:''}.`:''}`;
  drawKiosk();clearTimeout(K.timer);K.timer=setTimeout(kReset,6000);
}
async function kPin(){
  const sid=K.sid,pin=K.pin;K.pin='';K.busy=true;K.msg='';
  try{await window.tdscHost.api('POST','/api/kiosk/pin',{staffId:sid,pin});if(K.sid===sid)K.step='act'}
  catch(e){if(K.sid===sid)K.msg=e.code==='locked'?'Too many wrong tries. Wait 15 minutes.':e.code==='wrong_pin'?'That PIN is not right. Try again.':'Could not check the PIN. Try again.'}
  K.busy=false;drawKiosk();
}
async function kLeave(){
  const s=T.staff.get(K.sid);if(!s||!db)return;
  const half=$('klHalf').checked,from=$('klFrom').value,to=half?from:($('klTo').value||from);
  if(!from||to<from){K.msg='Check the dates.';K.force=true;drawKiosk();return}
  let days=0;for(let d=from;d<=to;d=addDays(d,1)){if(!X.isWeekOff(s.id,d)&&!X.hol.has(d))days++;if(days>370)break}
  const rec={employeeId:s.id,type:$('klType').value,from,to,half,reason:$('klReason').value.trim(),days:half?0.5:days,status:'pending',appliedOn:todayStr(),via:'kiosk'};
  try{await db.collection('leaveRequests').add(rec);K.step='done';K.msg=`Thanks, ${s.name}. Your leave request is sent and waiting for approval.`}
  catch(e){K.step='done';K.msg='The request could not be sent ('+err(e)+'). Please tell your manager.'}
  K.force=true;drawKiosk();clearTimeout(K.timer);K.timer=setTimeout(kReset,6000);
}
async function qrCards(){
  if(!dl){say('kMsg','Downloads are not available in this view.');return}
  let q;try{q=await loadLib('vendor/qrcode-1.4.4.js','qrcode')}catch(e){say('kMsg','The QR code maker could not load. Check your connection and try again.');return}
  const list=staffIn($('kBranch').value);
  const card=s=>{const c=q(0,'M');c.addData(String(s.code));c.make();return `<div class="c"><b>${esc(tdscCompany())}</b>${c.createSvgTag(5,2)}<strong>${esc(s.name)}</strong><span>${esc(s.code)}</span></div>`};
  const html=`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(tdscCompany())} staff QR cards</title><style>body{font:15px system-ui,sans-serif;margin:16px}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}.c{border:2px solid #0b0b0b;border-radius:12px;padding:12px;text-align:center;break-inside:avoid}.c b{display:block;font-size:13px;background:#00a86b;margin:-12px -12px 8px;padding:8px;border-radius:10px 10px 0 0}.c svg{width:160px;height:160px}.c strong{display:block;font-size:18px}.c span{color:#555}</style></head><body><div class="g">${list.map(card).join('')}</div></body></html>`;
  try{await dl.save({filename:'TDSC staff QR cards.html',data:html});say('kMsg','')}catch(e){if(e?.code!=='declined')say('kMsg','Could not save the cards ('+err(e)+').')}
}
$('view-checkin').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||!T)return;
  if(b.dataset.kid)kOpen(b.dataset.kid);
  else if(b.dataset.kback)kReset();
  else if(b.dataset.kstep){K.step=b.dataset.kstep;K.msg='';K.force=true;drawKiosk()}
  else if(b.dataset.kpunch)kPunch();
  else if(b.dataset.pin){if(K.busy)return;const v=b.dataset.pin;K.msg='';
    if(v==='back')K.pin=K.pin.slice(0,-1);else if(v!=='ok'&&K.pin.length<6)K.pin+=v;
    if(K.pin.length===6)kPin();else if(v==='ok')K.msg='The PIN has 6 digits.';
    drawKiosk()}
});
$('view-checkin').addEventListener('submit',e=>{if(e.target.id==='kLv'){e.preventDefault();kLeave()}});
$('kCode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();const s=kFind(e.target.value);if(s){e.target.value='';kOpen(s.id)}else{K.msg='';say('kMsg','No working staff member has the ID '+e.target.value.trim()+'.')}}});
$('kBranch').addEventListener('change',()=>{K.step='pick';drawKiosk()});
$('kFull').addEventListener('click',()=>{document.body.classList.toggle('kiosk');drawKiosk()});
$('kQr').addEventListener('click',qrCards);
setInterval(()=>{if(T?.S.view==='checkin')$('kClock').textContent=nowHM()},15000);

/* ================= Shifts and roster ================= */
let shDraft=null;const RO={week:''};
function monday(d){const x=parse(d),k=(x.getDay()+6)%7;x.setDate(x.getDate()-k);return ymd(x)}
function drawShifts(){
  if($('shList').contains(document.activeElement)&&shDraft)return;
  if(!shDraft)shDraft=[...X.shifts.values()].map(s=>({...s}));
  if(!shDraft.length&&!X.shifts.size)shDraft=[{...SH0,id:'general'}];
  $('shList').innerHTML=`<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Starts</th><th>Ends</th><th>Break (min)</th><th>Grace (min)</th><th></th></tr></thead><tbody>${shDraft.map((s,i)=>`<tr>
    <td><input data-sh="${i}" data-k="name" value="${esc(s.name)}" maxlength="30" aria-label="Shift name"></td>
    <td><input type="time" data-sh="${i}" data-k="start" value="${esc(s.start)}" aria-label="Starts"></td>
    <td><input type="time" data-sh="${i}" data-k="end" value="${esc(s.end)}" aria-label="Ends"></td>
    <td><input type="number" min="0" step="5" class="lsnum" data-sh="${i}" data-k="break" value="${esc(s.break)}" aria-label="Break minutes"></td>
    <td><input type="number" min="0" step="1" class="lsnum" data-sh="${i}" data-k="grace" value="${esc(s.grace??'')}" aria-label="Grace minutes"></td>
    <td>${toMin(s.end)<=toMin(s.start)?'<span class="chip">Night shift</span> ':''}<button class="btn danger" type="button" data-shdel="${i}">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
}
async function saveShifts(){
  if(!db)return;
  try{
    const keep=new Set();
    for(const s of shDraft){const id=s.id||('sh'+Date.now().toString(36)+Math.random().toString(36).slice(2,6));s.id=id;keep.add(id);
      await db.doc('shifts/'+id).set({name:s.name.trim()||'Shift',start:s.start||'09:00',end:s.end||'18:00',break:num(s.break),grace:s.grace===''||s.grace==null?'':num(s.grace)})}
    for(const id of X.shifts.keys())if(!keep.has(id))await db.doc('shifts/'+id).delete();
    shDraft=null;$('shSaved').textContent='Saved.';say('shMsg','');
  }catch(e){say('shMsg','Could not save shifts ('+err(e)+').')}
}
function drawRoster(){
  if(!RO.week)RO.week=monday(todayStr());
  $('roWeek').value=RO.week;
  const days=[...Array(7)].map((_,i)=>addDays(RO.week,i));
  for(const M of new Set(days.map(d=>d.slice(0,7)))){watchRoster(M);T.watchMonth(M)}
  const br=brSel('roBranch'),list=staffIn(br),sh=[...X.shifts.values()];
  if(!sh.length){$('roGrid').innerHTML='<p class="note">Save at least one shift above to plan the roster.</p>';return}
  if(!list.length){$('roGrid').innerHTML='<div class="empty"><b>No staff yet</b></div>';return}
  const usual=s=>X.shifts.get(s.shiftId)||sh[0];
  $('roGrid').innerHTML=`<div class="scroll"><table class="rgrid"><thead><tr><th>Staff</th>${days.map(d=>`<th>${esc(parse(d).toLocaleDateString('en-IN',{weekday:'short'}))}<small>${esc(parse(d).toLocaleDateString('en-IN',{day:'numeric',month:'short'}))}${X.hol.has(d)?' · holiday':''}</small></th>`).join('')}</tr></thead><tbody>${
    list.map(s=>`<tr><td><b>${esc(s.name)}</b><br><small class="note">${esc(s.code)}</small></td>${days.map(d=>{const o=X.roster[d]?.[s.id]||'';
      return `<td><select data-ro="${esc(s.id)}" data-d="${d}" aria-label="${esc(s.name)} ${d}"><option value="">Usual (${esc(usual(s).name)})</option>${sh.map(x=>`<option value="${esc(x.id)}"${x.id===o?' selected':''}>${esc(x.name)}</option>`).join('')}</select></td>`}).join('')}</tr>`).join('')
  }</tbody></table></div>`;
}
$('view-shifts').addEventListener('input',e=>{const i=e.target.dataset.sh;if(i!=null){shDraft[+i][e.target.dataset.k]=e.target.value;$('shSaved').textContent=''}});
$('view-shifts').addEventListener('change',async e=>{
  const t=e.target;if(t.dataset.sh!=null){drawShifts();return}
  if(t.dataset.ro&&db){const d=t.dataset.d,v=t.value||null;X.roster[d]={...(X.roster[d]||{}),[t.dataset.ro]:v};
    try{await upsert('roster/'+d,{map:{[t.dataset.ro]:v}},{date:d,month:d.slice(0,7),map:{[t.dataset.ro]:v}})}catch(er){say('shMsg','Could not save the roster ('+err(er)+').')}}
});
$('view-shifts').addEventListener('click',e=>{const b=e.target.closest('[data-shdel]');if(b){shDraft.splice(+b.dataset.shdel,1);drawShifts()}});
$('shAdd').addEventListener('click',()=>{shDraft.push({id:'',name:'Night',start:'22:00',end:'06:00',break:30,grace:''});drawShifts()});
$('shSave').addEventListener('click',saveShifts);
$('roPrev').addEventListener('click',()=>{RO.week=addDays(RO.week,-7);drawRoster()});
$('roNext').addEventListener('click',()=>{RO.week=addDays(RO.week,7);drawRoster()});
$('roWeek').addEventListener('change',e=>{if(e.target.value){RO.week=monday(e.target.value);drawRoster()}});
$('roBranch').addEventListener('change',drawRoster);

/* ================= Payments ================= */
let pyDel=null;
function ledger(){
  const P=window.tdscPay?.P;const out=new Map();
  for(const s of T.staffList(true))out.set(s.id,{s,earned:0,paid:0,adv:0,last:''});
  if(P){for(const r of P.payroll.values()){const o=out.get(r.staffId);if(o)o.earned+=num(r.net)}
    for(const o of out.values())o.adv=window.tdscPay.advBefore(o.s.id,'9999-12')}
  for(const p of X.payments.values()){const o=out.get(p.staffId);if(!o)continue;if(p.kind==='salary')o.paid+=num(p.amount);if(p.date>o.last)o.last=p.date}
  return out;
}
function drawPayments(){
  const act=T.staffList(false);
  opts($('pyEmp'),'<option value="">Choose…</option>'+act.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.code)}</option>`).join(''));
  if(!$('pyDate').value)$('pyDate').value=todayStr();
  if(!$('pyMonth').value){const d=new Date();d.setMonth(d.getMonth()-1);$('pyMonth').value=ymd(d).slice(0,7)}
  $('pyMonthL').hidden=$('pyKind').value!=='salary';
  const L=ledger(),br=brSel('pyBranch');
  const rowsL=[...L.values()].filter(o=>(!br||o.s.branch===br)&&(o.s.active!==false||o.earned||o.paid));
  const due=rowsL.reduce((a,o)=>a+Math.max(0,o.earned-o.paid),0),adv=rowsL.reduce((a,o)=>a+Math.max(0,o.adv),0);
  const mon=todayStr().slice(0,7),paidM=[...X.payments.values()].filter(p=>p.date?.startsWith(mon)).reduce((a,p)=>a+num(p.amount),0);
  $('pySum').innerHTML=`<div class="pk"><b>${esc(rs(due))}</b><span>Salary still to pay</span></div><div><b>${esc(rs(adv))}</b><span>Advances not yet recovered</span></div><div><b>${esc(rs(paidM))}</b><span>Paid out this month</span></div>`;
  const kind=$('pyKind').value,emp=$('pyEmp').value,o=L.get(emp);
  $('pyHint').textContent=!o?'':kind==='salary'?`${o.s.name} has earned ${rs(o.earned)} in finalised payslips and been paid ${rs(o.paid)}, so ${rs(Math.max(0,o.earned-o.paid))} is due.`:`${o.s.name} owes ${rs(Math.max(0,o.adv))} in advances now. This advance will be recovered from salary.`;
  $('pyLedger').innerHTML=rowsL.length?`<div class="scroll"><table class="stack"><thead><tr><th>Staff</th><th style="text-align:end">Earned</th><th style="text-align:end">Paid</th><th style="text-align:end">Due now</th><th style="text-align:end">Advance owed</th><th>Last payment</th><th></th></tr></thead><tbody>${rowsL.map(o=>{const d=o.earned-o.paid;
    return `<tr><td><b>${esc(o.s.name)}</b> ${esc(o.s.code)}</td><td class="num">${esc(rs(o.earned))}</td><td class="num">${esc(rs(o.paid))}</td><td class="num"><b class="${d>0?'warn':''}">${esc(rs(d))}</b></td><td class="num">${esc(rs(Math.max(0,o.adv)))}</td><td>${o.last?esc(nice(o.last)):''}</td><td><div class="row">${d>0?`<button class="btn em" type="button" data-pypay="${esc(o.s.id)}" data-amt="${Math.round(d*100)/100}">Pay ${esc(rs(d))}</button>`:''}<button class="btn" type="button" data-pyhist="${esc(o.s.id)}">History</button></div></td></tr>`}).join('')}</tbody></table></div>`:'<div class="empty"><b>No staff yet</b></div>';
  opts($('pyFilter'),'<option value="">Everyone</option>'+T.staffList(true).map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join(''));
  const f=$('pyFilter').value,list=[...X.payments.values()].filter(p=>!f||p.staffId===f).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdAt||'').localeCompare(a.createdAt||''));
  $('pyHistT').textContent=f?'Payments to '+(T.staff.get(f)?.name||'former staff'):'All payments';
  $('pyHist').innerHTML=list.length?`<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Staff</th><th>What for</th><th style="text-align:end">Amount</th><th>Paid by</th><th>Note</th><th></th></tr></thead><tbody>${list.slice(0,300).map(p=>`<tr><td>${esc(nice(p.date))}</td><td>${esc(T.staff.get(p.staffId)?.name||'Former staff')}</td><td>${p.kind==='advance'?'Advance':p.kind==='expense'?'Expense claim':'Salary'+(p.month?' for '+esc(mName(p.month)):'')}</td><td class="num">${esc(rs(p.amount))}</td><td>${esc(p.mode)}</td><td>${esc(p.note)}</td><td><button class="btn" type="button" data-pydel="${esc(p.id)}">Delete</button></td></tr>`).join('')}</tbody></table></div>`:'<p class="note">No payments recorded yet.</p>';
}
async function savePayment(){
  if(!db)return;
  const staffId=$('pyEmp').value,amount=num($('pyAmt').value),date=$('pyDate').value,kind=$('pyKind').value;
  if(!staffId||amount<=0||!date){say('pyMsg','Pick the staff member, an amount and the date.');return}
  const rec={staffId,kind,amount,date,mode:$('pyMode').value,note:$('pyNote').value.trim(),month:kind==='salary'?$('pyMonth').value:date.slice(0,7),createdAt:new Date().toISOString()};
  $('pySave').disabled=true;
  try{
    await db.collection('payments').add(rec);
    if(kind==='advance'){const P=window.tdscPay.P,k=window.tdscPay.key(staffId,rec.month),old=P.extras.get(k)||{};
      const nx={...old,staffId,month:rec.month,advance:num(old.advance)+amount,advanceNote:[old.advanceNote,`${rs(amount)} on ${nice(date)}`].filter(Boolean).join('; ').slice(0,200),updatedAt:new Date().toISOString()};
      await db.doc('payExtras/'+k).set(nx);P.extras.set(k,nx)}
    say('pyMsg',`Saved ${rs(amount)} ${kind==='advance'?'advance':'salary payment'} for ${T.staff.get(staffId)?.name}.`);
    $('pyAmt').value='';$('pyNote').value='';
  }catch(e){say('pyMsg','Could not save the payment ('+err(e)+').')}
  $('pySave').disabled=false;drawPayments();
}
$('pyForm').addEventListener('submit',e=>{e.preventDefault();savePayment()});
$('pyForm').addEventListener('change',drawPayments);
$('pyBranch').addEventListener('change',drawPayments);$('pyFilter').addEventListener('change',drawPayments);
$('view-payments').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.pypay){$('pyEmp').value=b.dataset.pypay;$('pyKind').value='salary';$('pyAmt').value=b.dataset.amt;drawPayments();$('pyForm').scrollIntoView({block:'start'});$('pyAmt').focus()}
  else if(b.dataset.pyhist){$('pyFilter').value=b.dataset.pyhist;drawPayments();$('pyHist').scrollIntoView({block:'start'})}
  else if(b.dataset.pydel){pyDel=b.dataset.pydel;const p=X.payments.get(pyDel);$('pyAskT').textContent=`Delete the ${rs(p?.amount)} payment on ${p?nice(p.date):''}?${p?.kind==='advance'?' The advance stays in the Salary tab; change it there if needed.':''}`;$('pyAsk').classList.add('on')}
});
$('pyAskNo').addEventListener('click',()=>{pyDel=null;$('pyAsk').classList.remove('on')});
$('pyAskYes').addEventListener('click',async()=>{$('pyAsk').classList.remove('on');if(!pyDel)return;try{await db.doc('payments/'+pyDel).delete()}catch(e){say('pyMsg','Could not delete ('+err(e)+').')}pyDel=null});

/* ================= Reports ================= */
const RP={month:todayStr().slice(0,7)};
function report(){
  const M=RP.month,n=MONTHS(M),br=$('rpBranch').value,today=todayStr();
  const staff=staffIn(br,true).filter(s=>s.active!==false||[...Array(n)].some((_,i)=>T.markOf(M+'-'+pad(i+1),s.id)));
  const pay=window.tdscPay;const payRows=pay?pay.rows(M,br):[];
  const per=staff.map(s=>{const c={P:0,A:0,H:0,LT:0,L:0,WO:0,HL:0,none:0,late:0,early:0,ot:0,worked:0};
    for(let d=1;d<=n;d++){const ds=M+'-'+pad(d);if(ds>today||(s.joinDate&&ds<s.joinDate))continue;const m=T.markOf(ds,s.id);if(!m){c.none++;continue}c[m.s]=(c[m.s]||0)+(m.s==='L'&&m.half?.5:1);
      const w=X.dayWork(s.id,ds,m);if(w.lateDay)c.late++;if(w.earlyDay)c.early++;c.ot+=w.ot;c.worked+=w.worked||0}
    return {s,c,p:payRows.find(r=>r.staffId===s.id)}});
  const days=[...Array(n)].map((_,i)=>{const ds=M+'-'+pad(i+1);let pres=0,exp=0;
    for(const {s} of per){if(s.joinDate&&ds<s.joinDate)continue;const m=T.markOf(ds,s.id);if(!m||m.s==='WO'||m.s==='HL')continue;exp++;if(m.s==='P'||m.s==='LT')pres++;else if(m.s==='H')pres+=.5}
    return {ds,pres,exp}});
  return {M,n,br,per,days,payRows};
}
function drawReports(){
  $('rpMonth').value=RP.month;brSel('rpBranch');T.watchMonth(RP.month);watchRoster(RP.month);
  const R=report(),sum=k=>R.per.reduce((a,x)=>a+num(x.c[k]),0),ps=k=>R.payRows.reduce((a,r)=>a+num(r[k]),0);
  const pres=R.days.reduce((a,d)=>a+d.pres,0),exp=R.days.reduce((a,d)=>a+d.exp,0),rate=exp?Math.round(pres/exp*100):0;
  $('rpTitle').textContent=exp?`${rate}% attendance in ${mName(R.M)}${R.br?' at '+R.br:''}`:`No attendance marked yet in ${mName(R.M)}`;
  $('rpSum').innerHTML=[['Staff',R.per.length],['Absent days',sum('A')],['Late days',sum('late')],['Overtime',dur(sum('ot'))],['Leave days',sum('L')],['Net payroll',rs(ps('net'))],['PF, ESI and PT',rs(ps('pf')+ps('esi')+ps('pt'))]]
    .map(([k,v],i)=>`<div${i===5?' class="pk"':''}><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('');
  $('rpBars').innerHTML=R.days.map(d=>{const p=d.exp?Math.round(d.pres/d.exp*100):0,dt=parse(d.ds);
    return `<div><span class="${dt.getDay()===0||X.hol.has(d.ds)?'wk':''}">${esc(dt.toLocaleDateString('en-IN',{weekday:'short',day:'numeric'}))}</span><span>${d.exp?`<i class="${p<75?'lo':''}" style="width:${p}%"></i>`:''}</span><span>${d.exp?p+'%':''}</span></div>`}).join('');
  $('rpTable').innerHTML=R.per.length?`<div class="scroll"><table class="stack"><thead><tr><th>Staff</th><th style="text-align:end">Present</th><th style="text-align:end">Late</th><th style="text-align:end">Half day</th><th style="text-align:end">Absent</th><th style="text-align:end">Leave</th><th style="text-align:end">Overtime</th><th style="text-align:end">Left early</th><th style="text-align:end">Fines</th><th style="text-align:end">Net pay</th></tr></thead><tbody>${
    R.per.map(({s,c,p})=>`<tr><td><b>${esc(s.name)}</b> ${esc(s.code)}</td><td class="num">${c.P+c.LT}</td><td class="num">${c.late}</td><td class="num">${c.H}</td><td class="num">${c.A}</td><td class="num">${c.L}</td><td class="num">${esc(dur(c.ot))}</td><td class="num">${c.early}</td><td class="num">${esc(rs(num(p?.lateFine)+num(p?.earlyFine)))}</td><td class="num">${p?esc(rs(p.net)):''}</td></tr>`).join('')
  }</tbody></table></div>`:'<div class="empty"><b>No staff in this view</b></div>';
}
async function excel(){
  if(!dl){say('rpMsg','Downloads are not available in this view.');return}
  $('rpXlsx').disabled=true;$('rpXlsx').textContent='Preparing…';
  let XL;try{XL=await loadLib('vendor/xlsx-0.18.5.js','XLSX')}catch(e){say('rpMsg','The Excel maker could not load. Check your connection and try again.');$('rpXlsx').disabled=false;$('rpXlsx').textContent='Download Excel report';return}
  const R=report(),wb=XL.utils.book_new(),add=(name,rows)=>XL.utils.book_append_sheet(wb,XL.utils.json_to_sheet(rows.length?rows:[{Note:'Nothing for this month'}]),name);
  add('Summary',R.per.map(({s,c,p})=>({'Staff ID':s.code,Name:s.name,Branch:s.branch||'',Present:c.P,Late:c.LT,'Half day':c.H,Absent:c.A,Leave:c.L,'Weekly off':c.WO,Holiday:c.HL,'Not marked':c.none,'Late days':c.late,'Left early days':c.early,'Overtime hours':Math.round(c.ot/6)/10,'Hours worked':Math.round(c.worked/6)/10,'Net pay':p?.net??''})));
  add('Attendance register',R.per.map(({s})=>{const o={'Staff ID':s.code,Name:s.name};for(let d=1;d<=R.n;d++){const m=T.markOf(R.M+'-'+pad(d),s.id);o[d]=m?(m.s==='L'?(m.half?'½':'')+m.lt:m.s)+(m.in?' '+m.in+(m.out?'-'+m.out:''):''):''}return o}));
  add('Payroll',R.payRows.map(r=>({'Staff ID':r.code,Name:r.name,Branch:r.branch||'','Pay type':r.payType||'monthly','Base pay':r.gross,'Loss of pay':r.lopAmount,Allowances:r.allowances||0,'Overtime pay':r.otPay||0,Bonus:r.bonus,'Late fine':r.lateFine||0,'Early fine':r.earlyFine||0,PF:r.pf||0,ESI:r.esi||0,'Professional tax':r.pt||0,'Other deduction':r.otherDeduction,'Security deposit':r.sheet?.deposit||0,'Advance recovered':r.advanceRecovered,'Net pay':r.net,Status:r.final?'Final':'Draft'})));
  add('PF ESI PT',R.payRows.filter(r=>r.pf||r.esi||r.pt).map(r=>({'Staff ID':r.code,Name:r.name,'PF employee':r.pf||0,'PF employer':r.pfEr||0,'ESI employee':r.esi||0,'ESI employer':r.esiEr||0,'Professional tax':r.pt||0})));
  const lv=[];for(const r of (window.tdscLeave?.reqs.values()||[]))if(r.from<=R.M+'-31'&&r.to>=R.M+'-01')lv.push({Name:T.staff.get(r.employeeId)?.name||'Former staff',Type:r.type,From:r.from,To:r.to,Days:r.days,Status:r.status,Reason:r.reason||''});
  add('Leave',lv);
  add('Payments',[...X.payments.values()].filter(p=>p.date?.startsWith(R.M)).map(p=>({Date:p.date,Name:T.staff.get(p.staffId)?.name||'Former staff',For:p.kind==='advance'?'Advance':p.kind==='expense'?'Expense claim':'Salary '+(p.month||''),Amount:p.amount,'Paid by':p.mode,Note:p.note||''})));
  const out=XL.write(wb,{bookType:'xlsx',type:'array'});
  try{await dl.save({filename:`TDSC report ${R.M}${R.br?' '+R.br:''}.xlsx`,data:new Blob([out])});say('rpMsg','')}catch(e){if(e?.code!=='declined')say('rpMsg','Could not save the report ('+err(e)+').')}
  $('rpXlsx').disabled=false;$('rpXlsx').textContent='Download Excel report';
}
const rpShift=k=>{const d=parse(RP.month+'-01');d.setMonth(d.getMonth()+k);RP.month=ymd(d).slice(0,7);drawReports()};
$('rpPrev').addEventListener('click',()=>rpShift(-1));$('rpNext').addEventListener('click',()=>rpShift(1));
$('rpMonth').addEventListener('change',e=>{if(e.target.value){RP.month=e.target.value;drawReports()}});
$('rpBranch').addEventListener('change',drawReports);$('rpXlsx').addEventListener('click',excel);

/* ================= Settings ================= */
let stDirty=false,stBr=null;const STRS=['coName','coAddr','coGstin'];
const NUMS=['otMult','otMin','lateGrace','lateFree','lateFineDay','lateFineMin','earlyGrace','earlyFineDay','earlyFineMin','earlyFree','otWeekOff','otHoliday','halfLate','halfHours','fullHours','lwfEe','lwfEr','pfRate','pfEr','pfCap','esiRate','esiEr','esiLimit','ptAmt','ptMin','shDa','shHra','shEpf','shEsi','shAdm'],BOOLS=['otOn','fineOn','autoPresent','holidayPaidDaily'];
function fillSettings(){
  const R=X.rules;for(const k of STRS)$('st_'+k).value=R[k]||'';for(const k of NUMS)$('st_'+k).value=R[k];for(const k of BOOLS)$('st_'+k).checked=!!R[k];stBr=[...R.branches];drawBranches();
}
function drawBranches(){$('stBrs').innerHTML=stBr.length?stBr.map((b,i)=>`<span>${esc(b)}<button type="button" data-brdel="${i}" aria-label="Remove ${esc(b)}">×</button></span>`).join(''):'<p class="note">No branches yet.</p>'}
function drawSettings(){
  if(!stBr)fillSettings();window.tdscPunch?.drawSettings();
  const y=new Date().getFullYear()+(new Date().getMonth()===11?1:0);$('hoNat').textContent='Add national holidays for '+y;$('hoNat').dataset.y=y;
  if(!$('hoMonth').value)$('hoMonth').value=todayStr().slice(0,7);
  const hs=[...X.hol.values()].sort((a,b)=>a.id.localeCompare(b.id)),yr=String(new Date().getFullYear());
  $('hoList').innerHTML=hs.length?`<div class="list">${hs.map(h=>`<div class="emp"><div class="who"><b>${esc(parse(h.id).toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric'}))}</b><span>${esc(h.name)}</span></div><button class="btn" type="button" data-hodel="${esc(h.id)}">Remove</button></div>`).join('')}</div>`:'<p class="note">No holidays added yet.</p>';
}
async function saveSettings(){
  if(!db)return;const R={...X.rules};
  for(const k of STRS)R[k]=$('st_'+k).value.trim();for(const k of NUMS)R[k]=num($('st_'+k).value);for(const k of BOOLS)R[k]=$('st_'+k).checked;R.branches=[...stBr];
  try{await db.doc('settings/rules').set(R);X.rules=R;stDirty=false;window.tdscPunch?.drawSettings();$('stSaved').textContent='Saved.';say('stMsg','');window.tdscPay?.draw()}catch(e){say('stMsg','Could not save settings ('+err(e)+').')}
}
$('stForm').addEventListener('input',()=>{stDirty=true;$('stSaved').textContent=''});
$('stForm').addEventListener('submit',e=>{e.preventDefault();saveSettings()});
$('stBrAdd').addEventListener('click',()=>{const v=$('stBrNew').value.trim();if(v&&!stBr.includes(v)){stBr.push(v);stDirty=true;drawBranches();$('stSaved').textContent='Press Save settings to keep this.'}$('stBrNew').value=''});
$('stBrs').addEventListener('click',e=>{const b=e.target.closest('[data-brdel]');if(b){stBr.splice(+b.dataset.brdel,1);stDirty=true;drawBranches();$('stSaved').textContent='Press Save settings to keep this.'}});
$('hoAdd').addEventListener('click',async()=>{const d=$('hoDate').value;if(!d||!db)return;try{await db.doc('leaveHolidays/'+d).set({date:d,name:$('hoName').value.trim()||'Holiday'});$('hoDate').value='';$('hoName').value=''}catch(e){say('stMsg','Could not add the holiday ('+err(e)+').')}});
$('hoNat').addEventListener('click',async()=>{const y=$('hoNat').dataset.y;if(!db)return;
  try{for(const [md,n] of [['01-26','Republic Day'],['05-01','Labour Day'],['08-15','Independence Day'],['10-02','Gandhi Jayanti']]){const d=y+'-'+md;if(!X.hol.has(d))await db.doc('leaveHolidays/'+d).set({date:d,name:n})}say('stMsg','Added Republic Day, Labour Day, Independence Day and Gandhi Jayanti for '+y+'. Festivals change date each year, so add those yourself.')}catch(e){say('stMsg','Could not add holidays ('+err(e)+').')}});
$('hoMark').addEventListener('click',()=>{const M=$('hoMonth').value;if(!M)return;T.watchMonth(M);let n=0;
  for(const h of X.hol.values()){if(!h.id.startsWith(M))continue;const marks={};for(const s of T.staffList(false))if(!T.markOf(h.id,s.id)&&!(s.joinDate&&h.id<s.joinDate))marks[s.id]={s:'HL'};if(Object.keys(marks).length){T.writeMarks(h.id,marks);n+=Object.keys(marks).length}}
  say('stMsg',n?`Marked ${n} staff-day${n===1?'':'s'} as Holiday in ${mName(M)}.`:`Nothing to mark in ${mName(M)}: no holidays, or everyone is already marked. If you just opened this month, wait a moment and try again.`)});
$('hoList').addEventListener('click',async e=>{const b=e.target.closest('[data-hodel]');if(b&&db)try{await db.doc('leaveHolidays/'+b.dataset.hodel).delete()}catch(er){say('stMsg','Could not remove ('+err(er)+').')}});

/* ================= Staff documents and reviews ================= */
const PR={sid:null,tab:'docs',ask:null,busy:false,msg:''};
const KINDS=['ID proof (Aadhaar, PAN)','Address proof','Employment contract','Offer or appointment letter','Bank details','Certificate','Insurance or benefits','Tax document','Policy signed','Other'];
function drawProfile(){
  const inP=T.S.view==='person',el=inP?$('psProf'):$('sProf');if(!el)return;if(!PR.sid||(!inP&&T.S.view!=='staff')){el.innerHTML='';return}
  const s=T.staff.get(PR.sid);if(!s){PR.sid=null;el.innerHTML='';return}
  if(el.querySelector('form [data-dirty="1"]'))return; // don't wipe a form being filled
  const docs=[...X.docs.values()].filter(d=>d.staffId===s.id).sort((a,b)=>(b.uploadedOn||'').localeCompare(a.uploadedOn||''));
  const revs=[...X.reviews.values()].filter(r=>r.staffId===s.id).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  const avg=revs.length?Math.round(revs.reduce((a,r)=>a+num(r.rating),0)/revs.length*10)/10:null,today=todayStr();
  const ask=PR.ask?`<div class="dlg on"><span>${esc(PR.ask.text)}</span><button class="btn danger" type="button" data-prdo="1">Delete</button><button class="btn" type="button" data-prno="1">Keep</button></div>`:'';
  let body='';
  if(PR.tab==='docs'){
    body=`${assets?`<form id="prDocF" class="grid" autocomplete="off"><label>Document type<select id="prKind">${KINDS.map(k=>`<option>${esc(k)}</option>`).join('')}</select></label><label>Title<input id="prTitle" maxlength="80" placeholder="e.g. Aadhaar card"></label><label>Expires on (optional)<input type="date" id="prExp"></label><label>File (photo or PDF)<input type="file" id="prFile" accept="image/*,application/pdf" required></label><div style="align-self:end"><button class="btn pri" type="submit"${PR.busy?' disabled':''}>${PR.busy?'Uploading…':'Upload'}</button></div></form>`:'<p class="note">Uploading is not available.</p>'}
      ${docs.length?`<div class="list">${docs.map(d=>{const exp=d.expires&&d.expires<today;return `<div class="emp"><div class="who"><b>${esc(d.title||d.kind)}</b><span>${esc(d.kind)} · added ${esc(nice(d.uploadedOn))}${d.expires?` · ${exp?'<span class="warn">expired '+esc(nice(d.expires))+'</span>':'expires '+esc(nice(d.expires))}`:''}</span></div><div class="row"><a class="btn" href="/_blob/${esc(d.assetId)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;text-decoration:none">Open</a>${d.locked&&AUTH.role!=='admin'?'<span class="tag">Approved</span>':`<button class="btn danger" type="button" data-prdeldoc="${esc(d.id)}">Delete</button>`}</div></div>`}).join('')}</div>`:'<p class="note">No documents yet.</p>'}`;
  }else{
    body=`<form id="prRevF" class="box" autocomplete="off" style="margin-top:0"><h3>New review</h3><div class="grid">
      <label>Review date<input type="date" id="prDate" value="${today}"></label><label>Period<input id="prPeriod" maxlength="40" placeholder="e.g. April to September"></label>
      <label>Rating<select id="prRate"><option value="5">5, excellent</option><option value="4">4, good</option><option value="3" selected>3, meets expectations</option><option value="2">2, needs work</option><option value="1">1, poor</option></select></label>
      <label>Reviewer<input id="prBy" maxlength="60"></label>
      <label style="grid-column:1/-1">Strengths<textarea id="prGood" maxlength="600"></textarea></label>
      <label style="grid-column:1/-1">To improve<textarea id="prBad" maxlength="600"></textarea></label>
      <label style="grid-column:1/-1">Goals for next period, one per line<textarea id="prGoals" maxlength="800"></textarea></label></div>
      <button class="btn pri" type="submit">Save review</button></form>
      ${revs.length?revs.map(r=>`<div class="box" style="border-width:1.5px"><div class="bar" style="margin-bottom:6px"><h3 style="margin:0">${esc(nice(r.date))}${r.period?' · '+esc(r.period):''}</h3><div class="row"><span class="stars">${esc(r.rating)} / 5</span><button class="btn danger" type="button" data-prdelrev="${esc(r.id)}">Delete</button></div></div>
        ${r.by?`<p class="note" style="margin:0">Reviewed by ${esc(r.by)}</p>`:''}${r.good?`<p><b>Strengths.</b> ${esc(r.good)}</p>`:''}${r.bad?`<p><b>To improve.</b> ${esc(r.bad)}</p>`:''}
        ${(r.goals||[]).length?`<b>Goals</b>${r.goals.map((g,i)=>`<label class="goal${g.done?' done':''}"><input type="checkbox" data-goal="${esc(r.id)}" data-i="${i}"${g.done?' checked':''}><span>${esc(g.text)}</span></label>`).join('')}`:''}</div>`).join(''):'<p class="note">No reviews yet.</p>'}`;
  }
  el.innerHTML=`<div class="prof"><div class="hd"><div><b>${inP?'Documents and reviews':esc(s.name)}</b>${inP?'':' · '+esc(s.code)}${avg!=null?` · average rating ${avg} / 5`:''}</div>${inP?'':'<button class="btn" type="button" data-prclose="1">Close</button>'}</div><div class="bd">
    <div class="sub"><button class="btn" type="button" data-prtab="docs" aria-pressed="${PR.tab==='docs'}">Documents (${docs.length})</button><button class="btn" type="button" data-prtab="rev" aria-pressed="${PR.tab==='rev'}">Performance reviews (${revs.length})</button></div>
    ${PR.msg?`<p class="warn">${esc(PR.msg)}</p>`:''}${ask}${body}</div></div>`;
}
async function uploadDoc(){
  const f=$('prFile').files?.[0];if(!f||!assets||!db)return;
  PR.busy=true;PR.msg='';const kind=$('prKind').value,title=$('prTitle').value.trim(),exp=$('prExp').value;drawProfileForce();
  try{const a=await assets.upload(f);await db.collection('staffDocs').add({staffId:PR.sid,kind,title:title||f.name,expires:exp||'',assetId:a.id,fileName:f.name,size:a.sizeBytes||f.size,uploadedOn:todayStr()})}
  catch(e){PR.msg=e?.code==='unsupported_type'?String(e.message||'This kind of file cannot be uploaded.'):'Could not upload ('+err(e)+').'}
  PR.busy=false;drawProfileForce();
}
function drawProfileForce(){for(const f of document.querySelectorAll('.profhost [data-dirty="1"]'))f.dataset.dirty='';drawProfile()}
async function saveReview(){
  if(!db)return;
  const goals=$('prGoals').value.split('\n').map(t=>t.trim()).filter(Boolean).map(text=>({text,done:false}));
  const rec={staffId:PR.sid,date:$('prDate').value||todayStr(),period:$('prPeriod').value.trim(),rating:+$('prRate').value,by:$('prBy').value.trim(),good:$('prGood').value.trim(),bad:$('prBad').value.trim(),goals};
  try{await db.collection('reviews').add(rec);PR.msg=''}catch(e){PR.msg='Could not save the review ('+err(e)+').'}
  drawProfileForce();
}
for(const ev of ['input','change'])document.addEventListener(ev,e=>{if(e.target.closest('.profhost form'))e.target.dataset.dirty='1'});
document.addEventListener('submit',e=>{if(!e.target.closest('.profhost'))return;e.preventDefault();if(e.target.id==='prDocF')uploadDoc();else if(e.target.id==='prRevF')saveReview()});
document.addEventListener('change',async e=>{if(!e.target.closest('.profhost'))return;const g=e.target.dataset.goal;if(!g||!db)return;const r=X.reviews.get(g);if(!r)return;const goals=(r.goals||[]).map((x,i)=>i===+e.target.dataset.i?{...x,done:e.target.checked}:x);try{await db.doc('reviews/'+g).update({goals})}catch(er){PR.msg='Could not save ('+err(er)+').';drawProfileForce()}});
document.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b||!T)return;
  if(b.dataset.prof){PR.sid=b.dataset.prof;PR.tab='docs';PR.ask=null;PR.msg='';drawProfileForce();$('sProf').scrollIntoView({block:'start'});return}
  if(!b.closest('.profhost'))return;
  if(b.dataset.prclose){PR.sid=null;drawProfileForce()}
  else if(b.dataset.prtab){PR.tab=b.dataset.prtab;PR.ask=null;drawProfileForce()}
  else if(b.dataset.prdeldoc){const d=X.docs.get(b.dataset.prdeldoc);PR.ask={kind:'doc',id:d.id,text:`Delete "${d.title||d.kind}"? The file is removed for good.`};drawProfileForce()}
  else if(b.dataset.prdelrev){PR.ask={kind:'rev',id:b.dataset.prdelrev,text:'Delete this review?'};drawProfileForce()}
  else if(b.dataset.prno){PR.ask=null;drawProfileForce()}
  else if(b.dataset.prdo){const a=PR.ask;PR.ask=null;
    try{if(a.kind==='doc'){const d=X.docs.get(a.id);await db.doc('staffDocs/'+a.id).delete();if(d?.assetId&&assets)assets.delete(d.assetId).catch(()=>{})}else await db.doc('reviews/'+a.id).delete()}
    catch(er){PR.msg='Could not delete ('+err(er)+').'}drawProfileForce()}
});

/* ================= Home and staff page ================= */
const ICON={news:'<path d="M4 10v4h3l8 5V5l-8 5z"/><path d="M18.5 9a4 4 0 010 6"/>',visit:'<path d="M12 21s7-6.5 7-11.5a7 7 0 10-14 0C5 14.5 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',req:'<path d="M9 4h6l1 2h3v15H5V6h3z"/><path d="M9 12l2 2 4-4"/>',kiosk:'<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 17h4"/>',cal:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',sal:'<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',pay:'<path d="M4 7h16v10H4z"/><path d="M4 11h16"/>',rep:'<path d="M5 20V10M12 20V4M19 20v-7"/>',shift:'<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',staff:'<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14c2 .8 3 3 3 6"/>',home:'<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',att:'<path d="M9 11l2 2 4-4"/><rect x="4" y="4" width="16" height="16" rx="3"/>',set:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'};
const svg=k=>`<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
const AVC=['#00a86b','#d6457b','#3b82f6','#8b6cf0','#e07b22','#0f8a8a'];
const avatar=s=>{let h=0;for(const ch of String(s.name||'?'))h=(h*31+ch.charCodeAt(0))>>>0;const ini=String(s.name||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase();if(s.photo)return `<img class="av" src="/_blob/${esc(s.photo)}" alt="">`;return `<span class="av" style="background:${AVC[h%AVC.length]}" aria-hidden="true">${esc(ini)}</span>`};
const HM={filter:''};
const Pn={sid:null,tab:'att',month:todayStr().slice(0,7),list:false,ask:false};
function todayState(sid){const m=T.markOf(todayStr(),sid);
  if(m?.out)return['out','Out '+m.out];if(m?.in)return[m.s==='LT'?'lt':'in',(m.s==='LT'?'Late, in ':'In ')+m.in];
  if(m?.s==='L')return['off','On leave'];if(m?.s==='WO')return['off','Week off'];if(m?.s==='HL')return['off','Holiday'];
  if(m?.s==='P'||m?.s==='LT'||m?.s==='H')return['in',{P:'Present',LT:'Late',H:'Half day'}[m.s]];if(m?.s==='A')return['no','Absent'];return['no','Not in yet']}
function lastPunch(sid){const ds=Object.keys(T.att).filter(d=>d<todayStr()).sort().reverse();for(const d of ds){const m=T.att[d]?.[sid];if(m?.out||m?.in)return `Last punch ${nice(d).replace(/ \d{4}$/,'')} ${m.out||m.in}`}return ''}
function drawHome(){
  const br=brSel('hBranch');$('hBranch').hidden=false;
  const list=staffIn(br),today=todayStr();
  let cin=0,cout=0,cno=0;for(const s of list){const k=todayState(s.id)[0];if(k==='out')cout++;else if(k==='in'||k==='lt')cin++;else if(k==='no')cno++}
  $('hCounts').innerHTML=[['in','i','In',cin],['out','o','Out',cout],['none','n','Not punched in',cno]].map(([f,c,t,v])=>`<button type="button" class="${c}" data-hf="${f}" aria-pressed="${HM.filter===f}"><span>${t}</span><b>${v}</b></button>`).join('');
  $('hTotal').textContent=`Total staff · ${list.length}`;
  const reqs=[...(window.tdscLeave?.reqs.values()||[])].filter(r=>r.status==='pending'&&(!br||T.staff.get(r.employeeId)?.branch===br)).sort((a,b)=>a.from.localeCompare(b.from));
  $('hActs').innerHTML=[['leave','req','Requests',reqs.length],['checkin','kiosk','Check-in'],['punches','att','Punch log'],['calendar','cal','Calendar'],['salary','sal','Salary'],['payments','pay','Payments'],['reports','rep','Reports'],['shifts','shift','Shifts'],['staff','staff','Staff list'],['news','news','Announcements'],['expenses','pay','Expenses'],['visits','visit','Client visits'],['users','staff','Permissions']]
    .map(([v,i,t,n])=>`<button type="button" data-goto="${v}">${svg(i)}${esc(t)}${n?`<i>${n}</i>`:''}</button>`).join('');
  $('hReq').innerHTML=reqs.length?`<div class="hm-req"><h3>New requests</h3>${reqs.slice(0,5).map(r=>{const s=T.staff.get(r.employeeId)||{name:'Former staff'};
    const dt=r.half?nice(r.from)+', half day':r.from===r.to?nice(r.from):nice(r.from).replace(/ \d{4}$/,'')+' to '+nice(r.to);
    return `<div class="rq">${avatar(s)}<div class="who"><b>${esc(s.name)}</b><span>${esc(r.type)} leave · ${esc(dt)}${r.reason?' · '+esc(r.reason):''}</span></div><div class="row"><button class="btn em" type="button" data-happ="${esc(r.id)}">Approve</button><button class="btn danger sq" type="button" data-hrej="${esc(r.id)}" aria-label="Reject">×</button></div></div>`}).join('')}
    ${reqs.length>5?`<p><button class="btn" type="button" data-goto="leave">See all ${reqs.length} requests</button></p>`:''}</div>`:'';
  const q=$('hSearch').value.trim().toLowerCase(),f=$('hSort').value||HM.filter;
  const rows=list.filter(s=>(!q||[s.name,s.code,s.role,s.department].join(' ').toLowerCase().includes(q))).filter(s=>{const k=todayState(s.id)[0];return !f||(f==='in'&&(k==='in'||k==='lt'))||(f==='out'&&k==='out')||(f==='none'&&k==='no')});
  if(!T.staffList(true).length){$('hList').innerHTML='<div class="empty"><b>Start by adding your staff</b><p class="note">Use the Add staff button.</p></div>';return}
  $('hList').innerHTML=rows.length?rows.map(s=>{const [k,t]=todayState(s.id),lp=k==='no'||k==='off'?lastPunch(s.id):'';
    return `<button type="button" class="srow" data-person="${esc(s.id)}">${avatar(s)}<span><b>${esc(s.name)}</b><span>${esc(s.code)}${s.role?' · '+esc(s.role):''}${lp?' · '+esc(lp):''}</span></span><em class="${k}">${esc(t)}</em></button>`}).join(''):'<p class="note">No one matches.</p>';
}
function openPerson(sid){Pn.sid=sid;Pn.tab='att';Pn.ask=false;T.S.sel='';say('psMsg','');T.go('person')}
function monthStats(s,M){
  const n=MONTHS(M),today=todayStr(),c={P:0,A:0,H:0,PL:0,LWP:0,WO:0,HL:0,late:0,ot:0};
  for(let d=1;d<=n;d++){const ds=M+'-'+pad(d);if(ds>today)break;const m=T.markOf(ds,s.id);if(!m)continue;
    if(m.s==='P'||m.s==='LT')c.P++;else if(m.s==='A')c.A++;else if(m.s==='H')c.H++;else if(m.s==='WO')c.WO++;else if(m.s==='HL')c.HL++;
    else if(m.s==='L'){const f=m.half?.5:1;if(m.lt==='LWP')c.LWP+=f;else c.PL+=f}
    const w=X.dayWork(s.id,ds,m);if(w.lateDay)c.late++;c.ot+=w.ot}
  return c;
}
function unmarkedDays(s,M){const n=MONTHS(M),out=[];for(let d=1;d<=n;d++){const ds=M+'-'+pad(d);if(ds>todayStr())break;if(s.joinDate&&ds<s.joinDate)continue;if(!T.markOf(ds,s.id))out.push(ds)}return out}
function drawPerson(){
  const s=T.staff.get(Pn.sid);if(!s){if(T.staffList(true).length||Pn.sid)T.go('home');return}
  const M=Pn.month;T.watchMonth(M);watchRoster(M);
  $('psAv').outerHTML=avatar(s).replace('class="av"','class="av" id="psAv"');
  $('psName').textContent=s.name;$('psSub').textContent=[s.code,s.role,s.branch].filter(Boolean).join(' · ');
  for(const b of document.querySelectorAll('[data-pstab]'))b.setAttribute('aria-selected',b.dataset.pstab===Pn.tab);
  $('psMonth').value=M;$('view-person').querySelector('.ps-for').hidden=Pn.tab==='notes'||Pn.tab==='det';
  if(X.auth.role==='staff'&&s.viewAtt===false&&Pn.tab==='att'){$('psBody').innerHTML='<p class="note">Your admin has turned off viewing past attendance. Your payslips are in the Salary tab.</p>';return}
  const body=$('psBody');
  if(Pn.tab==='det'){X.drawDetails(s,body);return}
  if(Pn.tab==='att'){
    const c=monthStats(s,M),um=unmarkedDays(s,M),n=MONTHS(M),today=todayStr();
    const tiles=[['Present',c.P,'--cP'],['Absent',c.A,'--cA'],['Half day',c.H,'--H'],['Paid leave',c.PL,'--cLt'],['Week off',c.WO,'--cWO'],['Late',c.late,'--LT'],['Holiday',c.HL,'--cHL'],['Unpaid leave',c.LWP,'--cA']].filter((t,i)=>i<6||t[1]);
    let cal='';
    if(Pn.list){
      cal=`<div class="list plist">${[...Array(n)].map((_,i)=>{const ds=M+'-'+pad(i+1);if(ds>today)return'';const m=T.markOf(ds,s.id),w=m?X.dayWork(s.id,ds,m):null;
        const st=m?(m.s==='L'?(m.half?'Half-day ':'')+m.lt+' leave':({P:'Present',A:'Absent',H:'Half day',LT:'Late',WO:'Week off',HL:'Holiday'}[m.s])):'Not marked';
        return `<div class="emp"><div class="who"><b>${esc(parse(ds).toLocaleDateString('en-IN',{weekday:'short',day:'numeric'}))}</b></div><div><b>${esc(st)}</b>${m?.in?` · in ${esc(m.in)}`:''}${m?.out?` · out ${esc(m.out)}`:''}${w?.lateDay?' <span class="chip warn">Late</span>':''}${w?.ot?` <span class="chip ok">Overtime ${esc(dur(w.ot))}</span>`:''}${m?.inAt?.photo||m?.outAt?.photo?`<div class="fpics">${X.punchPics(s,m)}</div>`:''}</div></div>`}).reverse().join('')}</div>`;
    }else{
      const first=parse(M+'-01').getDay();
      cal=`<div class="pcal">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>`<div class="dow">${d}</div>`).join('')}${'<div></div>'.repeat(first)}${[...Array(n)].map((_,i)=>{const ds=M+'-'+pad(i+1),m=T.markOf(ds,s.id),fut=ds>today,w=m?X.dayWork(s.id,ds,m):null;
        const tag=!m?'':w?.lateDay?'LATE':m.s==='L'?(m.half?'½':'')+m.lt:m.s==='H'?'HALF':m.s==='HL'?'HOLIDAY':m.s==='A'?'ABSENT':m.s==='WO'?'OFF':w?.ot?'OT':'';
        return `<button type="button" class="day${fut?' fut':''}${X.hol.has(ds)?' hol':''}${ds===today?' today':''}${ds===T.S.sel?' sel':''}" data-day="${ds}"${m?` data-s="${esc(m.s)}"`:''} aria-label="${esc(nice(ds))}: ${m?esc(m.s):'not marked'}">${pad(i+1)}${tag?`<i>${esc(tag)}</i>`:''}</button>`}).join('')}</div>`;
    }
    const sel=T.S.sel&&T.S.sel.startsWith(M)&&!Pn.list?T.S.sel:'';
    body.innerHTML=`<div class="ps-acts"><button class="btn em" type="button" id="psAll"${um.length?'':' disabled'}>Mark all present${um.length?` (${um.length})`:''}</button><button class="btn" type="button" id="psList">${Pn.list?'Calendar view':'List view'}</button><button class="btn" type="button" data-goto="checkin">Check-in screen</button>${X.canFace()&&s.active!==false?`<button class="btn" type="button" data-face="${esc(s.id)}">${s.hasFace?'Face':'Register face'}</button><button class="btn" type="button" data-facelink="${esc(s.id)}">Send face link</button>`:''}</div>
      ${Pn.ask?`<div class="dlg on"><span>Mark ${um.length} unmarked day${um.length===1?'':'s'} up to today as present? Sundays become week off and holidays become Holiday.</span><button class="btn pri" type="button" id="psAllYes">Yes, mark them</button><button class="btn" type="button" id="psAllNo">Not now</button></div>`:''}
      <div class="tiles5">${tiles.map(([t,v,col])=>`<div style="--c:var(${col})"><span>${esc(t)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      ${cal}
      <div id="psDay" style="margin-top:14px">${sel?`<p style="margin:0 0 8px"><b>${esc(parse(sel).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'}))}</b></p>${T.statusButtons(sel,s)}`:Pn.list?'':'<p class="note">Tap a day to mark or change it.</p>'}</div>
      ${c.ot?`<p class="note">Overtime this month: <b>${esc(dur(c.ot))}</b>.</p>`:''}
      <div class="dlbar"><button class="btn" type="button" id="psPdf">Download report (PDF)</button><p style="margin:8px 0 0;text-align:center"><button class="btn" type="button" id="psXlsx" style="width:auto;min-height:40px;font-size:15px;border-width:1.5px">Excel instead</button></p></div>`;
  }else if(Pn.tab==='sal'){
    const pay=window.tdscPay;if(!pay){body.innerHTML='<p class="note">Loading…</p>';return}
    const fin=pay.P.payroll.get(pay.key(s.id,M)),r=fin?{...fin,final:true}:pay.calc(s,M);
    if(X.auth.role==='staff'&&!fin){body.innerHTML=`<p class="note">Your payslip for ${esc(mName(M))} is not ready yet. It appears here once the month's salary is finalised.</p>`;return}
    const paid=[...X.payments.values()].filter(p=>p.staffId===s.id).sort((a,b)=>b.date.localeCompare(a.date));
    body.innerHTML=`<div class="ps-acts">${fin?'':`<button class="btn" type="button" id="psExtra">Add bonus, advance or deduction</button>`}<button class="btn pri" type="button" id="psSlip">Download payslip</button><button class="btn" type="button" data-goto="salary">Open Salary tab</button><button class="btn" type="button" id="psPay">Record payment</button></div>
      ${r.noSalary?'<p class="warn">No pay is set for this person yet. Press Edit to add it.</p>':''}
      ${pay.slipBody(r)}
      <h3>Payments</h3>${paid.length?paid.slice(0,20).map(p=>`<div class="note-it"><b>${esc(rs(p.amount))}</b> ${p.kind==='advance'?'advance':p.kind==='expense'?'expense claim':'salary'+(p.month?' for '+esc(mName(p.month)):'')}<span>${esc(nice(p.date))} · ${esc(p.mode)}${p.note?' · '+esc(p.note):''}</span></div>`).join(''):'<p class="note">No payments recorded yet.</p>'}`;
  }else{
    const notes=[...X.notes.values()].filter(x=>x.staffId===s.id).sort((a,b)=>(b.at||'').localeCompare(a.at||''));
    if(!$('psNoteF')||!$('psNoteT').value){
      body.innerHTML=`<form id="psNoteF" class="box" autocomplete="off"><h3>Notes</h3><textarea id="psNoteT" maxlength="1000" placeholder="e.g. Asked for a salary advance next month" aria-label="New note"></textarea><div class="row" style="margin-top:10px"><button class="btn pri" type="submit">Save note</button></div>
        <div id="psNotes" style="margin-top:12px"></div></form><div id="psProf" class="profhost"></div>`;
    }
    $('psNotes').innerHTML=notes.length?notes.map(x=>`<div class="note-it">${esc(x.text)}<span>${esc(nice(x.at.slice(0,10)))} <button class="btn" type="button" data-ndel="${esc(x.id)}" style="min-height:32px;padding:0 10px;margin-inline-start:8px">Delete</button></span></div>`).join(''):'<p class="note">No notes yet.</p>';
    if(PR.sid!==s.id){PR.sid=s.id;PR.tab='docs';PR.ask=null;PR.msg=''}
    drawProfile();
  }
}
async function personXlsx(){
  const s=T.staff.get(Pn.sid);if(!s)return;if(!dl){say('psMsg','Downloads are not available in this view.');return}
  let XL;try{XL=await loadLib('vendor/xlsx-0.18.5.js','XLSX')}catch(e){say('psMsg','The Excel maker could not load. Check your connection and try again.');return}
  const M=Pn.month,n=MONTHS(M),rows=[];
  for(let d=1;d<=n;d++){const ds=M+'-'+pad(d),m=T.markOf(ds,s.id),w=m?X.dayWork(s.id,ds,m):null;
    rows.push({Date:ds,Day:parse(ds).toLocaleDateString('en-IN',{weekday:'short'}),Status:m?(m.s==='L'?(m.half?'Half-day ':'')+m.lt:m.s):'',In:m?.in||'',Out:m?.out||'',Shift:X.shiftOf(s.id,ds).name,'Worked (h)':w?.worked!=null?Math.round(w.worked/6)/10:'','Late (min)':w?.late||'','Overtime (min)':w?.ot||'',Holiday:X.hol.get(ds)?.name||''})}
  const c=monthStats(s,M),wb=XL.utils.book_new();
  XL.utils.book_append_sheet(wb,XL.utils.json_to_sheet([{Name:s.name,'Staff ID':s.code,Month:mName(M),Present:c.P,Absent:c.A,'Half day':c.H,'Paid leave':c.PL,'Unpaid leave':c.LWP,'Week off':c.WO,Holiday:c.HL,'Late days':c.late,'Overtime (h)':Math.round(c.ot/6)/10}]),'Summary');
  XL.utils.book_append_sheet(wb,XL.utils.json_to_sheet(rows),'Attendance');
  const pay=window.tdscPay;if(pay){const r=pay.P.payroll.get(pay.key(s.id,M))||pay.calc(s,M);XL.utils.book_append_sheet(wb,XL.utils.json_to_sheet([{'Base pay':r.gross,'Loss of pay':r.lopAmount,Allowances:r.allowances||0,Overtime:r.otPay||0,Bonus:r.bonus,Fines:num(r.lateFine)+num(r.earlyFine),PF:r.pf||0,ESI:r.esi||0,'Professional tax':r.pt||0,'Security deposit':r.sheet?.deposit||0,'Advance recovered':r.advanceRecovered,'Net pay':r.net}]),'Salary')}
  try{await dl.save({filename:`${s.name} ${M} attendance.xlsx`,data:new Blob([XL.write(wb,{bookType:'xlsx',type:'array'})])});say('psMsg','')}catch(e){if(e?.code!=='declined')say('psMsg','Could not save the report ('+err(e)+').')}
}
$('view-home').addEventListener('click',async e=>{const b=e.target.closest('button');if(!b||!T)return;
  if(b.dataset.person)openPerson(b.dataset.person);
  else if(b.dataset.hf){HM.filter=HM.filter===b.dataset.hf?'':b.dataset.hf;$('hSort').value=HM.filter;drawHome()}
  else if(b.dataset.happ){b.disabled=true;await window.tdscLeave?.approve(b.dataset.happ,'');drawHome()}
  else if(b.dataset.hrej){b.disabled=true;await window.tdscLeave?.decide(b.dataset.hrej,'rejected','');drawHome()}
});
$('hSearch').addEventListener('input',drawHome);$('hSort').addEventListener('change',e=>{HM.filter=e.target.value;drawHome()});$('hBranch').addEventListener('change',drawHome);
document.addEventListener('click',e=>{const b=e.target.closest('[data-goto]');if(b&&T){const v=b.dataset.goto;if(v==='salary'&&T.S.view==='person'&&window.tdscPay)window.tdscPay.P.month=Pn.month;T.go(v);scrollTo(0,0)}});
$('bnav').addEventListener('click',e=>{const b=e.target.closest('button[data-view]');if(b&&T){T.go(b.dataset.view);scrollTo(0,0)}});
$('view-person').addEventListener('click',async e=>{const b=e.target.closest('button');if(!b||!T)return;const s=T.staff.get(Pn.sid);
  if(b.dataset.pstab){Pn.tab=b.dataset.pstab;Pn.ask=false;drawPerson()}
  else if(b.id==='psEdit'){T.go('staff');T.openForm(Pn.sid)}
  else if(b.id==='psList'){Pn.list=!Pn.list;drawPerson()}
  else if(b.id==='psAll'){Pn.ask=true;drawPerson()}
  else if(b.id==='psAllNo'){Pn.ask=false;drawPerson()}
  else if(b.id==='psAllYes'){Pn.ask=false;for(const d of unmarkedDays(s,Pn.month))T.writeMarks(d,{[s.id]:{s:X.hol.has(d)?'HL':X.isWeekOff(s.id,d)?'WO':'P'}});drawPerson()}
  else if(b.id==='psXlsx')personXlsx();
  else if(b.id==='psPdf'){b.disabled=true;b.textContent='Preparing…';try{await X.attendancePdf([s],Pn.month,`${s.name} ${Pn.month} attendance report.pdf`);say('psMsg','')}catch(er){if(er?.code!=='declined')say('psMsg',er?.code?'Could not save the report ('+er.code+').':'The PDF maker could not load. Check your connection and try again.')}b.disabled=false;b.textContent='Download report (PDF)'}
  else if(b.id==='psExtra'){const P=window.tdscPay;P.P.month=Pn.month;T.go('salary');P.openEdit(Pn.sid);$('pEdit').scrollIntoView({block:'start'})}
  else if(b.id==='psPay'){T.go('payments');$('pyEmp').value=Pn.sid;$('pyKind').value='salary';$('pyMonth').value=Pn.month;drawPayments();$('pyAmt').focus()}
  else if(b.id==='psSlip'){const P=window.tdscPay;if(!dl){say('psMsg','Downloads are not available in this view.');return}const fin=P.P.payroll.get(P.key(s.id,Pn.month)),r=fin?{...fin,final:true}:P.calc(s,Pn.month);
    try{await dl.save({filename:`Payslip ${s.code||s.name} ${Pn.month}.html`,data:P.slipFile([r],'Payslip '+s.name+' '+mName(Pn.month))})}catch(er){if(er?.code!=='declined')say('psMsg','Could not save ('+err(er)+').')}}
  else if(b.dataset.ndel&&db){try{await db.doc('staffNotes/'+b.dataset.ndel).delete()}catch(er){say('psMsg','Could not delete ('+err(er)+').')}}
});
$('view-person').addEventListener('submit',async e=>{if(e.target.id!=='psNoteF')return;e.preventDefault();const t=$('psNoteT').value.trim();if(!t||!db)return;
  try{await db.collection('staffNotes').add({staffId:Pn.sid,text:t,at:new Date().toISOString()});$('psNoteT').value='';drawPerson()}catch(er){say('psMsg','Could not save the note ('+err(er)+').')}});
const psShift=k=>{const d=parse(Pn.month+'-01');d.setMonth(d.getMonth()+k);Pn.month=ymd(d).slice(0,7);T.S.sel='';Pn.ask=false;drawPerson()};
$('psPrev').addEventListener('click',()=>psShift(-1));$('psNext').addEventListener('click',()=>psShift(1));
$('psMonth').addEventListener('change',e=>{if(e.target.value){Pn.month=e.target.value;T.S.sel='';drawPerson()}});

/* ================= Attendance report PDF ================= */
const JSPDF='vendor/jspdf-2.5.1.js',JSPDFAT='vendor/jspdf-autotable-3.8.2.js';
let logoURL=null;
async function logoData(){if(logoURL!==null)return logoURL;try{const b=await (await fetch('logo.png')).blob();logoURL=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.onerror=()=>r('');f.readAsDataURL(b)})}catch(e){logoURL=''}window.tdscLogo=logoURL;return logoURL}
logoData();
async function pdfLib(){await loadLib(JSPDF,'jspdf');await loadLib(JSPDFAT,null);return window.jspdf.jsPDF}
const hhmm=m=>m?pad(Math.floor(m/60))+':'+pad(Math.round(m%60)):'-';
const hm2=m=>pad(Math.floor(m/60))+'h '+pad(Math.round(m%60))+'m';
function attRows(s,M){
  const n=MONTHS(M),today=todayStr(),last=M===today.slice(0,7)?+today.slice(8):n,days=[];
  for(let d=1;d<=last;d++){const ds=M+'-'+pad(d);if(ds>today)break;const m=T.markOf(ds,s.id),w=X.dayWork(s.id,ds,m),sun=X.isWeekOff(s.id,ds),hl=X.hol.has(ds);
    let st='-';if(m){st={P:'P',LT:'P',A:'A',H:'HD',WO:'WO',HL:'PH'}[m.s]||'';if(m.s==='L')st=m.lt==='LWP'?(m.half?'HD/UPL':'UPL'):(m.half?'HD/PL':'PL')}
    days.push({ds,d,day:sun?'WO':hl?'PH':parse(ds).toLocaleDateString('en-IN',{weekday:'short'}),st,m,w,sun,hl})}
  return days;
}
function addAttPage(doc,s,M,co,logo){
  const W=doc.internal.pageSize.getWidth(),days=attRows(s,M);
  const c={pay:0,P:0,A:0,H:0,WO:0,PL:0,UPL:0,PH:0,late:0,worked:0,lateM:0,early:0,ot:0,sched:0};
  for(const x of days){const m=x.m,s2=m?.s;
    if(s2==='P'||s2==='LT'){c.P++;c.pay++}else if(s2==='A')c.A++;else if(s2==='H'){c.H++;c.pay+=.5}else if(s2==='WO'){c.WO++;c.pay++}else if(s2==='HL'){c.PH++;c.pay++}
    else if(s2==='L'){const f=m.half?.5:1;if(m.lt==='LWP')c.UPL+=f;else{c.PL+=f;c.pay+=f}if(m.half)c.pay+=.5}
    if(x.w.lateDay)c.late++;c.worked+=x.w.worked||0;c.lateM+=x.w.late||0;c.early+=x.w.early||0;c.ot+=x.w.ot||0;
    if(!x.sun&&!x.hl&&s2!=='WO'&&s2!=='HL')c.sched+=x.w.len}
  if(logo)try{doc.addImage(logo,'PNG',10,7,24,22.6)}catch(e){}
  doc.setTextColor(30);doc.setFont('helvetica','normal');doc.setFontSize(14);doc.text(co.name,W/2,15,{align:'center'});
  doc.setFontSize(15);doc.text('ATTENDANCE REPORT FOR THE MONTH of '+mName(M),W/2,24,{align:'center'});
  doc.setFontSize(8);let y=10;const rx=W-62;
  doc.setFont('helvetica','bold');doc.text('Report Date: ',rx,y);doc.setFont('helvetica','normal');doc.text(todayStr().split('-').reverse().join('-'),rx+19,y);
  if(co.addr){y+=4;doc.setFont('helvetica','bold');doc.text('Address:',rx,y);doc.setFont('helvetica','normal');for(const l of doc.splitTextToSize(co.addr,58)){y+=3.8;doc.text(l,rx,y)}}
  if(co.gstin){y+=4;doc.setFont('helvetica','bold');doc.text('Gstin: ',rx,y);doc.setFont('helvetica','normal');doc.text(co.gstin,rx+10,y)}
  doc.setDrawColor(220);doc.line(10,32,W-10,32);
  const head={fillColor:[196,198,202],textColor:20,fontStyle:'bold',halign:'center',valign:'middle'},base={theme:'grid',styles:{fontSize:8,lineColor:[220,220,220],lineWidth:.2,textColor:40,cellPadding:1.6},headStyles:head,margin:{left:10,right:10}};
  doc.setFontSize(12);doc.text('Employee Details',12,39);
  const sh=X.shiftOf(s.id,todayStr());
  doc.autoTable({...base,startY:41,head:[['Name','Phone Number','Branch','Department','Employee Id','Designation','Schedule','Scheduled Working Hours']],
    body:[[s.name,s.phone||'-',s.branch||'-',s.department||'-',s.code||'-',s.role||'-',`${sh.name} (${sh.start} to ${sh.end})`,hm2(c.sched)]]});
  y=doc.lastAutoTable.finalY+7;doc.setFontSize(12);doc.text('Attendance summary',12,y);
  doc.autoTable({...base,startY:y+2,head:[['Payable Days','Present','Absent','Half Days','Late Days','Week Off','Paid Leaves','Unpaid Leaves','Public Holiday']],
    body:[[c.pay.toFixed(1),c.P,c.A,c.H,c.late,c.WO,c.PL,c.UPL,c.PH]]});
  const mon=parse(M+'-01').toLocaleDateString('en-IN',{month:'short'});
  const row=(label,f)=>[label,...days.map(f)];
  const body=[row('Day',x=>x.day),row('Status',x=>x.st),row('Punch Timings\nIn / Out',x=>x.m?.in?`${x.m.in}\n${x.m.out||'-'}`:'-\n-'),
    row('Hrs Worked\nTotal: '+hm2(c.worked),x=>x.w.worked!=null?hhmm(x.w.worked):'-'),row('Late Hrs\nTotal: '+hm2(c.lateM),x=>x.w.late?hhmm(x.w.late):'-'),
    row('Early Hrs\nTotal: '+hm2(c.early),x=>x.w.early?hhmm(x.w.early):'-'),row('Overtime Hrs\nTotal: '+hm2(c.ot),x=>x.w.ot?hhmm(x.w.ot):'-')];
  doc.autoTable({...base,startY:doc.lastAutoTable.finalY+6,head:[['Date',...days.map(x=>mon+'\n'+pad(x.d))]],body,
    styles:{...base.styles,fontSize:days.length>25?5.6:6.5,cellPadding:1,halign:'center',valign:'middle'},headStyles:{...head,fontSize:6.5},
    columnStyles:{0:{halign:'left',fontStyle:'bold',cellWidth:24}},
    didParseCell:d=>{if(d.section==='body'&&d.row.index===1&&d.column.index>0){const v=d.cell.raw;const col={P:[0,168,107],A:[229,72,77],HD:[242,169,59],WO:[150,155,160],PH:[214,69,123]}[v]||(String(v).includes('PL')?[59,130,246]:null);if(col){d.cell.styles.textColor=col;d.cell.styles.fontStyle='bold'}}}});
  doc.autoTable({...base,startY:doc.lastAutoTable.finalY+2,body:[['Note: Present: P, Absent: A, Paid leave: PL, Unpaid leave: UPL, Half Day: HD, Week off: WO, Public holiday: PH, Half-day paid leave: HD/PL. Late days are shown as P with late hours.']],styles:{...base.styles,fontSize:7}});
  doc.setFontSize(7);doc.setTextColor(140);doc.text('Made with the HR app of '+co.name,10,doc.internal.pageSize.getHeight()-6);
}
X.attendancePdf=async(list,M,filename)=>{
  const jsPDF=await pdfLib(),logo=await logoData(),R=X.rules,co={name:tdscCompany(),addr:R.coAddr||'',gstin:R.coGstin||''};
  const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4'});
  list.forEach((s,i)=>{if(i)doc.addPage();addAttPage(doc,s,M,co,logo)});
  if(!dl)throw {code:'unavailable'};
  return dl.save({filename,data:doc.output('blob')});
};

$('rpPdf').addEventListener('click',async()=>{const b=$('rpPdf');b.disabled=true;b.textContent='Preparing…';
  try{const br=$('rpBranch').value,list=staffIn(br);if(!list.length)throw {code:'empty'};await X.attendancePdf(list,RP.month,`TDSC attendance reports ${RP.month}${br?' '+br:''}.pdf`);say('rpMsg','')}
  catch(e){if(e?.code!=='declined')say('rpMsg',e?.code==='empty'?'No staff to report on.':e?.code?'Could not save the reports ('+e.code+').':'The PDF maker could not load. Check your connection and try again.')}
  b.disabled=false;b.textContent='Staff attendance reports (PDF)'});
/* ================= Roles and sign-in ================= */
const AUTH={role:null,sid:null,known:false};
const ALLOWED={manager:['home','today','calendar','leave','checkin','punches','person','login','news','visits','empdata'],branch:['home','today','calendar','leave','checkin','punches','person','login','news','visits','empdata'],marker:['home','today','calendar','checkin','punches','person','login','news','empdata'],assistant:['home','today','calendar','checkin','punches','person','login','news','empdata'],accountant:['reports','salary','payments','expenses','login','empdata'],staff:['me','person','login','empdata']};
const digits=p=>String(p||'').replace(/\D/g,'').slice(-10);
/* The server decides who is signed in and what they may see. This only picks the screens. */
window.tdscHost.ready.then(me=>{AUTH.role=me.role;AUTH.sid=me.id==='@admin'?null:me.id;AUTH.name=me.name;AUTH.known=true;redraw()});
const can=v=>AUTH.role==='admin'||(ALLOWED[AUTH.role]||[]).includes(v);
X.auth=AUTH;X.can=can;X.canFace=()=>['admin','manager','branch','assistant'].includes(AUTH.role);
let roleCssFor='';
function applyRole(){
  document.body.classList.remove('role-admin','role-manager','role-branch','role-assistant','role-marker','role-accountant','role-staff','role-none');
  document.body.classList.add('role-'+(AUTH.role||'none'));
  if(roleCssFor!==AUTH.role){roleCssFor=AUTH.role;let st=$('roleCss');if(!st){st=document.createElement('style');st.id='roleCss';document.head.appendChild(st)}
    const all=['home','today','calendar','staff','leave','salary','checkin','punches','shifts','payments','reports','settings','expenses','visits','news','users','empdata','me'];
    st.textContent=all.filter(v=>!can(v)||(v==='me'&&AUTH.role!=='staff')).map(v=>`#nav [data-view=${v}],#bnav [data-view=${v}],[data-goto=${v}]`).join(',')+(AUTH.role&&AUTH.role!=='admin'?'{display:none!important}':'{}')}
  let w=$('whoBar');if(!w){w=document.createElement('div');w.id='whoBar';w.className='who-bar';document.querySelector('header .wrap').appendChild(w)}
  w.innerHTML=AUTH.role?`<span>${esc(AUTH.name)}${AUTH.name==='Admin'?'':' · '+esc(X.ROLES[AUTH.role])}</span><button class="btn" type="button" id="lgOut">Sign out</button>`:'';
}
function gate(v){
  if(!AUTH.known)return false;
  applyRole();
  if(!AUTH.role){if(v!=='login'){T.go('login');return false}return true}
  if(v==='login'||!can(v)||(v==='me'&&AUTH.role!=='staff')){T.go({staff:'me',accountant:'reports'}[AUTH.role]||'home');return false}
  if(AUTH.role==='staff'&&v==='person'&&Pn.sid!==AUTH.sid){Pn.sid=AUTH.sid}
  return true;
}
X.gate=gate;
$('lgForm').addEventListener('submit',async e=>{e.preventDefault();
  const b=e.target.querySelector('[type=submit]');b.disabled=true;$('lgErr').textContent='';
  try{await window.tdscHost.api('POST','/api/login',{mobile:$('lgPhone').value,pin:$('lgPin').value.trim()});location.replace('/')}
  catch(er){b.disabled=false;$('lgErr').textContent=er.code==='locked'?'Too many wrong tries. Wait 15 minutes, then try again.':er.code==='wrong_login'?'That mobile number and PIN do not match. Ask your admin to check them.':'Could not sign in. Check your connection and try again.'}
});
document.addEventListener('click',async e=>{const b=e.target.closest('#lgOut');if(!b)return;b.disabled=true;
  try{await window.tdscHost.api('POST','/api/logout',{});location.replace('/')}catch(er){b.disabled=false}});

/* staff's own screen */
function drawMe(){
  const s=T.staff.get(AUTH.sid);if(!s)return;
  const date=openShiftDate(s.id),m=T.markOf(date,s.id),sh=X.shiftOf(s.id,date),w=X.dayWork(s.id,date,m);
  $('meBody').innerHTML=`<div class="me-card"><div><b class="mebig">Hello, ${esc(s.name.split(' ')[0])}</b><div>${esc(new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'}))} · Shift ${esc(sh.name)}, ${esc(sh.start)} to ${esc(sh.end)}</div></div>
    <div>${m?.in?`Punched in at <b>${esc(m.in)}</b>${w.lateDay?` <span class="chip warn">Late ${esc(dur(w.late))}</span>`:''}`:'You have not punched in yet.'}${m?.out?`<br>Punched out at <b>${esc(m.out)}</b>, worked ${esc(dur(w.worked))}`:''}</div>
    ${m?.inAt?`<div>${esc(X.proof(m.inAt))}</div>`:''}
    ${s.hasFace||!X.modesOf(s).face?'':'<div class="warn">Your face is not registered yet. Ask your office to register it, or to send you the link, before you punch in.</div>'}
    ${!m?.in?`<button class="btn em kbig" type="button" data-mepunch="in">Punch in</button>`:''}${m?.in&&!m.out?`<button class="btn pri kbig" type="button" data-mepunch="out">Punch out</button>`:''}
    <button class="btn" type="button" data-person="${esc(s.id)}">My attendance and payslips ›</button></div>`;
  if(!$('mlFrom').value){$('mlFrom').value=todayStr();$('mlTo').value=todayStr()}
  const rq=[...(window.tdscLeave?.reqs.values()||[])].filter(r=>r.employeeId===s.id).sort((a,b)=>b.from.localeCompare(a.from));
  $('meReqs').innerHTML=rq.length?`<div class="list">${rq.slice(0,20).map(r=>`<div class="emp"><div class="who"><b>${esc(r.type)} · ${esc(nice(r.from))}${r.to!==r.from?' to '+esc(nice(r.to)):''}${r.half?', half day':''}</b><span>${esc(r.reason||'')}${r.note?' · Note: '+esc(r.note):''}</span></div><span class="tag" data-st="${esc(r.status)}">${esc({pending:'Waiting',approved:'Approved',rejected:'Rejected',cancelled:'Cancelled'}[r.status]||r.status)}</span></div>`).join('')}</div>`:'<p class="note">No leave requests yet.</p>';
}
$('view-me').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.person){Pn.sid=AUTH.sid;Pn.tab='att';T.go('person')}
  else if(b.dataset.mepunch){const s=T.staff.get(AUTH.sid);if(s)window.tdscPunch.punch(s)}
});
$('meLv').addEventListener('submit',async e=>{e.preventDefault();const s=T.staff.get(AUTH.sid);if(!s||!db)return;
  const half=$('mlHalf').checked,from=$('mlFrom').value,to=half?from:($('mlTo').value||from);if(!from||to<from){say('meMsg','Check the dates.');return}
  let days=0;for(let d=from;d<=to;d=addDays(d,1)){if(!X.isWeekOff(s.id,d)&&!X.hol.has(d))days++;if(days>370)break}
  try{await db.collection('leaveRequests').add({employeeId:s.id,type:$('mlType').value,from,to,half,reason:$('mlReason').value.trim(),days:half?.5:days,status:'pending',appliedOn:todayStr(),via:'app'});say('meMsg','Leave request sent. It is waiting for approval.');$('mlReason').value=''}
  catch(er){say('meMsg','Could not send the request ('+err(er)+').')}});

/* admin: send login details */
const APPURL=location.origin;
document.addEventListener('click',async e=>{const b=e.target.closest('[data-share]');if(!b||!T)return;
  const s=T.staff.get(b.dataset.share);if(!s)return;const box=$('sProf');
  const ph=digits(s.phone),pin=window.tdscHost.newPins.get(s.id),txt=`Hello ${s.name}, here is your ${tdscCompany()} attendance app.\nOpen: ${APPURL}\nSign in with mobile number ${ph||'(not set)'} and ${pin?'PIN '+pin:'the 6-digit PIN your admin gives you'}.\nPunch in when you arrive and punch out when you leave. You can also ask for leave and see your payslips there.`;
  box.innerHTML=`<div class="prof"><div class="hd"><div><b>Send login to ${esc(s.name)}</b></div><button class="btn" type="button" data-shareclose="1">Close</button></div><div class="bd">
    ${!ph||!s.hasPin?'<p class="warn">Add a mobile number and PIN in this person\'s staff record first.</p>':''}
    <textarea id="shTxt" readonly aria-label="Message">${esc(txt)}</textarea>
    <div class="row" style="margin-top:10px"><button class="btn pri" type="button" id="shCopy">Copy message</button>${ph?`<a class="btn em" style="display:inline-flex;align-items:center;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/91${esc(ph)}?text=${esc(encodeURIComponent(txt))}">Send on WhatsApp</a>`:''}</div>
    <p class="note">${pin?'':'Saved PINs are never shown again. To put one in this message, set a new PIN in the staff record first. '}They can open the link in any phone browser and add it to the home screen. The browser asks for camera and location the first time they punch in.</p></div></div>`;
  box.scrollIntoView({block:'start'});
});
document.addEventListener('click',async e=>{const b=e.target.closest('#shCopy,[data-shareclose]');if(!b)return;
  if(b.id==='shCopy'){try{await navigator.clipboard.writeText($('shTxt').value);b.textContent='Copied'}catch(er){$('shTxt').select();b.textContent='Select and copy'}}else $('sProf').innerHTML=''});

/* What the screens in hr-more.js share with these. */
X.ui={say,opts,brSel,staffIn,avatar,digits,pdfLib,logoData,monthStats,attRows,hm2,openPerson,watchRoster,redraw,report,Pn,RP};

/* ================= routing ================= */
addEventListener('tdsc:render',e=>{
  start();if(!T)return;const v=e.detail?.view;
  if(!gate(v))return;
  if(v==='login')$('lgWait').textContent='';
  if(v==='punches')window.tdscPunch?.drawLog();
  if(v==='me')drawMe();
  watchRoster(todayStr().slice(0,7));
  if(v==='home'){T.watchMonth(todayStr().slice(0,7));T.watchMonth(addDays(todayStr(),-28).slice(0,7));drawHome()}
  else if(v==='person')drawPerson();
  else if(v==='checkin'){T.watchMonth(todayStr().slice(0,7));T.watchMonth(addDays(todayStr(),-1).slice(0,7));drawKiosk()}
  else if(v==='shifts'){drawShifts();drawRoster()}
  else if(v==='payments')drawPayments();
  else if(v==='reports')drawReports();
  else if(v==='settings')drawSettings();
  else if(v==='staff')drawProfile();
  else if(v==='salary'){watchRoster(window.tdscPay?.P.month||todayStr().slice(0,7))}
  if(v!=='checkin'&&document.body.classList.contains('kiosk'))document.body.classList.remove('kiosk');
});
}
