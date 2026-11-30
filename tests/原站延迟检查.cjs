// v1.0.37：原站「快件查询」约 1 分钟才刷新一次状态（手动刷新也没用）。执行 live.js 原文的 markWritten / mergeParsed，检查：
// 刚改成功的单 3 分钟内读回旧状态时不被覆盖；刚“通过并揽件”、快件查询里还没出现的单不消失；过了 3 分钟、或原站给出别的状态时以原站为准。
const assert=require('node:assert/strict'),fs=require('node:fs');
const live=fs.readFileSync(__dirname+'/../live.js','utf8');
function grab(start,endMark){const i=live.indexOf(start);assert(i>=0,'找不到 '+start);const j=live.indexOf(endMark,i);assert(j>i);return live.slice(i,j);}
const code=grab('const STALE_HOLD_MS=','// v1.0.17：原站已确认提交后')+grab('// v1.0.37：记下改之前的状态和时间','\n// 待办读到的是第 1 页');
const T={now:1e9};
const make=()=>new Function('Date','SourceMapping','rememberOrderTimes','fillQueryTimes',
 'let records={query:[],flow:[]};'+code+';return {records,mergeParsed,markWritten,freshWrite};')({now:()=>T.now},{fingerprint:()=>''},()=>0,()=>0);
const q=(id,status,extra={})=>({id,status,sourceKind:'query',...extra});

