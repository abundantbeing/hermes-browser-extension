// One explicitly approved location plan. No session grants, Enter, form submission or page navigation.
import {yoloProtectedTarget} from './browser-control-safety.mjs';
import {runPicker,pickerIdentity} from './browser-control-picker.mjs';
import {selectIdentity} from './browser-control-select-identity.mjs';
import {rgzControl} from './rgz-semantic.mjs';
const step='https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1';
function check(ok,code){if(!ok)throw new Error(code)}
export function locationPlan(values,url){
 if(values[0]?.startsWith('RGZ21:')){
   const at=values.findIndex(x=>x.startsWith('D:'));
   check(at>=5 && values.length>=at+5 && values.length<=20,'fields'); // D, M, T and at least two P fields
   const base=locationPlan(['RGZ16:'+values[0].slice(6),...values.slice(1,at)],url);
   const dates=/^D:(\d{2}\.\d{2}\.\d{4})-(\d{2}\.\d{2}\.\d{4})$/.exec(values[at]);
   const area=/^M:([1-9]\d{0,6})-([1-9]\d{0,6})$/.exec(values[at+1]);
   function date(x){const [d,m,y]=x.split('.').map(Number),v=new Date(Date.UTC(y,m-1,d));
     check(y>=1900 && v.getUTCDate()===d && v.getUTCMonth()===m-1,'date');return +v;}
   check(dates && date(dates[1])<=date(dates[2]) && area && +area[1]<=+area[2],'range');
   const [kind,...subs]=values.slice(at+2).map((raw,i)=>{
     const x=raw.slice(2);check(raw.startsWith(i?'P:':'T:') && /^[\p{Script=Cyrillic}A-Za-zČĆŽŠĐčćžšđ0-9][\p{Script=Cyrillic}A-Za-zČĆŽŠĐčćžšđ0-9 .()/'-]{0,95}$/u.test(x) && x.trim()===x && !x.includes('  ') && !yoloProtectedTarget({name:x}),'property');return x;
   });
   check(new Set(subs).size===subs.length,'duplicate');
   const [town,ko,place,...streets]=base.labels;
   const detail=`Opština: ${town} | KO: ${ko} | Naselje: ${place} | Ulice: ${streets.join(', ')} | Vrsta: ${kind} | Podvrste: ${subs.join(', ')} | Period: ${dates[1]}-${dates[2]} | Površina (m²): ${area[1]}-${area[2]}`;
   check(detail.length<=600,'preview');
   return {labels:base.labels,reason:'RGZ Korak 1 - svi filteri, jednom. Bez slanja. Prekid može ostaviti deo izbora.',detail,extra:{kind,subs,inputs:[...dates.slice(1),...area.slice(1)]}};
 }
 check(url===step && values.length>=5 && values.length<=10,'scope');
 const labels=values.map((v,i)=>{
   const tag=['RGZ16:','KO:','N:'][i]||'';
   check(typeof v==='string' && v.startsWith(tag),'tag');
   const x=v.slice(tag.length);
   check(/^[А-ЯЂЈЉЊЋЏA-ZČĆŽŠĐ0-9][А-ЯЂЈЉЊЋЏA-ZČĆŽŠĐ0-9 .'-]{0,69}$/u.test(x) && x.trim()===x && !x.includes('  ') && !yoloProtectedTarget({name:x}),'label');return x;
 });
 const reason=`RGZ Korak 1 - samo jednom: opština ${labels[0]}, KO ${labels[1]}, naselje ${labels[2]}, ulice: ${labels.slice(3).join(', ')}. Bez slanja. Prekid može ostaviti deo izbora. Odobriti?`;
 check(reason.length<=290 && new Set(labels.slice(3)).size===labels.length-3,'length');
 return {labels,reason};
}
// Runs only in an isolated main-frame world. Inputs are passed as values, never as source.
function locationDOM(url,labels,op,i,ids,owner,...bound){
 if(window!==top || document.URL!==url || this.ownerDocument!==document || this.id!=='MainContent_ddlUlica' || !this.multiple)return 'document';
 if(op==='owner')return this.isConnected && (this.form||document.body);
 if(!owner?.isConnected || owner.ownerDocument!==document)return 'owner';
 if(op==='street'){
   const matches=document.querySelectorAll('#MainContent_ddlUlica');
   const el=matches[0];
   if(matches.length!==1 || !(el instanceof HTMLSelectElement) || !el.multiple ||
      el.name!=='ctl00$MainContent$ddlUlica' || (el.form||document.body)!==owner || !owner.contains(el) ||
      (el!==this && this.isConnected))return 'street-identity';
   return el;
 }
 if(!this.isConnected)return 'detached';
 const prompts=['Изаберите општину...','Изаберите катастарску општину...','Изаберите насеље...','Изаберите улицу...'];
 const roots=[...document.querySelectorAll('.bootstrap-select')];
 const caption=b=>b?.textContent.trim();
 const blocks='[hidden],[inert],[aria-disabled="true"],[aria-hidden="true"],.disabled,.hidden,[contenteditable],a[href][target]';
 const rows=[];
 for(let k=0;k<4;k++){
   const matches=roots.filter(r=>ids?r.querySelector(':scope > select')?.id===ids[k]:caption(r.querySelector(':scope > button.dropdown-toggle'))===prompts[k]);
   if(matches.length!==1)return 'root';
   const root=matches[0], s=root.querySelector(':scope > select'), b=root.querySelector(':scope > button.dropdown-toggle');
   if(!s||!b||(s.form||document.body)!==owner||!owner.contains(s)||s.multiple!==(k===3)|| (k===3 && s!==this) ||root.querySelectorAll('select').length!==1||root.querySelectorAll('button.dropdown-toggle').length!==1 || root.closest(blocks))return 'layout';
   if(!/^MainContent_ddl[A-Za-z0-9_]+$/.test(s.id)||document.querySelectorAll('#'+s.id).length!==1||b.dataset.id!==s.id||s.name!=='ctl00$MainContent$'+s.id.slice(12))return 'identity';
   if(bound.length && (bound[k*2]!==s || bound[k*2+1]!==b))return 'replaced';
   if(b.type!=='button'||!b.matches('[data-toggle="dropdown"]')||b.matches('[data-target],[href],[formaction],[formtarget],[popovertarget],[onclick],[command]'))return 'button';
   if(s.options.length>10000 || (s.autocomplete && s.autocomplete!=='off') || s.matches('[oninput],[formaction]'))return 'field';
   rows.push({root,s,b});
 }
 if(op==='node')return i%2?rows[(i-1)/2].b:rows[i/2].s;
 const selected=s=>Array.from(s.options).filter(o=>o.selected);
 const valid=(s,x)=>selected(s).length===1 && s.options[s.selectedIndex]?.label===x && s.options[s.selectedIndex].text===x && !s.options[s.selectedIndex].disabled;
 const empty=(s,k)=>!selected(s).length || (k<3 && s.selectedIndex>=0 && s.selectedIndex<=1 && ['','0','-1',prompts[k]].includes(s.value) && ['',prompts[k]].includes(s.options[s.selectedIndex].label));
 const identity=rows.map(({s})=>s.id);
 if(new Set(identity).size!==4)return 'identity';
 if(op==='rebind'){
   if(rows.some(({s,b,root},k)=>root.matches('.open,.show') || (k<i ? !valid(s,labels[k]) || caption(b)!==labels[k] : !empty(s,k) || caption(b)!==prompts[k])))return 'drift';
   return {meta:rows.flatMap(({s,b})=>[s.title,b.title,s.getAttribute('aria-label'),b.getAttribute('aria-label'),...[...s.labels].map(l=>l.textContent)])};
 }
 if(op==='initial'){
  if(rows.some(({s,b,root},k)=>!empty(s,k)||caption(b)!==prompts[k]||root.matches('.open,.show')))return 'nonempty';
  if([...rows[0].s.options].filter(o=>o.label===labels[0]&&!o.disabled).length!==1)return 'municipality';
  return {ids:identity,initial:rows.map(({s})=>[s.selectedIndex,s.value,s.options.length]),meta:rows.flatMap(({s,b})=>[s.title,b.title,s.getAttribute('aria-label'),b.getAttribute('aria-label'),...[...s.labels].map(l=>l.textContent)])};
 }
 for(let k=0;k<i;k++) if(!valid(rows[k].s,labels[k]) || caption(rows[k].b)!==labels[k])return 'drift';
 if(op==='finish')return {ok:selected(this).length===labels.length-3 && labels.slice(3).every(x=>selected(this).some(o=>o.label===x))};
 if(op==='parents')return {ok:true};
 for(let k=i;k<4;k++)if(!empty(rows[k].s,k))return 'changed';
 const {s,root,b}=rows[i],want=labels[i];
 const available=x=>[...s.options].filter(o=>o.label===x);
 const targets=(i===3?labels.slice(3):[want]).map(available);
 if(targets.some(a=>a.length>1))return 'duplicate';
 if(targets.some(a=>!a.length)||b.disabled||s.disabled)return 'pending';
 if(targets.some(([o])=>o.text!==o.label||o.matches(':disabled,[hidden],[data-hidden="true"],.disabled')||o.closest('optgroup:disabled')))return 'unavailable';
 if(op==='wait')return {ok:true};
 const visible=el=>{
  if(!el || el.closest(blocks)||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||getComputedStyle(el).pointerEvents==='none')return false;
  const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
  if(!(r.width>0&&r.height>0&&x>=0&&x<innerWidth&&y>=0&&y<innerHeight))return false;
  const hit=document.elementFromPoint(x,y);if(!hit||!el.contains(hit))return false;
  for(let p=hit;p!==el;p=p.parentElement)if(!p.matches('span,i,b,div')||p.matches('[role],[onclick],[tabindex],[data-toggle]'))return false;
  return true;
 };
 if(caption(b)!==prompts[i]||!visible(b))return 'toggle';
 const input=root.querySelector(':scope > .dropdown-menu .bs-searchbox input');
 if(!input||root.querySelectorAll('input').length!==1||!['search','text'].includes(input.type)||input.matches('[name],[oninput],[onchange],[onclick],[form]')||input.getAttribute('aria-label')!=='Search')return 'search';
 if(op==='streetPosition' && i===3){
  if(root.matches('.open,.show')||input.value)return 'opened';
  // Keep more room below the closed street toggle so a dropup does not hide Search behind the fixed header.
  const r=b.getBoundingClientRect(), target=Math.round(innerHeight*0.30);
  if(r.top>=innerHeight*0.23 && r.bottom<=innerHeight*0.43)return {ok:true,moved:false};
  window.scrollBy({top:Math.round(r.top-target),left:0,behavior:'instant'});
  return {ok:true,moved:true};
 }
 if(op==='open'){
  if(root.matches('.open,.show')||input.value)return 'opened';
  HTMLElement.prototype.click.call(b);return {ok:true};
 }
 if(!root.matches('.open,.show')||document.activeElement!==input||!visible(input))return 'focus';
 if(op==='search'&&!input.value){input.value=want;input.dispatchEvent(new Event('input',{bubbles:true}));return {ok:true}};
 if(op!=='choose'||input.value!==want)return 'query';
 const hits=[...root.querySelectorAll('ul.inner > li > a[role="option"]')].filter(a=>a.querySelector(':scope > span.text')?.textContent===want);
 if(hits.length!==1)return 'match';const a=hits[0];
 if(a.parentElement.getAttribute('data-original-index')!==String(targets[0][0].index)||a.textContent.trim()!==want||a.matches('[href],[target],[download],[onclick],[data-toggle],[aria-selected="true"]')||a.querySelector('a,input,select,button,[onclick],[role]')||!visible(a))return 'option';
 HTMLElement.prototype.click.call(a);return {ok:true};
}
// Isolated-world form operations. No arbitrary selectors, key events, form submit or retries.
function propertyDOM(url,plan,op,index,initial,...pins){
 if(window!==top||document.URL!==url||!this.isConnected||this.ownerDocument!==document)return 'document';
 const owner=this, want=plan.kind,caption=b=>b?.textContent.trim();
 const blocks='[hidden],[inert],[aria-disabled="true"],[aria-hidden="true"],.disabled,.hidden,[contenteditable],a[href][target]';
 const fields=[];
 for(const key of ['txtDatumOd','txtDatumDo','txtPovrsinaOd','txtPovrsinaDo','ddlVrstaNepokretnosti','ddlPodvrstaNepokretnosti']){
  const j=fields.length,name='ctl00$MainContent$'+key;
  const nodes=document.querySelectorAll('#MainContent_'+key+(j<2?',#'+key:''));
  const el=nodes[0];
  if(nodes.length!==1)return (nodes.length?'duplicate-':'missing-')+j;
  if(el.name!==name || document.getElementsByName(name).length!==1)return 'name-'+j;
  if(!owner.contains(el)||(el.form||document.body)!==owner)return 'owner-'+j;
  if(el.closest(blocks))return 'blocked-'+j;
  if(el.matches('[form],[onclick],[formaction],[oninput]'))return 'handler-'+j;
  if(j<4 && (!(el instanceof HTMLInputElement)||el.type!=='text'||el.readOnly||el.matches(':disabled,[list]')||!['','off'].includes(el.autocomplete)||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||el.getBoundingClientRect().width<=0))return 'input-'+j;
  if(j>=4 && (!(el instanceof HTMLSelectElement)||el.multiple!==(j===5)))return 'select-'+j;
  if(pins[j] && pins[j]!==el)return 'changed-'+j;
  fields.push(el);
 }
 const s=fields[4],sub=fields[5],root=s.parentElement,b=root.querySelector(':scope > button.dropdown-toggle');
 if(!root.matches('.bootstrap-select')||!b||b.type!=='button'||b.disabled||b.dataset.id!==s.id||b.dataset.toggle!=='dropdown'||b.matches('[data-target],[href],[formaction],[formtarget],[popovertarget],[onclick],[command]')||s.disabled||root.querySelectorAll('select').length!==1||root.querySelectorAll('button.dropdown-toggle').length!==1)return 'layout';
 if(op==='node')return fields[index];
 const targets=[[...s.options].filter(o=>o.label===want)];
 if(targets[0].length!==1||targets[0][0].text!==want||targets[0][0].matches(':disabled,[hidden],.disabled'))return 'type';
 const values=fields.slice(0,4).map(x=>x.value);
 if((op==='initial'||(op==='fill'&&index<=1)) && values[1] &&
    (values[1]!==fields[1].defaultValue || values[1]!==fields[1].getAttribute('value')))return 'end-default';
 const selected=Array.from(sub.selectedOptions,o=>o.label);
 if(op==='initial'){
  if(values.some((v,k)=>v && (k!==1 || !/^\d{1,2}\.\d{1,2}\.\d{4}\.?$/.test(v)))||selected.length||root.matches('.open,.show')||caption(b)!=='Изаберите врсту непокретности...'||s.selectedIndex>1)return 'occupied';
  return {values,meta:[s.title,b.title,b.getAttribute('aria-label'),...fields.flatMap(x=>[x.getAttribute('aria-label'),x.placeholder,...Array.from(x.labels||[],l=>l.textContent)])]};
 }
 if(values.some((v,k)=>v!==((op==='fill'&&k>=index)?initial[k]:plan.inputs[k])))return 'values';
 if(op==='fill'){
  if(selected.length||caption(b)!=='Изаберите врсту непокретности...')return 'drift';
  const el=fields[index];if(el.value!==plan.inputs[index]){
   el.value=plan.inputs[index];el.dispatchEvent(new Event('input',{bubbles:true}));
   if(!el.isConnected||el.value!==plan.inputs[index])return 'input-drift';
   el.dispatchEvent(new Event('change',{bubbles:true}));
  }return {ok:true};
 }
 const visible=el=>{
  if(!el || el.closest(blocks)||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||getComputedStyle(el).pointerEvents==='none')return false;
  const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
  if(!(r.width>0&&r.height>0&&x>=0&&x<innerWidth&&y>=0&&y<innerHeight))return false;
  const hit=document.elementFromPoint(x,y);if(!hit||!el.contains(hit))return false;
  for(let p=hit;p!==el;p=p.parentElement)if(!p.matches('span,i,b,div')||p.matches('[role],[onclick],[tabindex],[data-toggle]'))return false;
  return true;
 };
 if(['catalog','guard','close','verify'].includes(op)){
  if(!targets[0][0].selected||caption(b)!==want)return 'type-drift';
  if(selected.some(x=>!plan.subs.includes(x)))return 'sub-drift';
  if(op==='catalog'){
   if(selected.length)return 'occupied';
   return {ready:!sub.disabled&&plan.subs.every(x=>[...sub.options].some(o=>o.label===x))};
  }
  if(op==='guard')return {ok:true};
  if(selected.length!==plan.subs.length||!plan.subs.every(x=>selected.includes(x)))return 'sub-selection';
  const wrap=sub.parentElement,btn=wrap.querySelector(':scope > button.dropdown-toggle');
  if(!btn||btn.dataset.id!==sub.id||btn.type!=='button'||btn.dataset.toggle!=='dropdown'||btn.matches('[onclick],[href],[formaction],[data-target],[formtarget],[command],[popovertarget]'))return 'sub-button';
  if(wrap.matches('.open,.show')){
   if(op!=='close'||!visible(btn)||wrap.querySelectorAll('button.dropdown-toggle').length!==1)return 'sub-open';
   HTMLElement.prototype.click.call(btn);
  }
  return {ok:true};
 }
 if(selected.length)return 'occupied';
 if(caption(b)!=='Изаберите врсту непокретности...'||!visible(b))return 'toggle';
 const input=root.querySelector(':scope > .dropdown-menu .bs-searchbox input');
 if(!input||root.querySelectorAll('input').length!==1||!['search','text'].includes(input.type)||input.matches('[name],[oninput],[onchange],[onclick],[form]')||input.getAttribute('aria-label')!=='Search')return 'search';
 if(op==='open'){
  if(root.matches('.open,.show')||input.value)return 'opened';
  HTMLElement.prototype.click.call(b);return {ok:true};
 }
 function readiness(){
  if(!root.matches('.open,.show'))return 'closed';
  if(document.activeElement!==input)return 'blur';
  if(input.disabled||input.readOnly||input.closest(blocks))return 'blocked';
  if(!input.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return 'hidden';
  if(getComputedStyle(input).pointerEvents==='none')return 'pointer';
  const r=input.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
  if(!(r.width>0&&r.height>0))return 'size';
  if(x<0||x>=innerWidth||y<0||y>=innerHeight)return 'outside';
  const hit=document.elementFromPoint(x,y);
  if(!hit)return 'no-hit';
  if(hit!==input)return hit.closest('.datepicker,.ui-datepicker')?'calendar':root.contains(hit)?'menu-cover':'covered';
  return 'ready';
 }
 const state=readiness();
 if(op==='position'){
  if(input.value||state!=='outside')return 'position-drift';
  input.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
  return {ok:true};
 }
 if(op==='ready'){
  if(input.value)return 'nonempty';
  if(state==='blur'&&![document.body,document.documentElement,b].includes(document.activeElement))return 'other-focus';
  return {state};
 }
 if(state!=='ready')return state;
 if(op==='search'&&!input.value){input.value=want;input.dispatchEvent(new Event('input',{bubbles:true}));return {ok:true}};
 if(op!=='choose'||input.value!==want)return 'query';
 const hits=[...root.querySelectorAll('ul.inner > li > a[role="option"]')].filter(a=>a.querySelector(':scope > span.text')?.textContent===want);
 if(hits.length!==1)return 'match';const a=hits[0];
 if(a.parentElement.getAttribute('data-original-index')!==String(targets[0][0].index)||a.textContent.trim()!==want||a.matches('[href],[target],[download],[onclick],[data-toggle],[aria-selected="true"]')||a.querySelector('a,input,select,button,[onclick],[role]')||!visible(a))return 'option';
 HTMLElement.prototype.click.call(a);return {ok:true};
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
// Run the same live semantic checks as the menu probe synchronously with the
// initial write. Only extension functions are serialized; page data stays in args.
const prompts=['Изаберите општину...','Изаберите катастарску општину...','Изаберите насеље...'];
function guardedDeclaration(operation){
 return `function(...args){
   const controls=args.splice(-6), names=args.pop(), probe=(${rgzControl.toString()});
   for(let k=0;k<3;k++){
     const s=controls[2*k], b=controls[2*k+1];
     if(!s.isConnected || s.parentElement!==b.parentElement || b.closest('.disabled,.hidden') ||
        probe.call(b,args[0],names[k],false)!=='ready')return 'menu-'+k;
   }
   return (${operation.toString()}).apply(this,args);
 }`;
}
export async function locationSession(session,target,plan,permitted,approved,inspect,binding){
 check(binding,'lease');
 const send=session.sendOnce;
 await session.enable('DOM','Accessibility');
 const frame=(await send('Page.getFrameTree')).frameTree.frame;
 check(frame.id&&frame.loaderId&&!frame.parentId&&frame.url===step&&!frame.urlFragment,'frame');
 let id=target.backendDOMNodeId;
 const ax=(await send('Accessibility.getPartialAXTree',{backendNodeId:id,fetchRelatives:false})).nodes;
 check(ax?.length===1 && ax[0].backendDOMNodeId===id&&!ax[0].ignored&&ax[0].role?.value==='listbox'&&ax[0].name?.value==='Улица','ax');
 const {executionContextId}=await send('Page.createIsolatedWorld',{frameId:frame.id,worldName:'hermes-picker'});
 check(Number.isSafeInteger(executionContextId)&&executionContextId>0,'world');
 session.objectGroup??=`hermes-select-${crypto.randomUUID()}`;
 let {object}=await send('DOM.resolveNode',{backendNodeId:id,executionContextId,objectGroup:session.objectGroup});check(object?.objectId,'resolve');
 const handles=[],nodes=[];let ids=null,owner=null,streetBound=false;
 async function invocation(fn,args,guard){
  if(!guard)return {functionDeclaration:fn.toString(),arguments:args};
  for(let k=0;k<3;k++){
   const backendNodeId=nodes[2*k+1];
   const ax=(await send('Accessibility.getPartialAXTree',{backendNodeId,fetchRelatives:false})).nodes?.filter(n=>n.backendDOMNodeId===backendNodeId);
   const rawName=ax?.[0]?.name?.value;
   const menuLabel=typeof rawName==='string'?rawName.replace(/\s+/g,' ').trim():'';
   check(ax?.length===1 && ax[0].backendDOMNodeId===backendNodeId && !ax[0].ignored &&
     ax[0].role?.value==='button' && menuLabel===prompts[k] &&
     !ax[0].properties?.some(p=>p.name==='disabled'&&p.value?.value),'menu-ax-'+k+'-'+(ax?.length!==1?'count':ax[0].ignored?'ignored':ax[0].role?.value!=='button'?'role':menuLabel!==prompts[k]?(menuLabel?'label':'empty-label'):'disabled'));
  }
  return {functionDeclaration:guardedDeclaration(fn),arguments:[...args,{value:prompts},...handles.slice(0,6)]};
 }
 async function call(op,i=0){
  check(permitted(),'permission');
  const ref=['node','owner','street'].includes(op);
  const args=[...[step,plan.labels,op,i,ids].map(value=>({value})),owner||{value:null},...(ref?[]:handles)];
  const invoke=await invocation(locationDOM,args,!plan.extra && (op==='initial'||(op==='open'&&i===0)));
  const r=await send('Runtime.callFunctionOn',{objectId:object.objectId,...invoke,returnByValue:!ref,silent:true});
  check(!r.exceptionDetails&&r.result,'transport');
  if(ref){check(r.result.objectId,`${op}-${i}-${['owner','document','identity','button','field','layout','root','detached','street-identity'].includes(r.result.value)?r.result.value:'ref'}`);return r.result.objectId}
  const v=r.result.value;
  if(v==='pending'&&op==='wait')return null;
  check(v&&typeof v==='object'&&v.ok!==false,`${op}-${i}-${typeof v==='string'?v:'invalid'}`);return v;
 }
 owner={objectId:await call('owner')};
 const ownerId=(await send('DOM.describeNode',owner)).node.backendNodeId;
 check(Number.isSafeInteger(ownerId)&&ownerId>0,'owner');
 async function bindControls(completed){
 const current=(await send('Page.getFrameTree')).frameTree.frame;
 check(permitted() && current.id===frame.id && current.loaderId===frame.loaderId && !current.parentId && current.url===step && !current.urlFragment,'document');
 // Only after a successful choice: reacquire by immutable IDs. Never replay a mutation.
 handles.length=0;nodes.length=0;
 // A single replacement is allowed only after settlement, before street input.
 if(completed===3 && approved && !streetBound){
   const candidate={objectId:await call('street',3)};
   const fresh=(await send('DOM.describeNode',candidate)).node.backendNodeId;
   check(Number.isSafeInteger(fresh)&&fresh>0,'street-node');
   streetBound=fresh!==id;
   object=candidate;id=fresh;
 }
 for(let j=0;j<8;j++){
   const objectId=await call('node',j);const n=(await send('DOM.describeNode',{objectId})).node.backendNodeId;
   check(Number.isSafeInteger(n)&&n>0&&!nodes.includes(n),'node');nodes.push(n);handles.push({objectId});
 }
 check(nodes[6]===id,'anchor');
 for(let k=0;k<4;k++){
  const backendNodeId=nodes[k*2];
  const a=(await send('Accessibility.getPartialAXTree',{backendNodeId,fetchRelatives:false})).nodes?.filter(n=>n.backendDOMNodeId===backendNodeId);
  check(a?.length===1 && !a[0].ignored && a[0].role?.value===(k===3?'listbox':'combobox') && a[0].name?.value===['Општина','Катастарска општина','Насеље','Улица'][k],'ax-'+k);
 }
 const state=await call(completed?'rebind':'initial',completed);
 check(state.meta.every(name=>!name||!yoloProtectedTarget({name})),'metadata');
 return state;
 }
 const init=await bindControls(0);ids=init.ids;
 check(init.meta.every(name=>!name||!yoloProtectedTarget({name})),'metadata');
 async function property(op,index=0){
  check(permitted(),'permission');
  const current=(await send('Page.getFrameTree')).frameTree.frame;
  check(current.id===frame.id && current.loaderId===frame.loaderId && !current.parentId && current.url===step && !current.urlFragment && permitted(),'property-document');
  const args=[...[step,plan.extra,op,index,baseline].map(value=>({value})),...pins];
  const invoke=await invocation(propertyDOM,args,op==='initial'||(op==='fill'&&index===0));
  const r=await send('Runtime.callFunctionOn',{objectId:owner.objectId,...invoke,returnByValue:op!=='node',silent:true});
  const val=r.result?.value;
  check(!r.exceptionDetails && (op==='node'?r.result?.objectId:val && typeof val==='object'),`property-${op}-${typeof val==='string'?val:'invalid'}`);
  if(op!=='node')return val;
  const handle={objectId:r.result.objectId};const n=(await send('DOM.describeNode',handle)).node.backendNodeId;
  check(Number.isSafeInteger(n)&&n>0,'property-id');
  if(index>=4){const ax=(await send('Accessibility.getPartialAXTree',{backendNodeId:n,fetchRelatives:false})).nodes.filter(x=>x.backendDOMNodeId===n);
   check(ax.length===1&&!ax[0].ignored&&ax[0].role.value===(index===4?'combobox':'listbox')&&ax[0].name.value===(index===4?'Врста непокретности':'Подврста непокретности'),'property-ax');}
  pins.push(handle);return n;
 }
 const pins=[],fieldIds=[];let baseline=null,pre=null;
 if(plan.extra){
  for(let k=0;k<6;k++)fieldIds.push(await property('node',k));
  pre=await property('initial');baseline=pre.values;
  check(pre.meta.every(x=>!x||!yoloProtectedTarget({name:x})),'property-policy');
 }
 const evidence=JSON.stringify([binding,plan,pre,fieldIds,frame.id,frame.loaderId,ownerId,nodes,ids,init.initial,init.meta,plan.labels]);
 if(!approved)return evidence;
 check(approved===evidence,'drift');
 if(plan.extra){
   for(let k=0;k<4;k++)await property('fill',k);
   await property('open');
   // Observe only. Do not click twice, steal focus, or repeat an input event.
   let focusState='pending',stableReads=0,positioned=false;
   for(let attempt=0;attempt<20;attempt++){
     await pause(attempt?90:160);
     focusState=(await property('ready')).state;
     if(focusState==='outside' && !positioned){positioned=true;await property('position');}
     stableReads=focusState==='ready'?stableReads+1:0;
     if(stableReads===2)break;
   }
   check(stableReads===2,'property-wait-'+focusState);
   await property('search');await pause(70);await property('choose');await pause(220);
   pins.pop();let ready=false;
   for(let j=0;j<30;j++){if((await property('catalog')).ready){ready=true;break;}await pause(100);}
   check(ready,'sub-catalog');const subId=await property('node',5);
   check((await property('catalog')).ready,'sub-changed');
   const {live}=await inspect(subId),choices=plan.extra.subs,ident=selectIdentity(live,choices);
   check(ident&&live.picker?.closed&&live.picker.url===step&&live.name==='Подврста непокретности'&&live.backendDOMNodeId===subId,'sub-picker');
   await runPicker({...ident,picker:live.picker,pickerPermitted:permitted,pickerPlan:pickerIdentity(live,choices)},choices,async(q,x)=>{await property('guard');return inspect(subId,q,x)});
   await property('close');await pause(160);await property('verify');
   await bindControls(0);
 }

 for(let i=0;i<4;i++){
   // Only read checks can be repeated while dependent lists are loading.
   // Require two complete matching observations before any further input.
   let ready=false, stable=false, refresh=i>0, changes=0;
   for(let n=0;n<30;n++){
     try {
       if(refresh){await bindControls(i);refresh=false;}
       const seen=await call('wait',i);
       if(seen && (i===0 || stable)){ready=true;break;}
       stable=Boolean(seen);
     } catch(err){
       const detached=i===3 && !streetBound && /^(wait-3|rebind-3|node-[0-7])-detached$/.test(err.message);
       if(!i || (!detached && ![`wait-${i}-replaced`,`rebind-${i}-replaced`].includes(err.message)) || ++changes>3)throw err;
       stable=false;refresh=true;
     }
     await pause(100);
   }
   check(ready,'catalog-'+i);
   if(i===3)break;
   if(plan.extra)await property('verify');
   await call('open',i);await pause(160);await call('search',i);await pause(70);await call('choose',i);await pause(220);
 }
 if(plan.extra){
   await property('verify');
   if((await call('streetPosition',3)).moved)await pause(180);
   await property('verify');
   check(await call('wait',3),'street-position');
 }
 const streets=plan.labels.slice(3),{live}=await inspect(id);
 const identity=selectIdentity(live,streets);
 check(identity&&live.picker?.closed&&live.picker.url===step&&live.name==='Улица'&&live.backendDOMNodeId===id,'streets');
 const pickerPlan=pickerIdentity(live,streets);
 await runPicker({...identity,picker:live.picker,pickerPermitted:permitted,pickerPlan},streets,async(q,x)=>{await call('parents',3);if(plan.extra)await property('verify');return inspect(id,q,x)});
 await call('finish',3);if(plan.extra)await property('verify');return {status:'selected'};
}