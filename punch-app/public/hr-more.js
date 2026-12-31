/* ---------- staff details, permissions, announcements, expenses, client visits, report list, joining link ---------- */
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1)};
const todayStr=()=>ymd(new Date());
const num=v=>{const n=Number(v);return isFinite(n)?n:0};
const has=v=>v!==null&&v!==undefined&&v!=='';
const rs=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2});
const nice=d=>d?parse(d.slice(0,10)).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'';
const mName=M=>parse(M+'-01').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
const clock=ms=>ms?new Date(ms).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'}):'';
const hours=m=>Math.round(m/6)/10;
const daysIn=M=>{const [y,m]=M.split('-').map(Number);return new Date(y,m,0).getDate()};
const sum=a=>(a||[]).reduce((t,i)=>t+num(i.amount),0);
const err=e=>e?.code||'error';
const uid=()=>crypto.randomUUID().replace(/-/g,'').slice(0,12);
const host=window.tdscHost,X=window.tdscX,U=X.ui,INFO=window.tdscSheet.INFO;
const D={news:new Map(),expenses:new Map(),visits:new Map(),devices:new Map(),joins:new Map(),join:null};
const isAdmin=()=>X.auth.role==='admin';
const staffName=id=>window.tdsc.staff.get(id)?.name||'Former staff';
const mapLink=p=>`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
const link=(href,t)=>`<a class="btn dl" href="${esc(href)}" target="_blank" rel="noopener">${esc(t)}</a>`;
let T=null,db=null,started=false;

function start(){
  if(started||!window.tdsc||!X.auth.role)return;
  started=true;T=window.tdsc;db=T.db;
  for(const [col,map] of [['announcements',D.news],['expenses',D.expenses],['visits',D.visits],['devices',D.devices],['joinRequests',D.joins]])
    db.collection(col).onSnapshot(s=>{map.clear();for(const d of s.docs)map.set(d.id,{id:d.id,...d.data()});draw()});
  if(isAdmin())db.doc('settings/join').onSnapshot(s=>{D.join=s.exists?s.data():null;if(T.S.view==='settings')drawMoreSettings()});
}
const WHY={mobile_taken:'Someone else already signs in with that mobile number.',mobile_needed:'Add a 10-digit mobile number first.',bad_modes:'Choose at least one of face, location or QR code.',offline:'No connection to the server. Try again.',storage_unavailable:'The database did not answer, so this was not saved. Wait a minute and try again.',visit_open:'End the visit you already started first.',invalid_record:'Check the details and try again.',gps_denied:'Location is blocked. Allow Location for this site in your browser settings.',gps_unavailable:'No location was found. Turn on GPS and try again.',location_missing:'No location was found. Turn on GPS and try again.'};
const why=e=>WHY[err(e)]||'Could not save ('+err(e)+').';
async function saveRules(patch){const R={...X.rules,...patch};await db.doc('settings/rules').set(R);X.rules=R}
async function saveStaff(s,patch){
  const {id,hasPin,hasFace,facePhoto,...rec}={...s,...patch};X.logPay(s,rec);
  await db.doc('staff/'+id).set(rec);T.staff.set(id,{...rec,id,hasPin:hasPin||!!patch.pin,hasFace,facePhoto,pin:undefined});
}
const opt=(list,v)=>list.map(o=>{const [k,t]=Array.isArray(o)?o:[o,o];return `<option value="${esc(k)}"${String(v??'')===String(k)?' selected':''}>${esc(t||'Not set')}</option>`}).join('');

/* ================= Staff details ================= */
const DT={sid:null,sig:'',open:new Set(),msg:'',ask:false,login:''};
const LISTS={gender:['','Male','Female','Other'],marital:['','Unmarried','Married','Widowed','Divorced'],blood:['','A+','A-','B+','B-','AB+','AB-','O+','O-'],empType:['','Full time','Part time','Contract','Intern','Trainee']};
const infoSec=keys=>({keys,html:s=>keys.map(k=>{const label=INFO.find(i=>i[0]===k)[1],v=s.info?.[k]??'';
  return `<label>${esc(label)}${LISTS[k]?`<select name="${k}">${opt([...new Set([...LISTS[k],v])],v)}</select>`:`<input name="${k}" maxlength="200" value="${esc(v)}"${k==='dob'||k==='leaveDate'?' type="date"':''}>`}</label>`}).join(''),
  read:(f,s)=>{const info={...s.info};
    for(const k of keys){const [,label,re]=INFO.find(i=>i[0]===k);let v=f[k].value.trim();if(re&&!/mail/i.test(k))v=v.replace(/[\s-]/g,'').toUpperCase();
      if(v&&re&&!re.test(v))throw Object.assign(new Error(),{say:label+' does not look right.'});
      if(v)info[k]=v;else delete info[k]}
    return {info}}});
const numIn=(name,label,v,ph)=>`<label>${esc(label)}<input name="${name}" type="number" min="0" step="any" inputmode="decimal" value="${esc(v??'')}" placeholder="${esc(ph??'')}"></label>`;
const tick=(name,label,on)=>`<label class="chk"><input type="checkbox" name="${name}"${on?' checked':''}> ${esc(label)}</label>`;
const own=(f,keys)=>{const o={};for(const k of keys)if(f[k].value!=='')o[k]=Math.max(0,num(f[k].value));return Object.keys(o).length?o:null};
const WEEK=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const FINES=[['lateFree','Free late days a month'],['lateGrace','Grace for late (minutes)'],['lateFineDay','Fine per late day (₹)'],['lateFineMin','Fine per late minute (₹)'],['earlyFree','Free early-leaving days a month'],['earlyGrace','Grace for leaving early (minutes)'],['earlyFineDay','Fine per early day (₹)'],['earlyFineMin','Fine per early minute (₹)'],['otMult','Overtime rate (× hourly pay)'],['otMin','Overtime counts after (minutes)'],['otWeekOff','Extra for working on a week off (× day pay)'],['otHoliday','Extra for working on a holiday (× day pay)']];
const AUTO=[['halfLate','Half day if late by (minutes)'],['halfHours','Hours needed for a half day'],['fullHours','Hours needed for a full day']];
const CHECKS=[['phone','Mobile number'],['aadhaar','Aadhaar card'],['pan','PAN card'],['bank','Bank account'],['address','Address'],['past','Past employer']];
const lines=(name,a)=>`<label style="grid-column:1/-1">${name==='addPay'?'Fixed allowances every month':'Fixed deductions every month'}, one per line as "Name = amount"<textarea name="${name}" placeholder="${name==='addPay'?'Mobile allowance = 500':'Uniform = 200'}">${esc((a||[]).map(i=>i.name+' = '+i.amount).join('\n'))}</textarea></label>`;
const readLines=t=>t.split('\n').map(l=>l.trim()).filter(Boolean).map(l=>{const m=/^(.{1,60}?)\s*[=:]\s*₹?\s*([\d,]+(?:\.\d+)?)$/.exec(l);if(!m)throw Object.assign(new Error(),{say:`Write "${l.slice(0,40)}" as Name = amount.`});return {name:m[1],amount:Number(m[2].replace(/,/g,''))}});

/** Everything one full month costs the company. */
function ctc(s){
  const R=X.rules,t=s.payType||'monthly';
  if(t==='sheet'){
    const c=window.tdscSheet.calc({days:{P:26},pay:{basic:s.sheet?.basic,special:s.sheet?.special,conv:s.sheet?.conv},wd:26,rates:R,epfCut:s.pf,esiCut:s.esi});
    return {basic:c.basic,da:c.da,hra:c.hra,other:c.special+c.conv,pf:c.epf,esi:c.esi,admin:c.adm,lwf:0,total:c.gross};
  }
  const base=t==='daily'?num(s.payRate)*26:t==='hourly'?num(s.payRate)*8*26:t==='weekly'?Math.round(num(s.payRate)*52/12):num(s.monthlySalary),B=t==='monthly'&&s.breakup||{};
  const wage=num(B.basic)+num(B.da)||base,pfBase=num(R.pfCap)>0?Math.min(wage,num(R.pfCap)):wage;
  const pf=s.pf?Math.round(pfBase*num(R.pfEr)/100):0,esi=s.esi&&base<=num(R.esiLimit)?Math.ceil(base*num(R.esiEr)/100):0,lwf=s.lwf?num(R.lwfEr):0;
  const basic=num(B.basic)||base,da=num(B.da),hra=num(B.hra),other=base-(num(B.basic)?basic+da+hra:base)+sum(s.addPay);
  return {basic,da:num(B.basic)?da:0,hra:num(B.basic)?hra:0,other,pf,esi,admin:0,lwf,total:base+sum(s.addPay)+pf+esi+lwf};
}
const payText=o=>{const t=o.payType||'monthly';return t==='sheet'?rs(o.sheet?.basic)+' basic'+(num(o.sheet?.special)?', '+rs(o.sheet.special)+' special':''):t==='monthly'?rs(o.monthlySalary)+' a month':rs(o.payRate)+({daily:' a day',hourly:' an hour',weekly:' a week'}[t]||'')};

const SECTIONS=[
  ['personal','Personal details',infoSec(['dob','gender','marital','blood','father','email'])],
  ['emergency','Emergency contact',infoSec(['emName','emRel','emergency','emAddr'])],
  ['ids','Government IDs',{...infoSec(['aadhaar4','pan','dl','voter']),note:'For safety only the last 4 digits of the Aadhaar number are kept.'}],
  ['address','Address',infoSec(['address','permAddress'])],
  ['job','Current employment',(()=>{const i=infoSec(['empType','leaveDate','officialEmail','uan','pfNo','esicNo']);return {
    html:s=>`<label>Staff ID<input name="code" maxlength="20" required value="${esc(s.code)}"></label><label>Designation<input name="role" maxlength="60" value="${esc(s.role)}"></label><label>Department<input name="department" maxlength="60" value="${esc(s.department)}"></label><label>Branch<select name="branch">${opt([['','None'],...new Set([...X.rules.branches,s.branch].filter(Boolean))],s.branch)}</select></label><label>Joining date<input type="date" name="joinDate" value="${esc(s.joinDate)}"></label>`+i.html(s),
    read:(f,s)=>{const code=f.code.value.trim();if([...T.staff.values()].some(o=>o.id!==s.id&&String(o.code).toLowerCase()===code.toLowerCase()))throw Object.assign(new Error(),{say:'Staff ID '+code+' is already used.'});
      return {code,role:f.role.value.trim(),department:f.department.value.trim(),branch:f.branch.value,joinDate:f.joinDate.value,...i.read(f,s)}},note:'Days after the date of leaving are not paid.'}})()],
  ['custom','Custom details',{html:s=>(X.rules.customFields||[]).map(c=>`<label>${esc(c.label)}<input name="${esc(c.id)}" maxlength="200" type="${c.type==='date'?'date':c.type==='number'?'number':'text'}"${c.type==='number'?' step="any"':''} value="${esc(s.custom?.[c.id]??'')}"></label>`).join('')||'<p class="note">Add your own fields in Settings, under Custom fields.</p>',
    read:(f,s)=>({custom:{...s.custom,...Object.fromEntries((X.rules.customFields||[]).map(c=>[c.id,f[c.id].value.trim()]))}})}],
  ['verify','Staff verification',{html:s=>CHECKS.map(([k,l])=>{const v=s.verify?.[k];return tick(k,l+(v?`, checked by ${v.by} on ${nice(v.on)}`:''),!!v)}).join(''),
    read:(f,s)=>({verify:Object.fromEntries(CHECKS.filter(([k])=>f[k].checked).map(([k])=>[k,s.verify?.[k]||{by:X.auth.name,on:todayStr()}]))}),note:'Tick a line after you have looked at the original yourself. The app does not check with the government or the bank.'}],
  ['time','Work timings',{html:s=>{const sh=[...X.shifts.values()];return WEEK.map((d,i)=>`<label>${d}<select name="d${i}">${opt([['off','Week off'],['','Usual shift'],...sh.map(x=>[x.id,`${x.name}, ${x.start} to ${x.end}`])],s.week?s.week[i]??'':i===0?'off':'')}</select></label>`).join('')+`<label>Usual shift<select name="shiftId">${opt([['','Default shift'],...sh.map(x=>[x.id,x.name])],s.shiftId)}</select></label>`},
    read:f=>{const w=Object.fromEntries(WEEK.map((_,i)=>[i,f['d'+i].value]));return {week:WEEK.every((_,i)=>w[i]===(i?'':'off'))?null:w,shiftId:f.shiftId.value}},note:'The weekly roster in Shifts still wins for a single day.'}],
  ['modes','Attendance modes',{html:s=>{const m=X.modesOf(s);return tick('app','Allow punch in from this person\'s own phone',m.app)+tick('face','Match the face',m.face)+tick('gps','Check the location',m.gps)+`<label>Where they may punch<select name="anywhere">${opt([['','At the office only'],['1','Anywhere, and save the location']],m.anywhere?'1':'')}</select></label>`+tick('qr','Scan the office QR code',m.qr)+tick('viewAtt','Staff can view their own attendance',s.viewAtt!==false)},
    read:f=>({modes:{app:f.app.checked,face:f.face.checked,gps:f.gps.checked,anywhere:f.anywhere.value==='1',qr:f.qr.checked},viewAtt:f.viewAtt.checked}),note:'Every check you tick must pass. Print the office QR poster from Settings, under Punch-in location.'}],
  ['auto','Automatic attendance rules',{html:s=>`<label>Present at the start of the day<select name="autoPresent">${opt([['','Same as Settings'],['1','Yes, mark present without a punch'],['0','No']],s.auto?.autoPresent===undefined?'':s.auto.autoPresent?'1':'0')}</select></label>`+AUTO.map(([k,l])=>numIn(k,l,s.auto?.[k],num(X.rules[k])||'Off')).join(''),
    read:f=>{const a=own(f,AUTO.map(x=>x[0]))||{};if(f.autoPresent.value)a.autoPresent=f.autoPresent.value==='1';return {auto:Object.keys(a).length?a:null}},note:'Empty boxes follow Settings. Enter 0 to turn a rule off for this person. Fewer hours than a half day needs counts as absent.'}],
  ['pay','Salary details',{html:s=>{const c=ctc(s),sheet=s.payType==='sheet';return `<div style="grid-column:1/-1"><p><b>${esc(payText(s))}</b></p><p>Cost to company for a full month: <b>${esc(rs(c.total))}</b>${c.pf||c.esi?` <span class="note">(PF ${esc(rs(c.pf))}, ESI ${esc(rs(c.esi))}${c.admin?', EDLI and admin '+esc(rs(c.admin)):''}${sheet?'':', employer share'})</span>`:''}</p><button class="btn" type="button" data-edit="${esc(s.id)}" data-topay="1">Change salary</button>
      ${s.payHistory?.length?`<h4>History</h4>${[...s.payHistory].reverse().map(h=>`<div class="note-it">${esc(payText(h))}<span>until ${esc(nice(h.until))}</span></div>`).join('')}`:''}</div>${sheet?'<p class="note" style="grid-column:1/-1">Paid by the salary sheet, so allowances and deductions go in its own columns in the Salary tab.</p>':lines('addPay',s.addPay)+lines('addCut',s.addCut)+tick('lwf','Labour welfare fund (amounts in Settings)',s.lwf)}`},
    read:(f,s)=>s.payType==='sheet'?{}:{addPay:readLines(f.addPay.value),addCut:readLines(f.addCut.value),lwf:f.lwf.checked}}],
  ['bank','Bank details',infoSec(['holder','account','bank','ifsc','upi'])],
  ['fine','Penalty and overtime',{html:s=>`${s.payType==='sheet'?'<p class="note" style="grid-column:1/-1">This person is paid by the salary sheet, where fines and overtime are not applied. The grace times still decide who is late.</p>':''}`+FINES.map(([k,l])=>numIn(k,l,s.penalty?.[k],X.rules[k])).join(''),
    read:f=>({penalty:own(f,FINES.map(x=>x[0]))}),note:'Grey numbers come from Settings and apply while a box is empty. Fines and overtime must also be turned on in Settings.'}],
  ['perm','User permission and approvals',{html:s=>`<label>App access<select name="access">${opt(Object.entries(X.ROLES).reverse(),s.access||'staff')}</select></label><label>Who approves this person's leave<select name="approval">${opt([['any','A manager or an admin'],['admin','Only an admin'],['two','A manager first, then an admin']],s.approval||'any')}</select></label>`,
    read:f=>({access:f.access.value,approval:f.approval.value})}],
];
const DEVICE=s=>{const d=D.devices.get(s.id);return d?`<p>Punches from: ${esc(phoneName(d.label))}, since ${esc(nice(d.at))}. <button class="btn" type="button" data-devdel="${esc(s.id)}">Forget this phone</button></p>`:''};
const phoneName=ua=>/iPhone|iPad/.test(ua)?'iPhone or iPad':(/Android [\d.]+; ([^;)]+)/.exec(ua)?.[1]||(/Android/.test(ua)?'Android phone':/Windows/.test(ua)?'Windows computer':'Another device'));

