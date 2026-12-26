import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import * as ui from '../extension/lib/browser-control-ui.mjs';
import {locationPlan} from '../extension/lib/rgz-location.mjs';
import {readFileSync} from 'node:fs';
const labels=['RGZ16:НОВИ САД','KO:НОВИ САД II','N:НОВИ САД','АВАЛСКА','АВИЈАТИЧАРСКА'];
const {reason}=locationPlan(labels,'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1');
for(const [file,id] of [['sidepanel','browserControlApproveButton'],['background-approval','backgroundApprovalApprove']])test(file+' names every filter before approval',()=>{
 const w=new JSDOM(readFileSync('extension/'+file+'.html','utf8')).window;
 const btn=w.document.getElementById(id);const p={approvalId:'one',action:'browser_select',binding:'ref:@e43 rgz-location:abcdef',reason,detail:reason,tabId:12};
 assert.equal(ui.renderRgzPlan(btn,p),true);
 const card=w.document.querySelector('.rgz-plan-preview');assert.ok(card);assert.ok(card.compareDocumentPosition(btn)&4);
 for(const x of ['Opština: НОВИ САД','KO: НОВИ САД II','Naselje: НОВИ САД','Ulice: АВАЛСКА, АВИЈАТИЧАРСКА','Bez slanja'])assert.ok(card.textContent.includes(x));
 card.getClientRects=()=>[{}];card.checkVisibility=()=>true;
 assert.equal(ui.renderRgzPlan(btn,p,true),true);
 assert.equal(ui.renderRgzPlan(btn,{...p,approvalId:'two'},true),false);
 card.checkVisibility=()=>false;assert.equal(ui.renderRgzPlan(btn,p,true),false);
 card.checkVisibility=()=>true;card.textContent='short';assert.equal(ui.renderRgzPlan(btn,p,true),false);
 assert.equal(ui.renderRgzPlan(btn,{...p,reason:'Approve once'}),false);
 assert.ok(!w.document.querySelector('.rgz-plan-preview'));
 assert.equal(ui.renderRgzPlan(btn,{...p,detail:undefined}),false);
 assert.equal(ui.renderRgzPlan(btn,{...p,binding:'other',reason:'ordinary',detail:''}),true);
 assert.ok(!w.document.querySelector('.rgz-plan-preview'));w.close();
});
const fullValues=["RGZ21:НОВИ САД", "KO:НОВИ САД II", "N:НОВИ САД", "АВАЛСКА", "АВИЈАТИЧАРСКА", "D:01.01.2026-31.10.2026", "M:100-500", "T:индустријски објекти и складишта", "P:магацини и складишта - индустријски", "P:остали индустријски објекти"];
const full=values=>locationPlan(values,'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1');
test('RGZ21 rejects fewer than two subtypes before approval',()=>{
 for(const n of [0,1])assert.throws(()=>full(fullValues.slice(0,8+n)),/fields/);
});
test('full plan rejects invalid dates, ranges, duplicates and misleading fields',()=>{
 for(const [i,x] of [[5,'D:31.02.2026-31.10.2026'],[5,'D:01.11.2026-31.10.2026'],[6,'M:500-100'],[6,'M:0-NaN'],[7,'T:Плати'],[8,fullValues[9]],[9,'P:прва|друга']])assert.throws(()=>full(fullValues.with(i,x)));
});
for(const [file,id] of [['sidepanel','browserControlApproveButton'],['background-approval','backgroundApprovalApprove']])test('full plan '+file,()=>{
 const plan=full(fullValues),w=new JSDOM(readFileSync('extension/'+file+'.html','utf8')).window;
 const btn=w.document.getElementById(id);const p={approvalId:'one',action:'browser_select',binding:'ref:@e43 rgz-location:abc',reason:plan.reason,detail:plan.detail,tabId:12};
 assert.ok(ui.renderRgzPlan(btn,p));const card=w.document.querySelector('.rgz-plan-preview');
 for(const val of fullValues)assert.ok(card.textContent.includes(val.split(':').at(-1)),val);
 card.getClientRects=()=>[{}];card.checkVisibility=()=>true;assert.ok(ui.renderRgzPlan(btn,p,true));
 assert.equal(ui.renderRgzPlan(btn,{...p,detail:p.detail.replace('100-500','200-900')},true),false);
 assert.equal(ui.renderRgzPlan(btn,{...p,detail:undefined},true),false);w.close();
});