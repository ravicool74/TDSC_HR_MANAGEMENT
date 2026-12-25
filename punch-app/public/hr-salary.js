/* ---------- Salary tab (salary thread) ---------- */
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const num=v=>{const n=Number(v);return isFinite(n)?n:0};
const r2=n=>Math.round(n*100)/100;
const rs=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2});
const nowMonth=()=>{const d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)};
const mName=M=>{const [y,m]=M.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString('en-IN',{month:'long',year:'numeric'})};
const key=(sid,M)=>sid+'_'+M;
const P={branch:'',month:nowMonth(),extras:new Map(),payroll:new Map(),subs:false,edit:null,slip:null,ask:false,off:false,dl:null,msg:''};
let T=null;
P.dl=window.tdscHost.downloads;

function note(t){P.msg=t||'';const el=$('payMsg');if(el){el.textContent=P.msg;el.style.display=P.msg?'block':'none'}}
function subscribe(){
  if(P.subs||!T?.db)return;P.subs=true;
  for(const [col,map] of [['payExtras',P.extras],['payroll',P.payroll]])
    T.db.collection(col).onSnapshot(snap=>{map.clear();for(const d of snap.docs)map.set(d.id,d.data());if(T.S.view==='salary')draw()},
      e=>note((col==='payroll'?'Finalised payslips':'Bonuses and advances')+' could not load ('+e.code+').'));
}

/* Advance still owed before month M: advances given in earlier months minus recoveries in earlier finalised payslips. */
function advBefore(sid,M){
  let b=0;
  for(const x of P.extras.values())if(x.staffId===sid&&x.month<M)b+=num(x.advance);
  for(const x of P.payroll.values())if(x.staffId===sid&&x.month<M)b-=num(x.advanceRecovered);
  return r2(Math.max(0,b));
}
/* Pay rules: day rate = monthly salary / days in month (owner's choice).
   Absent = 1 day cut, half day = 0.5, LWP = 1 (0.5 if half), days before joining = 1.
   Present, late, paid leave (CL/SL/PL), weekly off and unmarked days are paid. */