function lastSeen(s){
  for(const d of Object.keys(T.att).sort().reverse()){const m=T.att[d]?.[s.id],p=m?.outAt?.lat!=null?m.outAt:m?.inAt?.lat!=null?m.inAt:null;if(p)return {...p,when:nice(d)+' '+(p===m.outAt?m.out:m.in)}}
  return null;
}
X.drawDetails=(s,body)=>{
  if(DT.sid!==s.id)Object.assign(DT,{sid:s.id,sig:'',msg:'',ask:false,login:'',open:new Set()});
  const seen=lastSeen(s),ph=U.digits(s.phone),admin=isAdmin();
  const sig=JSON.stringify([s,X.rules,[...X.shifts.values()],DT.msg,DT.ask,DT.login,seen,D.devices.get(s.id)]);
  if($('dtRoot')&&(sig===DT.sig||body.querySelector('[data-dirty="1"]')))return;
  DT.sig=sig;
  const facts=INFO.filter(([k])=>s.info?.[k]).map(([k,l])=>`<div class="note-it">${esc(l)}<span>${esc(/date/i.test(l)?nice(s.info[k]):s.info[k])}</span></div>`).join('');
  body.innerHTML=`<div id="dtRoot"><div class="dt-hd">${U.avatar(s)}<div><b>${esc(s.name)}</b><span>${esc([s.phone,s.role].filter(Boolean).join(' · '))}</span></div>${admin?'<label class="btn dl">Change photo<input type="file" id="dtPhoto" accept="image/*" hidden></label>':''}</div>
    <div class="ps-acts">${ph&&!isSelf(s)?link('tel:+91'+ph,'Call')+link('https://wa.me/91'+ph,'WhatsApp'):''}${seen?link(mapLink(seen),'Last punch location'):''}${admin||isSelf(s)?'<button class="btn" type="button" id="dtBio">Bio-data (PDF)</button>':''}</div>
    ${seen?`<p class="note">Last location is from the punch on ${esc(seen.when)}. The app does not follow anyone between punches.</p>`:''}
    <p class="dt-msg" id="dtMsg" role="status">${esc(DT.msg)}</p>
    ${admin?SECTIONS.map(([id,title,sec])=>`<details class="dt" data-dt="${id}"${DT.open.has(id)?' open':''}><summary>${esc(title)}</summary><form data-dtform="${id}" autocomplete="off"><div class="grid">${sec.html(s)}</div>${sec.note?`<p class="note">${esc(sec.note)}</p>`:''}${id==='modes'?DEVICE(s):''}<button class="btn pri" type="submit">Save</button></form></details>`).join('')+`
    <div class="ps-acts" style="margin-top:16px"><button class="btn" type="button" data-pstab="notes">Documents and notes</button>${s.active===false?'':`<button class="btn" type="button" data-face="${esc(s.id)}">${s.hasFace?'Face':'Register face'}</button><button class="btn" type="button" data-facelink="${esc(s.id)}">Send face link</button>`}${s.deletedOn?'':'<button class="btn" type="button" id="dtPin">New login PIN</button>'}<button class="btn" type="button" id="dtOff">${s.deletedOn?'Restore':s.active===false?'Make active':'Make inactive'}</button>${s.deletedOn?'':'<button class="btn danger" type="button" id="dtDel">Delete staff</button>'}</div>
    ${DT.login?`<div class="box"><textarea readonly id="dtLogin" aria-label="Login message">${esc(DT.login)}</textarea><p>${link(`https://wa.me/91${ph}?text=${encodeURIComponent(DT.login)}`,'Send on WhatsApp')}</p></div>`:''}
    ${DT.ask?`<div class="dlg on"><span>Delete ${esc(s.name)}? Their login and face are removed. Past attendance, salary and payments stay in the records.</span><button class="btn danger" type="button" id="dtDelYes">Yes, delete</button><button class="btn" type="button" id="dtDelNo">Keep</button></div>`:''}`
    :isSelf(s)?facts||'<p class="note">Your admin has not filled in your details yet.</p>':''}</div>`;
};
const isSelf=s=>s.id===X.auth.sid;
const say=t=>{DT.msg=t;const el=$('dtMsg');if(el)el.textContent=t};
const person=()=>T.staff.get(U.Pn.sid);
const redrawPerson=()=>{for(const f of document.querySelectorAll('#psBody [data-dirty]'))delete f.dataset.dirty;T.render()};
const sec=$('view-person');
for(const ev of ['input','change'])sec.addEventListener(ev,e=>{const f=e.target.closest('[data-dtform]');if(f)f.dataset.dirty='1'});
sec.addEventListener('toggle',e=>{const id=e.target.dataset?.dt;if(id)e.target.open?DT.open.add(id):DT.open.delete(id)},true);
sec.addEventListener('submit',async e=>{
  const id=e.target.dataset.dtform;if(!id)return;e.preventDefault();
  const b=e.submitter,s=person(),part=SECTIONS.find(x=>x[0]===id);if(b)b.disabled=true;
  try{await saveStaff(s,part[2].read(e.target.elements,s));delete e.target.dataset.dirty;say(part[1]+' saved.');redrawPerson()}
  catch(er){say(er.say||why(er));$('dtMsg').scrollIntoView({block:'center'})}
  if(b)b.disabled=false;
});
async function shrink(file){
  const img=await createImageBitmap(file),side=Math.min(img.width,img.height),c=document.createElement('canvas');c.width=c.height=320;
  c.getContext('2d').drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,320,320);
  return new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error('photo')),'image/jpeg',.85));
}
sec.addEventListener('change',async e=>{
  if(e.target.id!=='dtPhoto'||!e.target.files[0])return;const s=person(),old=s.photo;
  try{const {id}=await host.files.upload(await shrink(e.target.files[0]));await saveStaff(s,{photo:id});if(old)host.files.delete(old).catch(()=>{});say('Photo saved.')}
  catch(er){say(er.code?why(er):'That photo could not be read. Choose a JPG or PNG.')}
  redrawPerson();
});
sec.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b||!T)return;const s=person();if(!s)return;
  try{
    if(b.id==='dtBio')await bioPdf(s);
    else if(b.id==='dtPin'){
      const ph=U.digits(s.phone);if(ph.length!==10){say('Add a 10-digit mobile number first.');return}
      const pin=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
      await saveStaff(s,{pin});host.newPins.set(s.id,pin);
      DT.login=`Hello ${s.name}, here is your ${tdscCompany()} attendance app.\nOpen: ${location.origin}\nSign in with mobile number ${ph} and PIN ${pin}.`;say('New PIN made. The old one no longer works. Send this message now, because the PIN is not shown again.');redrawPerson();
    }
    else if(b.id==='dtOff'){const on=s.active===false;await saveStaff(s,{active:on,...(on&&{deletedOn:undefined})});say(on?'Made active.':'Made inactive. They can no longer sign in or punch.');redrawPerson()}
    else if(b.id==='dtDel'){DT.ask=true;redrawPerson()}
    else if(b.id==='dtDelNo'){DT.ask=false;redrawPerson()}
    else if(b.id==='dtDelYes'){await db.doc('staff/'+s.id).delete();T.staff.delete(s.id);T.go('home')}
    else if(b.dataset.devdel){await db.doc('devices/'+b.dataset.devdel).delete();say('Done. Their next punch sets the new phone.')}
    else if(b.dataset.topay)T.go('staff');
  }catch(er){say(why(er))}
});

