import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {rgzControl} from '../extension/lib/rgz-semantic.mjs';
import {applyYoloMode,classifyBrowserControlAction} from '../extension/lib/browser-control-safety.mjs';
const url='https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1';
const names=['Изаберите општину...','Изаберите катастарску општину...','Изаберите насеље...'];
function decision(name,extra={}){
 const target={role:'button',name,backendDOMNodeId:42},action='browser_click';
 const p=classifyBrowserControlAction({target,action,arguments:{ref:'@e1'},currentUrl:url});
 return applyYoloMode(p,{target,action,currentUrl:url,live:{target},enabled:true,rgzMenuReady:true,...extra}).reason;
}
for(const name of names) test('verified menu '+name,()=>{
 assert.notEqual(decision(name,{backgroundTask:true}),'yolo-mode');
 for(const extra of [{enabled:false},{rgzMenuReady:false},{currentUrl:url+'?x'},{currentUrl:url.slice(0,-1)+'2'},{currentUrl:url.replace('rgz.gov.rs','example.com')},{live:null}]) assert.notEqual(decision(name,extra),'yolo-mode');
});
for(const name of ['Плати','Потврди','Наручи','Изаберите улицу...','Изаберите општину... Плати'])test('not menu '+name,()=>assert.notEqual(decision(name),'yolo-mode'));
for(const mode of ['ok','prompt','blank2','settle2','koRole','innerRole','innerHandler','actual2','third','mixed','real','later','submit','changed','open','disabled','cover','duplicate','handler','multi','target','search','id','selected','step2'])test('DOM '+mode,()=>{
 const name=names[mode==='settle2'?2:mode==='koRole'?1:0],u=mode==='step2'?url.slice(0,-1)+'2':url;
 const w=new JSDOM(`<div class="bootstrap-select"><select id="MainContent_ddlOpstina" name="ctl00$MainContent$ddlOpstina"><option value="">${name}</option><option>НОВИ САД</option></select><button type="button" class="dropdown-toggle" data-toggle="dropdown" data-id="MainContent_ddlOpstina"><span>${name}</span></button><div class="dropdown-menu"><div class="bs-searchbox"><input type="text"></div><ul class="inner" role="listbox"></ul></div></div>`,{url:u,runScripts:'outside-only'}).window;
 const d=w.document,b=d.querySelector('button'),s=d.querySelector('select'); let clicks=0;
 b.addEventListener('click',()=>clicks++);w.Element.prototype.checkVisibility=()=>true;b.getBoundingClientRect=()=>({left:10,top:10,width:100,height:30});d.elementFromPoint=()=>mode==='cover'?s:b.firstChild;
 if(['blank2','settle2','actual2','third','mixed'].includes(mode)){
   if(mode==='third')s.add(new w.Option('',''));
   const o=s.options[1];o.value='';o.text=mode==='actual2'?'НОВИ САД':mode==='settle2'||mode==='mixed'?name:'';s.selectedIndex=mode==='third'?2:1;
 }
 if(['koRole','innerRole','innerHandler'].includes(mode))b.setAttribute('role','button');
 if(mode==='innerRole')b.firstChild.setAttribute('role','link');
 if(mode==='innerHandler')b.firstChild.setAttribute('onclick','x()');
 if(mode==='prompt')s.options[0].removeAttribute('value');if(mode==='real')s.options[0].textContent='НОВИ САД';if(mode==='later'){s.options[1].textContent=name;s.selectedIndex=1;}
 if(mode==='submit')b.type='submit';if(mode==='changed')b.textContent='Плати';if(mode==='open')b.parentNode.classList.add('open');if(mode==='disabled')b.disabled=true;if(mode==='duplicate')b.after(b.cloneNode(true));if(mode==='handler')b.setAttribute('onclick','x()');if(mode==='multi')s.multiple=true;if(mode==='target')b.dataset.target='#pay';if(mode==='search')d.querySelector('input').remove();if(mode==='id')b.dataset.id='other';if(mode==='selected')s.selectedIndex=1;
 const call=w.eval('('+rgzControl.toString()+')').bind(b,u,name);
 if(mode==='later')assert.equal(call(false),'menu-index-1-prompt-prompt');
 if(mode==='selected')assert.equal(call(false),'menu-index-1-other-other');
 assert.equal(call(false)==='ready',['ok','prompt','blank2','settle2','koRole'].includes(mode));assert.equal(clicks,0);assert.notEqual(call(true),'clicked');assert.equal(clicks,0);w.close();
});

