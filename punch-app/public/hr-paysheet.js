/* The office's salary sheet: its formulas, its Excel layout, and reading a filled-in copy back.
   No screen code here, so the tests can load it on its own. */
{
const num=v=>{const n=Number(v);return isFinite(n)?n:0};
const has=v=>v!==null&&v!==undefined&&v!=='';
const rupee=n=>Math.round(n+1e-9);
const pct=(n,rate)=>rupee(n*num(rate)/100);
const RATES={shDa:29,shHra:7,shEpf:24,shEsi:4,shAdm:1};

/* One staff member's row. `days` is {P,A,H,PL,UL,WO,HL}; `pay` holds the amounts typed in;
   `wd` is the month's working days, which one full Basic Salary covers. */
function calc({days,pay,wd,rates,epfCut,esiCut}){
  const d=Object.fromEntries(['P','A','H','PL','UL','WO','HL'].map(k=>[k,num(days[k])])),R={...RATES,...rates};
  const total=d.P+d.A+d.H+d.PL+d.UL+d.WO+d.HL,paidDays=d.P+d.PL+d.H*.5;
  const basicFull=num(pay.basic),basic=wd>0?rupee(basicFull*paidDays/wd):0;
  const da=pct(basic,R.shDa),hra=pct(basic,R.shHra),epf=pct(basic,R.shEpf),esi=pct(basic,R.shEsi),adm=pct(basic,R.shAdm);
  const special=num(pay.special),conv=num(pay.conv),incentive=num(pay.incentive),arrear=num(pay.arrear),advPaid=num(pay.advPaid);
  const gross=basic+da+hra+epf+esi+adm+special+conv+incentive+arrear+advPaid;
  const epfDed=epfCut?epf:0,admDed=epfCut?adm:0,esiDed=esiCut?esi:0,deposit=num(pay.deposit),recover=num(pay.recover);
  const deductions=epfDed+esiDed+admDed+deposit+recover;
  return {days:d,total,paidDays,wd,rates:{shDa:R.shDa,shHra:R.shHra,shEpf:R.shEpf,shEsi:R.shEsi,shAdm:R.shAdm},basicFull,basic,da,hra,epf,esi,adm,special,conv,incentive,arrear,advPaid,gross,
    epfCut:!!epfCut,esiCut:!!esiCut,epfDed,esiDed,admDed,deposit,recover,instalment:pay.instalment||'',deductions,net:gross-deductions};
}

/* Columns A to AH: the office's sheet in its own order, plus Arrear Pay. `f` gives the Excel formula for a row. */
const COLS=[
  ['SL. NO.'],['Name'],['Designation'],
  ['Present',s=>s.days.P],['Absent',s=>s.days.A],['Half Day',s=>s.days.H],['Paid Leave',s=>s.days.PL],['Unpaid Leave',s=>s.days.UL],['Week Off',s=>s.days.WO],['Holiday',s=>s.days.HL],
  ['Total',s=>s.total,n=>`SUM(D${n}:J${n})`],
  ['Working Days',s=>s.paidDays,n=>`D${n}+G${n}+F${n}*0.5`],
  ['Basic Salary',s=>s.basicFull],
  ['Basic Salary',s=>s.basic,(n,s)=>`ROUND(M${n}/${s.wd}*L${n},0)`],
  ['DA',s=>s.da,(n,s)=>`ROUND(N${n}*${s.rates.shDa}%,0)`],
  ['HRA',s=>s.hra,(n,s)=>`ROUND(N${n}*${s.rates.shHra}%,0)`],
  ['EPF',s=>s.epf,(n,s)=>`ROUND(N${n}*${s.rates.shEpf}%,0)`],
  ['ESIC',s=>s.esi,(n,s)=>`ROUND(N${n}*${s.rates.shEsi}%,0)`],
  ['PF EDLI & Admin Charges',s=>s.adm,(n,s)=>`ROUND(N${n}*${s.rates.shAdm}%,0)`],
  ['Special Pay',s=>s.special],['Conveyance Allowance',s=>s.conv],['Incentive',s=>s.incentive],['Arrear Pay',s=>num(s.arrear)],['Advance Salary',s=>s.advPaid],
  ['Gross Pay',s=>s.gross,n=>`SUM(N${n}:X${n})`],
  ['EPF',s=>s.epfDed,(n,s)=>s.epfCut?`Q${n}`:null],
  ['ESIC',s=>s.esiDed,(n,s)=>s.esiCut?`R${n}`:null],
  ['PF EDLI & Admin Charges',s=>s.admDed,(n,s)=>s.epfCut?`S${n}`:null],
  ['Security Deposit',s=>s.deposit],['Advance Salary Recovery',s=>s.recover],['Instalment',s=>s.instalment],
  ['Total Deduction',s=>s.deductions,n=>`Z${n}+AA${n}+AB${n}+AC${n}+AD${n}`],
  ['Net Payable',s=>s.net,n=>`Y${n}-AF${n}`],
  ['Advance Still Owed',(s,r)=>num(r.advanceBalance)],
];
const FIRST_MONEY=12,INSTALMENT=30;
const letter=i=>(i>25?String.fromCharCode(64+Math.floor(i/26)):'')+String.fromCharCode(65+i%26);

/* `groups` is [{branch,rows}] of payslip rows that carry a `sheet`. */
function worksheet(groups,{company,month}){
  const ws={},put=(c,n,v,f)=>{if(!has(v)&&!f)return;ws[letter(c)+n]={t:typeof v==='number'?'n':'s',v,...(f&&{f})}};
  put(0,1,company);put(0,2,'Salary for the month of '+month);
  COLS.forEach(([name],c)=>put(c,3,name));
  let n=4,sl=0;const sums=COLS.map(()=>0);
  for(const g of groups){
    if(g.branch)put(0,n++,g.branch);
    for(const r of g.rows){
      const s=r.sheet;put(0,n,++sl);put(1,n,r.name);put(2,n,r.role);
      COLS.forEach(([,value,formula],c)=>{if(!value)return;const v=value(s,r);put(c,n,v,formula?.(n,s));sums[c]+=num(v)});
      n++;
    }
  }
  put(3,n,'Total');
  for(let c=FIRST_MONEY;c<COLS.length;c++)if(c!==INSTALMENT)put(c,n,sums[c],`SUM(${letter(c)}4:${letter(c)}${n-1})`);
  put(0,n+1,'ACCOUNTS SIGN');put(14,n+1,'BRANCH MANAGER SIGN');put(24,n+1,'DIRECTOR');
  const range=(a,b,c,d)=>({s:{r:a,c:b},e:{r:c,c:d}});
  ws['!ref']='A1:'+letter(COLS.length-1)+(n+3);
  ws['!merges']=[range(0,0,0,32),range(1,0,1,11),range(n,0,n+2,13),range(n,14,n+2,23),range(n,24,n+2,32)];
  ws['!cols']=COLS.map((_,c)=>({wch:c===1?24:c===2?26:c>11?12:9}));
  return ws;
}

/* Header names as offices really type them ("Degination", "Insentive", "Convence"). A second match is the second column of that name. */
const HEADS=[
  ['code',/^(staff|employee)id$/],['department',/^department/],['branch',/^branch/],['phone',/^mobile/],['joinDate',/^joiningdate/],['pin',/^loginpin/],
  ['father',/^father/],['dob',/^dateofbirth/],['gender',/^gender/],['email',/^email/],['address',/^address/],['emergency',/^emergency/],
  ['pan',/^pan(number)?$/],['uan',/^uan/],['esicNo',/^esicnumber/],['bank',/^bankname/],['account',/^bankaccount/],['ifsc',/^ifsc/],
  ['epfYes',/^epfcut/],['esiYes',/^esiccut/],['arrear',/^arr?ear/],['advOpen',/^oldadvance/],['advance',/^advancegiven/],['advanceNote',/^advancedetails/],
  ['name',/^(staff|employee)?name$/],['role',/^de[sg]/],['P',/^present/],['A',/^absent/],['H',/^halfday/],['PL',/^paidleave/],['UL',/^unpaidleave/],['WO',/^week(ly)?off/],['HL',/^holiday/],
  ['basic',/^basic/,'basicEarned'],['epfE',/^epf/,'epfD'],['esiE',/^esic?$/,'esiD'],['special',/^special/],['conv',/^conv/],['incentive',/^in[sc]entive/],
  ['recover',/^advance.*recover/],['advPaid',/^advance(salary|payment)$/],['deposit',/^securit/],['instalment',/^instal/],['net',/^netpay/],
];
/* Personal, bank and PF details kept on the staff record. The test says what a filled-in value must look like. */
const INFO=[
  ['father','Father or husband name'],['dob','Date of birth'],['gender','Gender'],['email','Email',/^\S+@\S+\.\S+$/],['address','Address'],['emergency','Emergency contact mobile'],
  ['marital','Marital status'],['blood','Blood group'],['emName','Emergency contact name'],['emRel','Emergency contact relationship'],['emAddr','Emergency contact address'],['permAddress','Permanent address'],
  ['empType','Employee type'],['officialEmail','Official email',/^\S+@\S+\.\S+$/],['leaveDate','Date of leaving'],
  // Only the last 4 digits: the full Aadhaar number should not sit in an app like this.
  ['aadhaar4','Aadhaar (last 4 digits)',/^\d{4}$/],['dl','Driving licence'],['voter','Voter ID'],
  ['pan','PAN number',/^[A-Z]{5}\d{4}[A-Z]$/],['uan','UAN number',/^\d{12}$/],['esicNo','ESIC number',/^\d{10}(\d{7})?$/],['pfNo','PF account number'],['holder','Account holder name'],['upi','UPI ID'],['bank','Bank name'],['account','Bank account number',/^\d{6,18}$/],['ifsc','IFSC code',/^[A-Z]{4}0[A-Z0-9]{6}$/],
];
const NUMBERS={basic:'Basic Salary',special:'Special Pay',conv:'Conveyance Allowance',incentive:'Incentive',arrear:'Arrear Pay',advOpen:'Old Advance Balance',advance:'Advance Given in Month',advPaid:'Advance Payment',deposit:'Security Deposit',recover:'Advance Recovery',
  P:'Present',A:'Absent',H:'Half Day',PL:'Paid Leave',UL:'Unpaid Leave',WO:'Week Off',HL:'Holiday'};
const DAYS=['P','A','H','PL','UL','WO','HL'];
const squash=v=>String(v).replace(/[\s-]/g,'').toUpperCase();

/* A date typed as a real Excel date, or as text with the day first. Returns null when it is not a date. */
function dateOf(XL,cell){
  let y,m,d;
  if(typeof cell.v==='number'){const p=XL.SSF.parse_date_code(cell.v);if(!p)return null;({y,m,d}=p)}
  else{
    const t=String(cell.v).trim(),iso=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t),day=/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
    if(iso)[y,m,d]=iso.slice(1).map(Number);else if(day)[d,m,y]=day.slice(1).map(Number);else return null;
  }
  const at=new Date(Date.UTC(y,m-1,d));
  return y>1900&&y<2100&&at.getUTCMonth()===m-1&&at.getUTCDate()===d?at.toISOString().slice(0,10):null;
}
/* One filled-in row of the staff template. An empty cell is null, which means "leave as it is". */
function templateRow(XL,cell,name){
  const errors=[],raw=k=>{const v=cell(k)?.v;return has(v)&&String(v).trim()!==''?v:null};
  const text=(k,max)=>{const v=raw(k);return v===null?null:String(v).trim().replace(/\s+/g,' ').slice(0,max)};
  const date=(k,label)=>{if(raw(k)===null)return null;const v=dateOf(XL,cell(k));if(!v)errors.push(label+' is not a date');return v};
  const yes=(k,label)=>{const v=text(k,10);if(v===null)return null;if(/^y(es)?$/i.test(v))return true;if(/^no?$/i.test(v))return false;errors.push(label+' must be Yes or No');return null};
  const n={};
  for(const [k,label] of Object.entries(NUMBERS)){const v=raw(k);n[k]=v===null?null:Number(String(v).replace(/[₹,\s]/g,''));if(v!==null&&!(n[k]>=0)){errors.push(label+' must be a number, 0 or more');n[k]=null}}
  const phone=raw('phone')===null?null:squash(raw('phone')).replace(/^(\+?91|0)(?=\d{10}$)/,''),pin=raw('pin')===null?null:squash(raw('pin'));
  if(phone!==null&&!/^\d{10}$/.test(phone))errors.push('Mobile Number must have 10 digits');
  if(pin!==null&&!/^\d{6}$/.test(pin))errors.push('Login PIN must have 6 digits');
  const info={};
  for(const [k,label,re] of INFO){
    let v=k==='dob'?date(k,label):text(k,200);if(v===null)continue;
    if(re&&k!=='email')v=squash(v);
    // Excel keeps 15 digits of a number, so a longer one stored as a number has already changed.
    if(typeof raw(k)==='number'&&raw(k)>=1e15)errors.push(label+' is saved as a number and Excel has changed its last digits; type it again as text');
    else if(re&&!re.test(v))errors.push(label+' does not look right');
    info[k]=v;
  }
  const net=raw('net'),given=DAYS.some(k=>n[k]!==null);
  return {name,code:text('code',20),role:text('role',60),department:text('department',60),branch:text('branch',40),phone,pin,joinDate:date('joinDate','Joining Date'),info,
    days:given?Object.fromEntries(DAYS.map(k=>[k,n[k]||0])):null,...Object.fromEntries(Object.keys(NUMBERS).filter(k=>!DAYS.includes(k)).map(k=>[k,n[k]])),
    instalment:text('instalment',20),advanceNote:text('advanceNote',200),epfCut:yes('epfYes','EPF Cut'),esiCut:yes('esiYes','ESIC Cut'),net:typeof net==='number'?net:null,errors};
}