async function bioPdf(s){
  const jsPDF=await U.pdfLib(),doc=new jsPDF({unit:'mm',format:'a4'}),logo=await U.logoData(),R=X.rules;
  if(logo)try{doc.addImage(logo,'PNG',14,10,20,18.8)}catch(e){/* the page works without it */}
  doc.setFontSize(16);doc.text(tdscCompany(),40,18);doc.setFontSize(11);doc.setTextColor(90);doc.text('Employee bio-data, '+nice(todayStr()),40,25);
  let y=36;
  if(s.photo)try{
    const blob=await (await fetch('/_blob/'+s.photo)).blob();
    const url=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob)});
    doc.addImage(url,'JPEG',165,10,30,30);y=46;
  }catch(e){/* the page works without it */}
  const groups=[['Employment',[['Name',s.name],['Staff ID',s.code],['Mobile number',s.phone],['Designation',s.role],['Department',s.department],['Branch',s.branch],['Joining date',nice(s.joinDate)]]],
    ['Personal details',INFO.filter(([k])=>s.info?.[k]).map(([k,l])=>[l,k==='dob'||k==='leaveDate'?nice(s.info[k]):s.info[k]])],
    ['Other details',(R.customFields||[]).map(c=>[c.label,s.custom?.[c.id]])]];
  for(const [title,rows] of groups){const body=rows.filter(r=>r[1]);if(!body.length)continue;
    doc.autoTable({startY:y,theme:'grid',head:[[{content:title,colSpan:2}]],body,headStyles:{fillColor:[0,168,107],textColor:20},styles:{fontSize:10,cellPadding:2},columnStyles:{0:{cellWidth:62,fontStyle:'bold'}},margin:{left:14,right:14}});y=doc.lastAutoTable.finalY+6}
  await host.downloads.save({filename:`${s.name} bio-data.pdf`,data:doc.output('blob')});
}

