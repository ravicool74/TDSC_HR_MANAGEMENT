// On phones, tables turn into cards, and each cell shows its column name.
new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document,{childList:true,subtree:true})

{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1)};
const todayStr=()=>ymd(new Date());
const money=n=>'₹'+Number(n||0).toLocaleString('en-IN');
const ST=[['P','Present'],['A','Absent'],['H','Half day'],['LT','Late'],['L','Leave'],['WO','Weekly off'],['HL','Holiday']];
const dur=m=>{m=Math.round(m||0);const h=Math.floor(m/60),r=m%60;return h?h+'h'+(r?' '+r+'m':''):r+'m'};
const XX=()=>window.tdscX;
const STN=Object.fromEntries(ST);
const LEAVE=['CL','SL','PL','LWP'];
const PAIDLEAVE=new Set(['CL','SL','PL']);

const S={view:'home',date:todayStr(),month:todayStr().slice(0,7),emp:'',sel:'',edit:null};
let db=null,staff=new Map(),att={},subs={},staffLoaded=false,online=false;
const chains={};

function banner(t){const b=$('banner');b.textContent=t||'';b.style.display=t?'block':'none'}

/* ---------- data ---------- */
// People with office-only access (extra admins, the accountant) have no attendance or salary.
function staffList(all){return [...staff.values()].filter(s=>!s.officeUser&&(all||s.active!==false)).sort((a,b)=>String(a.code).localeCompare(String(b.code),undefined,{numeric:true}))}
function markOf(date,id){const m=att[date]?.[id];return m&&m.s?m:null}

function watchMonth(month){
  if(!db||subs[month])return;
  let timer=setTimeout(()=>banner('Attendance for '+month+' cannot be reached yet. What you see may be out of date.'),10000);
  subs[month]=db.collection('attendance').where('month','==',month).onSnapshot(snap=>{
    for(const d of snap.docs){const x=d.data();att[d.id]={...(x.marks||{})}}
    for(const ch of snap.docChanges())if(ch.type==='removed')delete att[ch.doc.id];
    if(!snap.metadata.fromCache){clearTimeout(timer);banner('')}
    render();
  },e=>{clearTimeout(timer);delete subs[month];banner('Attendance could not load ('+e.code+').')});
}
function writeMarks(date,marks){
  // local first
  att[date]={...(att[date]||{}),...marks};
  render();
  if(!db)return;
  const ref=db.doc('attendance/'+date);
  chains[date]=(chains[date]||Promise.resolve()).then(async()=>{
    try{await ref.update({marks})}
    catch(e){
      if(e?.code==='invalid_argument'){
        const snap=await ref.get();
        if(snap.exists){await ref.update({marks})}
        else await ref.set({date,month:date.slice(0,7),marks:{...att[date]}});
      }else throw e;
    }
  }).catch(e=>banner('Could not save attendance for '+date+' ('+(e?.code||'error')+'). Please try again.'));
}
function setMark(date,id,s,extra={}){
  const cur=markOf(date,id);
  let m;
  if(cur&&cur.s===s&&s!=='L')m=null; // tap again to clear
  else{m={...(cur||{}),s};if(s==='L'){m.lt=extra.lt||cur?.lt||'CL';m.half=!!(extra.half??cur?.half)}}
  writeMarks(date,{[id]:m});
}

async function saveStaff(rec,id){
  if(!db){banner('Saving is not available in this view.');return}
  try{
    if(id)await db.doc('staff/'+id).set(rec);
    else{const r=await db.collection('staff').add({...rec,createdAt:new Date().toISOString()});if(rec.pin)window.tdscHost.newPins.set(r.id,rec.pin)}
    return true;
  }catch(e){banner({mobile_taken:'Someone else already signs in with that mobile number.',mobile_needed:'Add a 10-digit mobile number so this person can sign in.'}[e?.code]||'Could not save staff ('+(e?.code||'error')+').');return false}
}