function calc(s,M){
  const X=window.tdscX,R=X.rules,pt=s.payType||'monthly';
  const [y,m]=M.split('-').map(Number),n=new Date(y,m,0).getDate();
  const c={P:0,LT:0,H:0,A:0,paidLeave:0,LWP:0,WO:0,HL:0,none:0,pre:0};let lop=0;
  let lateDays=0,lateMin=0,earlyDays=0,earlyMin=0,otMin=0,hours=0,work=0,lenSum=0,lenN=0;
  for(let d=1;d<=n;d++){
    const ds=M+'-'+pad(d);
    if(s.joinDate&&ds<s.joinDate){c.pre++;lop+=1;continue}
    const k=T.markOf(ds,s.id),w=X.dayWork(s.id,ds,k);lenSum+=w.len;lenN++;
    const fullH=w.len/60;
    if(!k){c.none++;continue}
    if(k.s==='A'){c.A++;lop+=1}
    else if(k.s==='H'){c.H++;lop+=.5;work+=.5;hours+=w.worked!=null?w.worked/60:fullH/2}
    else if(k.s==='L'){const f=k.half?.5:1;if(k.lt==='LWP'){c.LWP+=f;lop+=f}else{c.paidLeave+=f;work+=f;hours+=fullH*f}
      if(k.half){work+=.5;hours+=w.worked!=null?w.worked/60:fullH/2}}
    else if(k.s==='P'||k.s==='LT'){c[k.s]++;work+=1;hours+=w.worked!=null?w.worked/60:fullH;otMin+=w.ot}
    else if(k.s==='WO')c.WO++;
    else if(k.s==='HL'){c.HL++;if(R.holidayPaidDaily){work+=1;hours+=fullH}}
    if(w.lateDay&&k.s!=='L'){lateDays++;lateMin+=w.late}
    if(w.earlyDay){earlyDays++;earlyMin+=w.early}
  }
  const shiftH=(lenN?lenSum/lenN:480)/60||8;
  let gross,rate,lopAmount=0,hourRate,fullMonth;
  if(pt==='daily'){rate=num(s.payRate);gross=Math.round(rate*work);hourRate=rate/shiftH;fullMonth=gross}
  else if(pt==='hourly'){rate=num(s.payRate);hours=r2(hours);gross=Math.round(rate*hours);hourRate=rate;fullMonth=gross}
  else{fullMonth=pt==='weekly'?Math.round(num(s.payRate)*n/7):num(s.monthlySalary);rate=fullMonth/n;gross=fullMonth;lopAmount=Math.min(gross,Math.round(lop*rate));hourRate=rate/shiftH}
  const otPay=R.otOn?Math.round(otMin/60*hourRate*num(R.otMult)):0;
  const lateFine=R.fineOn?Math.round(Math.max(0,lateDays-num(R.lateFree))*num(R.lateFineDay)+lateMin*num(R.lateFineMin)):0;
  const earlyFine=R.fineOn?Math.round(earlyDays*num(R.earlyFineDay)+earlyMin*num(R.earlyFineMin)):0;
  const x=P.extras.get(key(s.id,M))||{};
  const bonus=num(x.bonus),other=num(x.otherDeduction),given=num(x.advance),before=advBefore(s.id,M),due=r2(before+given);
  const earnedGross=Math.max(0,gross-lopAmount+otPay);
  let bk=null,pfWage=earnedGross;const B=s.breakup;
  if(B&&pt==='monthly'){const L=[['Basic',B.basic],['Dearness allowance (DA)',B.da],['House rent allowance (HRA)',B.hra],['Conveyance',B.conv],['Special allowance',B.spec],['Other allowance',B.other]].filter(x=>num(x[1])>0).map(x=>[x[0],num(x[1])]);
    const sum=L.reduce((a,x)=>a+x[1],0);if(L.length&&sum<=fullMonth+0.5){if(fullMonth-sum>=1)L.push(['Balance allowance',Math.round(fullMonth-sum)]);bk=L;pfWage=(num(B.basic)+num(B.da))*(gross?(gross-lopAmount)/gross:0)}}
  const pfBase=num(R.pfCap)>0?Math.min(pfWage,num(R.pfCap)):pfWage;
  const pf=s.pf?Math.round(pfBase*num(R.pfRate)/100):0,pfEr=s.pf?Math.round(pfBase*num(R.pfEr)/100):0;
  const esiOk=!!s.esi&&fullMonth<=num(R.esiLimit);
  const esi=esiOk?Math.ceil(earnedGross*num(R.esiRate)/100):0,esiEr=esiOk?Math.ceil(earnedGross*num(R.esiEr)/100):0;
  const ptax=s.pt&&earnedGross>=num(R.ptMin)?num(R.ptAmt):0;
  const earned=Math.max(0,earnedGross+bonus-other-lateFine-earlyFine-pf-esi-ptax);
  let rec=(x.recover===null||x.recover===undefined||x.recover==='')?due:Math.min(due,num(x.recover));
  rec=r2(Math.min(rec,earned));
  const noSalary=pt==='monthly'?(s.monthlySalary==null||s.monthlySalary===''):(s.payRate==null||s.payRate==='');
  return {staffId:s.id,code:s.code||'',name:s.name||'',role:s.role||'',department:s.department||'',branch:s.branch||'',joinDate:s.joinDate||'',
    month:M,days:n,counts:c,lopDays:lop,paidDays:n-lop,dayRate:r2(rate),gross,lopAmount,bonus,bonusNote:x.bonusNote||'',
    payType:pt,payRate:num(s.payRate),workDays:work,hours:r2(hours),otMin:Math.round(otMin),otPay,lateDays,lateMin:Math.round(lateMin),lateFine,earlyDays,earlyMin:Math.round(earlyMin),earlyFine,
    pf,pfEr,esi,esiEr,pt:ptax,breakup:bk,
    otherDeduction:other,otherNote:x.otherNote||'',advanceBefore:before,advanceGiven:given,advanceNote:x.advanceNote||'',
    advanceRecovered:rec,advanceBalance:r2(due-rec),net:r2(earned-rec),noSalary};
}
function rows(M=P.month,br=P.branch){
  const out=[];
  for(const s of T.staffList(true)){
    const fin=P.payroll.get(key(s.id,M));
    if(fin){if(!br||fin.branch===br||(!fin.branch&&s.branch===br))out.push({...fin,final:true});continue}
    if(s.active===false&&!P.off)continue;
    if(br&&s.branch!==br)continue;
    if(s.joinDate&&s.joinDate>M+'-31')continue;
    out.push(calc(s,M));
  }
  for(const [k,f] of P.payroll)if(f.month===M&&!T.staff.has(f.staffId)&&(!br||f.branch===br))out.push({...f,final:true}); // deleted staff
  return out;
}