/* ================= Users and permissions ================= */
const US={role:'',msg:''};
const ROLE_HELP={staff:'Punches in, asks for leave, and sees only their own records.',marker:'Marks attendance for everyone and runs the check-in screen. No leave approval, no salary.',manager:'Attendance, leave approval, documents, notes and face registration for every branch. No salary.',branch:'Attendance, leave approval, documents, notes and face registration, only for the branch in their staff record. No salary.',assistant:'Marks attendance, registers faces and runs the check-in screen, only for the branch in their staff record. No leave approval, no salary.',accountant:'Looks at salary, payments, expenses and reports. Cannot change anything.',admin:'Everything.'};
function drawUsers(){
  const all=[...T.staff.values()].filter(s=>s.active!==false),office=all.filter(s=>s.officeUser||s.access==='admin'||s.access==='accountant');
  $('usMsg').textContent=US.msg;$('usMsg').style.display=US.msg?'block':'none';
  $('usOffice').innerHTML=`<div class="list"><div class="emp"><div class="who"><b>Main admin</b><span>The login set on the server</span></div></div>${office.map(s=>`<div class="emp"><div class="who"><b>${esc(s.name)}</b><span>${esc(X.ROLES[s.access])} · ${esc(s.phone)}${s.hasPin?'':' · <span class="warn">no PIN yet</span>'}</span></div>${s.officeUser?`<button class="btn danger" type="button" data-usdel="${esc(s.id)}">${US.del===s.id?'Press again to remove':'Remove'}</button>`:''}</div>`).join('')}</div>`;
  $('usHelp').innerHTML=Object.entries(ROLE_HELP).map(([k,t])=>`<li><b>${esc(X.ROLES[k])}.</b> ${esc(t)}</li>`).join('');
  U.opts($('usRole'),'<option value="">Every permission</option>'+opt(Object.entries(X.ROLES).reverse()));
  const q=$('usSearch').value.trim().toLowerCase(),list=T.staffList(false).filter(s=>(!$('usRole').value||(s.access||'staff')===$('usRole').value)&&(!q||[s.name,s.code,s.role].join(' ').toLowerCase().includes(q)));
  if($('usList').contains(document.activeElement))return;
  $('usList').innerHTML=list.length?`<div class="list">${list.map(s=>`<div class="emp"><div class="who"><b>${esc(s.name)}</b><span>${esc([s.code,s.role,s.branch].filter(Boolean).join(' · '))}</span></div><select data-usrole="${esc(s.id)}" aria-label="Permission for ${esc(s.name)}">${opt(Object.entries(X.ROLES).reverse(),s.access||'staff')}</select><label class="chk"><input type="checkbox" data-usfill="${esc(s.id)}"${window.tdscProfiles.mayFill(s)?' checked':''}> May fill in own data</label></div>`).join('')}</div>`:'<p class="note">No one matches.</p>';
}
$('view-users').addEventListener('change',async e=>{const id=e.target.dataset.usrole;if(e.target.dataset.usfill)return;if(!id){drawUsers();return}
  const s=T.staff.get(id);
  try{await saveStaff(s,{access:e.target.value});US.msg=`${s.name} is now: ${X.ROLES[e.target.value]}.${['branch','assistant'].includes(e.target.value)&&!s.branch?' Set their branch too, or they only see staff with no branch.':''}`}catch(er){US.msg=why(er)}
  e.target.blur();drawUsers();
});
$('usSearch').addEventListener('input',drawUsers);
$('view-users').addEventListener('click',async e=>{const b=e.target.closest('[data-usdel]');if(!b)return;
  if(US.del!==b.dataset.usdel){US.del=b.dataset.usdel;drawUsers();return}
  try{await db.doc('staff/'+US.del).delete();T.staff.delete(US.del);US.msg='Removed.'}catch(er){US.msg=why(er)}US.del='';drawUsers()});
$('usForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements,pin=f.pin.value.trim();
  if(!/^\d{6}$/.test(pin)){US.msg='The PIN must be 6 digits.';drawUsers();return}
  try{await db.collection('staff').add({name:f.name.value.trim(),phone:f.phone.value.trim(),code:'OFFICE-'+uid().slice(0,5),access:f.access.value,officeUser:true,active:true,pin,info:f.email.value.trim()?{email:f.email.value.trim()}:{},createdAt:new Date().toISOString()});
    US.msg=`${f.name.value.trim()} can now sign in with that mobile number and PIN.`;e.target.reset()}
  catch(er){US.msg=why(er)}drawUsers()});

/* ================= Announcements ================= */
const newsList=(n,del)=>[...D.news.values()].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,n).map(a=>`<div class="box news"><h3>${esc(a.title)}</h3><p>${esc(a.text)}</p><p class="note">${esc(nice(a.at))} · ${esc(a.by)}${a.branch?' · '+esc(a.branch):''}${del?` <button class="btn danger" type="button" data-nwdel="${esc(a.id)}">Delete</button>`:''}</p></div>`).join('');
function drawNews(){$('nwForm').hidden=!isAdmin();U.opts($('nwBranch'),'<option value="">All branches</option>'+opt(X.rules.branches));$('nwList').innerHTML=newsList(100,isAdmin())||'<p class="note">No announcements yet.</p>'}
$('nwForm').addEventListener('submit',async e=>{e.preventDefault();
  try{await db.collection('announcements').add({title:$('nwTitle').value.trim(),text:$('nwText').value.trim(),branch:$('nwBranch').value,by:X.auth.name,at:new Date().toISOString()});e.target.reset();U.say('nwMsg','Posted. Staff see it when they open the app.')}
  catch(er){U.say('nwMsg',why(er))}});
$('view-news').addEventListener('click',async e=>{const b=e.target.closest('[data-nwdel]');if(b)try{await db.doc('announcements/'+b.dataset.nwdel).delete()}catch(er){U.say('nwMsg',why(er))}});