/* ---------- render: today ---------- */
function counts(date,list){
  const c={P:0,A:0,H:0,LT:0,L:0,WO:0,HL:0,none:0};
  for(const s of list){const m=markOf(date,s.id);m?c[m.s]=(c[m.s]||0)+1:c.none++}
  return c;
}
function statusButtons(date,s){
  const m=markOf(date,s.id);
  const btns=ST.map(([k,n])=>`<button class="st" data-s="${k}" data-id="${esc(s.id)}" aria-pressed="${m?.s===k}" title="${n}" aria-label="${n}">${k}</button>`).join('');
  const lv=`<span class="lv${m?.s==='L'?' on':''}"><select data-lt="${esc(s.id)}" aria-label="Leave type">${LEAVE.map(l=>`<option${m?.lt===l?' selected':''}>${l}</option>`).join('')}</select><label><input type="checkbox" data-half="${esc(s.id)}"${m?.half?' checked':''}> Half</label></span>`;
  const X=XX(),w=m&&X?X.dayWork(s.id,date,m):null;
  const chips=w?[w.lateDay?['warn','Late'+(w.late?' '+dur(w.late):'')]:null,w.earlyDay?['warn','Left '+dur(w.early)+' early']:null,w.ot?['ok','Overtime '+dur(w.ot)]:null,w.worked!=null?['','Worked '+dur(w.worked)]:null].filter(Boolean):[];
  const ph=[['In',m?.inAt],['Out',m?.outAt]].filter(([,p])=>p).map(([k,p])=>`<span class="chip ok">${k}: ${esc(XX().proof(p))}</span>`).join('');
  const tm=`<div class="pt"><label>In <input type="time" data-tin="${esc(s.id)}" value="${esc(m?.in||'')}" aria-label="Punch in time"></label><label>Out <input type="time" data-tout="${esc(s.id)}" value="${esc(m?.out||'')}" aria-label="Punch out time"></label>${chips.map(([c,t])=>`<span class="chip ${c}">${esc(t)}</span>`).join('')}${ph}${XX()?.punchPics?.(s,m)||''}</div>`;
  return `<div class="sts">${btns}${lv}</div>${tm}`;
}
function renderToday(){
  const d=S.date,X=XX(),brs=X?.rules.branches||[],bsel=$('dBranch');
  const bh='<option value="">All branches</option>'+brs.map(b=>`<option>${esc(b)}</option>`).join('');
  if(bsel.dataset.h!==bh){const v=bsel.value;bsel.innerHTML=bh;bsel.dataset.h=bh;bsel.value=brs.includes(v)?v:''}
  bsel.hidden=!brs.length;
  const list=staffList(false).filter(s=>!bsel.value||s.branch===bsel.value);
  $('dDate').value=d;
  const hn=X?.hol.get(d)?.name;
  $('dHol').textContent=hn?`${hn} is a holiday. "Mark unmarked" will mark everyone as Holiday.`:'';
  const q=$('dSearch').value.trim().toLowerCase();
  const c=counts(d,list);
  const wd=parse(d).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'});
  $('dSum').innerHTML=`<div class="pk"><b>${c.none}</b><span>Not marked · ${esc(wd)}</span></div>`+
    [['P','Present'],['A','Absent'],['H','Half day'],['LT','Late'],['L','On leave'],['WO','Weekly off'],['HL','Holiday']].map(([k,n])=>`<div><b>${c[k]}</b><span>${n}</span></div>`).join('');
  if(!staffLoaded){$('dList').innerHTML='<p class="note">Loading staff…</p>';return}
  if(!list.length){$('dList').innerHTML=`<div class="empty"><b>No staff yet</b><p class="note">Add your team in the Staff tab, then mark attendance here each day.</p><button class="btn pri" data-go="staff-add">Add staff</button></div>`;return}
  const shown=list.filter(s=>!q||[s.name,s.code,s.role,s.department].join(' ').toLowerCase().includes(q));
  const noPic=X?.auth.role!=='accountant'?list.filter(s=>s.hasFace&&!s.facePhoto&&X?.modesOf(s).face).length:0;
  const picNote=noPic?`<p class="note">${noPic} registered ${noPic===1?'face has':'faces have'} no photo yet. The photo is added by itself at the next punch${X.canFace()?', or press Take photo to add it now':''}.</p>`:'';
  $('dList').innerHTML=`${picNote}<div class="list">${shown.map(s=>`<div class="emp"><div class="who withface">${X?.faceTile?.(s)||''}<div><b>${esc(s.name)}</b><span>${esc(s.code)}${s.role?' · '+esc(s.role):''}${X?' · '+esc(X.shiftOf(s.id,d).name):''}</span></div></div><div>${statusButtons(d,s)}</div></div>`).join('')||'<p class="note">No one matches that search.</p>'}</div>`;
}

