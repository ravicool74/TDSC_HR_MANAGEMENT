/* ---------- employee data: the person fills it in, the branch manager verifies it, the admin approves it ---------- */
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const host=window.tdscHost,X=window.tdscX,U=X.ui,LABEL=Object.fromEntries(window.tdscSheet.INFO);
const GROUPS=[['Personal',['father','dob','gender','marital','blood','email','address','permAddress']],['Emergency contact',['emName','emRel','emergency','emAddr']],
  ['ID numbers',['aadhaar4','pan','voter','dl','uan','esicNo']],['Bank account',['holder','bank','account','ifsc','upi']]];
const CHOICES={gender:['Male','Female','Other'],marital:['Single','Married','Divorced','Widowed'],blood:['A+','A-','B+','B-','AB+','AB-','O+','O-']};
const KINDS=['Photo','Aadhaar card','PAN card','Address proof','Bank passbook or cheque','Educational certificate','Experience certificate','Driving licence','Voter ID','Other'];
const STATUS={draft:'Not sent yet',submitted:'Waiting for the Branch manager',verified:'Waiting for the admin',returned:'Sent back for changes',approved:'Approved and locked'};
const WHY={profile_locked:'This form was already sent, so it cannot be changed now.',profile_not_allowed:'Your admin has not allowed you to fill this in.',profile_changed:'Someone else has already dealt with this form.',profile_empty:'Fill in your details or add a document first.',own_profile:'Someone else has to check your own form.',note_needed:'Write what has to be changed.',too_many_files:'You can add up to 15 documents.',unsupported_type:'Choose a JPG, PNG or WebP photo, or a PDF.',too_big:'That file is over 5 MB. Choose a smaller one.',not_allowed:'You are not allowed to do this.',offline:'No connection to the server. Try again.',storage_unavailable:'The database did not answer, so this was not saved. Wait a minute and try again.'};
const why=e=>e.code==='bad_field'?`Check this one: ${LABEL[e.details.field]}.`:WHY[e.code]||'Could not save ('+(e.code||'error')+').';
const when=t=>new Date(t).toLocaleString('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});
const role=()=>X.auth.role,isAdmin=()=>role()==='admin',checks=()=>['admin','branch'].includes(role());

let T=null,all=false,mine=null,open='',ask=false,dirty=false,busy=false,drawnMine='',drawnQueue='';
const forms=new Map();
const person=id=>window.tdsc?.staff.get(id);
const waiting=()=>checks()?[...forms.values()].filter(p=>p.id!==X.auth.sid&&person(p.id)&&!person(p.id).deletedOn&&(p.status==='submitted'||(isAdmin()&&p.status==='verified'))):[];
window.tdscProfiles={waiting,mayFill:s=>(s.selfFill??all)===true};

function start(){
  if(T||!window.tdsc?.db||!role())return;
  T=window.tdsc;
  T.db.collection('profiles').onSnapshot(s=>{forms.clear();for(const d of s.docs)forms.set(d.id,{id:d.id,...d.data()});loadMine()});
  T.db.doc('settings/profile').onSnapshot(s=>{all=s.exists&&s.data().all===true;loadMine()});
}
async function loadMine(){
  if(X.auth.sid)try{mine=await host.api('GET','/api/profile')}catch(e){/* the next change tries again */}
  T.render();
}
const steps=p=>`<ol class="ed-steps">${['Filled in','Verified','Approved'].map((t,i)=>{const at={submitted:1,verified:2,approved:3}[p?.status]||0;return `<li class="${i<at?'done':i===at?'now':''}">${t}</li>`}).join('')}</ol>`;
const docRow=(d,del)=>`<div class="emp"><div class="who"><b>${esc(d.title)}</b><span>${esc(d.kind)}</span></div><div class="row"><a class="btn dl" href="/_blob/${esc(d.id)}" target="_blank" rel="noopener">Open</a>${del?`<button class="btn danger" type="button" data-eddel="${esc(d.id)}">Remove</button>`:''}</div></div>`;
const docList=(docs,del)=>docs.length?`<div class="list">${docs.map(d=>docRow(d,del)).join('')}</div>`:'<p class="note">No documents added.</p>';
const input=(k,v)=>k==='dob'?`<input name="dob" type="date" value="${esc(v)}">`
  :CHOICES[k]?`<select name="${k}"><option value="">Choose…</option>${[...new Set([...CHOICES[k],v].filter(Boolean))].map(o=>`<option${o===v?' selected':''}>${esc(o)}</option>`).join('')}</select>`
  :`<input name="${k}" maxlength="200" value="${esc(v)}"${k==='email'?' type="email"':['emergency','aadhaar4','uan','esicNo','account'].includes(k)?' inputmode="numeric"':''}>`;
const shown=(k,v)=>k==='dob'?new Date(v+'T00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):v;
const facts=(values,old)=>{const rows=Object.entries(values).map(([k,v])=>`<dt>${esc(LABEL[k]||k)}</dt><dd>${esc(shown(k,v))}${old?.[k]&&old[k]!==v?` <del title="Saved now">${esc(shown(k,old[k]))}</del>`:''}</dd>`);return rows.length?`<dl class="ed-kv">${rows.join('')}</dl>`:'<p class="note">No details filled in.</p>'};

function drawMine(){
  const p=mine?.profile,show=mine&&(mine.allowed||p);
  $('edBack').hidden=role()!=='staff';
  if(dirty||busy)return;
  const sig=JSON.stringify([mine,checks()]);if(sig===drawnMine)return;drawnMine=sig;
  if(!show){$('edMine').innerHTML=checks()||!mine?'':'<div class="empty"><b>Nothing to fill in</b><p class="note">Your admin has not asked you to fill in your details.</p></div>';return}
  const canEdit=mine.allowed&&(!p||['draft','returned'].includes(p.status)),values=p&&(p.status!=='draft'||Object.keys(p.values).length)?p.values:mine.info;
  $('edMine').innerHTML=`<h2${checks()?' style="margin-top:28px"':''}>My details and documents</h2>${steps(p)}
    ${p?.status==='returned'?`<p class="dlg on">Please change this: ${esc(p.note)}</p>`:''}<p class="note">${esc(p?STATUS[p.status]:'Fill in your details, add your documents, then press Send for checking.')}${p?.status==='approved'?'. Ask your admin if something has to change.':''}</p>
    ${canEdit?`<form id="edForm" class="box ed-form" autocomplete="off">${GROUPS.map(([t,keys])=>`<h4>${t}</h4><div class="grid">${keys.filter(k=>mine.fields.includes(k)).map(k=>`<label>${esc(LABEL[k])}${input(k,values[k]||'')}</label>`).join('')}</div>`).join('')}
      <button class="btn" type="submit">Save for later</button></form>
      <form id="edDoc" class="box" autocomplete="off"><h3>Documents</h3>${docList(p?.docs||[],true)}
        <div class="grid" style="margin-top:14px"><label>Document<select name="kind">${KINDS.map(k=>`<option>${k}</option>`).join('')}</select></label><label>Name (optional)<input name="title" maxlength="80"></label><label>Photo or PDF, up to 5 MB<input name="file" type="file" accept="image/*,application/pdf" required></label></div>
        <button class="btn" type="submit">Add document</button></form>
      <button class="btn pri" type="button" id="edSend">Send for checking</button><p class="note">After you send it, you cannot change it unless it is sent back to you.</p>`
    :`<div class="box">${facts(values)}<h3>Documents</h3>${docList(p?.docs||[])}</div>`}`;
}
function drawQueue(){
  if(!checks()){$('edQueue').innerHTML='';return}
  if($('edQueue').contains(document.activeElement)&&document.activeElement.matches('textarea'))return;
  const list=[...forms.values()].filter(p=>p.id!==X.auth.sid&&person(p.id)&&!person(p.id).deletedOn),todo=new Set(waiting());
  const sig=JSON.stringify([list,open,ask,list.map(p=>[person(p.id).name,isAdmin()&&person(p.id).info])]);if(sig===drawnQueue)return;drawnQueue=sig;
  const one=p=>{const s=person(p.id),on=open===p.id,buttons=[
      p.status==='submitted'&&'<button class="btn em" type="button" data-eddo="verify">Verify</button>',
      p.status==='verified'&&isAdmin()&&'<button class="btn em" type="button" data-eddo="approve">Approve and lock</button>',
      (p.status==='submitted'||(isAdmin()&&['verified','approved'].includes(p.status)))&&`<button class="btn" type="button" data-edask="1">${p.status==='approved'?'Open for changes':'Send back'}</button>`].filter(Boolean).join('');
    const hidden=!isAdmin()&&!['submitted','verified'].includes(p.status);
    return `<div class="emp"><div class="who"><b>${esc(s.name)}</b><span>${esc([s.code,s.branch].filter(Boolean).join(' · '))} · ${esc(STATUS[p.status])}</span></div><button class="btn" type="button" data-edopen="${esc(p.id)}" aria-expanded="${on}">${on?'Close':todo.has(p)?'Check':'Open'}</button></div>
      ${on?`<div class="box">${steps(p)}${hidden?'<p class="note">Only the admin can see this form now.</p>':facts(p.values,isAdmin()&&p.status!=='approved'?s.info:null)+'<h3>Documents</h3>'+docList(p.docs)}
        ${(p.history||[]).map(h=>`<p class="note" style="margin:4px 0">${esc({submitted:'Sent',verified:'Verified',returned:'Sent back',approved:'Approved'}[h.action])} by ${esc(h.by)}, ${esc(when(h.at))}${h.note?': '+esc(h.note):''}</p>`).join('')}
        ${ask?`<label>What has to be changed?<textarea id="edNote" maxlength="300"></textarea></label><div class="row" style="margin-top:10px"><button class="btn danger" type="button" data-eddo="return">Send back to ${esc(s.name)}</button><button class="btn" type="button" data-edask="">Cancel</button></div>`:buttons&&`<div class="row" style="margin-top:14px">${buttons}</div>`}</div>`:''}`};
  const part=(t,rows)=>rows.length?`<h3>${t} (${rows.length})</h3><div class="list">${rows.map(one).join('')}</div>`:'';
  const by=(...st)=>list.filter(p=>st.includes(p.status)).sort((a,b)=>(a.submittedAt||'').localeCompare(b.submittedAt||''));
  $('edQueue').innerHTML=`<h2>Employee forms</h2>${part('To verify',by('submitted'))}${part(isAdmin()?'To approve':'Waiting for the admin',by('verified'))}${part('Sent back or not sent yet',by('returned','draft'))}${part('Approved',by('approved'))}`+(list.length?'':`<p class="note">No forms yet.${isAdmin()?' Allow people to fill in their data in Permissions.':''}</p>`);
}
function drawCard(){
  const p=mine?.profile;
  $('meProf').innerHTML=mine&&(mine.allowed||p)?`<div class="box"><h3>My details and documents</h3><p class="note" style="margin-top:0">${esc(p?STATUS[p.status]:'Your office asks you to fill this in.')}</p><button class="btn${!p||['draft','returned'].includes(p.status)?' em':''}" type="button" data-goto="empdata">Open</button></div>`:'';
}

async function act(work,done){
  if(busy)return;busy=true;U.say('edMsg','Saving…');
  try{await work();dirty=false;U.say('edMsg',done)}catch(e){U.say('edMsg',why(e));$('edMsg').scrollIntoView({block:'center'})}
  busy=false;await host.refresh('profiles');await loadMine();
}
const values=()=>Object.fromEntries(new FormData($('edForm')));
/** Phone photos are often over the limit, so make them smaller first. */
async function smaller(file){
  if(!file.type.startsWith('image/')||file.size<700*1024)return file;
  const img=await createImageBitmap(file).catch(()=>null);if(!img)return file;
  const k=Math.min(1,1800/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  return await new Promise(ok=>c.toBlob(ok,'image/jpeg',.85))||file;
}
const view=$('view-empdata');
view.addEventListener('input',e=>{if(e.target.closest('#edForm'))dirty=true});
view.addEventListener('submit',e=>{e.preventDefault();
  if(e.target.id==='edForm')act(()=>host.api('PUT','/api/profile',{values:values()}),'Saved. It is not sent yet.');
  else if(e.target.id==='edDoc'){const f=e.target.elements,file=f.file.files[0],q=new URLSearchParams({kind:f.kind.value,title:f.title.value.trim(),name:file.name});
    act(async()=>{if(dirty)await host.api('PUT','/api/profile',{values:values()});await host.api('POST','/api/profile/files?'+q,await smaller(file),'application/octet-stream')},'Document added.')}
});
view.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(b.id==='edSend')act(()=>host.api('POST','/api/profile/submit',{values:values()}),'Sent. Your Branch manager will check it first, then the admin.');
  else if(d.eddel)act(async()=>{if(dirty)await host.api('PUT','/api/profile',{values:values()});await host.api('DELETE','/api/profile/files/'+d.eddel)},'Document removed.');
  else if(d.edopen){open=open===d.edopen?'':d.edopen;ask=false;drawQueue()}
  else if('edask' in d){ask=!!d.edask;document.activeElement?.blur();drawQueue();$('edNote')?.focus()}
  else if(d.eddo){const id=open,note=$('edNote')?.value.trim();
    act(async()=>{await host.api('POST',`/api/profile/${id}/${d.eddo}`,{note});ask=false;document.activeElement?.blur();if(d.eddo!=='return')await host.refresh('staff')},{verify:'Verified. The admin can approve it now.',approve:'Approved and saved in the staff record. Only an admin can change it now.',return:'Sent back.'}[d.eddo])}
});
const allow=async body=>{try{await host.api('POST','/api/profile/allow',body);await Promise.all([host.refresh('settings'),host.refresh('staff')]);$('usFill').textContent=body.staffId?`Saved for ${person(body.staffId)?.name}.`:body.on?'Everyone may now fill in their own data, also people you add later.':'Nobody may fill in their own data now.'}catch(e){$('usFill').textContent=why(e)}};
$('view-users').addEventListener('click',e=>{const b=e.target.closest('[data-fillall]');if(b)allow({on:!!b.dataset.fillall})});
$('view-users').addEventListener('change',async e=>{const id=e.target.dataset.usfill;if(!id)return;const on=e.target.checked;e.target.blur();await allow({staffId:id,on});T.render()});

function draw(){
  if(!T)return;const v=T.S.view;
  if(v==='empdata'){drawMine();drawQueue()}
  else if(v==='me')drawCard();
}
addEventListener('tdsc:render',()=>{start();draw()});
if(window.tdsc){start();draw()}
}