/* ================= Expense claims ================= */
const EXKINDS=['Travel','Food','Fuel','Mobile and internet','Office supplies','Medical','Other'],EXST={pending:'Waiting',approved:'Approved, not paid',rejected:'Rejected',paid:'Paid'},EXTAG={pending:'pending',approved:'approved',paid:'approved',rejected:'rejected'};
for(const id of ['exKind','mxKind'])$(id).innerHTML=opt(EXKINDS);
const exRow=(x,who)=>`<div class="emp"><div class="who"><b>${who?esc(staffName(x.staffId))+' · ':''}${esc(rs(x.amount))}</b><span>${esc(x.kind)} · ${esc(nice(x.date))}${x.note?' · '+esc(x.note):''}</span></div><div class="row"><span class="tag" data-st="${EXTAG[x.status]}">${esc(EXST[x.status])}</span>${who&&isAdmin()?`${x.status==='pending'?`<button class="btn em" type="button" data-ex="approved" data-id="${esc(x.id)}">Approve</button><button class="btn danger" type="button" data-ex="rejected" data-id="${esc(x.id)}">Reject</button>`:x.status==='approved'?`<button class="btn em" type="button" data-ex="paid" data-id="${esc(x.id)}">Mark paid</button>`:''}`:''}</div></div>`;
const expenseList=()=>[...D.expenses.values()].sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
function drawExpenses(){
  U.opts($('exEmp'),'<option value="">Choose…</option>'+T.staffList(false).map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join(''));if(!$('exDate').value)$('exDate').value=todayStr();$('exForm').hidden=!isAdmin();
  const st=$('exShow').value,list=expenseList().filter(x=>!st||x.status===st);
  $('exList').innerHTML=list.length?`<div class="list">${list.slice(0,300).map(x=>exRow(x,true)).join('')}</div>`:'<p class="note">Nothing here.</p>';
}
$('exShow').addEventListener('change',drawExpenses);
$('exForm').addEventListener('submit',async e=>{e.preventDefault();
  try{await db.collection('expenses').add({staffId:$('exEmp').value,date:$('exDate').value,kind:$('exKind').value,amount:num($('exAmt').value),note:$('exNote').value.trim(),status:'approved',createdAt:new Date().toISOString()});$('exAmt').value=$('exNote').value='';U.say('exMsg','Saved as approved.')}
  catch(er){U.say('exMsg',why(er))}});
$('view-expenses').addEventListener('click',async e=>{const b=e.target.closest('[data-ex]');if(!b)return;b.disabled=true;const x=D.expenses.get(b.dataset.id),to=b.dataset.ex;
  try{
    // The payment uses the claim's own id, so pressing twice cannot pay twice.
    if(to==='paid')await db.doc('payments/expense-'+x.id).set({staffId:x.staffId,kind:'expense',amount:x.amount,date:todayStr(),month:todayStr().slice(0,7),mode:$('exMode').value,note:x.kind+(x.note?': '+x.note:''),createdAt:new Date().toISOString()});
    await db.doc('expenses/'+x.id).update({status:to,decidedOn:todayStr()});U.say('exMsg',to==='paid'?`${rs(x.amount)} is saved in Payments.`:'');
  }catch(er){U.say('exMsg',why(er))}b.disabled=false});

/* ================= Client visits ================= */
const vMin=v=>v.endAt?Math.round((v.endAt-v.startAt)/60000):null,vKm=v=>v.km??v.straightKm??null;
const dur=m=>{const h=Math.floor(m/60);return (h?h+'h ':'')+m%60+'m'};
const vRow=(v,who)=>`<div class="emp"><div class="who"><b>${who?esc(staffName(v.staffId))+' · ':''}${esc(v.title)}</b><span>${v.kind==='trip'?'Trip':'Meeting'} · ${esc(nice(v.date))}, ${esc(clock(v.startAt))}${v.endAt?' to '+esc(clock(v.endAt))+' · '+esc(dur(vMin(v))):' · in progress'}${v.kind==='trip'&&v.endAt?` · ${esc(vKm(v))} km${v.km==null?' in a straight line':''}`:''}</span>${v.phone||v.purpose||v.notes?`<span>${esc([v.phone,v.purpose,v.notes].filter(Boolean).join(' · '))}</span>`:''}</div><div class="row">${v.start?link(mapLink(v.start),'Start'):''}${v.end?link(mapLink(v.end),'End'):''}${who&&isAdmin()?`<button class="btn danger" type="button" data-vdel="${esc(v.id)}">Delete</button>`:''}</div></div>`;
const visitList=()=>[...D.visits.values()].sort((a,b)=>b.startAt-a.startAt);
function drawVisits(){
  U.opts($('viEmp'),'<option value="">Everyone</option>'+T.staffList(true).map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join(''));if(!$('viMonth').value)$('viMonth').value=todayStr().slice(0,7);
  const list=visitList().filter(v=>v.date.startsWith($('viMonth').value)&&(!$('viEmp').value||v.staffId===$('viEmp').value));
  $('viList').innerHTML=list.length?`<div class="list">${list.map(v=>vRow(v,true)).join('')}</div>`:'<p class="note">No meetings or trips here. Staff start and end them from their own phone.</p>';
}
$('viEmp').addEventListener('change',drawVisits);$('viMonth').addEventListener('change',drawVisits);
$('viList').addEventListener('click',async e=>{const b=e.target.closest('[data-vdel]');if(!b)return;if(!b.dataset.sure){b.dataset.sure='1';b.textContent='Press again to delete';return}try{await db.doc('visits/'+b.dataset.vdel).delete()}catch(er){b.textContent='Could not delete'}});

/* ================= A staff member's own screen ================= */
function drawMine(){
  if(X.auth.role!=='staff')return;const id=X.auth.sid;
  $('meNews').innerHTML=newsList(3);if(!$('mxDate').value)$('mxDate').value=todayStr();
  const ex=expenseList().filter(x=>x.staffId===id);$('mxList').innerHTML=ex.length?`<div class="list">${ex.slice(0,20).map(x=>exRow(x)).join('')}</div>`:'<p class="note">No claims yet.</p>';
  const vs=visitList().filter(v=>v.staffId===id),open=vs.find(v=>!v.endAt);
  $('mvStart').hidden=!!open;$('mvEnd').hidden=!open;if(open&&$('mvEnd').dataset.id!==open.id)$('mvBox').open=true;if(open){$('mvOpen').textContent=`${open.kind==='trip'?'Trip':'Meeting'}: ${open.title}, started ${clock(open.startAt)}`;$('mvKmL').hidden=open.kind!=='trip';$('mvEnd').dataset.id=open.id}
  $('mvList').innerHTML=vs.filter(v=>v.endAt).slice(0,10).map(v=>vRow(v)).join('');
}
const gps=async()=>{const {readLocation}=await import('./device.js');const {lat,lng}=await readLocation({goodEnough:50,timeout:12000});return {lat,lng}};
const mine=(form,msg,work)=>$(form).addEventListener('submit',async e=>{e.preventDefault();const b=e.submitter,t=b.textContent;b.disabled=true;b.textContent='Saving…';
  try{U.say(msg,await work());e.target.reset()}catch(er){U.say(msg,why(er))}b.disabled=false;b.textContent=t;drawMine()});
mine('mxForm','mxMsg',async()=>{await db.collection('expenses').add({date:$('mxDate').value,kind:$('mxKind').value,amount:num($('mxAmt').value),note:$('mxNote').value.trim()});return 'Claim sent. It is waiting for approval.'});
mine('mvStart','mvMsg',async()=>{await db.collection('visits').add({kind:$('mvKind').value,title:$('mvTitle').value.trim(),phone:$('mvPhone').value.trim(),purpose:$('mvPurpose').value.trim(),start:await gps()});return 'Started, and your location is saved.'});
mine('mvEnd','mvMsg',async()=>{await host.api('POST',`/api/visits/${$('mvEnd').dataset.id}/end`,{end:await gps(),km:$('mvKm').value,notes:$('mvNotes').value.trim()});await host.refresh('visits');return 'Ended, and your location is saved.'});

