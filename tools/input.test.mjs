import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
function setup(phase='running') {
 const listeners={};let sounds=0;
 const element=()=>({on:{},classList:{toggle(){},remove(){},add(){}},addEventListener(k,v){this.on[k]=v;}});
 const buttons={btnAccel:element(),btnHold:element(),btnWhip:element()};
 const ctx={window:{addEventListener:(k,v)=>listeners[k]=v},racePhase:phase,currentInput:{},showLaneToast(){},vibe(){},playWhip(){sounds++;},
   document:{getElementById:k=>buttons[k],addEventListener:(k,v)=>listeners[k]=v},renderer:{domElement:element()}};
 const code=html.slice(html.indexOf('  function setupInput()'),html.indexOf('  // ==== SECTION: AUDIO'));
 vm.runInNewContext(code+'\nthis.reset=clearRaceInput;',ctx);return {ctx,listeners,buttons,sounds:()=>sounds};
}
test('typing, IME, repeat, and non-running screens cannot trigger race input or whip sounds',()=>{
 for(const event of [{target:{tagName:'INPUT'}},{target:{tagName:'TEXTAREA'}},{target:{tagName:'SELECT'}},{target:{isContentEditable:true}},{isComposing:true},{keyCode:229},{repeat:true}]){
  const x=setup();x.listeners.keydown({key:'W',...event});assert.equal(x.sounds(),0);assert.equal(x.ctx.currentInput.whip,undefined);
 }
 for(const phase of ['idle','gate','finished']){const x=setup(phase);x.listeners.keydown({key:'W'});assert.equal(x.sounds(),0);}
});
test('desktop race controls still operate and release held input even after focus changes',()=>{
 const x=setup();x.listeners.keydown({key:'W'});assert.equal(x.sounds(),1);x.listeners.keydown({key:'ArrowUp'});assert.equal(x.ctx.currentInput.accel,true);x.listeners.keyup({key:'ArrowUp',target:{tagName:'INPUT'}});assert.equal(x.ctx.currentInput.accel,false);
});

test('holds have independent owners and clear on interruption',()=>{
 const {ctx,listeners,buttons}=setup();
 const down=(identifier)=>buttons.btnAccel.on.touchstart({preventDefault(){},changedTouches:[{identifier}]});
 down(1);down(2);listeners.touchend({touches:[{identifier:2}]});
 assert.equal(ctx.currentInput.accel,true);
 listeners.keydown({key:'ArrowUp'});listeners.touchcancel({touches:[]});
 assert.equal(ctx.currentInput.accel,true);
 listeners.keyup({key:'ArrowUp'});assert.equal(ctx.currentInput.accel,false);
 for(const stop of [listeners.blur,listeners.pagehide,listeners.orientationchange,ctx.reset]){
   down(3);assert.equal(ctx.currentInput.accel,true);stop();assert.equal(ctx.currentInput.accel,false);
 }
 ctx.document.hidden=true;down(4);listeners.visibilitychange();assert.equal(ctx.currentInput.accel,false);
});
