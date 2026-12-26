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
const P={branch:'',month:nowMonth(),extras:new Map(),payroll:new Map(),wd:{},subs:false,edit:null,slip:null,ask:false,off:false,dl:null,msg:''};
let T=null;
P.dl=window.tdscHost.downloads;

function note(t){P.msg=t||'';const el=$('payMsg');if(el){el.textContent=P.msg;el.style.display=P.msg?'block':'none'}}
function subscribe(){
  if(P.subs||!T?.db)return;P.subs=true;
  T.db.doc('settings/payMonths').onSnapshot(s=>{P.wd=s.exists?s.data():{};if(T.S.view==='salary')draw()},e=>note('Working days could not load ('+e.code+').'));
  for(const [col,map] of [['payExtras',P.extras],['payroll',P.payroll]])
    T.db.collection(col).onSnapshot(snap=>{map.clear();for(const d of snap.docs)map.set(d.id,d.data());if(T.S.view==='salary')draw()},
      e=>note((col==='payroll'?'Finalised payslips':'Bonuses and advances')+' could not load ('+e.code+').'));
}

/* Advance still owed before month M: advances given in earlier months minus recoveries in earlier finalised payslips. */
function advBefore(sid,M){
  let b=0,from='';
  // An old balance typed in for a month replaces everything recorded before it.
  for(const x of P.extras.values())if(x.staffId===sid&&x.advOpen!=null&&x.month<=M&&x.month>from){from=x.month;b=num(x.advOpen)}
  for(const x of P.extras.values())if(x.staffId===sid&&x.month>=from&&x.month<M)b+=num(x.advance)+num(x.advPaid);
  for(const x of P.payroll.values())if(x.staffId===sid&&x.month>=from&&x.month<M)b-=num(x.advanceRecovered)-num(x.advanceUntracked);
  return r2(Math.max(0,b));
}
/* Working days in a month: typed in, or the days that are neither a Sunday nor a holiday. */
const isOff=(ds,hol,s)=>window.tdscX.isWeekOff(s?.id,ds)||hol.has(ds);
function holidays(M){
  const out=new Set();
  for(const d of window.tdscX.hol.keys())if(d.startsWith(M))out.add(d);
  for(const [d,marks] of Object.entries(T.att))if(d.startsWith(M)&&Object.values(marks).some(m=>m?.s==='HL'))out.add(d);
  return out;
}
const daysIn=M=>{const [y,m]=M.split('-').map(Number);return new Date(y,m,0).getDate()};
function autoWorkDays(M,s){const hol=holidays(M);let w=0;for(let d=1;d<=daysIn(M);d++)if(!isOff(M+'-'+pad(d),hol,s))w++;return w}
const workDays=(M,s)=>num(P.wd[M])||autoWorkDays(M,s);
const notEmployed=(s,ds)=>(s.joinDate&&ds<s.joinDate)||(s.info?.leaveDate&&ds>s.info.leaveDate)||(s.deletedOn&&ds>s.deletedOn);
/* The month's day counts for the salary sheet. Unmarked Sundays and holidays count as off. */
function sheetDays(s,M){
  const c={P:0,A:0,H:0,PL:0,UL:0,WO:0,HL:0},hol=holidays(M);let none=0,pre=0;
  for(let d=1;d<=daysIn(M);d++){
    const ds=M+'-'+pad(d);if(notEmployed(s,ds)){pre++;continue}
    const k=T.markOf(ds,s.id);
    if(!k){if(hol.has(ds))c.HL++;else if(isOff(ds,hol,s))c.WO++;else none++}
    else if(k.s==='LT')c.P++;
    else if(k.s==='L'){const f=k.half?.5:1;c[k.lt==='LWP'?'UL':'PL']+=f;if(k.half)c.P+=.5}
    else c[k.s]++;
  }
  return {c,none,pre};
}
/* Staff paid by the office's salary sheet. The formulas are in hr-paysheet.js. */
function calcSheet(s,M){
  const x=P.extras.get(key(s.id,M))||{},B=s.sheet||{},R=window.tdscX.rules,auto=sheetDays(s,M),wd=workDays(M,s);
  const days=Object.fromEntries(Object.entries(auto.c).map(([k,v])=>[k,x.att?.[k]??v])),none=x.att?.P!=null?0:auto.none;
  const pay={basic:x.basic??B.basic,special:x.special??B.special,conv:x.conv??B.conv,incentive:x.bonus,arrear:x.arrear,advPaid:x.advPaid,deposit:x.deposit,instalment:x.instalment};
  const run=recover=>window.tdscSheet.calc({days,pay:{...pay,recover},wd,rates:R,epfCut:s.pf,esiCut:s.esi});
  const before=advBefore(s.id,M),given=num(x.advance),due=r2(before+given),room=Math.max(0,run(0).net);
  const rec=r2(Math.min(room,x.recover==null||x.recover===''?due:num(x.recover))),t=run(rec);
  return {staffId:s.id,code:s.code||'',name:s.name||'',role:s.role||'',department:s.department||'',branch:s.branch||'',joinDate:s.joinDate||'',
    month:M,days:daysIn(M),payType:'sheet',sheet:t,
    counts:{P:t.days.P,LT:0,H:t.days.H,A:t.days.A,paidLeave:t.days.PL,LWP:t.days.UL,WO:t.days.WO,HL:t.days.HL,none,pre:auto.pre},
    paidDays:t.paidDays,lopDays:r2(Math.max(0,wd-t.paidDays)),dayRate:wd?r2(t.basicFull/wd):0,
    gross:t.basicFull,lopAmount:t.basicFull-t.basic,allowances:r2(t.gross-t.basic-t.incentive),bonus:t.incentive,bonusNote:x.bonusNote||'',
    otPay:0,otMin:0,lateFine:0,earlyFine:0,pf:t.epfDed+t.admDed,pfEr:0,esi:t.esiDed,esiEr:0,pt:0,breakup:null,otherDeduction:0,otherNote:'',
    advanceBefore:before,advanceGiven:given,advanceNote:x.advanceNote||'',advanceRecovered:rec,
    advanceUntracked:r2(Math.max(0,rec-due)), // recovered against an advance the app has no record of
    advanceBalance:r2(Math.max(0,due-rec)+t.advPaid),net:r2(t.net),noSalary:pay.basic==null||pay.basic===''};
}
/* Pay rules: day rate = monthly salary / days in month (owner's choice).
   Absent = 1 day cut, half day = 0.5, LWP = 1 (0.5 if half), days before joining = 1.
   Present, late, paid leave (CL/SL/PL), weekly off and unmarked days are paid. */