/* ================= Things waiting, on Home ================= */
function drawAlerts(){
  const out=[],row=(t,sub,acts)=>out.push(`<div class="rq"><span class="av" aria-hidden="true">!</span><div class="who"><b>${esc(t)}</b><span>${esc(sub)}</span></div><div class="row">${acts}</div></div>`);
  for(const d of D.devices.values())if(d.pending)row(`${staffName(d.staffId)} wants to punch from a new phone`,`${phoneName(d.pending.label)}, ${nice(d.pending.at)}`,`<button class="btn em" type="button" data-dev="yes" data-id="${esc(d.id)}">Allow</button><button class="btn danger" type="button" data-dev="no" data-id="${esc(d.id)}">Refuse</button>`);
  for(const j of D.joins.values())row(`${j.name} asked to join`,[j.phone,j.role,nice(j.at)].filter(Boolean).join(' · '),`<button class="btn em" type="button" data-join="yes" data-id="${esc(j.id)}">Add as staff</button><button class="btn danger" type="button" data-join="no" data-id="${esc(j.id)}">Remove</button>`);
  const ex=[...D.expenses.values()].filter(x=>x.status==='pending');if(ex.length)row(`${ex.length} expense claim${ex.length===1?'':'s'} waiting`,rs(sum(ex)),'<button class="btn" type="button" data-goto="expenses">Open</button>');
  const soon=new Date();soon.setDate(soon.getDate()+30);
  for(const d of X.docs.values())if(d.expires&&d.expires<=ymd(soon)&&T.staff.has(d.staffId))row(`${staffName(d.staffId)}: ${d.title||d.kind}`,`${d.expires<todayStr()?'expired':'expires'} ${nice(d.expires)}`,`<button class="btn" type="button" data-doc="${esc(d.staffId)}">Open</button>`);
  const forms=window.tdscProfiles.waiting().length;if(forms)row(`${forms} employee form${forms===1?'':'s'} to check`,isAdmin()?'Verify or approve':'Verify','<button class="btn" type="button" data-goto="empdata">Open</button>');
  $('hAlerts').innerHTML=out.length?`<div class="hm-req"><h3>Needs attention (${out.length})</h3>${out.join('')}</div>`:'';
}
$('hAlerts').addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;const {id}=b.dataset;
  try{
    if(b.dataset.dev){b.disabled=true;const {id:_,pending,...d}=D.devices.get(id);await db.doc('devices/'+id).set({...d,...(b.dataset.dev==='yes'?pending:{}),pending:null})}
    else if(b.dataset.join==='no')await db.doc('joinRequests/'+id).delete();
    else if(b.dataset.join){const j=D.joins.get(id);T.go('staff');T.openForm(null);$('fName').value=j.name;$('fPhone').value=j.phone;$('fRole').value=j.role||'';if(j.email)$('i_email').value=j.email;D.adding=id;scrollTo(0,0)}
    else if(b.dataset.doc){U.openPerson(b.dataset.doc);U.Pn.tab='notes';T.render()}
  }catch(er){b.textContent=why(er)}});
/** Once the person is saved as staff, their request has been dealt with. */
function clearJoined(){for(const j of D.joins.values())if([...T.staff.values()].some(s=>!s.deletedOn&&U.digits(s.phone)===j.phone)){D.joins.delete(j.id);db.doc('joinRequests/'+j.id).delete().catch(()=>{})}}

/* ================= More settings ================= */
const MS={del:false};
function drawMoreSettings(){
  const box=$('moreSettings');if(!isAdmin()||box.contains(document.activeElement)&&document.activeElement.matches('input,select'))return;
  const cf=X.rules.customFields||[],br=X.rules.breaks||[],sh=[...X.shifts.values()],j=D.join,url=j?.code?`${location.origin}/?join=${j.code}`:'';
  box.innerHTML=`<div class="box" id="setCustom"><h3>Custom fields</h3><p class="note" style="margin-top:0">Your own fields for each person. They show in Details, the bio-data and the employee list.</p>
      ${cf.map(c=>`<div class="emp"><div class="who"><b>${esc(c.label)}</b><span>${esc({text:'Text',number:'Number',date:'Date'}[c.type])}</span></div><button class="btn danger" type="button" data-ms="cfdel" data-id="${esc(c.id)}">Remove</button></div>`).join('')}
      <form data-msf="cf" class="row"><input name="label" required maxlength="60" placeholder="Field name" aria-label="Field name"><select name="type" aria-label="Field type">${opt([['text','Text'],['number','Number'],['date','Date']])}</select><button class="btn" type="submit">Add field</button></form></div>
    <div class="box" id="setBreaks"><h3>Breaks</h3><p class="note" style="margin-top:0">Added to the break already in the shift. Unpaid breaks are taken off the hours worked.</p>
      ${br.map(b=>`<div class="emp"><div class="who"><b>${esc(b.name)}</b><span>${esc(b.min)} minutes · ${b.paid?'paid':'unpaid'} · ${esc(b.shift?X.shifts.get(b.shift)?.name||'removed shift':'every shift')}</span></div><button class="btn danger" type="button" data-ms="brdel" data-id="${esc(b.id)}">Remove</button></div>`).join('')}
      <form data-msf="br" class="row"><input name="name" required maxlength="40" placeholder="e.g. Tea break" aria-label="Break name"><input name="min" type="number" min="1" max="240" required placeholder="Minutes" class="lsnum" aria-label="Minutes"><select name="shift" aria-label="Shift">${opt([['','Every shift'],...sh.map(s=>[s.id,s.name])])}</select><label class="chk"><input type="checkbox" name="paid"> Paid</label><button class="btn" type="submit">Add break</button></form></div>
    <div class="box" id="setJoin"><h3>Invite staff with a link</h3><p class="note" style="margin-top:0">Anyone with the link can send you their name and mobile number. Nobody is added until you press Add as staff on Home.</p>
      ${j?.on?`<p><input readonly value="${esc(url)}" aria-label="Joining link" style="width:100%"></p><div class="row"><button class="btn pri" type="button" data-ms="jcopy">Copy link</button>${link('https://wa.me/?text='+encodeURIComponent('Join '+tdscCompany()+' on our attendance app: '+url),'Share on WhatsApp')}<button class="btn" type="button" data-ms="jnew">New link</button><button class="btn danger" type="button" data-ms="joff">Turn off</button></div>`:'<button class="btn pri" type="button" data-ms="jnew">Turn on the link</button>'}</div>
    <div class="box"><h3>Delete all staff</h3><p class="note" style="margin-top:0">Removes every staff record, login and face. Download a backup first. This cannot be undone.</p>${MS.del?'<form data-msf="wipe" class="row"><input name="sure" placeholder="Type DELETE" aria-label="Type DELETE to confirm" autocomplete="off"><button class="btn danger" type="submit">Delete all staff</button></form>':'<button class="btn danger" type="button" data-ms="wipe">Delete all staff</button>'}</div>
    <p class="dt-msg" id="msMsg" role="status">${esc(MS.msg||'')}</p>`;
}
const redrawMore=t=>{MS.msg=t;document.activeElement?.blur();drawMoreSettings()};
$('moreSettings').addEventListener('click',async e=>{const b=e.target.closest('[data-ms]');if(!b)return;const {ms,id}=b.dataset;
  try{
    if(ms==='cfdel')await saveRules({customFields:X.rules.customFields.filter(c=>c.id!==id)});
    else if(ms==='brdel')await saveRules({breaks:X.rules.breaks.filter(c=>c.id!==id)});
    else if(ms==='jnew'){D.join={on:true,code:uid()};await db.doc('settings/join').set(D.join)}
    else if(ms==='joff'){D.join={on:false,code:''};await db.doc('settings/join').set(D.join)}
    else if(ms==='jcopy'){await navigator.clipboard.writeText(`${location.origin}/?join=${D.join.code}`);redrawMore('Link copied.');return}
    else if(ms==='wipe')MS.del=true;
    redrawMore('');
  }catch(er){redrawMore(why(er))}});
$('moreSettings').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements,k=e.target.dataset.msf;
  try{
    if(k==='cf')await saveRules({customFields:[...(X.rules.customFields||[]),{id:'c'+uid(),label:f.label.value.trim(),type:f.type.value}]});
    else if(k==='br')await saveRules({breaks:[...(X.rules.breaks||[]),{id:uid(),name:f.name.value.trim(),min:num(f.min.value),paid:f.paid.checked,shift:f.shift.value}]});
    else if(k==='wipe'){if(f.sure.value.trim()!=='DELETE'){redrawMore('Type DELETE in capital letters to confirm.');return}
      MS.del=false;let n=0;for(const s of T.staffList(true)){await host.api('DELETE',`/api/db/staff/${s.id}?forever=1`);n++}host.refresh('staff');redrawMore(`Deleted ${n} staff.`);return}
    redrawMore('Saved.');
  }catch(er){redrawMore(why(er))}});
$('setMenu').addEventListener('click',e=>{const b=e.target.closest('[data-jump]');if(b)$(b.dataset.jump).scrollIntoView({block:'start'})});