// 1) 刚改成功：读回改之前的状态 → 保留工作台结果，并计入 held
{
 const L=make();L.records.query=[q('JGKD1','订单申请'),q('JGKD2','已揽件')];
 L.markWritten('JGKD1','已揽件');
 T.now+=40000;
 const m=L.mergeParsed([q('JGKD1','订单申请'),q('JGKD2','已揽件')],'query');
 assert.equal(L.records.query.find(o=>o.id==='JGKD1').status,'已揽件','原站还没更新时不能拿旧状态覆盖');
 assert.equal(m.held,1);assert.equal(m.changed,0);
 // 原站更新了：照常以原站为准
 const m2=L.mergeParsed([q('JGKD1','已揽件'),q('JGKD2','已揽件')],'query');
 assert.equal(m2.held,0);assert.equal(L.records.query.find(o=>o.id==='JGKD1').status,'已揽件');
 console.log('通过：刚改成功的单，原站快件查询还没更新时先按工作台的结果显示，不被旧状态覆盖。');
}
// 2) 原站给出的是别的状态（既不是改之前、也不是目标）：以原站为准
{
 const L=make();L.records.query=[q('JGKD1','订单申请')];L.markWritten('JGKD1','已揽件');T.now+=30000;
 const m=L.mergeParsed([q('JGKD1','已签收')],'query');
 assert.equal(L.records.query[0].status,'已签收');assert.equal(m.held,0);
 console.log('通过：原站显示的是其他状态时以原站为准，不硬留工作台的结果。');
}
// 3) 超过 3 分钟：以原站为准
{
 const L=make();L.records.query=[q('JGKD1','订单申请')];L.markWritten('JGKD1','已揽件');T.now+=181000;
 L.mergeParsed([q('JGKD1','订单申请')],'query');
 assert.equal(L.records.query[0].status,'订单申请','3 分钟后原站还是旧状态，就以原站为准（可能真的没改上）');
 console.log('通过：超过 3 分钟原站仍是旧状态时，以原站为准。');
}
// 4) 连续改两次：writeFrom 仍是最早的原站状态
{
 const L=make();L.records.query=[q('JGKD1','订单申请')];L.markWritten('JGKD1','已揽件');T.now+=10000;L.markWritten('JGKD1','发出/派送中');T.now+=10000;
 L.mergeParsed([q('JGKD1','订单申请')],'query');
 assert.equal(L.records.query[0].status,'发出/派送中');
 console.log('通过：短时间内连改两次，原站还停在最初状态时也不被覆盖。');
}
// 5) 通过并揽件补进来的单：快件查询里还没出现时先留着；3 分钟后不再留
{
 const L=make();L.records.query=[q('JGKD9','订单申请',{statusSource:'approve',injected:true,writtenAt:T.now}),q('JGKD2','已揽件')];
 T.now+=20000;
 const m=L.mergeParsed([q('JGKD2','已揽件')],'query');
 assert(L.records.query.some(o=>o.id==='JGKD9'),'刚通过的单不能因为快件查询还没出现就消失');assert.equal(m.removed,0);assert.equal(m.held,1);
 T.now+=200000;
 L.mergeParsed([q('JGKD2','已揽件')],'query');
 assert(!L.records.query.some(o=>o.id==='JGKD9'),'3 分钟后快件查询仍没有，就按原站移除');
 console.log('通过：刚通过的单在快件查询出现前先留 3 分钟，之后以原站为准。');
}
// 6) 提示文字与流程列表不受影响
{
 assert(/原站快件查询约 1 分钟才更新，先按工作台的结果显示/.test(live),'读取提示要说明有几单按工作台结果显示');
 const L=make();L.records.flow=[{id:'JGKD1',status:'订单申请',flow:'待办',sourceKind:'flow'}];
 L.mergeParsed([],'flow','待办');assert.equal(L.records.flow.length,0,'待办列表照常按原站刷新');
 console.log('通过：读取提示写明有几单按工作台结果显示；待办列表照常刷新。');
}
// 7) v1.0.38「核对原站」：只给工作台改过的行显示；用原站调整单（statusOf）读实时状态并更新这一行
(async()=>{
 assert(/\['write','approve'\]\.includes\(o\.statusSource\)\?`<button class="verify-source" data-verify=/.test(live),'只有工作台改过 / 刚通过的行才有「核对原站」');
 assert(/if\(b\.dataset\.verify\)\{verifyFromForm\(b\.dataset\.verify\);return;\}/.test(live));
 const src=grab('async function verifyFromForm(','\n// v1.0.31：导出取送件清单');
 const mk=(answer)=>{const log=[];const ctx={records:{query:[{id:'JGKD1',status:'已揽件',statusSource:'write',writeFrom:'订单申请',writtenAt:1}]}};
  const run=new Function('ctx','request','toast','render','requireComponent','withPortalFront','formatTime',
   'let busy=false,standardBusy=false,statusBusy=false;const records=ctx.records;'+src+';return verifyFromForm;')(ctx,async m=>{log.push(m.type+':'+m.id);if(answer instanceof Error)throw answer;return {status:answer};},t=>log.push('toast:'+t),()=>{},async()=>{},async f=>{log.push('front');return f();},()=>'2026-11-23 17:00:00');
  return {run,ctx,log};};
 const A=mk('已揽件');await A.run('JGKD1');
 assert(A.log.includes('front')&&A.log.includes('statusOf:JGKD1'),'要在原站前台用调整单读状态：'+A.log);
 assert.equal(A.ctx.records.query[0].statusSource,'form');assert(A.log.some(x=>/和工作台一致/.test(x)));
 const B=mk('订单申请');await B.run('JGKD1');
 assert.equal(B.ctx.records.query[0].status,'订单申请','以原站调整单为准');assert(B.log.some(x=>/工作台记的是「已揽件」/.test(x)));
 const C=mk(Error('原站调整单没打开'));await C.run('JGKD1');
 assert.equal(C.ctx.records.query[0].status,'已揽件','读失败时不动这一行');assert(C.log.some(x=>/核对原站失败/.test(x)));
 console.log('通过：「核对原站」只出现在工作台改过的行；用原站调整单读实时状态并按原站更新，读失败时不动。');
})().catch(e=>{console.error(e);process.exitCode=1;});

// 8) v1.0.39：用真实字段映射（不打桩指纹）重跑
{
 const M=require(__dirname+'/../mapping.js');
 const L=()=>new Function('Date','SourceMapping','rememberOrderTimes','fillQueryTimes','let records={query:[],flow:[]};'+code+';return {records,mergeParsed,markWritten};')({now:()=>T.now},M,()=>0,()=>0);
 const row=x=>({id:'JGKD1',sender:'a',building:'x',status:'订单申请',...x});
 const A=L();A.records.query=[row({statusSource:'approve',injected:true,writtenAt:T.now})];A.markWritten('JGKD1','已揽件');
 A.mergeParsed([],'query');assert.equal(A.records.query.length,1,'改成已揽件后、快件查询还没出现时不能消失');
 A.mergeParsed([row({building:'x楼'})],'query');assert.equal(A.records.query.length,1,'字段略有出入也不能出现两行');assert.equal(A.records.query[0].status,'已揽件','旧状态不能覆盖');
 const C=L();C.records.query=[row({status:'已揽件',statusSource:'form',writeFrom:'订单申请',writtenAt:T.now})];
 C.mergeParsed([row()],'query');assert.equal(C.records.query[0].status,'已揽件','核对一致后不能又被旧状态覆盖');
 console.log('通过：真实字段映射下，刚揽件的单不消失、不重复、不被旧状态覆盖；核对过的也不被覆盖。');
}