/* ---------- amount in words (Indian system) ---------- */
const ONES=['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const TENS=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
function w99(n){return n<20?ONES[n]:TENS[Math.floor(n/10)]+(n%10?'-'+ONES[n%10]:'')}
function w999(n){const h=Math.floor(n/100),r=n%100;return (h?ONES[h]+' hundred'+(r?' and ':''):'')+(r?w99(r):'')}
function words(x){
  let n=Math.round(x);if(!n)return 'Zero rupees only';
  const parts=[];const cr=Math.floor(n/1e7);n%=1e7;const l=Math.floor(n/1e5);n%=1e5;const t=Math.floor(n/1e3);n%=1e3;
  if(cr)parts.push(w999(cr)+' crore');if(l)parts.push(w99(l)+' lakh');if(t)parts.push(w99(t)+' thousand');if(n)parts.push(w999(n));
  const s=parts.join(' ')+' rupees only';return s[0].toUpperCase()+s.slice(1);
}

/* ---------- payslip markup (shared by preview and download) ---------- */
function slipBody(r){
  const c=r.counts||{};
  const pt=r.payType||'monthly',dur=m=>{m=Math.round(m||0);const h=Math.floor(m/60);return (h?h+'h ':'')+(m%60)+'m'};
  const basic=pt==='daily'?`Wages (${r.workDays} day${r.workDays===1?'':'s'} × ${rs(r.payRate)})`:pt==='hourly'?`Wages (${r.hours} hours × ${rs(r.payRate)})`:pt==='weekly'?`Weekly wage (${rs(r.payRate)} a week)`:'Monthly salary';
  const earn=[...(r.breakup&&r.breakup.length?r.breakup:[[basic,r.gross]]),r.otPay?['Overtime ('+dur(r.otMin)+')',r.otPay]:null,r.bonus?['Bonus'+(r.bonusNote?' ('+r.bonusNote+')':''),r.bonus]:null].filter(Boolean);
  const ded=[r.lopAmount?['Loss of pay ('+r.lopDays+' day'+(r.lopDays===1?'':'s')+')',r.lopAmount]:null,
    r.lateFine?['Late fine ('+r.lateDays+' late day'+(r.lateDays===1?'':'s')+')',r.lateFine]:null,
    r.earlyFine?['Early leaving fine ('+r.earlyDays+' day'+(r.earlyDays===1?'':'s')+')',r.earlyFine]:null,
    r.pf?['Provident fund (PF)',r.pf]:null,r.esi?['ESI',r.esi]:null,r.pt?['Professional tax',r.pt]:null,
    r.otherDeduction?['Other deduction'+(r.otherNote?' ('+r.otherNote+')':''),r.otherDeduction]:null,
    r.advanceRecovered?['Advance recovered',r.advanceRecovered]:null].filter(Boolean);
  const tE=earn.reduce((a,x)=>a+x[1],0),tD=ded.reduce((a,x)=>a+x[1],0);
  const li=a=>a.map(([k,v])=>`<tr><td>${esc(k)}</td><td class="n">${esc(rs(v))}</td></tr>`).join('')||'<tr><td>None</td><td class="n">₹0</td></tr>';
  const att=[['Days in month',r.days],pt==='daily'?['Days worked',r.workDays]:pt==='hourly'?['Hours worked',r.hours]:['Paid days',r.paidDays],['Present',c.P],['Late',c.LT],['Half day',c.H],['Absent',c.A],['Paid leave',c.paidLeave],['Unpaid leave (LWP)',c.LWP],['Weekly off',c.WO],['Holiday',c.HL||0],['Not marked'+(pt==='daily'||pt==='hourly'?'':' (paid)'),c.none],r.otMin?['Overtime',dur(r.otMin)]:null,r.lateDays?['Late days',r.lateDays]:null,c.pre?['Before joining',c.pre]:null].filter(Boolean);
  return `<div class="ps">
  <div class="ps-hd">${window.tdscLogo?`<img src="${window.tdscLogo}" alt="" style="width:54px;height:51px;background:#fff;border-radius:8px;padding:2px">`:''}<div style="flex:1"><b>${esc(window.tdscX?.rules.coName||'TDSC')}</b><span>Payslip for ${esc(mName(r.month))}${r.branch?' · '+esc(r.branch):''}</span></div><div class="ps-st">${r.final?'Final':'Draft, not finalised'}</div></div>
  <table class="ps-id"><tr><td>Name</td><td><b>${esc(r.name)}</b></td><td>Staff ID</td><td>${esc(r.code)}</td></tr>
  <tr><td>Role</td><td>${esc(r.role)}</td><td>Department</td><td>${esc(r.department)}</td></tr>
  <tr><td>Joined</td><td>${esc(r.joinDate)}</td><td>Pay per day</td><td>${esc(rs(r.dayRate))}</td></tr></table>
  <div class="ps-att">${att.map(([k,v])=>`<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
  <div class="ps-two"><table><thead><tr><th>Earnings</th><th class="n">Amount</th></tr></thead><tbody>${li(earn)}</tbody><tfoot><tr><td>Total earnings</td><td class="n">${esc(rs(tE))}</td></tr></tfoot></table>
  <table><thead><tr><th>Deductions</th><th class="n">Amount</th></tr></thead><tbody>${li(ded)}</tbody><tfoot><tr><td>Total deductions</td><td class="n">${esc(rs(tD))}</td></tr></tfoot></table></div>
  <div class="ps-net"><span>Net pay</span><b>${esc(rs(r.net))}</b><i>${esc(words(r.net))}</i></div>
  ${(r.advanceBefore||r.advanceGiven||r.advanceBalance)?`<p class="ps-adv">Advance: ${esc(rs(r.advanceBefore))} owed before this month, ${esc(rs(r.advanceGiven))} given this month${r.advanceNote?' ('+esc(r.advanceNote)+')':''}, ${esc(rs(r.advanceRecovered))} recovered, <b>${esc(rs(r.advanceBalance))} still owed</b>.</p>`:''}
  ${(r.pfEr||r.esiEr)?`<p class="ps-adv">Employer also pays: ${r.pfEr?'PF '+esc(rs(r.pfEr)):''}${r.pfEr&&r.esiEr?', ':''}${r.esiEr?'ESI '+esc(rs(r.esiEr)):''}. This is not cut from the employee's pay.</p>`:''}
  <div class="ps-sign"><div>Employee signature</div><div>Authorised signatory</div></div></div>`;
}
const SLIPCSS=`.ps{max-width:780px;margin:0 auto 24px;border:2px solid #0b0b0b;border-radius:12px;overflow:hidden;background:#fff;color:#0b0b0b;font:15px/1.45 "Schibsted Grotesk",system-ui,sans-serif;break-inside:avoid;page-break-after:always}
.ps-hd{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#00a86b;color:#04140d;padding:14px 18px}
.ps-hd b{display:block;font-size:clamp(18px,3.4vw,26px);line-height:1.1}.ps-st{font-weight:700;font-size:14px}
.ps table{width:100%;border-collapse:collapse}.ps td,.ps th{padding:6px 10px;border-bottom:1px solid #e3e6e4;text-align:left;font-size:14px}
.ps .n{text-align:right;font-variant-numeric:tabular-nums}.ps-id td:nth-child(odd){color:#5b615e;width:18%}
.ps-att{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));border-bottom:1px solid #e3e6e4}
.ps-att div{padding:8px 10px;border-right:1px solid #e3e6e4}.ps-att span{display:block;font-size:12px;color:#5b615e}.ps-att b{font-size:18px}
.ps-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}.ps-two table:first-child{border-right:1px solid #e3e6e4}
.ps th{background:#f6f8f7;font-size:13px}.ps tfoot td{font-weight:700;border-bottom:0}
.ps-net{background:#ffd6e0;color:#5a1a2b;padding:14px 18px;display:grid;grid-template-columns:auto 1fr;gap:2px 14px;align-items:baseline}
.ps-net b{font-size:32px;justify-self:end}.ps-net i{grid-column:1/-1;font-style:normal;font-size:14px}
.ps-adv{margin:0;padding:10px 18px;font-size:14px;border-top:1px solid #e3e6e4}
.ps-sign{display:grid;grid-template-columns:1fr 1fr;gap:40px;padding:48px 18px 14px}.ps-sign div{border-top:1px solid #0b0b0b;padding-top:4px;font-size:13px;color:#5b615e}`;
function slipFile(list,title){
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;padding:24px 12px;background:#fff}${SLIPCSS}.pr{display:block;margin:0 auto 18px;padding:10px 20px;font:600 16px system-ui;border:0;border-radius:10px;background:#0b0b0b;color:#fff;cursor:pointer}@media print{.pr{display:none}body{padding:0}.ps{margin-bottom:0}}</style></head>
<body><button class="pr" onclick="print()">Print or save as PDF</button>${list.map(slipBody).join('')}<\/body><\/html>`;
}
async function save(filename,data){
  if(!P.dl){note('Downloads are not available in this view.');return}
  try{await P.dl.save({filename,data});note('')}
  catch(e){if(e?.code!=='declined')note('Could not save the file ('+(e?.code||'error')+').')}
}
function csv(list){
  const h=['Staff ID','Name','Role','Department','Branch','Pay type','Days in month','Paid days','Days worked','Hours worked','Loss of pay days','Base pay','Loss of pay','Overtime minutes','Overtime pay','Bonus','Late fine','Early leaving fine','PF','ESI','Professional tax','Other deduction','Advance given','Advance recovered','Advance still owed','Net pay','Employer PF','Employer ESI','Status'];
  const q=v=>{const s=String(v??'');return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
  return [h,...list.map(r=>[r.code,r.name,r.role,r.department,r.branch,r.payType||'monthly',r.days,r.paidDays,r.workDays??'',r.hours??'',r.lopDays,r.gross,r.lopAmount,r.otMin||0,r.otPay||0,r.bonus,r.lateFine||0,r.earlyFine||0,r.pf||0,r.esi||0,r.pt||0,r.otherDeduction,r.advanceGiven,r.advanceRecovered,r.advanceBalance,r.net,r.pfEr||0,r.esiEr||0,r.final?'Final':'Draft'])].map(a=>a.map(q).join(',')).join('\n');
}

/* ---------- draw ---------- */
function draw(){
  if(!T)return;
  $('pMonth').value=P.month;$('pOff').checked=P.off;window.tdscX?.watchRoster?.(P.month);
  {const brs=window.tdscX?.rules.branches||[],bs=$('pBranch'),bh='<option value="">All branches</option>'+brs.map(b=>`<option>${esc(b)}</option>`).join('');
   if(bs.dataset.h!==bh){bs.innerHTML=bh;bs.dataset.h=bh}if(!brs.includes(P.branch))P.branch='';bs.value=P.branch;bs.hidden=!brs.length}
  const list=rows(),M=P.month;
  const tot=k=>list.reduce((a,r)=>a+num(r[k]),0);
  const open=list.filter(r=>!r.final&&!r.noSalary),unmarked=list.filter(r=>!r.final).reduce((a,r)=>a+(r.counts?.none||0),0);
  $('pSum').innerHTML=[['Staff',list.length],['Base pay',rs(tot('gross'))],['Loss of pay',rs(tot('lopAmount'))],['Overtime',rs(tot('otPay'))],['Bonuses',rs(tot('bonus'))],['Fines',rs(tot('lateFine')+tot('earlyFine'))],['PF, ESI and PT',rs(tot('pf')+tot('esi')+tot('pt'))],['Advances recovered',rs(tot('advanceRecovered'))]]
    .map(([k,v])=>`<div><b>${esc(v)}</b><span>${k}</span></div>`).join('')+`<div class="pk"><b>${esc(rs(tot('net')))}</b><span>Net pay · ${esc(mName(M))}</span></div>`;
  $('pFin').hidden=!open.length;$('pFin').textContent='Finalise '+open.length+' payslip'+(open.length===1?'':'s');
  $('pAsk').classList.toggle('on',P.ask&&open.length>0);
  $('pAskT').textContent=`Finalise ${open.length} payslip${open.length===1?'':'s'} for ${mName(M)}? This saves the amounts as they are now and records advance recoveries. You can reopen a payslip later.`;
  for(const id of ['pCsv','pAll'])$(id).hidden=!P.dl||!list.length;
  $('pWarn').textContent=unmarked?`${unmarked} staff-day${unmarked===1?' is':'s are'} not marked yet in ${mName(M)}. Monthly and weekly staff are paid for them, daily and hourly staff are not; mark them in Attendance.`:'';
  if(!T.staffList(true).length){$('pList').innerHTML=`<div class="empty"><b>No staff yet</b><p class="note">Add staff with their monthly salary in the Staff tab, then their pay appears here.</p></div>`;$('pSlip').innerHTML='';return}
  $('pList').innerHTML=`<div class="scroll"><table class="stack"><thead><tr><th>ID</th><th>Name</th><th style="text-align:end">Base pay</th><th style="text-align:end">Paid days</th><th style="text-align:end">Loss of pay</th><th style="text-align:end">Overtime and bonus</th><th style="text-align:end">Fines and statutory</th><th style="text-align:end">Advance cut</th><th style="text-align:end">Net pay</th><th></th></tr></thead><tbody>${
    list.map(r=>`<tr class="${P.slip===r.staffId?'psel':''}"><td>${esc(r.code)}</td><td><b>${esc(r.name)}</b> ${r.final?'<span class="tag fin">Final</span>':r.noSalary?'<span class="tag">No salary set</span>':''}</td>
    <td class="num">${esc(rs(r.gross))}</td><td class="num">${(r.payType||'monthly')==='hourly'?esc(r.hours)+' h':(r.payType||'monthly')==='daily'?esc(r.workDays)+' days':esc(r.paidDays)+' / '+esc(r.days)}</td><td class="num">${esc(rs(r.lopAmount))}</td><td class="num">${esc(rs(num(r.otPay)+num(r.bonus)))}</td><td class="num">${esc(rs(num(r.lateFine)+num(r.earlyFine)+num(r.pf)+num(r.esi)+num(r.pt)))}</td>
    <td class="num">${esc(rs(r.advanceRecovered))}${r.advanceBalance?`<br><small class="note">${esc(rs(r.advanceBalance))} left</small>`:''}</td><td class="num"><b>${esc(rs(r.net))}</b></td>
    <td><div class="row" style="justify-content:end">${r.final?`<button class="btn" data-reopen="${esc(r.staffId)}">Reopen</button>`:`<button class="btn" data-extra="${esc(r.staffId)}">Bonus / advance</button>`}<button class="btn" data-slip="${esc(r.staffId)}">Payslip</button></div></td></tr>`).join('')
  }</tbody></table></div>`;
  const sr=list.find(r=>r.staffId===P.slip);
  $('pSlip').innerHTML=sr?`<div class="bar" style="margin-top:28px"><h2>Payslip · ${esc(sr.name)}</h2><div class="row">${P.dl?`<button class="btn pri" data-dlslip="${esc(sr.staffId)}">Download payslip</button>`:''}<button class="btn" data-close="1">Close</button></div></div>${slipBody(sr)}`:'';
}
function openEdit(sid){
  P.edit=sid;const s=T.staff.get(sid);if(!s){closeEdit();return}
  const x=P.extras.get(key(sid,P.month))||{},r=calc(s,P.month);
  $('pEdit').innerHTML=`<form id="peForm" class="peform" autocomplete="off"><h2>${esc(s.name)} · ${esc(mName(P.month))}</h2>
  <div class="grid">
   <label>Bonus (₹)<input id="peBonus" type="number" min="0" step="1" inputmode="numeric" value="${esc(x.bonus??'')}"></label>
   <label>Bonus note<input id="peBonusNote" maxlength="60" placeholder="e.g. Diwali bonus" value="${esc(x.bonusNote||'')}"></label>
   <label>Advance given this month (₹)<input id="peAdv" type="number" min="0" step="1" inputmode="numeric" value="${esc(x.advance??'')}"></label>
   <label>Advance note<input id="peAdvNote" maxlength="60" placeholder="e.g. given on 10th" value="${esc(x.advanceNote||'')}"></label>
   <label>Recover from this salary (₹)<input id="peRec" type="number" min="0" step="1" inputmode="numeric" placeholder="All owed: ${esc(rs(r.advanceBefore+r.advanceGiven))}" value="${esc(x.recover??'')}"></label>
   <label>Other deduction (₹)<input id="peOther" type="number" min="0" step="1" inputmode="numeric" value="${esc(x.otherDeduction??'')}"></label>
   <label>Deduction note<input id="peOtherNote" maxlength="60" placeholder="e.g. uniform" value="${esc(x.otherNote||'')}"></label>
  </div>
  <p class="note">Advance owed before ${esc(mName(P.month))}: <b>${esc(rs(r.advanceBefore))}</b>. Leave "Recover" empty to take back everything owed, or enter 0 to skip this month.</p>
  <div class="row"><button class="btn pri" type="submit" id="peSave">Save</button><button class="btn" type="button" id="peCancel">Cancel</button></div></form>`;
  $('peBonus').focus();
}
function closeEdit(){P.edit=null;$('pEdit').innerHTML=''}
async function saveEdit(){
  const sid=P.edit,v=id=>$(id).value.trim(),n=id=>v(id)===''?null:Math.max(0,Number(v(id)));
  const rec={staffId:sid,month:P.month,bonus:n('peBonus'),bonusNote:v('peBonusNote'),advance:n('peAdv'),advanceNote:v('peAdvNote'),recover:n('peRec'),otherDeduction:n('peOther'),otherNote:v('peOtherNote'),updatedAt:new Date().toISOString()};
  $('peSave').disabled=true;
  try{await T.db.doc('payExtras/'+key(sid,P.month)).set(rec);P.extras.set(key(sid,P.month),rec);closeEdit();note('');draw()}
  catch(e){note('Could not save ('+(e?.code||'error')+'). Please try again.');$('peSave').disabled=false}
}
async function finalise(){
  const list=rows().filter(r=>!r.final&&!r.noSalary);P.ask=false;
  try{
    for(const r of list){const {final,noSalary,...doc}=r;doc.finalisedAt=new Date().toISOString();await T.db.doc('payroll/'+key(r.staffId,P.month)).set(doc);P.payroll.set(key(r.staffId,P.month),doc)}
    note('');
  }catch(e){note('Some payslips could not be finalised ('+(e?.code||'error')+'). Please try again.')}
  draw();
}

/* ---------- events ---------- */
addEventListener('tdsc:render',e=>{
  if(!window.tdsc)return;T=window.tdsc;subscribe();
  if(e.detail?.view==='salary'){T.watchMonth(P.month);draw()}
});
const shift=k=>{const [y,m]=P.month.split('-').map(Number),d=new Date(y,m-1+k,1);P.month=d.getFullYear()+'-'+pad(d.getMonth()+1);P.ask=false;closeEdit();T?.watchMonth(P.month);draw()};
$('pPrev').addEventListener('click',()=>shift(-1));$('pNext').addEventListener('click',()=>shift(1));
$('pMonth').addEventListener('change',e=>{if(e.target.value){P.month=e.target.value;P.ask=false;closeEdit();T?.watchMonth(P.month);draw()}});
$('pOff').addEventListener('change',e=>{P.off=e.target.checked;draw()});
$('pBranch').addEventListener('change',e=>{P.branch=e.target.value;draw()});
window.tdscPay={P,calc,rows,advBefore,key,slipBody,slipFile,openEdit,draw:()=>{if(T?.S.view==='salary')draw()},watch:()=>{if(window.tdsc){T=window.tdsc;subscribe()}}};
$('pFin').addEventListener('click',()=>{P.ask=true;draw()});
$('pAskNo').addEventListener('click',()=>{P.ask=false;draw()});
$('pAskYes').addEventListener('click',finalise);
$('pCsv').addEventListener('click',()=>save('TDSC salary register '+P.month+'.csv',csv(rows())));
$('pAll').addEventListener('click',()=>{const l=rows().filter(r=>!r.noSalary);save('TDSC payslips '+P.month+'.html',slipFile(l,'TDSC payslips '+mName(P.month)))});
$('view-salary').addEventListener('submit',e=>{if(e.target.id==='peForm'){e.preventDefault();saveEdit()}});
$('view-salary').addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t||!T)return;
  if(t.id==='peCancel')closeEdit();
  else if(t.dataset.extra)openEdit(t.dataset.extra);
  else if(t.dataset.slip){P.slip=t.dataset.slip;draw();$('pSlip').scrollIntoView({block:'start'})}
  else if(t.dataset.close){P.slip=null;draw()}
  else if(t.dataset.dlslip){const r=rows().find(x=>x.staffId===t.dataset.dlslip);if(r)save(`Payslip ${r.code||r.name} ${P.month}.html`,slipFile([r],'Payslip '+r.name+' '+mName(P.month)))}
  else if(t.dataset.reopen){try{await T.db.doc('payroll/'+key(t.dataset.reopen,P.month)).delete();P.payroll.delete(key(t.dataset.reopen,P.month));draw()}catch(err){note('Could not reopen ('+(err?.code||'error')+').')}}
});
const st=document.createElement('style');st.textContent=SLIPCSS;document.head.appendChild(st);
}