/* ================= Report list ================= */
const marks=(c)=>c.staff.flatMap(s=>c.dates.map(ds=>({s,ds,m:T.markOf(ds,s.id)})).filter(x=>x.m).map(x=>({...x,w:X.dayWork(s.id,x.ds,x.m)})));
const ST={P:'Present',A:'Absent',H:'Half day',LT:'Late',WO:'Week off',HL:'Holiday'},stText=m=>m.s==='L'?(m.half?'Half-day ':'')+m.lt+' leave':ST[m.s];
const who=s=>({'Staff ID':s.code||'',Name:s.name||staffName(s.id)});
const byId=id=>T.staff.get(id)||{id,name:'Former staff',code:''};
const inMonth=(c,d)=>String(d||'').startsWith(c.M);
const mineOnly=(c,list,key='staffId')=>list.filter(x=>(!c.br&&!c.dept)||c.ids.has(x[key]));
const payRows=c=>window.tdscPay.rows(c.M,c.br).filter(r=>!c.dept||r.department===c.dept);
const pw=r=>({'Staff ID':r.code,Name:r.name}),part=(r,k)=>num(r.sheet?.[k]);
const pfRow=r=>r.sheet?{wage:part(r,'basic'),cut:part(r,'epfDed'),er:0,adm:part(r,'admDed')}:{wage:num(r.pfWage),cut:num(r.pf),er:num(r.pfEr),adm:0};
const esiRow=r=>r.sheet?{wage:num(r.sheet.gross),cut:part(r,'esiDed'),er:0}:{wage:Math.max(0,num(r.gross)-num(r.lopAmount)+num(r.otPay)),cut:num(r.esi),er:num(r.esiEr)};
const info=(r,k)=>byId(r.staffId).info?.[k]||'';
const ctcCols=s=>{const c=ctc(s);return {Basic:c.basic,DA:c.da,HRA:c.hra,'Other allowances':c.other,'PF (company cost)':c.pf,'ESI (company cost)':c.esi,'EDLI and admin':c.admin,'Labour welfare fund':c.lwf,'CTC a month':c.total,'CTC a year':c.total*12}};
const visitsOf=(c,kind)=>mineOnly(c,[...D.visits.values()]).filter(v=>v.kind===kind&&inMonth(c,v.date)).sort((a,b)=>a.startAt-b.startAt);
const visitSum=(c,kind)=>Object.values(visitsOf(c,kind).reduce((o,v)=>{const r=o[v.staffId]||={...who(byId(v.staffId)),Count:0,'Hours':0,...(kind==='trip'&&{Km:0})};r.Count++;r.Hours=Math.round((r.Hours+(vMin(v)||0)/60)*10)/10;if(kind==='trip')r.Km=Math.round((r.Km+num(vKm(v)))*100)/100;return o},{}));
const visitDetail=(c,kind)=>visitsOf(c,kind).map(v=>({Date:v.date,...who(byId(v.staffId)),[kind==='trip'?'Trip':'Client']:v.title,Phone:v.phone,Purpose:v.purpose,Start:clock(v.startAt),End:clock(v.endAt),Minutes:vMin(v)??'',...(kind==='trip'&&{'Km entered':v.km??'','Km in a straight line':v.straightKm??''}),'Start place':v.start?mapLink(v.start):'','End place':v.end?mapLink(v.end):'',Notes:v.notes||''}));
const REPORTS=[
  ['Attendance',[
    ['summary','Attendance summary',c=>c.staff.map(s=>{const t=U.monthStats(s,c.M);return {...who(s),Branch:s.branch||'',Present:t.P,Absent:t.A,'Half day':t.H,'Paid leave':t.PL,'Unpaid leave':t.LWP,'Week off':t.WO,Holiday:t.HL,'Late days':t.late,'Overtime hours':hours(t.ot)}})],
    ['detail','Detailed attendance',c=>marks(c).map(({s,ds,m,w})=>({...who(s),Date:ds,Status:stText(m),In:m.in||'',Out:m.out||'',Shift:w.shift.name,'Hours worked':w.worked!=null?hours(w.worked):'','Late minutes':w.late,'Early minutes':w.early,'Overtime minutes':w.ot,'In place':m.inAt?.place||'','Out place':m.outAt?.place||''}))],
    ['daily','Daily attendance',c=>c.staff.map(s=>{const m=T.markOf(c.day,s.id),w=m&&X.dayWork(s.id,c.day,m);return {...who(s),Branch:s.branch||'',Status:m?stText(m):'Not marked',In:m?.in||'',Out:m?.out||'','Hours worked':w?.worked!=null?hours(w.worked):'','Late minutes':w?.late||0}}),'day'],
    ['roster','Company roster',c=>c.staff.map(s=>({...who(s),...Object.fromEntries(c.dates.map(ds=>[ds.slice(8)+' '+parse(ds).toLocaleDateString('en-IN',{weekday:'short'}),X.hol.has(ds)?'Holiday':!X.roster[ds]?.[s.id]&&X.isWeekOff(s.id,ds)?'Week off':X.shiftOf(s.id,ds).name]))}))],
    ['late','Late arrivals',c=>marks(c).filter(x=>x.w.lateDay).map(({s,ds,m,w})=>({...who(s),Date:ds,'Shift starts':w.shift.start,In:m.in||'','Late minutes':w.late}))],
    ['leave','Leave',c=>mineOnly(c,[...window.tdscLeave.reqs.values()],'employeeId').filter(r=>r.from<=c.M+'-31'&&r.to>=c.M+'-01').map(r=>({...who(byId(r.employeeId)),Type:r.type,From:r.from,To:r.to,Days:r.days,Status:r.status,Unpaid:r.unpaidDays||0,Reason:r.reason||'',Note:r.note||''}))],
    ['ot','Overtime',c=>marks(c).filter(x=>x.w.ot).map(({s,ds,m,w})=>({...who(s),Date:ds,In:m.in,Out:m.out,'Overtime minutes':w.ot,'Overtime hours':hours(w.ot)}))]]],
  ['Payroll',[
    ['slips','Pay slips',c=>payRows(c).map(r=>({...pw(r),Gross:r.sheet?r.sheet.gross:r.gross,'Net pay':r.net,Status:r.final?'Final':'Draft'})),'slips'],
    ['sheet','Salary sheet',c=>payRows(c).map(r=>({...pw(r),Branch:r.branch,'Paid days':r.paidDays,'Base pay':r.gross,'Loss of pay':r.lopAmount,Allowances:num(r.allowances)+sum(r.addPay)+num(r.extraPay),Overtime:num(r.otPay),Bonus:num(r.bonus),Fines:num(r.lateFine)+num(r.earlyFine),PF:num(r.pf),ESI:num(r.esi),'Professional tax':num(r.pt),'Other deductions':num(r.otherDeduction)+sum(r.addCut)+num(r.lwf)+part(r,'deposit'),'Advance recovered':num(r.advanceRecovered),'Net pay':r.net,Status:r.final?'Final':'Draft'}))],
    ['ctc','CTC breakdown',c=>c.staff.filter(s=>s.active!==false).map(s=>({...who(s),...ctcCols(s)}))],
    ['sheetctc','Salary sheet with CTC',c=>payRows(c).map(r=>({...pw(r),...(T.staff.has(r.staffId)?ctcCols(byId(r.staffId)):{}),'Paid days':r.paidDays,'Net pay':r.net}))],
    ['bonus','Incentive sheet',c=>payRows(c).filter(r=>num(r.bonus)).map(r=>({...pw(r),Incentive:r.bonus,Note:r.bonusNote||''}))],
    ['expense','Reimbursements',c=>mineOnly(c,[...D.expenses.values()]).filter(x=>inMonth(c,x.date)).map(x=>({...who(byId(x.staffId)),Date:x.date,For:x.kind,Amount:x.amount,Note:x.note||'',Status:EXST[x.status]}))],
    ['pf','Provident fund challan figures',c=>payRows(c).map(r=>[r,pfRow(r)]).filter(([,p])=>p.cut||p.er).map(([r,p])=>({...pw(r),UAN:info(r,'uan'),'PF account':info(r,'pfNo'),'PF wages':p.wage,'Cut from salary':p.cut,'Employer share':p.er,'EDLI and admin':p.adm,Total:p.cut+p.er+p.adm}))],
    ['esi','ESI',c=>payRows(c).map(r=>[r,esiRow(r)]).filter(([,p])=>p.cut||p.er).map(([r,p])=>({...pw(r),Wages:p.wage,'Cut from salary':p.cut,'Employer share':p.er,Total:p.cut+p.er}))],
    ['esichallan','ESI challan figures',c=>payRows(c).map(r=>[r,esiRow(r)]).filter(([,p])=>p.cut||p.er).map(([r,p])=>({'ESIC number':info(r,'esicNo'),Name:r.name,'Days paid':r.paidDays,'Monthly wages':p.wage,Total:p.cut+p.er}))],
    ['loan','Loans and advances',c=>payRows(c).filter(r=>num(r.advanceBefore)||num(r.advanceGiven)||num(r.advanceRecovered)||num(r.advanceBalance)).map(r=>({...pw(r),'Owed before':num(r.advanceBefore),'Given this month':num(r.advanceGiven)+part(r,'advPaid'),Recovered:num(r.advanceRecovered),'Still owed':num(r.advanceBalance),Note:r.advanceNote||''}))],
    ['tax','Tax deduction (professional tax)',c=>payRows(c).filter(r=>num(r.pt)).map(r=>({...pw(r),PAN:info(r,'pan'),'Professional tax':r.pt}))]]],
  ['Notes',[['notes','Notes',c=>mineOnly(c,[...X.notes.values()]).filter(n=>inMonth(c,n.at)).map(n=>({Date:n.at.slice(0,10),...who(byId(n.staffId)),Note:n.text})),,'admin']]],
  ['Employee list',[['people','Employee list',c=>c.staff.map(s=>({...who(s),Mobile:s.phone||'',Designation:s.role||'',Department:s.department||'',Branch:s.branch||'',Joined:s.joinDate||'',Status:s.active===false?'Inactive':'Working',Permission:X.ROLES[s.access||'staff'],...Object.fromEntries(INFO.map(([k,l])=>[l,s.info?.[k]||''])),...Object.fromEntries((X.rules.customFields||[]).map(f=>[f.label,s.custom?.[f.id]??'']))})),'now']]],
  ['CRM',[['meetd','Meetings, detailed',c=>visitDetail(c,'meeting')],['meets','Meetings, summary',c=>visitSum(c,'meeting')],['tripd','Trips, detailed',c=>visitDetail(c,'trip')],['trips','Trips, summary',c=>visitSum(c,'trip')]]],
];
const reportOf=id=>REPORTS.flatMap(g=>g[1]).find(r=>r[0]===id);
function reportData(){
  const [id,title,make,kind]=reportOf($('rlPick').value),M=U.RP.month,br=$('rpBranch').value,dept=$('rlDept').value,day=$('rlDay').value||todayStr(),n=daysIn(M);
  const staff=U.staffIn(br,true).filter(s=>(!dept||s.department===dept)&&(kind==='now'?!s.deletedOn:s.active!==false||[...Array(n)].some((_,i)=>T.markOf(M+'-'+pad(i+1),s.id))));
  // Everyone in the branch and department, so records of people who have since left still count.
  const ids=new Set(U.staffIn(br,true).filter(s=>!dept||s.department===dept).map(s=>s.id));
  const c={M,br,dept,day,staff,ids,dates:[...Array(n)].map((_,i)=>M+'-'+pad(i+1))};
  return {id,title,kind,rows:make(c),name:`TDSC ${title} ${kind==='now'?todayStr():kind==='day'?day:M}${br?' '+br:''}`.replace(/[^\w .-]/g,'')};
}
function drawReportList(){
  U.opts($('rlPick'),REPORTS.map(([g,l])=>{const o=l.filter(r=>r[4]!=='admin'||isAdmin());return o.length?`<optgroup label="${esc(g)}">${opt(o.map(r=>[r[0],r[1]]))}</optgroup>`:''}).join(''));
  U.opts($('rlDept'),'<option value="">All departments</option>'+opt([...new Set(T.staffList(true).map(s=>s.department).filter(Boolean))].sort()));
  if(!$('rlDay').value)$('rlDay').value=todayStr();
  const kind=reportOf($('rlPick').value)[3];$('rlDayL').hidden=kind!=='day';$('rlSlips').hidden=kind!=='slips';
  T.watchMonth(U.RP.month);if(kind==='day')T.watchMonth($('rlDay').value.slice(0,7));
  const {rows,title}=reportData(),cols=rows.length?Object.keys(rows[0]):[];
  $('rlXlsx').disabled=$('rlCsv').disabled=!rows.length;
  $('rlNote').textContent=!rows.length?`Nothing to show in ${title} for this choice.`:/challan/.test(title)?`${rows.length} rows. These are the figures to type into the challan, not a file the EPFO or ESIC site accepts. Check them with your accountant.`:`${rows.length} row${rows.length===1?'':'s'}${rows.length>100?', the first 100 shown here':''}.`;
  $('rlTable').innerHTML=rows.length?`<div class="scroll" tabindex="0" role="region" aria-label="${esc(title)}"><table class="rl"><thead><tr>${cols.map(k=>`<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,100).map(r=>`<tr>${cols.map(k=>{const v=r[k];return `<td${typeof v==='number'?' class="num"':''}>${/^https:/.test(v)?`<a href="${esc(v)}" target="_blank" rel="noopener">Map</a>`:esc(typeof v==='number'?v.toLocaleString('en-IN'):v)}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`:'';
}
async function saveReport(type){
  const {rows,name,title}=reportData();
  try{
    const XL=await X.loadLib('vendor/xlsx-0.18.5.js','XLSX'),ws=XL.utils.json_to_sheet(rows);
    // The mark at the start makes Excel read Hindi and ₹ in a CSV correctly.
    if(type==='csv')await host.downloads.save({filename:name+'.csv',data:new Blob(['\ufeff'+XL.utils.sheet_to_csv(ws)],{type:'text/csv'})});
    else{ws['!cols']=Object.keys(rows[0]).map(k=>({wch:Math.min(40,Math.max(k.length,...rows.slice(0,200).map(r=>String(r[k]??'').length))+2)}));const wb=XL.utils.book_new();XL.utils.book_append_sheet(wb,ws,title.replace(/[\\/?*[\]:]/g,' ').slice(0,31));await host.downloads.save({filename:name+'.xlsx',data:new Blob([XL.write(wb,{bookType:'xlsx',type:'array'})])})}
    U.say('rpMsg','');
  }catch(er){U.say('rpMsg','The report could not be made. Check your connection and try again.')}
}
$('rlXlsx').addEventListener('click',()=>saveReport('xlsx'));$('rlCsv').addEventListener('click',()=>saveReport('csv'));
$('rlSlips').addEventListener('click',()=>{const c={M:U.RP.month,br:$('rpBranch').value,dept:$('rlDept').value},l=payRows(c);if(l.length)host.downloads.save({filename:`TDSC payslips ${c.M}.html`,data:window.tdscPay.slipFile(l,tdscCompany()+' payslips '+mName(c.M))})});
for(const id of ['rlPick','rlDept','rlDay'])$(id).addEventListener('change',drawReportList);
for(const id of ['rpMonth','rpBranch'])$(id).addEventListener('change',drawReportList);
for(const id of ['rpPrev','rpNext'])$(id).addEventListener('click',drawReportList);

/* ================= Joining from the link ================= */
const joinCode=new URLSearchParams(location.search).get('join');
if(joinCode){
  host.ready.then(async me=>{if(me.role)return;$('lgForm').hidden=true;$('jnForm').hidden=false;
    try{const {company}=await host.api('GET','/api/join?code='+encodeURIComponent(joinCode));$('jnTitle').textContent='Join '+company}
    catch(e){$('jnErr').textContent=e.code==='bad_join_code'?'This link no longer works. Ask your office for a new one.':'No connection. Open the link again.';$('jnSend').disabled=true}});
  $('jnForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements;$('jnSend').disabled=true;$('jnErr').textContent='';
    try{await host.api('POST','/api/join',{code:joinCode,name:f.name.value,phone:f.phone.value,role:f.role.value,email:f.email.value});$('jnForm').innerHTML='<h2>Request sent</h2><p>Your office will add you and send you the link and PIN to sign in.</p>'}
    catch(er){$('jnSend').disabled=false;$('jnErr').textContent=er.code==='invalid_record'?'Fill in your name and a 10-digit mobile number.':'Could not send. Try again in a while.'}});
}

/* ================= drawing ================= */
function draw(){
  if(!started)return;const v=T.S.view;if(!X.can(v))return;
  if(v==='home'){drawAlerts()}
  else if(v==='me')drawMine();
  else if(v==='users')drawUsers();
  else if(v==='news')drawNews();
  else if(v==='expenses')drawExpenses();
  else if(v==='visits')drawVisits();
  else if(v==='reports')drawReportList();
  else if(v==='settings')drawMoreSettings();
  else if(v==='person'&&U.Pn.tab==='det'&&person())X.drawDetails(person(),$('psBody'));
  if(isAdmin()&&T.staffLoaded()&&D.joins.size)clearJoined();
}
addEventListener('tdsc:render',()=>{start();draw()});
if(window.tdsc){start();draw()}
}