function calc(s,M){
  if(s.payType==='sheet')return calcSheet(s,M);
  const X=window.tdscX,R=X.rulesFor(s.id),pt=s.payType||'monthly';
  const [y,m]=M.split('-').map(Number),n=new Date(y,m,0).getDate();
  const c={P:0,LT:0,H:0,A:0,paidLeave:0,LWP:0,WO:0,HL:0,none:0,pre:0};let lop=0;
  let lateDays=0,lateMin=0,earlyDays=0,earlyMin=0,otMin=0,hours=0,work=0,lenSum=0,lenN=0,extraDays=0,extraTimes=0;
  for(let d=1;d<=n;d++){
    const ds=M+'-'+pad(d);
    if(notEmployed(s,ds)){c.pre++;lop+=1;continue}
    const k=T.markOf(ds,s.id),w=X.dayWork(s.id,ds,k);lenSum+=w.len;lenN++;
    const fullH=w.len/60;
    if(!k){c.none++;continue}
    if(k.s==='A'){c.A++;lop+=1}
    else if(k.s==='H'){c.H++;lop+=.5;work+=.5;hours+=w.worked!=null?w.worked/60:fullH/2}
    else if(k.s==='L'){const f=k.half?.5:1;if(k.lt==='LWP'){c.LWP+=f;lop+=f}else{c.paidLeave+=f;work+=f;hours+=fullH*f}
      if(k.half){work+=.5;hours+=w.worked!=null?w.worked/60:fullH/2}}
    else if(k.s==='P'||k.s==='LT'){c[k.s]++;work+=1;hours+=w.worked!=null?w.worked/60:fullH;otMin+=w.ot;
      const more=X.hol.has(ds)?num(R.otHoliday):X.isWeekOff(s.id,ds)?num(R.otWeekOff):0;if(more){extraDays++;extraTimes+=more}}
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
  const earlyFine=R.fineOn?Math.round(Math.max(0,earlyDays-num(R.earlyFree))*num(R.earlyFineDay)+earlyMin*num(R.earlyFineMin)):0;
  const x=P.extras.get(key(s.id,M))||{};
  const bonus=num(x.bonus),other=num(x.otherDeduction),given=num(x.advance),before=advBefore(s.id,M),due=r2(before+given);
  const extraPay=Math.round(extraTimes*(pt==='hourly'?rate*shiftH:pt==='daily'?rate:fullMonth/n)),sumOf=a=>(a||[]).reduce((t,i)=>t+num(i.amount),0);
  const addPay=s.addPay||[],addCut=s.addCut||[],lwf=s.lwf?num(R.lwfEe):0,lwfEr=s.lwf?num(R.lwfEr):0;
  const earnedGross=Math.max(0,gross-lopAmount+otPay);
  let bk=null,pfWage=earnedGross;const B=s.breakup;
  if(B&&pt==='monthly'){const L=[['Basic',B.basic],['Dearness allowance (DA)',B.da],['House rent allowance (HRA)',B.hra],['Conveyance',B.conv],['Special allowance',B.spec],['Other allowance',B.other]].filter(x=>num(x[1])>0).map(x=>[x[0],num(x[1])]);
    const sum=L.reduce((a,x)=>a+x[1],0);if(L.length&&sum<=fullMonth+0.5){if(fullMonth-sum>=1)L.push(['Balance allowance',Math.round(fullMonth-sum)]);bk=L;pfWage=(num(B.basic)+num(B.da))*(gross?(gross-lopAmount)/gross:0)}}
  const pfBase=num(R.pfCap)>0?Math.min(pfWage,num(R.pfCap)):pfWage;
  const pf=s.pf?Math.round(pfBase*num(R.pfRate)/100):0,pfEr=s.pf?Math.round(pfBase*num(R.pfEr)/100):0;
  const esiOk=!!s.esi&&fullMonth<=num(R.esiLimit);
  const esi=esiOk?Math.ceil(earnedGross*num(R.esiRate)/100):0,esiEr=esiOk?Math.ceil(earnedGross*num(R.esiEr)/100):0;
  const ptax=s.pt&&earnedGross>=num(R.ptMin)?num(R.ptAmt):0;
  const earned=Math.max(0,earnedGross+extraPay+sumOf(addPay)+bonus-sumOf(addCut)-lwf-other-lateFine-earlyFine-pf-esi-ptax);
  let rec=(x.recover===null||x.recover===undefined||x.recover==='')?due:Math.min(due,num(x.recover));
  rec=r2(Math.min(rec,earned));
  const noSalary=pt==='monthly'?(s.monthlySalary==null||s.monthlySalary===''):(s.payRate==null||s.payRate==='');
  return {staffId:s.id,code:s.code||'',name:s.name||'',role:s.role||'',department:s.department||'',branch:s.branch||'',joinDate:s.joinDate||'',
    month:M,days:n,counts:c,lopDays:lop,paidDays:n-lop,dayRate:r2(rate),gross,lopAmount,bonus,bonusNote:x.bonusNote||'',
    payType:pt,payRate:num(s.payRate),workDays:work,hours:r2(hours),otMin:Math.round(otMin),otPay,lateDays,lateMin:Math.round(lateMin),lateFine,earlyDays,earlyMin:Math.round(earlyMin),earlyFine,
    pf,pfEr,pfWage:s.pf?Math.round(pfBase):0,esi,esiEr,pt:ptax,lwf,lwfEr,breakup:bk,extraDays,extraPay,addPay,addCut,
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
    if((s.joinDate&&s.joinDate>M+'-31')||(s.deletedOn&&s.deletedOn<M+'-01'))continue;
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
  const sh=r.sheet;
  const c=r.counts||{};
  const pt=r.payType||'monthly',dur=m=>{m=Math.round(m||0);const h=Math.floor(m/60);return (h?h+'h ':'')+(m%60)+'m'};
  const basic=pt==='daily'?`Wages (${r.workDays} day${r.workDays===1?'':'s'} × ${rs(r.payRate)})`:pt==='hourly'?`Wages (${r.hours} hours × ${rs(r.payRate)})`:pt==='weekly'?`Weekly wage (${rs(r.payRate)} a week)`:'Monthly salary';
  const earn=sh?[['Basic salary',sh.basic],['Dearness allowance (DA)',sh.da],['House rent allowance (HRA)',sh.hra],['EPF',sh.epf],['ESIC',sh.esi],['PF EDLI & admin charges',sh.adm],['Special pay',sh.special],['Conveyance allowance',sh.conv],['Incentive'+(r.bonusNote?' ('+r.bonusNote+')':''),sh.incentive],['Arrear pay',num(sh.arrear)],['Advance salary',num(sh.advPaid)]]:[...(r.breakup&&r.breakup.length?r.breakup:[[basic,r.gross]]),['Overtime'+(r.otMin?' ('+dur(r.otMin)+')':''),num(r.otPay)],['Work on days off'+(r.extraDays?' ('+r.extraDays+' day'+(r.extraDays===1?'':'s')+')':''),num(r.extraPay)],...(r.addPay||[]).map(i=>[i.name,num(i.amount)]),['Bonus'+(r.bonusNote?' ('+r.bonusNote+')':''),num(r.bonus)]];
  // Every line is printed, even at ₹0, so the slip always has the same fields.
  const ded=(sh?[['EPF',sh.epfDed],['ESIC',sh.esiDed],['PF EDLI & admin charges',sh.admDed],['Security deposit',sh.deposit],['Recovery of advance'+(sh.instalment?' ('+sh.instalment+')':''),sh.recover]]:[
    ['Loss of pay'+(r.lopDays?' ('+r.lopDays+' day'+(r.lopDays===1?'':'s')+')':''),r.lopAmount],
    ['Late fine'+(r.lateFine?' ('+r.lateDays+' late day'+(r.lateDays===1?'':'s')+')':''),r.lateFine],
    ['Early leaving fine'+(r.earlyFine?' ('+r.earlyDays+' day'+(r.earlyDays===1?'':'s')+')':''),r.earlyFine],
    ['Provident fund (PF)',r.pf],['ESI',r.esi],['Professional tax',r.pt],['Labour welfare fund',r.lwf],...(r.addCut||[]).map(i=>[i.name,i.amount]),
    ['Other deduction'+(r.otherNote?' ('+r.otherNote+')':''),r.otherDeduction],['Recovery of advance',r.advanceRecovered]]).map(([k,v])=>[k,num(v)]);
  // A salary sheet's own "Advance salary" is new advance too, on top of any recorded separately.
  const adv=[['Owed before this month',num(r.advanceBefore)],['Given this month'+(r.advanceNote?' ('+r.advanceNote+')':''),num(r.advanceGiven)+num(sh?.advPaid)],['Recovered this month',num(r.advanceRecovered)],['Still owed',num(r.advanceBalance)]];
  const tE=earn.reduce((a,x)=>a+x[1],0),tD=ded.reduce((a,x)=>a+x[1],0);
  const li=a=>a.map(([k,v])=>`<tr><td>${esc(k)}</td><td class="n">${esc(rs(v))}</td></tr>`).join('')||'<tr><td>None</td><td class="n">₹0</td></tr>';
  const att=[['Days in month',r.days],pt==='daily'?['Days worked',r.workDays]:pt==='hourly'?['Hours worked',r.hours]:['Paid days',r.paidDays],sh?['Working days',sh.wd]:null,['Present',c.P],['Late',c.LT],['Half day',c.H],['Absent',c.A],['Paid leave',c.paidLeave],['Unpaid leave (LWP)',c.LWP],['Weekly off',c.WO],['Holiday',c.HL||0],['Not marked'+(pt==='daily'||pt==='hourly'||sh?'':' (paid)'),c.none],r.otMin?['Overtime',dur(r.otMin)]:null,r.lateDays?['Late days',r.lateDays]:null,c.pre?['Before joining or after leaving',c.pre]:null].filter(Boolean);
  return `<div class="ps">
  <div class="ps-hd">${window.tdscLogo?`<img src="${window.tdscLogo}" alt="" style="width:54px;height:51px;background:#fff;border-radius:8px;padding:2px">`:''}<div style="flex:1"><b>${esc(tdscCompany())}</b><span>Payslip for ${esc(mName(r.month))}${r.branch?' · '+esc(r.branch):''}</span></div><div class="ps-st">${r.final?'Final':'Draft, not finalised'}</div></div>
  <table class="ps-id"><tr><td>Name</td><td><b>${esc(r.name)}</b></td><td>Staff ID</td><td>${esc(r.code)}</td></tr>
  <tr><td>Role</td><td>${esc(r.role)}</td><td>Department</td><td>${esc(r.department)}</td></tr>
  <tr><td>Joined</td><td>${esc(r.joinDate)}</td><td>${sh?'Basic per day':'Pay per day'}</td><td>${esc(rs(r.dayRate))}</td></tr>${sh?`<tr><td>Basic, full month</td><td>${esc(rs(sh.basicFull))}</td><td></td><td></td></tr>`:''}</table>
  <div class="ps-att">${att.map(([k,v])=>`<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
  <div class="ps-two"><table><thead><tr><th>Earnings</th><th class="n">Amount</th></tr></thead><tbody>${li(earn)}</tbody><tfoot><tr><td>Gross earnings</td><td class="n">${esc(rs(tE))}</td></tr></tfoot></table>
  <table><thead><tr><th>Deductions</th><th class="n">Amount</th></tr></thead><tbody>${li(ded)}</tbody><tfoot><tr><td>Total deductions</td><td class="n">${esc(rs(tD))}</td></tr></tfoot></table></div>
  <table class="ps-advt"><thead><tr><th colspan="4">Advance</th></tr></thead><tbody><tr>${adv.map(([k,v])=>`<td><span>${esc(k)}</span><b>${esc(rs(v))}</b></td>`).join('')}</tr></tbody></table>
  <div class="ps-net"><span>Net payable</span><b>${esc(rs(r.net))}</b><i>${esc(words(r.net))}</i></div>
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
.ps-advt{border-top:1px solid #e3e6e4;table-layout:fixed}.ps-advt span{display:block;font-size:12px;color:#5b615e}.ps-advt b{font-size:16px}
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
  const h=['Staff ID','Name','Role','Department','Branch','Pay type','Days in month','Paid days','Days worked','Hours worked','Loss of pay days','Base pay','Loss of pay','Overtime minutes','Overtime pay','Extra day pay','Fixed allowances','Bonus','Late fine','Early leaving fine','PF','ESI','Professional tax','Labour welfare fund','Fixed deductions','Other deduction','Advance given','Advance recovered','Advance still owed','Net pay','Employer PF','Employer ESI','Status'];
  const q=v=>{const s=String(v??'');return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
  return [h,...list.map(r=>[r.code,r.name,r.role,r.department,r.branch,r.payType||'monthly',r.days,r.paidDays,r.workDays??'',r.hours??'',r.lopDays,r.gross,r.lopAmount,r.otMin||0,r.otPay||0,r.extraPay||0,(r.addPay||[]).reduce((a,i)=>a+num(i.amount),0),r.bonus,r.lateFine||0,r.earlyFine||0,r.pf||0,r.esi||0,r.pt||0,r.lwf||0,(r.addCut||[]).reduce((a,i)=>a+num(i.amount),0),r.otherDeduction,r.advanceGiven,r.advanceRecovered,r.advanceBalance,r.net,r.pfEr||0,r.esiEr||0,r.final?'Final':'Draft'])].map(a=>a.map(q).join(',')).join('\n');
}

/* ---------- salary sheet ---------- */
const byBranch=list=>{
  const order=['',...(window.tdscX?.rules.branches||[])],at=b=>order.includes(b)?order.indexOf(b):order.length,m=new Map();
  for(const r of list){if(!m.has(r.branch))m.set(r.branch,[]);m.get(r.branch).push(r)}
  return [...m].sort((a,b)=>at(a[0])-at(b[0])).map(([branch,rows])=>({branch,rows}));
};
const GROUPS=[
  ['Attendance',[['Present',s=>s.days.P],['Absent',s=>s.days.A],['Half day',s=>s.days.H],['Paid leave',s=>s.days.PL],['Unpaid leave',s=>s.days.UL],['Week off',s=>s.days.WO],['Holiday',s=>s.days.HL],['Total',s=>s.total],['Paid days',s=>s.paidDays]],1],
  ['Earnings',[['Basic (full month)',s=>s.basicFull],['Basic (earned)',s=>s.basic],['DA',s=>s.da],['HRA',s=>s.hra],['EPF',s=>s.epf],['ESIC',s=>s.esi],['PF EDLI & admin',s=>s.adm],['Special pay',s=>s.special],['Conveyance',s=>s.conv],['Incentive',s=>s.incentive],['Arrear pay',s=>num(s.arrear)],['Advance salary',s=>s.advPaid],['Gross pay',s=>s.gross,1]]],
  ['Deductions',[['EPF',s=>s.epfDed],['ESIC',s=>s.esiDed],['PF EDLI & admin',s=>s.admDed],['Security deposit',s=>s.deposit],['Advance recovery',s=>s.recover],['Instalment',s=>s.instalment],['Total deduction',s=>s.deductions,1]]],
  ['Payable',[['Net payable',s=>s.net,1],['Advance still owed',(s,r)=>r.advanceBalance]]],
];
function sheetTable(list){
  const each=fn=>GROUPS.map(([,cols,plain])=>cols.map((c,i)=>fn(c,i===0?' gs':'',plain)).join('')).join('');
  const show=v=>typeof v==='number'?v.toLocaleString('en-IN'):v;
  const wide=2+GROUPS.reduce((a,g)=>a+g[1].length,0);
  return `<div class="scroll" tabindex="0" role="region" aria-label="Salary sheet"><table class="paysheet"><thead><tr><th class="nm"></th>${GROUPS.map(([t,c])=>`<th class="gs" colspan="${c.length}">${t}</th>`).join('')}<th></th></tr>
    <tr><th class="nm">Name</th>${each(([t],g)=>`<th class="${g}">${esc(t)}</th>`)}<th></th></tr></thead><tbody>${
    byBranch(list).map(({branch,rows})=>(branch?`<tr class="br"><th class="nm">${esc(branch)}</th><td colspan="${wide-1}"></td></tr>`:'')+rows.map(r=>`<tr class="${P.slip===r.staffId?'psel':''}"><td class="nm"><b>${esc(r.name)}</b>${r.final?' <span class="tag fin">Final</span>':r.noSalary?' <span class="tag">No basic salary set</span>':''}<br><small class="note">${esc([r.code,r.role].filter(Boolean).join(' · '))}</small></td>${
      each(([,v,strong],g)=>`<td class="num${g}">${strong?'<b>':''}${esc(show(v(r.sheet,r)))}${strong?'</b>':''}</td>`)}<td><div class="row" style="flex-wrap:nowrap">${r.final?`<button class="btn" data-reopen="${esc(r.staffId)}">Reopen</button>`:`<button class="btn" data-extra="${esc(r.staffId)}">Edit</button>`}<button class="btn" data-slip="${esc(r.staffId)}">Payslip</button></div></td></tr>`).join('')).join('')
  }</tbody><tfoot><tr><td class="nm">Total</td>${each(([t,v],g,plain)=>`<td class="num${g}">${plain||t==='Instalment'?'':esc(show(r2(list.reduce((a,r)=>a+num(v(r.sheet,r)),0))))}</td>`)}<td></td></tr></tfoot></table></div>`;
}
async function excelLib(){
  try{return await window.tdscX.loadLib('vendor/xlsx-0.18.5.js','XLSX')}
  catch(e){note('The Excel tool could not load. Check your connection and try again.');return null}
}
async function downloadSheet(){
  const XL=await excelLib();if(!XL)return;
  const wb=XL.utils.book_new(),list=rows().filter(r=>r.sheet),R=window.tdscX.rules;
  XL.utils.book_append_sheet(wb,window.tdscSheet.worksheet(byBranch(list),{company:tdscCompany(),month:mName(P.month)}),mName(P.month));
  await save(`TDSC salary sheet ${P.month}${P.branch?' '+P.branch.replace(/[^\w -]/g,''):''}.xlsx`,new Blob([XL.write(wb,{bookType:'xlsx',type:'array'})]));
}

/* Upload: read the file, show what will change, and save only when asked. */
const norm=n=>String(n).trim().replace(/\s+/g,' ').toLowerCase();
async function readUpload(file){
  closeEdit();P.up=null;note('');
  const XL=await excelLib();if(!XL)return;
  let got=null;try{got=window.tdscSheet.read(XL,XL.read(await file.arrayBuffer()))}catch(e){/* not a workbook */}
  if(!got){note('No salary sheet was found in that file. Use the Excel template from the Staff tab, or a sheet with the headings Name, Present, Basic Salary and Net Payable.');return}
  const month=got.month||window.tdscSheet.monthInName(file.name);if(month){P.month=month;T.watchMonth(month)}
  P.up={...got,file:file.name};draw();drawUpload();$('pEdit').scrollIntoView({block:'start'});
}
/* Works out what saving the file would do. Every row ends up in `save` or, with the reason, in `skip`. */
function planUpload(){
  const M=P.month,wd=P.up.wd||workDays(M),people=T.staffList(true),all=people.filter(s=>!s.deletedOn),gone=new Set(people.filter(s=>s.deletedOn).map(s=>norm(s.code))),byName=new Map(),byCode=new Map(all.map(s=>[norm(s.code),s]));
  for(const s of all){const k=norm(s.name);byName.set(k,[...(byName.get(k)||[]),s])}
  const inFile=new Set(P.up.rows.map(r=>byCode.get(norm(r.code||''))?.id)),used=new Set(),codes=new Set(),phones=new Set();
  const out={save:[],skip:[],differ:[],wd,net:0,paid:0,compared:0};
  for(const row of P.up.rows){
    const skip=why=>out.skip.push(`${row.name}: ${why}`),code=norm(row.code||'');
    if(row.errors?.length){skip(row.errors.join('; '));continue}
    if(code&&gone.has(code)){skip('Staff ID '+row.code+' belongs to deleted staff. Restore them in the Staff tab, or use a new ID');continue}
    if(code&&codes.has(code)){skip('Staff ID '+row.code+' is used twice in the file');continue}
    const same=(byName.get(norm(row.name))||[]).filter(s=>!inFile.has(s.id)),s=byCode.get(code)||(same.length===1?same[0]:null),me=s?.id||code||norm(row.name);
    if(!s&&same.length>1){skip('more than one person has this name, so add the Staff ID');continue}
    if(used.has(me)){skip('the same person is in the file twice');continue}
    const phone=row.phone||(s?.phone||'').replace(/\D/g,'').slice(-10);
    if(row.pin&&!phone){skip('a Login PIN needs a Mobile Number');continue}
    if(row.phone&&(phones.has(row.phone)||all.some(o=>o.id!==s?.id&&o.active!==false&&(o.phone||'').replace(/\D/g,'').slice(-10)===row.phone))){skip('someone else has this Mobile Number');continue}
    const final=!!s&&P.payroll.has(key(s.id,M));
    if(final&&!P.up.template){skip('payslip already final');continue}
    used.add(me);if(code)codes.add(code);if(row.phone)phones.add(row.phone);
    const was=s?.sheet||{},pay={...row,basic:row.basic??was.basic??null,special:row.special??was.special??null,conv:row.conv??(P.up.template?was.conv:null)??null,epfCut:row.epfCut??(s?!!s.pf:true),esiCut:row.esiCut??(s?!!s.esi:true)};
    if(row.days&&!final){
      const t=window.tdscSheet.calc({days:row.days,pay,wd,rates:window.tdscX.rules,epfCut:pay.epfCut,esiCut:pay.esiCut});
      if(row.net!=null)out.compared++;
      if(row.net!=null&&Math.abs(t.net-row.net)>=1)out.differ.push(`${row.name}: ${rs(t.net)} here, ${rs(row.net)} in the file`);
      out.net+=t.net;out.paid++;
    }
    out.save.push({row,s,pay,final});
  }
  return out;
}
function drawUpload(){
  const p=planUpload(),n=p.save.length,add=p.save.filter(x=>!x.s).length,finals=p.save.filter(x=>x.final).length,li=a=>`<ul class="note">${a.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>`;
  $('pEdit').innerHTML=`<form id="upForm" class="peform"><h2>Save this file for ${esc(mName(P.month))}?</h2>
  <p>${esc(P.up.file)}, tab "${esc(P.up.tab)}". Change the month at the top if this is not right.</p>
  <p><b>${add}</b> new staff will be added and <b>${n-add}</b> already in the app will be updated.${p.paid?` Salary is worked out for <b>${p.paid}</b> staff over <b>${p.wd}</b> working days, and net payable comes to <b>${esc(rs(p.net))}</b>.`:' The file has no day counts, so salary will follow the attendance marked in the app.'}</p>
  ${p.differ.length?`<p class="warn">Net pay is different for ${p.differ.length} staff, and the app's amount will be used:</p>${li(p.differ)}`:p.paid&&p.compared===p.paid?'<p>Net pay matches the file for everyone.</p>':''}
  ${finals?`<p class="warn">${finals} staff already have a final payslip for this month. Only their staff details will change.</p>`:''}
  ${p.skip.length?`<p class="warn">${p.skip.length} left out. Correct these in Excel and upload the file again:</p>${li(p.skip)}`:''}
  <p class="note">${P.up.template?'Empty cells leave what is already saved as it is, except that with day counts filled in, empty amounts for this month count as 0.':'The day counts and amounts in the file replace anything entered for this month.'} Staff need a mobile number and PIN before they can sign in.</p>
  <div class="row"><button class="btn pri" type="submit" id="upSave"${n?'':' disabled'}>Save ${n} staff</button><button class="btn" type="button" id="peCancel">Cancel</button></div></form>`;
}
const kept=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!=null));
/* The month's entry for one row, or null when the file says nothing about the month. */
function monthEntry({row,pay,final},template){
  if(final)return null;
  const sums={bonus:row.incentive,arrear:row.arrear,advPaid:row.advPaid,deposit:row.deposit,recover:row.recover,instalment:row.instalment};
  const advance=kept({advOpen:row.advOpen,advance:row.advance,advanceNote:row.advanceNote});
  if(row.days)return {att:row.days,basic:pay.basic,special:pay.special,conv:pay.conv,...Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,v??(k==='instalment'?'':0)])),...advance};
  const some={...kept(sums),...advance};
  return template&&Object.keys(some).length?some:null;
}
async function saveUpload(){
  const M=P.month,p=planUpload(),{template}=P.up,X=window.tdscX,now=new Date().toISOString(),failed=[];$('upSave').disabled=true;
  let done=0;
  const finish=text=>{P.up=null;closeEdit();note(text);draw()};
  try{
    const extra=[...new Set(p.save.map(({row})=>row.branch))].filter(b=>b&&!X.rules.branches.includes(b));
    if(extra.length){const R={...X.rules,branches:[...X.rules.branches,...extra]};await T.db.doc('settings/rules').set(R);X.rules=R}
    if(p.paid)await setWorkDays(p.wd,true);
    const taken=new Set([...T.staffList(true).map(s=>norm(s.code)),...p.save.map(({row})=>norm(row.code||''))]);
    let next=Number(/\d+$/.exec(T.nextCode())[0]);
    const newCode=()=>{let c;do c='TDSC-'+String(next++).padStart(3,'0');while(taken.has(norm(c)));return c};
    for(const item of p.save){
      const {row,s,pay}=item;
      const rec={...(s||{code:'',role:'',department:'',phone:'',joinDate:'',monthlySalary:null,payRate:null,branch:'',shiftId:'',pt:false,access:'staff',breakup:null,active:true,createdAt:now}),
        ...kept({code:row.code,role:row.role||null,department:row.department,phone:row.phone,joinDate:row.joinDate,branch:row.branch||null}),name:s&&!template?s.name:row.name,
        payType:'sheet',sheet:{...s?.sheet,basic:pay.basic,special:pay.special,...(template&&{conv:pay.conv})},pf:pay.epfCut,esi:pay.esiCut,info:{...s?.info,...row.info},pin:row.pin||''};
      delete rec.id;rec.code||=newCode();
      let id=s?.id;
      try{if(id)await T.db.doc('staff/'+id).set(rec);else id=(await T.db.collection('staff').add(rec)).id}
      catch(e){
        const why={mobile_taken:'someone else signs in with this Mobile Number',mobile_needed:'a 10-digit Mobile Number is needed for sign-in',invalid_record:'the details could not be saved'}[e?.code];
        if(!why)throw e;
        failed.push(`${row.name} (${why})`);continue;
      }
      if(row.pin)window.tdscHost.newPins.set(id,row.pin);
      const month=monthEntry(item,template);
      if(month){const k=key(id,M),x={...P.extras.get(k),staffId:id,month:M,...month,updatedAt:now};await T.db.doc('payExtras/'+k).set(x);P.extras.set(k,x)}
      done++;$('upSave').textContent=`Saved ${done} of ${p.save.length}…`;
    }
    finish(`Saved ${done} staff for ${mName(M)}.${failed.length?' Not saved: '+failed.join(', ')+'.':''} Check the sheet below, then finalise.`);
  }catch(e){finish(`Saved ${done} of ${p.save.length} staff, then stopped (${e?.code||'error'}). Upload the file again to finish.`)}
}
async function setWorkDays(n,keep){
  const next={...P.wd};if(n>=1&&n<=31&&(keep||n!==autoWorkDays(P.month)))next[P.month]=n;else delete next[P.month];
  await T.db.doc('settings/payMonths').set(next);P.wd=next;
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
  const sheet=list.filter(r=>r.sheet),plain=list.filter(r=>!r.sheet),st=k=>sheet.reduce((a,r)=>a+num(r.sheet[k]),0);
  if(document.activeElement!==$('pWd'))$('pWd').value=workDays(M);
  $('pSum').innerHTML=(sheet.length&&!plain.length?[['Staff',list.length],['Basic earned',rs(st('basic'))],['Gross pay',rs(st('gross'))],['EPF, ESIC and EDLI cut',rs(st('epfDed')+st('esiDed')+st('admDed'))],['Advances recovered',rs(st('recover'))],['Total deduction',rs(st('deductions'))]]:[['Staff',list.length],['Base pay',rs(tot('gross'))],['Loss of pay',rs(tot('lopAmount'))],['Overtime',rs(tot('otPay'))],['Bonuses',rs(tot('bonus'))],['Fines',rs(tot('lateFine')+tot('earlyFine'))],['PF, ESI and PT',rs(tot('pf')+tot('esi')+tot('pt'))],['Advances recovered',rs(tot('advanceRecovered'))],...(sheet.length?[['Allowances',rs(tot('allowances'))]]:[])])
    .map(([k,v])=>`<div><b>${esc(v)}</b><span>${k}</span></div>`).join('')+`<div class="pk"><b>${esc(rs(tot('net')))}</b><span>Net pay · ${esc(mName(M))}</span></div>`;
  $('pFin').hidden=!open.length;$('pFin').textContent='Finalise '+open.length+' payslip'+(open.length===1?'':'s');
  $('pAsk').classList.toggle('on',P.ask&&open.length>0);
  $('pAskT').textContent=`Finalise ${open.length} payslip${open.length===1?'':'s'} for ${mName(M)}? This saves the amounts as they are now and records advance recoveries. You can reopen a payslip later.`;
  $('pAll').hidden=!P.dl||!list.length;$('pCsv').hidden=!P.dl||!plain.length;$('pXls').hidden=!P.dl||!sheet.length;
  $('pWarn').textContent=unmarked?`${unmarked} staff-day${unmarked===1?' is':'s are'} not marked yet in ${mName(M)}. Monthly and weekly staff are paid for them; salary sheet, daily and hourly staff are not. Mark them in Attendance.`:'';
  if(!T.staffList(true).length){$('pList').innerHTML=`<div class="empty"><b>No staff yet</b><p class="note">Upload your salary sheet to add everyone at once, or add staff one by one in the Staff tab.</p></div>`;$('pSlip').innerHTML='';return}
  $('pList').innerHTML=(sheet.length?sheetTable(sheet):'')+(!plain.length?'':`<div class="scroll"><table class="stack"><thead><tr><th>ID</th><th>Name</th><th style="text-align:end">Base pay</th><th style="text-align:end">Paid days</th><th style="text-align:end">Loss of pay</th><th style="text-align:end">Overtime and bonus</th><th style="text-align:end">Fines and statutory</th><th style="text-align:end">Advance cut</th><th style="text-align:end">Net pay</th><th></th></tr></thead><tbody>${
    plain.map(r=>`<tr class="${P.slip===r.staffId?'psel':''}"><td>${esc(r.code)}</td><td><b>${esc(r.name)}</b> ${r.final?'<span class="tag fin">Final</span>':r.noSalary?'<span class="tag">No salary set</span>':''}</td>
    <td class="num">${esc(rs(r.gross))}</td><td class="num">${(r.payType||'monthly')==='hourly'?esc(r.hours)+' h':(r.payType||'monthly')==='daily'?esc(r.workDays)+' days':esc(r.paidDays)+' / '+esc(r.days)}</td><td class="num">${esc(rs(r.lopAmount))}</td><td class="num">${esc(rs(num(r.otPay)+num(r.extraPay)+(r.addPay||[]).reduce((a,i)=>a+num(i.amount),0)+num(r.bonus)))}</td><td class="num">${esc(rs(num(r.lateFine)+num(r.earlyFine)+num(r.pf)+num(r.esi)+num(r.pt)+num(r.lwf)+(r.addCut||[]).reduce((a,i)=>a+num(i.amount),0)))}</td>
    <td class="num">${esc(rs(r.advanceRecovered))}${r.advanceBalance?`<br><small class="note">${esc(rs(r.advanceBalance))} left</small>`:''}</td><td class="num"><b>${esc(rs(r.net))}</b></td>
    <td><div class="row" style="justify-content:end">${r.final?`<button class="btn" data-reopen="${esc(r.staffId)}">Reopen</button>`:`<button class="btn" data-extra="${esc(r.staffId)}">Bonus / advance</button>`}<button class="btn" data-slip="${esc(r.staffId)}">Payslip</button></div></td></tr>`).join('')
  }</tbody></table></div>`);
  const sr=list.find(r=>r.staffId===P.slip);
  $('pSlip').innerHTML=sr?`<div class="bar" style="margin-top:28px"><h2>Payslip · ${esc(sr.name)}</h2><div class="row">${P.dl?`<button class="btn pri" data-dlslip="${esc(sr.staffId)}">Download payslip</button>`:''}<button class="btn" data-close="1">Close</button></div></div>${slipBody(sr)}`:'';
}
function openEdit(sid){
  P.edit=sid;const s=T.staff.get(sid);if(!s){closeEdit();return}
  const x=P.extras.get(key(sid,P.month))||{},r=calc(s,P.month);
  if(r.sheet){openSheetEdit(s,x,r);return}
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
const DAYF=[['P','Present'],['A','Absent'],['H','Half day'],['PL','Paid leave'],['UL','Unpaid leave'],['WO','Week off'],['HL','Holiday']];
const PAYF=[['basic','Basic salary (full month, ₹)'],['special','Special pay (₹)'],['conv','Conveyance allowance (₹)'],['bonus','Incentive (₹)'],['arrear','Arrear pay (₹)'],['advOpen','Old advance owed before this month (₹)'],['advPaid','Advance salary paid with this salary (₹)'],['advance','Advance already given this month (₹)'],['deposit','Security deposit to cut (₹)'],['recover','Advance recovery (₹)']];
function openSheetEdit(s,x,r){
  const auto=sheetDays(s,P.month).c,hint={basic:s.sheet?.basic,special:s.sheet?.special,conv:s.sheet?.conv,advOpen:r.advanceBefore,recover:rs(r2(r.advanceBefore+r.advanceGiven))+' owed'};
  const f=(id,label,v,ph,step)=>`<label>${label}<input id="${id}" type="number" min="0" step="${step}" inputmode="decimal" placeholder="${esc(ph??0)}" value="${esc(v??'')}"></label>`;
  $('pEdit').innerHTML=`<form id="peForm" class="peform" autocomplete="off"><h2>${esc(s.name)} · ${esc(mName(P.month))}</h2>
  <h3>Days</h3><p class="note">Empty boxes use the attendance marks, shown in grey.</p><div class="grid">${DAYF.map(([k,l])=>f('sd_'+k,l,x.att?.[k],auto[k],.5)).join('')}</div>
  <h3>Amounts for this month</h3><p class="note">Empty boxes use the staff record. An empty advance recovery takes back everything owed; enter 0 to skip this month.</p>
  <div class="grid">${PAYF.map(([k,l])=>f('sp_'+k,l,x[k],hint[k],1)).join('')}<label>Instalment<input id="sp_instalment" maxlength="20" placeholder="e.g. 2/5" value="${esc(x.instalment||'')}"></label></div>
  <div class="row"><button class="btn pri" type="submit" id="peSave">Save</button><button class="btn" type="button" id="peCancel">Cancel</button></div></form>`;
  $('sd_P').focus();
}
function sheetEntry(sid){
  const n=id=>$(id).value.trim()===''?null:Math.max(0,Number($(id).value)),att=Object.fromEntries(DAYF.map(([k])=>[k,n('sd_'+k)]).filter(([,v])=>v!==null));
  return {...P.extras.get(key(sid,P.month)),staffId:sid,month:P.month,att:Object.keys(att).length?att:null,...Object.fromEntries(PAYF.map(([k])=>[k,n('sp_'+k)])),instalment:$('sp_instalment').value.trim(),updatedAt:new Date().toISOString()};
}
function closeEdit(){P.edit=null;P.up=null;$('pEdit').innerHTML=''}
async function saveEdit(){
  const sid=P.edit,bySheet=!!$('sd_P'),v=id=>$(id).value.trim(),n=id=>v(id)===''?null:Math.max(0,Number(v(id)));
  const rec=bySheet?sheetEntry(sid):{staffId:sid,month:P.month,bonus:n('peBonus'),bonusNote:v('peBonusNote'),advance:n('peAdv'),advanceNote:v('peAdvNote'),recover:n('peRec'),otherDeduction:n('peOther'),otherNote:v('peOtherNote'),updatedAt:new Date().toISOString()};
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
const monthChanged=M=>{P.month=M;P.ask=false;T?.watchMonth(M);if(P.up)drawUpload();else closeEdit();draw()};
const shift=k=>{const [y,m]=P.month.split('-').map(Number),d=new Date(y,m-1+k,1);monthChanged(d.getFullYear()+'-'+pad(d.getMonth()+1))};
$('pPrev').addEventListener('click',()=>shift(-1));$('pNext').addEventListener('click',()=>shift(1));
$('pMonth').addEventListener('change',e=>{if(e.target.value)monthChanged(e.target.value)});
$('pOff').addEventListener('change',e=>{P.off=e.target.checked;draw()});
$('pBranch').addEventListener('change',e=>{P.branch=e.target.value;draw()});
window.tdscPay={P,calc,rows,workDays,downloadSheet,save,advBefore,key,slipBody,slipFile,openEdit,draw:()=>{if(T?.S.view==='salary')draw()},watch:()=>{if(window.tdsc){T=window.tdsc;subscribe()}}};
$('pFin').addEventListener('click',()=>{P.ask=true;draw()});
$('pAskNo').addEventListener('click',()=>{P.ask=false;draw()});
$('pAskYes').addEventListener('click',finalise);
$('pCsv').addEventListener('click',()=>save('TDSC salary register '+P.month+'.csv',csv(rows().filter(r=>!r.sheet))));
$('pXls').addEventListener('click',downloadSheet);
$('pUp').addEventListener('click',()=>$('pUpF').click());
$('sUp').addEventListener('click',()=>$('pUpF').click());
$('pUpF').addEventListener('change',e=>{const f=e.target.files[0];e.target.value='';if(f&&T){if(T.S.view!=='salary')T.go('salary');readUpload(f)}});
$('pWd').addEventListener('change',async e=>{try{await setWorkDays(num(e.target.value));note('')}catch(err){note('Could not save the working days ('+(err?.code||'error')+').')}e.target.blur();draw();if(P.up)drawUpload()});
$('pAll').addEventListener('click',()=>{const l=rows().filter(r=>!r.noSalary);save('TDSC payslips '+P.month+'.html',slipFile(l,tdscCompany()+' payslips '+mName(P.month)))});
$('view-salary').addEventListener('submit',e=>{if(e.target.id==='peForm'){e.preventDefault();saveEdit()}else if(e.target.id==='upForm'){e.preventDefault();saveUpload()}});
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
