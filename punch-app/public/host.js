/* What the HR screens need from the server: saved records, files, downloads and who is signed in. */
{
const POLL_MS=8000;
/* The name for papers and messages. Settings may hold another one; the old short name does not count. */
const COMPANY='Triveni Dsc & etender Service Private Limited';
window.tdscCompany=saved=>{const name=String(saved??window.tdscX?.rules?.coName??'').trim();return !name||/^tdsc$/i.test(name)?COMPANY:name};
async function api(method,url,body,type='application/json'){
  let res;
  try{res=await fetch(url,{method,headers:body===undefined?{}:{'Content-Type':type},body:body===undefined?undefined:type==='application/json'?JSON.stringify(body):body})}
  catch(e){throw Object.assign(new Error('offline'),{code:'offline'})}
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(new Error(data.error),{code:data.error||'error',details:data});
  return data;
}

/* ---------- live records ---------- */
const subs=new Set(),pending=new Map(),writes=new Map();
let me={role:null};
const bump=(map,col,n)=>map.set(col,(map.get(col)||0)+n);
const docSnap=(id,data)=>({id,exists:data!==undefined,data:()=>data,metadata:{fromCache:false}});

async function load(col,month){return (await api('GET',`/api/db/${col}${month?'?month='+encodeURIComponent(month):''}`))}
async function refresh(sub){
  await null; // never call back while the screen that subscribed is still drawing
  if(!me.role){sub.show([]);return}
  const seen=writes.get(sub.col)||0;
  try{
    const {rev,docs}=await load(sub.col,sub.month);
    // An answer from before a save, or during one, would undo what is on screen.
    if(!subs.has(sub)||pending.get(sub.col)||seen!==(writes.get(sub.col)||0))return;
    sub.rev=rev;const text=JSON.stringify(docs);
    if(text!==sub.text){sub.text=text;sub.show(docs)}
  }catch(e){if(e.code==='login_needed')location.reload();else if(sub.text===undefined)sub.fail(e)}
}
const refreshAll=col=>Promise.all([...subs].filter(s=>s.col===col).map(refresh));
async function write(col,work){
  bump(pending,col,1);bump(writes,col,1);
  try{return await work()}
  finally{bump(pending,col,-1);if(!pending.get(col))refreshAll(col)}
}
function subscribe(col,month,show,fail){
  const sub={col,month,fail:fail||(()=>{}),show};
  subs.add(sub);refresh(sub);
  return ()=>subs.delete(sub);
}
async function poll(){
  if(!me.role||document.hidden)return;
  try{
    const revs=await api('GET','/api/changes');
    for(const s of subs)if(revs[s.col]!==s.rev)refresh(s);
  }catch(e){if(e.code==='login_needed')location.reload()}
}
setInterval(poll,POLL_MS);
document.addEventListener('visibilitychange',poll);

function query(col,month){
  return {
    where(field,op,value){if(field!=='month'||op!=='==')throw new Error('only month filters are supported');return query(col,value)},
    onSnapshot(next,fail){
      let old=new Map();
      return subscribe(col,month,docs=>{
        const snaps=docs.map(d=>docSnap(d.id,d.data)),now=new Map(snaps.map(d=>[d.id,d]));
        const removed=[...old].filter(([id])=>!now.has(id)).map(([,doc])=>({type:'removed',doc}));old=now;
        next({docs:snaps,empty:!snaps.length,docChanges:()=>removed,metadata:{fromCache:false}});
      },fail);
    },
  };
}
function doc(path){
  const [col,id]=path.split('/'),url=`/api/db/${col}/${encodeURIComponent(id)}`;
  const find=docs=>docSnap(id,docs.find(d=>d.id===id)?.data);
  return {
    id,
    get:async()=>find((await load(col)).docs),
    set:data=>write(col,()=>api('PUT',url,data)),
    update:patch=>write(col,()=>api('PATCH',url,patch)),
    delete:()=>write(col,()=>api('DELETE',url)),
    onSnapshot:(next,fail)=>subscribe(col,null,docs=>next(find(docs)),fail),
  };
}
const db={
  doc,
  collection:col=>({...query(col),add:data=>write(col,()=>api('POST',`/api/db/${col}`,data)),doc:()=>doc(`${col}/${crypto.randomUUID()}`)}),
};

/* ---------- files ---------- */
const files={
  async upload(file){
    try{return await api('POST','/api/files',file,'application/octet-stream')}
    catch(e){
      if(e.code==='unsupported_type')e.message='Upload a JPG, PNG or WebP photo, or a PDF.';
      if(e.code==='too_big'){e.code='unsupported_type';e.message='That file is over 5 MB. Upload a smaller one.'}
      throw e;
    }
  },
  delete:id=>api('DELETE','/api/files/'+id),
};
const isIOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const onHomeScreen=navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const sheet=document.getElementById('phoneBox');
document.getElementById('phoneClose').addEventListener('click',()=>sheet.close());
sheet.addEventListener('close',()=>sheet.querySelector('#phoneBody').replaceChildren());
function openSheet(title,...body){
  document.getElementById('phoneTitle').textContent=title;
  document.getElementById('phoneBody').replaceChildren(...body);
  if(!sheet.open)sheet.showModal();
}
const el=(tag,props,...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};

const FILE_TYPES={html:'text/html',pdf:'application/pdf',csv:'text/csv',json:'application/json',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
/* An app on the iPhone's Home Screen has no download list, and the share menu opens only from a tap. */
function offerToShare(file){
  const note=el('p',{className:'note',role:'status'});
  const share=el('button',{className:'btn pri',type:'button',textContent:'Save or share'});
  share.addEventListener('click',async()=>{
    try{await navigator.share({files:[file]});sheet.close()}
    catch(e){if(e.name!=='AbortError')note.textContent='Could not open the share menu. Open the app in Safari and try there.'}
  });
  openSheet('Your file is ready',el('p',{textContent:file.name}),el('p',{className:'note',textContent:'Choose Save to Files, WhatsApp, Mail or Print.'}),share,note);
}
const downloads={
  async save({filename,data}){
    const type=data.type||FILE_TYPES[filename.split('.').pop()]||'text/plain';
    if(isIOS&&onHomeScreen){
      const file=new File([data],filename,{type});
      if(navigator.canShare?.({files:[file]})){offerToShare(file);return}
    }
    const url=URL.createObjectURL(data instanceof Blob?data:new Blob([data],{type}));
    const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  },
};

/* ---------- install on the phone ---------- */
/* Chrome on Android offers this only when the app can be installed and is not installed yet. */
let installer=null;
const showInstall=on=>{document.getElementById('installBar').hidden=!on};
addEventListener('beforeinstallprompt',e=>{e.preventDefault();installer=e;showInstall(true)});
addEventListener('appinstalled',()=>{installer=null;showInstall(false)});
document.getElementById('installApp').addEventListener('click',()=>{if(isIOS){showSteps();return}const p=installer;installer=null;showInstall(false);p?.prompt()});

/* iPhones have no install prompt, so the button shows the steps instead. */
function showSteps(){
  const steps=['Open this page in Safari.','Tap the Share button, the square with an arrow. If you do not see it, tap the ••• button first.','Scroll down and tap Add to Home Screen.','If you see Open as Web App, keep it on. Then tap Add.','Open TDSC HR from the Home Screen and sign in there once.'];
  openSheet('Install on iPhone',el('ol',{className:'steps'},...steps.map(t=>el('li',{textContent:t}))));
}
if(isIOS&&!onHomeScreen)showInstall(true);
// The Android app adds TdscApp to the page, so people already in an installed app are not offered another.
document.getElementById('getApp').hidden=onHomeScreen||!!window.TdscApp;
if(!onHomeScreen&&new URLSearchParams(location.search).get('install')==='iphone'){history.replaceState(null,'','/');showSteps()}

async function whoAmI(){
  for(;;){
    try{me=await api('GET','/api/me');return me}
    catch(e){
      const b=document.getElementById('banner');b.textContent='Cannot reach the server. Trying again…';b.style.display='block';
      await new Promise(r=>setTimeout(r,4000));
    }
  }
}
window.tdscHost={api,db,files,downloads,refresh:refreshAll,ready:whoAmI(),newPins:new Map()};
}