/* ---------- render: staff ---------- */
function renderStaff(){
  const every=staffList(true),gone=every.filter(s=>s.deletedOn),showDel=$('sShowDel').checked&&gone.length>0;
  const all=showDel?gone:every.filter(s=>!s.deletedOn),showOff=showDel||$('sShowOff').checked,admin=XX()?.auth.role==='admin';
  $('sShowDelL').hidden=!gone.length;
  const q=$('sSearch').value.trim().toLowerCase();
  const act=all.filter(s=>s.active!==false);
  $('sCount').textContent=showDel?`${gone.length} deleted staff`:`${act.length} working staff`+(all.length>act.length?` · ${all.length-act.length} inactive`:'');
  const roles=new Set(),depts=new Set();all.forEach(s=>{s.role&&roles.add(s.role);s.department&&depts.add(s.department)});
  $('roles').innerHTML=[...roles].map(r=>`<option value="${esc(r)}">`).join('');
  $('depts').innerHTML=[...depts].map(r=>`<option value="${esc(r)}">`).join('');
  if(!staffLoaded){$('sList').innerHTML='<p class="note">Loading staff…</p>';return}
  if(!all.length){$('sList').innerHTML=$('form').classList.contains('on')?'':`<div class="empty"><b>Start your staff directory</b><p class="note">Add each person with their role, joining date, phone and monthly salary.</p><button class="btn pri" data-go="staff-add">Add the first person</button></div>`;return}
  const rows=all.filter(s=>(showOff||s.active!==false)&&(!q||[s.name,s.code,s.role,s.department,s.phone].join(' ').toLowerCase().includes(q)));
  const total=act.reduce((a,s)=>a+((s.payType||'monthly')==='monthly'?Number(s.monthlySalary||0):0),0);
  const payTxt=s=>{const t=s.payType||'monthly';if(t==='sheet')return s.sheet?.basic!=null?money(s.sheet.basic)+' basic':'';if(t==='monthly')return s.monthlySalary!==''&&s.monthlySalary!=null?money(s.monthlySalary)+' a month':'';return s.payRate!=null&&s.payRate!==''?money(s.payRate)+' '+({daily:'a day',hourly:'an hour',weekly:'a week'}[t]):''};
  $('sList').innerHTML=`<div class="scroll"><table class="stack"><thead><tr><th>ID</th><th>Name</th><th>Designation</th><th>Department</th><th>Branch</th><th>Phone</th><th>Joined</th><th style="text-align:end">Pay</th><th></th></tr></thead><tbody>${
    rows.map(s=>`<tr class="${s.active===false?'off':''}"><td>${esc(s.code)}</td><td><b>${esc(s.name)}</b>${s.active===false?` <span class="tag">${s.deletedOn?'Deleted':'Inactive'}</span>`:''}<br><small class="note">${esc(XX().ROLES[s.access||'staff'])} · ${s.hasPin&&s.phone?'login ready':'<span class="warn">no login: add mobile and PIN</span>'} · ${s.hasFace?'face registered':'<span class="warn">face not registered</span>'}</small></td><td>${esc(s.role)}</td><td>${esc(s.department)}</td><td>${esc(s.branch)}</td><td>${esc(s.phone)}</td><td>${s.joinDate?esc(parse(s.joinDate).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})):''}</td><td class="num">${esc(payTxt(s))}</td><td><div class="row">${s.deletedOn?`<button class="btn" data-cal="${esc(s.id)}">Calendar</button>${admin?`<button class="btn" data-srestore="${esc(s.id)}">Restore</button>`:''}`:`<button class="btn" data-edit="${esc(s.id)}">Edit</button><button class="btn" data-cal="${esc(s.id)}">Calendar</button><button class="btn" data-prof="${esc(s.id)}">Documents and reviews</button><button class="btn" data-face="${esc(s.id)}">${s.hasFace?'Face':'Register face'}</button><button class="btn" data-facelink="${esc(s.id)}">Send face link</button><button class="btn" data-share="${esc(s.id)}">Send login</button>${admin?`<button class="btn danger" data-sdel="${esc(s.id)}">Delete</button>`:''}`}</div></td></tr>`).join('')
  }</tbody></table></div><p class="note">Monthly salaries for working staff: <b>${esc(money(total))}</b>${act.some(s=>(s.payType||'monthly')!=='monthly')?' (everyone else is worked out in the Salary tab)':''}</p>`;
}
function nextCode(){
  let max=0;for(const s of staff.values()){const m=/^TDSC-(\d+)$/i.exec(s.code||'');if(m)max=Math.max(max,+m[1])}
  return 'TDSC-'+String(max+1).padStart(3,'0');
}
function openForm(id){
  const s=id?staff.get(id):null;S.edit=id||'new';
  $('fTitle').textContent=s?'Edit '+s.name:'Add staff';
  $('fName').value=s?.name||'';$('fCode').value=s?.code||nextCode();$('fRole').value=s?.role||'';$('fDept').value=s?.department||'';
  $('fPhone').value=s?.phone||'';$('fJoin').value=s?s.joinDate||'':todayStr();$('fSal').value=s?.monthlySalary??'';$('fActive').checked=s?s.active!==false:true;
  const X=XX(),br=X?.rules.branches||[],sh=X?[...X.shifts.values()]:[];
  $('fBranch').innerHTML='<option value="">None</option>'+[...new Set([...br,s?.branch].filter(Boolean))].map(b=>`<option${b===s?.branch?' selected':''}>${esc(b)}</option>`).join('');
  $('fShift').innerHTML='<option value="">Default shift</option>'+sh.map(x=>`<option value="${esc(x.id)}"${x.id===s?.shiftId?' selected':''}>${esc(x.name)} (${esc(x.start)} to ${esc(x.end)})</option>`).join('');
  $('fPayType').value=s?s.payType||'monthly':'sheet';for(const [k,id] of SHF)$(id).value=s?.sheet?.[k]??'';$('fRate').value=s?.payRate??'';$('fPin').value='';$('fPin').placeholder=s?.hasPin?'Set. Fill in only to change it':'';
  $('fPf').checked=s?!!s.pf:true;$('fEsi').checked=s?!!s.esi:true;$('fPt').checked=!!s?.pt;$('fAccess').value=s?.access||'staff';
  for(const [k,id] of BDF)$(id).value=s?.breakup?.[k]??'';payTypeUI();
  for(const [k] of INFO)$('i_'+k).value=s?.info?.[k]??'';$('fInfoBox').open=false;
  $('fDel').hidden=!s;$('fDelAsk').classList.remove('on');
  $('form').classList.add('on');renderStaff();$('fName').focus();
}
const BDF=[['basic','bBasic'],['da','bDa'],['hra','bHra'],['conv','bConv'],['spec','bSpec'],['other','bOther']];
const INFO=window.tdscSheet.INFO;
$('fInfo').innerHTML=INFO.map(([k,l])=>`<label>${esc(l)}<input id="i_${k}" maxlength="200"${k==='dob'||k==='leaveDate'?' type="date"':''}></label>`).join('');
const SHF=[['basic','fBasic'],['special','fSpecial'],['conv','fConv']];
function payTypeUI(){const t=$('fPayType').value;for(const [,id] of SHF)$(id).parentElement.hidden=t!=='sheet';$('fPtL').hidden=t==='sheet';$('fBd').hidden=t!=='monthly';$('fSalL').hidden=t!=='monthly';$('fRateL').hidden=t==='monthly'||t==='sheet';$('fRateT').textContent={daily:'Pay per day (₹)',hourly:'Pay per hour (₹)',weekly:'Pay per week (₹)'}[t]||''}
function closeForm(){S.edit=null;$('form').classList.remove('on');$('form').reset();renderStaff()}

