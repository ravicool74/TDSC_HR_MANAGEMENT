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
  const special=num(pay.special),conv=num(pay.conv),incentive=num(pay.incentive),advPaid=num(pay.advPaid);
  const gross=basic+da+hra+epf+esi+adm+special+conv+incentive+advPaid;
  const epfDed=epfCut?epf:0,admDed=epfCut?adm:0,esiDed=esiCut?esi:0,deposit=num(pay.deposit),recover=num(pay.recover);
  const deductions=epfDed+esiDed+admDed+deposit+recover;
  return {days:d,total,paidDays,wd,rates:{shDa:R.shDa,shHra:R.shHra,shEpf:R.shEpf,shEsi:R.shEsi,shAdm:R.shAdm},basicFull,basic,da,hra,epf,esi,adm,special,conv,incentive,advPaid,gross,
    epfCut:!!epfCut,esiCut:!!esiCut,epfDed,esiDed,admDed,deposit,recover,instalment:pay.instalment||'',deductions,net:gross-deductions};
}

/* Columns A to AG, in the order of the office's sheet. `f` gives the Excel formula for a row. */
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
  ['Special Pay',s=>s.special],['Conveyance Allowance',s=>s.conv],['Incentive',s=>s.incentive],['Advance Salary',s=>s.advPaid],
  ['Gross Pay',s=>s.gross,n=>`SUM(N${n}:W${n})`],
  ['EPF',s=>s.epfDed,(n,s)=>s.epfCut?`Q${n}`:null],
  ['ESIC',s=>s.esiDed,(n,s)=>s.esiCut?`R${n}`:null],
  ['PF EDLI & Admin Charges',s=>s.admDed,(n,s)=>s.epfCut?`S${n}`:null],
  ['Security Deposit',s=>s.deposit],['Advance Salary Recovery',s=>s.recover],['Instalment',s=>s.instalment],
  ['Total Deduction',s=>s.deductions,n=>`Y${n}+Z${n}+AA${n}+AB${n}+AC${n}`],
  ['Net Payable',s=>s.net,n=>`X${n}-AE${n}`],
  ['Advance Still Owed',(s,r)=>num(r.advanceBalance)],
];
const FIRST_MONEY=12,INSTALMENT=29;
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
  ws['!merges']=[range(0,0,0,31),range(1,0,1,11),range(n,0,n+2,13),range(n,14,n+2,23),range(n,24,n+2,31)];
  ws['!cols']=COLS.map((_,c)=>({wch:c===1?24:c===2?26:c>11?12:9}));
  return ws;
}

/* Header names as offices really type them ("Degination", "Insentive", "Convence"). A second match is the second column of that name. */
const HEADS=[
  ['name',/^(staff|employee)?name$/],['role',/^de[sg]/],['P',/^present/],['A',/^absent/],['H',/^halfday/],['PL',/^paidleave/],['UL',/^unpaidleave/],['WO',/^week(ly)?off/],['HL',/^holiday/],
  ['basic',/^basic/,'basicEarned'],['epfE',/^epf/,'epfD'],['esiE',/^esic?$/,'esiD'],['special',/^special/],['conv',/^conv/],['incentive',/^in[sc]entive/],
  ['recover',/^advance.*recover/],['advPaid',/^advancesalary$/],['deposit',/^securit/],['instalment',/^instal/],['net',/^netpay/],
];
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
      for(let r=h+1;r<=lastRow;r++){
        if([...Array(6)].some((_,c)=>/^(grand ?)?total$/i.test(text(r,c))))break;
        const name=text(r,col.name);
        if(!name){const b=text(r,0);if(b&&isNaN(b))branch=b.slice(0,40);continue}
        const n=k=>num(at(r,col[k])?.v),cut=k=>{const c=at(r,col[k]);return !!c&&(!!c.f||num(c.v)>0)};
        const by=/\/\s*(\d+(?:\.\d+)?)\s*\*/.exec(at(r,col.basicEarned)?.f||'');if(by&&wd===null)wd=Number(by[1]);
        rows.push({name:name.slice(0,80),role:text(r,col.role).slice(0,60),branch,days:Object.fromEntries(['P','A','H','PL','UL','WO','HL'].map(k=>[k,n(k)])),
          basic:n('basic'),special:n('special'),conv:n('conv'),incentive:n('incentive'),advPaid:n('advPaid'),deposit:n('deposit'),recover:n('recover'),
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
globalThis.tdscSheet={RATES,calc,worksheet,read,monthInName};
}