/* Reads the first sheet that has Name, Present, Basic Salary and Net Payable headings. Returns null when there is none. */
function read(XL,wb){
  for(const tab of wb.SheetNames){
    const ws=wb.Sheets[tab];if(!ws?.['!ref'])continue;
    const {e}=XL.utils.decode_range(ws['!ref']),at=(r,c)=>c===undefined?undefined:ws[XL.utils.encode_cell({r,c})];
    const text=(r,c)=>{const v=at(r,c)?.v;return has(v)?String(v).trim().replace(/\s+/g,' '):''};
    const lastRow=Math.min(e.r,2000),lastCol=Math.min(e.c,100);
    for(let h=0;h<=Math.min(lastRow,20);h++){
      const col={};
      for(let c=0;c<=lastCol;c++){
        const t=text(h,c).toLowerCase().replace(/[^a-z]/g,'');if(!t)continue;
        const hit=HEADS.find(([,re])=>re.test(t));if(!hit)continue;
        if(col[hit[0]]===undefined)col[hit[0]]=c;else if(hit[2]&&col[hit[2]]===undefined)col[hit[2]]=c;
      }
      if([col.name,col.P,col.basic,col.net].includes(undefined))continue;
      const rows=[];let branch='',wd=null;
      if(col.phone!==undefined){ // the staff template
        const top=re=>{for(let r=0;r<h;r++)for(let c=0;c<=lastCol;c++)if(re.test(text(r,c)))return at(r,c+1)};
        const m=top(/^salary month/i),when=m&&has(m.v)?(typeof m.v==='string'?monthInName(m.v):null)||dateOf(XL,m)?.slice(0,7):null;
        for(let r=h+1;r<=lastRow;r++){
          const name=text(r,col.name).slice(0,80),cell=k=>at(r,col[k]);
          if(name)rows.push(templateRow(XL,cell,name));
          else if(['code','phone','basic'].some(k=>text(r,col[k])))rows.push({name:'Row '+(r+1),errors:['Name is empty']});
        }
        return {tab,rows,wd:num(top(/^working days/i)?.v)||null,month:when||null,template:true};
      }
      for(let r=h+1;r<=lastRow;r++){
        if([...Array(6)].some((_,c)=>/^(grand ?)?total$/i.test(text(r,c))))break;
        const name=text(r,col.name);
        if(!name){const b=text(r,0);if(b&&isNaN(b))branch=b.slice(0,40);continue}
        const n=k=>num(at(r,col[k])?.v),cut=k=>{const c=at(r,col[k]);return !!c&&(!!c.f||num(c.v)>0)};
        const by=/\/\s*(\d+(?:\.\d+)?)\s*\*/.exec(at(r,col.basicEarned)?.f||'');if(by&&wd===null)wd=Number(by[1]);
        rows.push({name:name.slice(0,80),role:text(r,col.role).slice(0,60),branch,days:Object.fromEntries(['P','A','H','PL','UL','WO','HL'].map(k=>[k,n(k)])),
          basic:n('basic'),special:n('special'),conv:n('conv'),incentive:n('incentive'),arrear:n('arrear'),advPaid:n('advPaid'),deposit:n('deposit'),recover:n('recover'),
          instalment:text(r,col.instalment).replace(/^0$/,'').slice(0,20),epfCut:cut('epfD'),esiCut:cut('esiD'),net:n('net')});
      }
      if(rows.length)return {tab,rows,wd};
    }
  }
  return null;
}
/* "Nov 2026 salary.xlsx" is for 2026-11. */
function monthInName(name){
  const m=/(?:^|[^a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[^a-z0-9]*(20\d\d)/i.exec(name);
  return m?m[2]+'-'+String('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase())/3+1).padStart(2,'0'):null;
}
globalThis.tdscSheet={RATES,INFO,calc,worksheet,read,monthInName};
}
