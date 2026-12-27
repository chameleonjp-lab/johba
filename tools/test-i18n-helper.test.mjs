import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as helper from './test-i18n-helper.mjs';

const wrap=core=>'// ==== I18N-CORE-BEGIN ===='+core+'// ==== I18N-CORE-END ====';
const languages=Array.from({length:15},(_,i)=>'lang-'+i);
function mocked(run){
 const calls=[];
 const realRun=vm.runInNewContext;
 const realMatch=String.prototype.match;
 let matches=0;
 vm.runInNewContext=(core,ctx)=>{
  calls.push({core,ctx});
  if(ctx.navigator.languages[0]==='throw')throw new Error('anonymous VM failure');
  ctx.window.JohbaI18n={languages:[...languages],language:ctx.localStorage.getItem(),value:core};
 };
 String.prototype.match=function(pattern){
  if(pattern instanceof RegExp && pattern.source.includes('I18N-CORE-BEGIN'))matches++;
  return realMatch.call(this,pattern);
 };
 try{return run(calls,()=>matches);}
 finally{String.prototype.match=realMatch;vm.runInNewContext=realRun;}
}
test('legacy loader still extracts per invocation',()=>{
 mocked((calls,count)=>{
  const html=wrap('anonymous');
  const initial=helper.loadI18n(html);
  for(const l of initial.languages)assert.equal(helper.loadI18n(html,l).language,l);
  assert.equal(calls.length,16);assert.equal(count(),16);
 });
});
test('bound loader captures once and keeps 16 independent VM inputs',()=>{
 mocked((calls,count)=>{
  const load=helper.bindI18n(wrap('anonymous'));
  assert.equal(count(),0);
  const initial=load();
  const results=initial.languages.map(lang=>load(lang));
  assert.equal(count(),1);assert.equal(calls.length,16);
  assert.equal(new Set(calls.map(x=>x.ctx.window)).size,16);
  assert.equal(new Set(calls.map(x=>x.ctx.localStorage)).size,16);
  assert.equal(new Set(calls.map(x=>x.ctx.navigator)).size,16);
  assert.equal(new Set(results).size,15);
  assert.deepEqual(results.map(x=>x.language),languages);
  assert.ok(calls.every(x=>x.core==='anonymous'));
  assert.equal(initial.language,'ja');
 });
});
test('empty and first of multiple markers preserve exact capture',()=>{
 mocked((calls,count)=>{
  const load=helper.bindI18n(wrap('')+'\n'+wrap('later'));
  assert.equal(load().value,'');assert.equal(load('other').value,'');
  assert.equal(count(),1);assert.equal(calls.length,2);
 });
});
test('missing marker is lazy and fails independently on retry',()=>{
 mocked((calls,count)=>{
  const load=helper.bindI18n('no marker');
  assert.equal(count(),0);
  assert.throws(()=>load(),TypeError);assert.throws(()=>load('other'),TypeError);
  assert.equal(count(),2);assert.equal(calls.length,0);
 });
});
test('runner error does not share result or context; independent binders',()=>{
 mocked((calls,count)=>{
  const x=helper.bindI18n(wrap('one'));
  const y=helper.bindI18n(wrap('two'));
  assert.throws(()=>x('throw'),/anonymous VM failure/);
  assert.equal(x().value,'one');assert.equal(y().value,'two');
  assert.equal(count(),2);assert.equal(new Set(calls.map(x=>x.ctx.window)).size,3);
 });
});
test('binder is only for a primitive immutable string',()=>{
 assert.throws(()=>helper.bindI18n({match(){return [null,'changing'];}}),/immutable HTML string/);
});
test('legacy loader retains object match invocation behavior',()=>{
 mocked((calls,count)=>{
  let invoked=0;
  const custom={match(){invoked++;return [null,'custom'];}};
  assert.equal(helper.loadI18n(custom,'legacy').value,'custom');
  assert.equal(invoked,1);assert.equal(calls.length,1);assert.equal(count(),0);
 });
});
test('scoped match counting delegates unrelated match arguments unchanged',()=>{
 mocked((calls,count)=>{
  assert.equal('abc'.match('b')[0],'b');
  assert.equal('abc'.match()[0],'');
  assert.deepEqual('abc'.match({[Symbol.match](){return ['delegated'];}}),['delegated']);
  assert.equal(count(),0);assert.equal(calls.length,0);
 });
});
