import vm from 'node:vm';
function extractCore(html) {
 return html.match(/\/\/ ==== I18N-CORE-BEGIN ====([\s\S]*?)\/\/ ==== I18N-CORE-END ====/)[1];
}
function runI18n(core,language) {
 const window={};
 vm.runInNewContext(core,{window,localStorage:{getItem:()=>language,setItem(){}},navigator:{languages:[language]}});
 return window.JohbaI18n;
}
export function loadI18n(html,language='ja') {
 return runI18n(extractCore(html),language);
}
// One immutable HTML string per caller; each run still gets its own VM context.
export function bindI18n(html) {
 if(typeof html!=='string') throw new TypeError('bindI18n requires an immutable HTML string');
 let core;
 return (language='ja')=>{
  if(core===undefined) core=extractCore(html);
  return runI18n(core,language);
 };
}
