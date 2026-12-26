// Serialized into a fresh isolated world. No coordinates are sent as input.
export function rgzControl(url, name, press) {
  const step = /^https:\/\/registarcena\.rgz\.gov\.rs\/RCN\/IzdavanjePodatakaProfKorak([12])(?:\/\d+\/\d+)?$/.exec(url)?.[1];
  if (!step || window.top !== window || document.URL !== url || !this.isConnected || this.getRootNode() !== document) return 'document';
  const dropdown = ['Изаберите општину...','Изаберите катастарску општину...','Изаберите насеље...'].includes(name);
  const filter = name === 'Изабери све';
  if (step === '2' ? name !== 'Претходни корак' : !dropdown && !filter && name !== 'Следећи корак') return 'step';
  const label = el => (el.tagName === 'INPUT' ? el.value : el.textContent).trim().replace(/\s+/g,' ');
  if (!['INPUT','BUTTON'].includes(this.tagName) || !['button','submit'].includes(this.type) || label(this) !== name) return 'control';
  if (this.matches(':disabled') || this.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],a,[contenteditable]') ||
      ['formaction','formtarget','formmethod','formnovalidate'].some(a => this.hasAttribute(a))) return 'blocked';
  if (this.type === 'submit' && (!this.form || this.form.target || !/^https:\/\/registarcena\.rgz\.gov\.rs\/RCN\/IzdavanjePodatakaProfKorak[12](?:\/\d+\/\d+)?$/.test(this.form.action))) return 'form';
  const visible = el => el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && getComputedStyle(el).pointerEvents !== 'none';
  if (!visible(this)) return 'hidden';
  const same = [...document.querySelectorAll('button,input[type=button],input[type=submit]')].filter(el => label(el) === name && visible(el));
  if (same.length !== 1 || same[0] !== this) return 'ambiguous';
  if (filter && (this.type !== 'button' || !this.matches('button.bs-select-all') || !this.closest('.bootstrap-select.open,.bootstrap-select.show'))) return 'filter';
  if (dropdown) {
    const root=this.parentElement,s=root?.querySelector(':scope > select');
    if (!root?.matches('.bootstrap-select:not(.open):not(.show)') || !s || s.multiple || s.matches(':disabled')) return 'menu-root';
    if (!this.matches('button[type="button"].dropdown-toggle[data-toggle="dropdown"]')) return 'menu-toggle';
    if (this.matches('[onclick],[data-target],[href],[popovertarget],[command],[aria-expanded="true"]')) return 'menu-attrs';
    if (root.querySelectorAll('select').length!==1 || root.querySelectorAll('button.dropdown-toggle').length!==1) return 'menu-unique';
    if (!/^MainContent_ddl[A-Za-z0-9_]+$/.test(s.id) || this.dataset.id!==s.id) return 'menu-id';
    if (s.name!=='ctl00$MainContent$'+s.id.slice('MainContent_'.length) || document.querySelectorAll('#'+s.id).length!==1) return 'menu-name';
    // The initial option may use the prompt itself as its value. Never treat a real label as empty.
    if (s.selectedIndex>0) {
      const opt=s.options[s.selectedIndex];
      const kind=opt.label===name && opt.text===name?'prompt':!opt.label && !opt.text?'empty':'other';
      const val=s.value===''?'empty':s.value===name?'prompt':['0','-1'].includes(s.value)?'sentinel':'other';
      const emptyPrompt=s.selectedIndex===1 && val==='empty' && (
        (name==='Изаберите општину...' && kind==='empty') ||
        (name==='Изаберите насеље...' && kind==='prompt'));
      if (!emptyPrompt) return `menu-index-${s.selectedIndex===1?'1':'later'}-${kind}-${val}`;
    }
    if (s.selectedIndex===0) {
      const first=s.options[0];
      if (first.label!==name || first.text!==name) return 'menu-prompt';
      if (!['','0','-1',name].includes(s.value)) return 'menu-value';
    }
    if (root.querySelectorAll(':scope > .dropdown-menu .bs-searchbox input[type="text"],:scope > .dropdown-menu .bs-searchbox input[type="search"]').length!==1) return 'menu-input';
    if (root.querySelectorAll(':scope > .dropdown-menu [role="listbox"]').length!==1) return 'menu-list';
  }
  const {left,top,width,height} = this.getBoundingClientRect();
  const x=left+width/2, y=top+height/2;
  if (!(width>0 && height>0 && x>=0 && x<innerWidth && y>=0 && y<innerHeight)) return 'outside';
  const face=document.elementFromPoint(x,y);
  if (dropdown) {
    // Stop at the verified button itself: Bootstrap puts role=button on it.
    if (!face || !this.contains(face) || this.matches('[role]:not([role=button])')) return 'covered';
    for (let el=face;el!==this;el=el.parentElement) {
      if (!el || !el.matches('span,div,i,b') || el.matches('[role],[tabindex],[onclick],[contenteditable],[data-toggle],[data-target]')) return 'menu-nested';
    }
  } else if (!face || (face !== this && !(this.tagName==='BUTTON' && this.contains(face) && !face.closest('a,input,select,textarea,[role],[tabindex]')))) return 'covered';
  return press === true ? 'policy' : 'ready';
}

import { rgzProbeTarget } from './browser-control-safety.mjs';
export async function rgzVerified(once,target,currentUrl,press,describe,objectGroup) {
  const backendNodeId=target.backendDOMNodeId;
  if (press !== false) return 'policy';
  const permitted = node => rgzProbeTarget(target,node,currentUrl);
  if (!Number.isSafeInteger(backendNodeId) || backendNodeId<=0 || target.frameId ||
      !permitted(target)) return 'policy';
  const frame=(await once('Page.getFrameTree'))?.frameTree?.frame;
  if (!frame?.id || frame.parentId || frame.url!==currentUrl) return 'frame';
  const {executionContextId}=await once('Page.createIsolatedWorld',{frameId:frame.id});
  if (!Number.isSafeInteger(executionContextId) || executionContextId<=0) return 'world';
  const {object}=await once('DOM.resolveNode',{backendNodeId,executionContextId,objectGroup});
  if (!object?.objectId) return 'node';
  const {nodes}=await once('Accessibility.getPartialAXTree',{backendNodeId,fetchRelatives:false});
  if (nodes?.length!==1 || Number(nodes[0].backendDOMNodeId)!==backendNodeId || !permitted(describe(nodes,backendNodeId))) return 'label';
  const result=await once('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:rgzControl.toString(),
    arguments:[currentUrl,target.name,false].map(value=>({value})),returnByValue:true});
  if (result?.exceptionDetails || typeof result?.result?.value!=='string') throw Error('RGZ: unconfirmed action. Check page before retry.');
  return result.result.value;
}