/* ---------- render: calendar ---------- */
function monthDays(month){const [y,m]=month.split('-').map(Number);return new Date(y,m,0).getDate()}
function tally(id,month){
  const n=monthDays(month),t={P:0,A:0,H:0,LT:0,L:0,WO:0,HL:0,paidL:0,lwp:0,sunOpen:0,none:0,paid:0},today=todayStr();
  const s=staff.get(id),join=s?.joinDate||'';
  for(let d=1;d<=n;d++){
    const ds=month+'-'+pad(d);if(ds>today||(join&&ds<join))continue;
    const m=markOf(ds,id),sun=XX().isWeekOff(id,ds);
    if(!m){sun?t.sunOpen++:t.none++;continue}
    t[m.s]++;
    if(m.s==='L'){const f=m.half?0.5:1;if(PAIDLEAVE.has(m.lt))t.paidL+=f;else t.lwp+=f}
  }
  // half-day leave: other half is worked
  let halfLeaveWork=0;for(let d=1;d<=n;d++){const m=markOf(month+'-'+pad(d),id);if(m?.s==='L'&&m.half&&(month+'-'+pad(d))<=today)halfLeaveWork+=0.5}
  t.paid=t.P+t.LT+t.H*0.5+t.paidL+halfLeaveWork+t.WO+t.HL+t.sunOpen+t.none; // unmarked days count as paid, same as payroll
  return t;
}
function renderCal(){
  const list=staffList(true);
  if(!staffLoaded){$('cBody').innerHTML='<p class="note">Loading staff…</p>';return}
  if(!list.length){$('cEmp').innerHTML='';$('cBody').innerHTML=`<div class="empty"><b>No staff yet</b><p class="note">Add staff first to see their monthly attendance.</p><button class="btn pri" data-go="staff-add">Add staff</button></div>`;return}
  if(!staff.has(S.emp))S.emp=staffList(false)[0]?.id||list[0].id;
  $('cEmp').innerHTML=list.map(s=>`<option value="${esc(s.id)}"${s.id===S.emp?' selected':''}>${esc(s.name)} · ${esc(s.code)}</option>`).join('');
  $('cMonth').value=S.month;
  const s=staff.get(S.emp),month=S.month,n=monthDays(month),first=parse(month+'-01').getDay(),today=todayStr();
  const lead=(first+6)%7; // Monday first
  let cells=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<div class="dow">${d}</div>`).join('')+'<div></div>'.repeat(lead);
  for(let d=1;d<=n;d++){
    const ds=month+'-'+pad(d),m=markOf(ds,S.emp),sun=XX().isWeekOff(S.emp,ds);
    const lab=m?(m.s==='L'?(m.half?'½ ':'')+m.lt:m.s):'';
    cells+=`<button class="day${sun?' sun':''}${XX()?.hol.has(ds)?' hol':''}${ds===today?' today':''}${ds===S.sel?' sel':''}${ds>today?' fut':''}" data-day="${ds}"${m?` data-s="${m.s}"`:''} aria-label="${esc(parse(ds).toDateString())}: ${m?esc(STN[m.s]+(m.s==='L'?' '+m.lt:'')):'not marked'}">${d}${lab?`<i>${esc(lab)}</i>`:''}</button>`;
  }
  const t=tally(S.emp,month),sal=s.payType==='sheet'?0:Number(s.monthlySalary||0);
  const mname=parse(month+'-01').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  const est=sal?Math.round(sal/n*t.paid):0;
  const sel=S.sel&&S.sel.startsWith(month)?S.sel:'';
  $('cBody').innerHTML=`<div class="cal-wrap"><div><div class="cal">${cells}</div>
    <div id="cEdit" style="margin-top:14px">${sel?`<p style="margin:0 0 8px"><b>${esc(parse(sel).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'}))}</b></p>${statusButtons(sel,s)}`:'<p class="note">Tap a day to mark or change it.</p>'}</div></div>
    <div class="panel"><div class="hd"><b>${esc(s.name)}</b>${esc(s.code)}${s.role?' · '+esc(s.role):''} · ${esc(mname)}</div>
      <div class="big"><b>${t.paid}</b> paid days so far${sal?` · about ${esc(money(est))} earned`:''}</div>
      <div class="bd"><div class="tot">${[['Present',t.P],['Late',t.LT],['Half day',t.H],['Absent',t.A],['Paid leave',t.paidL],['Unpaid leave',t.lwp],['Weekly off',t.WO+t.sunOpen],['Holiday',t.HL],['Not marked',t.none]].map(([k,v])=>`<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
      <p class="note" style="margin:0">Estimate only, for monthly salary staff, using the rules at the foot of this page. Monthly salary ${esc(money(sal))}, divided by ${n} days in the month.</p></div></div></div>`;
}

/* ---------- routing ---------- */
const VIEWS=['today','calendar','staff'];
function render(){
  for(const v of document.querySelectorAll('main>section[id^=view-]'))v.hidden=v.id!=='view-'+S.view;
  for(const b of document.querySelectorAll('#nav button,#bnav button'))b.setAttribute('aria-current',b.dataset.view===(S.view==='person'?'home':S.view)?'page':'false');
  const act=staffList(false).length;
  $('sub').textContent=!staffLoaded?'Loading your records…':act?`${act} working staff · ${parse(todayStr()).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}`:'Set up your team to start';
  if(S.view==='today'){watchMonth(S.date.slice(0,7));renderToday()}
  else if(S.view==='calendar'){watchMonth(S.month);renderCal()}
  else if(S.view==='staff')renderStaff();
  window.dispatchEvent(new CustomEvent('tdsc:render',{detail:{view:S.view}}));
}
function go(v){S.view=v;if(location.hash!=='#'+v)history.replaceState(null,'','#'+v);render()}
function fromHash(){const h=location.hash.slice(1);const el=document.getElementById('view-'+h);if(el)S.view=h}

/* ---------- events ---------- */
$('nav').addEventListener('click',e=>{const b=e.target.closest('button[data-view]');if(b)go(b.dataset.view)});
addEventListener('hashchange',()=>{fromHash();render()});
const shiftDay=n=>{const d=parse(S.date);d.setDate(d.getDate()+n);S.date=ymd(d);render()};
$('dPrev').onclick=()=>shiftDay(-1);$('dNext').onclick=()=>shiftDay(1);$('dToday').onclick=()=>{S.date=todayStr();render()};
$('dDate').onchange=e=>{if(e.target.value){S.date=e.target.value;render()}};
$('dSearch').oninput=renderToday;
$('dAllP').onclick=()=>{const marks={},hl=XX()?.hol.has(S.date),br=$('dBranch').value;for(const s of staffList(false))if((!br||s.branch===br)&&!markOf(S.date,s.id))marks[s.id]={s:hl?'HL':XX().isWeekOff(s.id,S.date)?'WO':'P'};if(Object.keys(marks).length)writeMarks(S.date,marks)};
$('dBranch').onchange=renderToday;$('fPayType').onchange=payTypeUI;
const shiftMonth=n=>{const d=parse(S.month+'-01');d.setMonth(d.getMonth()+n);S.month=ymd(d).slice(0,7);S.sel='';render()};
$('cPrev').onclick=()=>shiftMonth(-1);$('cNext').onclick=()=>shiftMonth(1);
$('cMonth').onchange=e=>{if(e.target.value){S.month=e.target.value;S.sel='';render()}};
$('cEmp').onchange=e=>{S.emp=e.target.value;render()};
document.addEventListener('click',e=>{
  const st=e.target.closest('.st');
  if(st){const date=(S.view==='calendar'||S.view==='person')?S.sel:S.date;if(date)setMark(date,st.dataset.id,st.dataset.s);return}
  const day=e.target.closest('[data-day]');if(day){S.sel=day.dataset.day;if(S.view==='person')render();else renderCal();return}
  const ed=e.target.closest('[data-edit]');if(ed){openForm(ed.dataset.edit);return}
  const cal=e.target.closest('[data-cal]');if(cal){S.emp=cal.dataset.cal;go('calendar');return}
  const g=e.target.closest('[data-go]');if(g){go('staff');openForm(null)}
});
document.addEventListener('change',e=>{
  const date=(S.view==='calendar'||S.view==='person')?S.sel:S.date;if(!date)return;
  if(e.target.dataset.lt){const id=e.target.dataset.lt;writeMarks(date,{[id]:{...markOf(date,id),s:'L',lt:e.target.value}})}
  if(e.target.dataset.half){const id=e.target.dataset.half;writeMarks(date,{[id]:{...markOf(date,id),s:'L',half:e.target.checked}})}
  if('tin' in e.target.dataset||'tout' in e.target.dataset){
    const id=e.target.dataset.tin||e.target.dataset.tout,k='tin' in e.target.dataset?'in':'out',cur=markOf(date,id)||{s:'P'};
    const m={...cur,[k]:e.target.value||null};
    const X=XX();if(X&&(k==='in'||X.hasAuto(id)))m.s=X.autoStatus(id,date,m);
    writeMarks(date,{[id]:m});
  }
});
$('sSearch').oninput=renderStaff;$('sShowOff').onchange=$('sShowDel').onchange=renderStaff;
let delId='';
$('sList').addEventListener('click',e=>{
  const del=e.target.closest('[data-sdel]'),back=e.target.closest('[data-srestore]');
  if(del){const s=staff.get(delId=del.dataset.sdel);$('sDelT').textContent=`Delete ${s.name} (${s.code})? Their login and face are removed. Past attendance, salary and payments stay in the records.`;$('sDelAsk').classList.add('on');$('sDelAsk').scrollIntoView({block:'center'});$('sDelNo').focus({preventScroll:true})}
  else if(back){const {id,hasPin,hasFace,facePhoto,deletedOn,...rec}=staff.get(back.dataset.srestore);saveStaff({...rec,active:true},id)}
});
$('sDelNo').onclick=()=>$('sDelAsk').classList.remove('on');
$('sDelYes').onclick=async()=>{$('sDelAsk').classList.remove('on');try{await db.doc('staff/'+delId).delete();banner('')}catch(e){banner('Could not delete ('+(e?.code||'error')+').')}};
$('sAdd').onclick=()=>openForm(null);
$('fCancel').onclick=closeForm;
$('fDel').onclick=()=>$('fDelAsk').classList.add('on');
$('fDelNo').onclick=()=>$('fDelAsk').classList.remove('on');
$('fDelYes').onclick=async()=>{const id=S.edit;if(!db||!id||id==='new')return;try{await db.doc('staff/'+id).delete();closeForm()}catch(e){banner('Could not delete ('+(e?.code||'error')+').')}};
$('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const code=$('fCode').value.trim(),name=$('fName').value.trim();if(!name||!code)return;
  const dup=[...staff.values()].find(s=>s.code?.toLowerCase()===code.toLowerCase()&&s.id!==S.edit);
  if(dup){banner('Staff ID '+code+' is already used by '+dup.name+'.');return}
  const id=S.edit==='new'?null:S.edit,old=id?staff.get(id):{};
  const pin=$('fPin').value.trim();if(pin&&!/^\d{6}$/.test(pin)){banner('The PIN must be 6 digits.');return}
  const rec={...(old||{}),code,name,role:$('fRole').value.trim(),department:$('fDept').value.trim(),phone:$('fPhone').value.trim(),joinDate:$('fJoin').value,monthlySalary:$('fSal').value===''?null:Number($('fSal').value),active:$('fActive').checked,
    payType:$('fPayType').value,payRate:$('fRate').value===''?null:Number($('fRate').value),branch:$('fBranch').value,shiftId:$('fShift').value,pin,pf:$('fPf').checked,esi:$('fEsi').checked,pt:$('fPt').checked,access:$('fAccess').value,
    sheet:$('fPayType').value==='sheet'?Object.fromEntries(SHF.map(([k,id])=>[k,$(id).value===''?null:Number($(id).value)])):old?.sheet||null,
    info:Object.fromEntries(INFO.map(([k])=>[k,$('i_'+k).value.trim()]).filter(([,v])=>v)),
    breakup:BDF.some(([k,id])=>$(id).value!=='')?Object.fromEntries(BDF.map(([k,id])=>[k,$(id).value===''?0:Number($(id).value)])):null};
  if(rec.access!=='staff'||rec.pin){if(rec.pin&&!String(rec.phone).replace(/\D/g,'')){banner('Add a mobile number so this person can sign in.');return}}
  delete rec.id;XX().logPay(old,rec);
  $('fSave').disabled=true;const ok=await saveStaff(rec,id);$('fSave').disabled=false;
  if(ok){banner('');if(pin&&id)window.tdscHost.newPins.set(id,pin);closeForm()}
});

/* ---------- boot ---------- */
function start(){
  fromHash();render();
  boot();
}
async function boot(){
  await window.tdscHost.ready;db=window.tdscHost.db;
  window.tdsc={db,staff,att,S,render,go,markOf,writeMarks,watchMonth,staffList,nextCode,openForm,statusButtons,staffLoaded:()=>staffLoaded};
  let timer=setTimeout(()=>banner('Staff records cannot be reached yet. Check your connection.'),10000);
  db.collection('staff').onSnapshot(snap=>{
    if(snap.metadata.fromCache&&snap.empty&&!staffLoaded)return; // wait for the real answer
    staff.clear();for(const d of snap.docs)staff.set(d.id,{id:d.id,...d.data()});
    staffLoaded=true;if(!snap.metadata.fromCache){clearTimeout(timer);banner('')}
    if(!S.edit)render();else renderStaff();
  },e=>{clearTimeout(timer);staffLoaded=true;banner('Staff records could not load ('+e.code+').');render()});
  render();
}
start();
}