import * as exec from '../extension/lib/browser-control-executor.mjs';
import {createBrowserControlApprovalStore} from '../extension/lib/browser-control-safety.mjs';
import {createBrowserControlRefStore} from '../extension/lib/browser-control-refs.mjs';
const navigation=[['Следећи корак',url],['Претходни корак',url.slice(0,-1)+'2']];
for(const mode of ['foreground','cancel','lost-background','changed-step','approve']) test('RGZ group '+mode,async()=>{
 const scope={controllerId:'owner',leaseOwnerId:'owner',leaseId:'lease',tabId:7,frameId:0,documentGeneration:3};
 const refs=createBrowserControlRefStore(),approvals=createBrowserControlApprovalStore();
 const target={role:'listbox',name:'Улица',backendDOMNodeId:42};
 refs.replace({...scope,nodes:[target]});
 const actions=[];let currentUrl=url;
 const adapter={contract:{enabled:true,actions:['browser_select']},inspect:async()=>({currentUrl}),inspectLocation:async()=> 'evidence',
  execute:async(action,args,ctx)=>{actions.push([action,!!ctx.expectedSelect?.location,!!ctx.exactTarget]);return {completed:true}}};
 const executor=exec.createBrowserControlExecutor({refs,approvals,adapter,readYoloMode:async()=>true});
 const context={scope,leasedTabIds:[7],backgroundTask:mode!=='foreground',controlHalted:()=>false,currentDocumentGeneration:()=>3};
 const values=['RGZ16:НОВИ САД','KO:НОВИ САД II','N:НОВИ САД','АВАЛСКА','АВИЈАТИЧАРСКА'];
 const running=executor.execute({command_id:'group',action:'browser_select',arguments:{ref:'@e1',values},tab_id:7,frame_id:0,document_generation:3},context);
 await new Promise(resolve=>setImmediate(resolve));
 const pending=approvals.pending();assert.deepEqual(actions,[]);
 if(mode==='lost-background') context.backgroundTask=false;
 if(mode==='changed-step') currentUrl=url.slice(0,-1)+'2';
 if(mode==='cancel') approvals.clear();else if(pending.length) approvals.grant(pending[0]);
 const result=await running;
 assert.equal(pending.length,mode==='foreground'?0:1,JSON.stringify(result));
 assert.deepEqual(actions,mode==='approve'?[['browser_select',true,false]]:[]);
});
for(const [name,currentUrl] of [...navigation,...names.map(n=>[n,url])]) test('approval scope '+name,async()=>{
 for(const backgroundTask of [false,true]) {
  const scope={controllerId:'owner',leaseOwnerId:'owner',leaseId:'lease',tabId:7,frameId:0,documentGeneration:3};
  const refs=createBrowserControlRefStore(),approvals=createBrowserControlApprovalStore();
  const target={role:'button',name,backendDOMNodeId:42};
  refs.replace({...scope,nodes:[target]});
  const actions=[];
  const adapter={contract:{enabled:true,actions:['browser_click']},inspect:async()=>({currentUrl}),describeTarget:async()=>target,
   rgzSemanticProbe:async()=> 'ready',execute:async action=>{actions.push(action);return {completed:true}}};
  const executor=exec.createBrowserControlExecutor({refs,approvals,adapter,readYoloMode:async()=>true});
  const running=executor.execute({command_id:'click',action:'browser_click',arguments:{ref:'@e1'},tab_id:7,frame_id:0,document_generation:3},{scope,backgroundTask});
  await new Promise(resolve=>setImmediate(resolve));
  const pending=approvals.pending();
  approvals.clear();
  await running;
  assert.equal(pending.length,1);
  assert.deepEqual(actions,[]);
 }
});
for(const [name,currentUrl] of navigation) test('submit is diagnostic only '+name,()=>{
 const w=new JSDOM(`<form><input type="submit" value="${name}"></form>`,{url:currentUrl,runScripts:'outside-only'}).window;
 const button=w.document.querySelector('input');let clicks=0;
 button.onclick=e=>{e.preventDefault();clicks++};button.checkVisibility=()=>true;
 button.getBoundingClientRect=()=>({left:10,top:10,width:100,height:30});w.document.elementFromPoint=()=>button;
 const call=w.eval('('+rgzControl.toString()+')').bind(button,currentUrl,name);
 assert.equal(call(false),'ready');assert.notEqual(call(true),'clicked');assert.equal(clicks,0);w.close();
});
for(const status of ['ready','menu-id','covered','outside','mode-off','page-changed']) test('no input diagnostic '+status,async()=>{
 const target={role:'button',name:names[0],ref:'@e36',backendDOMNodeId:42};let calls=0;
 const result=await exec.rgzPreflight({url,inspected:status==='page-changed'?'x':url,refs:[target],readMode:async()=>status!=='mode-off',describe:async()=>target,probe:async()=>{calls++;return status},menuName:names[0]});
 assert.equal(result,status);assert.equal(calls,Number(!['page-changed','mode-off'].includes(status)));
});
test('diagnostic reports all three menus without changes',async()=>{
 const refs=names.map((name,i)=>({name,role:'button',ref:'@e'+i,backendDOMNodeId:i+1}));
 const out=await exec.rgzMenuDiagnostics({refs,url,inspected:url,readMode:async()=>true,describe:async t=>t,probe:async()=> 'ready'});
 assert.deepEqual(out,names.map(n=>'RGZ MAIN 24 MENU '+n+': ready'));
});