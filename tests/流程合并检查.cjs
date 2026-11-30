// v1.0.33：流程合并进「快件查询及状态调整」。执行 live.js 里的原文函数（按名字截取），不做纯文本匹配的部分都实际跑一遍。
const assert=require('node:assert/strict'),fs=require('node:fs');
const D=__dirname+'/../';
const live=fs.readFileSync(D+'live.js','utf8'),html=fs.readFileSync(D+'index.html','utf8');
const FeiHong=require(D+'logic.js'),CampusPerspective=require(D+'perspective.js'),SourceMapping=require(D+'mapping.js');
// 按名字截取一个函数的完整原文（括号配对）
function fn(name){const i=live.indexOf(name);assert(i>=0,'找不到 '+name);let j=/function/.test(name)?live.indexOf('){',i)+1:live.indexOf('{',i),d=0;for(;j<live.length;j++){if(live[j]==='{')d++;else if(live[j]==='}'&&--d===0)break;}return live.slice(i,j+1);}

// —— 1) 待办标签：只列本窗口校区发出的待办；与其他分类互斥 ——
const env=`let currentView='orders',campus='良乡',activeColumns=new Set(['both']),selected=new Set(),flowTab='待办',sortColumn='',sortDescending=false,officeKeywords=[],mappings={};
const records={query:[],flow:[]};const orders=()=>records.query;const $=id=>({direction:{value:'all'},identity:{value:'all'},region:{value:'all'},search:{value:''},orderDay:{value:''}})[id];`;
const L=new Function('FeiHong','CampusPerspective','matches',env+fn('function todoRows(')+fn('function todoActive(')+fn('function filtered(')+fn('function selectionKinds(')+
 ';return {records,set:(k,v)=>{({activeColumns:()=>activeColumns=v,selected:()=>selected=v,campus:()=>campus=v})[k]()},filtered,todoRows,selectionKinds};')(FeiHong,CampusPerspective,FeiHong.matches);
const q=(id,from,to,status)=>({id,fromCampus:from,toCampus:to,status,sender:'甲',receiver:'乙',personId:'6120000001',building:'文萃楼A',destination:'主楼'});
L.records.query.push(q('Q1','良乡','中关村','已揽件'),q('Q2','中关村','良乡','发出/派送中'));
L.records.flow.push({...q('T1','良乡','中关村','订单申请'),flow:'待办'},{...q('T2','中关村','良乡','订单申请'),flow:'待办'},{...q('D1','良乡','中关村','订单申请'),flow:'已办'});
assert.deepEqual(L.todoRows().map(o=>o.id),['T1'],'待办只列本窗口校区发出的');
assert.deepEqual(L.filtered().map(o=>o.id).sort(),['Q1','Q2'],'普通分类不混入待办');
L.set('activeColumns',new Set(['todo']));
assert.deepEqual(L.filtered().map(o=>o.id),['T1'],'点「待办」只显示待办');
L.set('campus','中关村');assert.deepEqual(L.filtered().map(o=>o.id),['T2']);L.set('campus','良乡');
const click=fn("$('overview').onclick");
assert(/k==='todo'\?new Set\(\['todo'\]\):activeColumns\.has\('todo'\)\?new Set\(\[k\]\):CampusPerspective\.toggleColumns/.test(click),'待办与其他分类互斥');
console.log('通过：分类最前面的「待办」只列本窗口校区发出的待办，与其他分类互斥；普通分类不混入待办。');

// —— 2) 选择栏：只勾待办 / 只勾其他 / 混勾 ——
L.set('selected',new Set(['T1']));assert.deepEqual({...L.selectionKinds()},{todo:1,other:0,mixed:false});
L.set('selected',new Set(['Q1','Q2']));assert.deepEqual({...L.selectionKinds()},{todo:0,other:2,mixed:false});
L.set('selected',new Set(['T1','Q1']));assert.equal(L.selectionKinds().mixed,true);
const r=fn('function render(');
assert(/\$\('batchApprove'\)\.hidden=\$\('batchReject'\)\.hidden=\$\('batchApproveCollect'\)\.hidden=!selKinds\.todo/.test(r),'只勾待办才显示批量通过/退回/批量通过并改为已揽件');
assert(/for\(const id of \['batchApprove','batchReject','batchApproveCollect'\]\)\$\(id\)\.disabled=busy\|\|m/.test(r)&&/\$\('batchChange'\)\.disabled=!selected\.size\|\|busy\|\|selKinds\.mixed/.test(r),'混勾时写原站的按钮都变灰');
assert(/id="selectionMixed"[^>]*>待办和其他单子请分开操作</.test(html));
// v1.0.32 的跨标签勾选：render 只剪掉已不在数据里的单号，不按当前筛选剪
assert(/ids=new Set\(\[\.\.\.orders\(\),\.\.\.todoRows\(\)\]\.filter\(/.test(r),'勾选不能按当前筛选剪掉（否则切标签后勾选又没了）');
console.log('通过：只勾待办 → 批量通过/退回；只勾其他 → 批量改状态/导出取送件；混勾 → 全部变灰并提示分开操作；跨标签勾选不被剪掉。');

// —— 3) 待办行：通过 / 退回 / 打印申请单；单行通过走同一套核对 ——
assert(/data-approve="\$\{E\(o\.id\)\}">通过<\/button><button class="todo-collect" data-collect="\$\{E\(o\.id\)\}"[^>]*>通过并揽件<\/button><button class="todo-reject" data-reject="\$\{E\(o\.id\)\}">退回<\/button><button data-print="\$\{E\(o\.id\)\}" data-flow="待办">打印申请单<\/button>/.test(r),'待办行右边：通过、通过并揽件、退回、打印申请单');
assert(/if\(b\.dataset\.approve\)\{bulkApprove\('approve',\[b\.dataset\.approve\]\)/.test(live)&&/if\(b\.dataset\.reject\)\{bulkApprove\('reject',\[b\.dataset\.reject\]\)/.test(live));
const ba=fn('async function bulkApprove(');
assert(/\[\.\.\.selected\]\.filter\(id=>t\.has\(id\)\)/.test(ba),'批量通过只处理勾选里的待办');
assert(/got=await readTodo\(\{front:true\}\)/.test(ba),'处理完读全部待办核对');
console.log('通过：待办行有「通过 / 退回 / 打印申请单」，单行和批量走同一套原站操作与事后核对。');

// —— 4) 从已办补下单时分：已有时分跳过；找齐就停；最后把原站切回待办 ——
(async()=>{
 const timesEnv=`let records={query:[],flow:[]},bulkCancelled=false,orderTimes=null,campus='良乡',today='2026-11-30';const formatTime=()=>today+' 12:00:00',FeiHongDates={recentMonth:()=>({from:'2026-10-30'})};const ORDER_TIME_KEY='k';store=store||{};const localStorage={getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v}};`;
 const T=new Function('SourceMapping','request','store',timesEnv+fn('function flowTimeText(')+fn('function loadOrderTimes(')+fn('function rememberOrderTimes(')+fn('function timeFromFlow(')+fn('function fillQueryTimes(')+fn('function loadDoneMiss(')+fn('function saveDoneMiss(')+"const DONE_MISS_KEY='m';"+fn('async function fillTimesFromDone(')+';return {records,fillTimesFromDone};');
 const H=['流程事项名称','发起人','单号','寄件人工号','寄件人姓名','寄件人电话','下单时间','物流信息','寄件校区地址','收件人姓名','收件校区地址'];
 const row=(id,t)=>['寄件申请信息单','甲',id,'1','甲','138',t,'订单申请','良乡','乙','中关村'];
 const pages=[[row('JGKD700301','2026年11月20日 13时05分'),row('JGKD700309','2026年11月20日 12时00分')],[row('JGKD700302','2026年11月19日 08时07分')],[row('JGKD700303','2026年11月18日 09时00分')]];
 const calls=[];let p=0;
 const req=async m=>{calls.push(m.type+':'+(m.flowTab||''));if(m.type==='flowFirst'&&m.flowTab==='已办'){p=0;return {kind:'flow',flowTab:'已办',headers:H,rows:pages[0],next:true};}if(m.type==='flowNextPage'){p++;return {kind:'flow',flowTab:'已办',headers:H,rows:pages[p]||[],atEnd:p>=pages.length};}return {};};
 const A=T(SourceMapping,req);
 A.records.query.push({id:'JGKD700301',time:'2026-11-20',fromCampus:'良乡'},{id:'JGKD700302',time:'2026-11-19',fromCampus:'良乡'},{id:'Q0',time:'2026-11-20 10:00',timeSource:'grid',fromCampus:'良乡'},{id:'JGKD700380',time:'2026-11-01',fromCampus:'中关村'});
 const res=await A.fillTimesFromDone();
 assert.deepEqual({...res},{need:2,filled:2,pages:2},JSON.stringify(res));
 assert.equal(A.records.query[0].time,'2026-11-20 13:05');assert.equal(A.records.query[1].time,'2026-11-19 08:07');
 assert.deepEqual(calls,['flowFirst:已办','flowNextPage:已办','flowFirst:待办'],'找齐就停，最后切回待办：'+calls);
 // 都有时分时不碰原站
 calls.length=0;const B=T(SourceMapping,req);B.records.query.push({id:'Q0',time:'2026-11-20 10:00',timeSource:'grid'});
 assert.deepEqual({...(await B.fillTimesFromDone())},{need:0,filled:0,pages:0});assert.deepEqual(calls,[],'都有时分时不应去已办');
 // v1.0.43：超过一个月的单不去已办
 {calls.length=0;const O=T(SourceMapping,req,{});O.records.query.push({id:'JGKD700390',time:'2026-10-29',fromCampus:'良乡'});assert.equal((await O.fillTimesFromDone()).need,0);assert.deepEqual(calls,[],'全是一个月前的单时不应打开已办');
  O.records.query.push({id:'JGKD700391',time:'2026-10-30',fromCampus:'良乡'});assert.equal((await O.fillTimesFromDone()).need,1,'刚好一个月的还要找');}
 // 整页都早于缺时分的最早那天就停
 calls.length=0;const shared={};const C=T(SourceMapping,req,shared);C.records.query.push({id:'JGKD700399',time:'2026-11-21',fromCampus:'良乡'});
 const rc=await C.fillTimesFromDone();assert.equal(rc.pages,1,'整页都比要找的日子早时不再往后翻');
 // 翻过一次仍找不到的单号记下来，下次不再为它翻已办
 calls.length=0;const C2=T(SourceMapping,req,shared);C2.records.query.push({id:'JGKD700399',time:'2026-11-21',fromCampus:'良乡'});
 assert.deepEqual({...(await C2.fillTimesFromDone())},{need:0,filled:0,pages:0});assert.deepEqual(calls,[],'找过没找到的单不该再翻已办');
 // v1.0.39：翻页出错 / 当天的单都不能记成“找不到”
 {const bad=async m=>{if(m.type==='flowNextPage')throw Error('断了');return req(m);};const sh={};
  const X=T(SourceMapping,bad,sh);X.records.query.push({id:'JGKD700398',time:'2026-11-10',fromCampus:'良乡'});await X.fillTimesFromDone();
  const Y=T(SourceMapping,req,{});Y.records.query.push({id:'JGKD700397',time:'2026-11-30',fromCampus:'良乡'});await Y.fillTimesFromDone();
  assert.equal((await X.fillTimesFromDone()).need,1,'翻页出错不算找过');assert.equal((await Y.fillTimesFromDone()).need,1,'当天的单下次还要找');}
 console.log('通过：从已办补下单时分——只找本校区发出的单；已有时分或找过没找到的跳过、不碰原站；找齐或翻过最早那天就停；读完把原站切回待办。');

 // —— 5) 读取流程：近一个月 / 自定义时段读完快件查询后接着读待办、补时分；待办标签下“读取当前页”读全部待办 ——
 assert(/const extra=await afterQueryRead\(\)/.test(fn("$('readAll').onclick")),'近一个月 / 自定义时段读完后要读待办并补时分');
 const aq=fn('async function afterQueryRead(');assert(aq.indexOf('readTodo(')<aq.indexOf('fillTimesFromDone('),'先读待办、再补时分');
 assert(/if\(todoActive\(\)\)\{readTodoNow\(\);return;\}/.test(fn('async function read(')));
 assert(/scanFlows\(\{pages,tabs:\['待办'\]/.test(fn('async function readTodo(')),'待办读全部页，不读已办 / 抄送给我');
 // 页面：流程办理隐藏保留、默认停在快件查询
 assert(!/data-view="flow"|流程办理/.test(html)&&!/runSyncFlowStatus|readFlows\(/.test(live),'v1.0.44：「流程办理」页已删除');
 assert(live.includes("document.querySelector('#parcelTable thead').addEventListener('click'"),'表头点击排序不能丢（删流程页时曾误删）');
 // 页面里用到的每个固定 id 都必须存在（删页面时漏改会让整个工作台启动就报错）
 {const missing=[...new Set([...live.matchAll(/\$\('([A-Za-z][\w]*)'\)/g)].map(m=>m[1]))].filter(id=>!html.includes('id="'+id+'"'));assert.deepEqual(missing,[],'live.js 用到但 index.html 里没有的 id');}
 assert(/<button class="active" data-view="orders">/.test(html));
 console.log('通过：近一个月 / 自定义时段读完快件查询后自动读全部待办、再补时分；「流程办理」已删除，页面 id 齐全。');

 // —— 6) v1.0.36 通过并改为已揽件：只改确实离开待办的单；交给原来的改状态流程，目标预选「已揽件」并自动开始 ——
 {
  assert(/data-collect="\$\{E\(o\.id\)\}"[^>]*>通过并揽件<\/button>/.test(r),'待办行要有「通过并揽件」');
  assert(/id="batchApproveCollect"[^>]*>批量通过并改为已揽件</.test(html),'选择栏要有「批量通过并改为已揽件」');
  assert(/if\(b\.dataset\.collect\)\{bulkApprove\('approve',\[b\.dataset\.collect\],\{collect:true\}\)/.test(live));
  assert(/if\(collect\)\{await approveThenCollect\(before,r\.count>0\);return;\}/.test(fn('async function bulkApprove(')),'通过成功后才接着改状态');
  const src=fn('async function approveThenCollect(')+fn('async function refreshForCollect(')+fn('async function collectOnce(');
  // results：每一轮提交的结果 [{id:结果}…]；todo：读待办返回的集合（null = 刷新失败）
  const mk=(todo,results,error='联动不出')=>{const log=[],dlg={open:false,close(){this.open=false;}};let round=0;
   const radio={checked:false,dispatchEvent(){log.push('pick');}};
   const els={toast:{},changeDialog:dlg,targetStatus:{querySelector:q=>q==='input[value="已揽件"]'?radio:null}};
   const ctx={log,refresh:null,records:{query:[],flow:[{id:'JGKD2',flow:'待办'},{id:'JGKD3',flow:'待办'}]}};let now=[];
   const run=new Function('ctx','readTodo','toast','render','view','open_','submit_','$','flowTimeText','setTimeout',
    'let busy=false,currentView="orders",activeColumns=null,activeColumn="",lastTodoError="原因X",lastBatch=null;const withPortalFront=f=>f(),request=async m=>{ctx.log.push(m.type);if(ctx.refresh)throw ctx.refresh;};const records=ctx.records;const openChange=ids=>{open_(ids);};const submit=async()=>{const b=submit_();if(b)lastBatch=b;};'+src+';return approveThenCollect;')
    (ctx,async()=>{log.push('readTodo');return todo;},t=>log.push('toast:'+t),()=>{},()=>{},ids=>{now=ids;dlg.open=true;log.push('open:'+ids.join(','));},
     ()=>{const res=results[round++];log.push('submit');return res?{rows:now.map(id=>({id,error,result:res[id]||'已确认提交（x）'}))}:null;},id=>els[id],t=>String(t||''),f=>f());
   return {run,log,ctx};};
  const two=[{id:'JGKD2',flow:'待办',time:'t',sender:'甲'},{id:'JGKD3',flow:'待办',time:'t',sender:'乙'}];
  const opens=L=>L.log.filter(x=>/^open:/.test(x));
  // 原站确认了通过：不管待办能不能刷新，直接接着改
  const A=mk(null,[{}]);await A.run(two,true);
  assert.deepEqual(A.log.filter(x=>!/^toast/.test(x)),['refreshPortal','open:JGKD2,JGKD3','pick','submit'],'通过后刷新一次原站再改，不读待办：'+A.log);
  assert(A.ctx.records.query.every(o=>o.status==='订单申请'&&o.injected&&!('flow' in o)));assert.equal(A.ctx.records.flow.length,0);
  assert(!A.log.some(x=>/没有改成/.test(x)));
  // 只有「准备失败，未提交」重试一轮
  const B=mk(null,[{JGKD2:'准备失败，未提交',JGKD3:'提交结果不明，禁止自动重试'},{}]);await B.run(two,true);
  assert.deepEqual(opens(B),['open:JGKD2,JGKD3','open:JGKD2'],'结果不明的单绝不能重试：'+B.log);
  assert(B.log.some(x=>/没有改成/.test(x)&&/JGKD3/.test(x)),'第一轮结果不明的单，重试后也要报出来：'+B.log);
  // 用户取消：不重试
  const C=mk(null,[{JGKD2:'准备失败，未提交',JGKD3:'已取消，未提交'}]);await C.run(two,true);assert.equal(opens(C).length,1);
  // 没跑起来（开始前检查失败）：不重试、要提示
  const E=mk(null,[null]);await E.run(two.slice(0,1),true);assert.equal(opens(E).length,1);assert(E.log.some(x=>/没有改成/.test(x)));
  assert.deepEqual(B.ctx.records.flow.map(o=>o.id),['JGKD3'],'没改成的留在待办，改成的移走');
  assert.deepEqual(B.ctx.records.query.map(o=>o.id),['JGKD2'],'没改成的不留临时记录');
  // 「通过」报错：绝不接着改；没看到确认弹窗但没报错：照样接着改
  const ap=async(req,inUse=false)=>{let n=0;const run=new Function('request','hit','inUse','let busy=false,currentView="orders",bulkCancelled=true;const portalInUse=()=>inUse,selected=new Set(),records={flow:[]},todoRows=()=>[{id:"JGKD2"}],confirm=()=>true,selectionKinds=()=>({mixed:false}),render=()=>{},toast=()=>{},withPortalFront=f=>f(),approveThenCollect=async()=>hit();'+fn('async function bulkApprove(')+';return bulkApprove;')(req,()=>n++,inUse);await run('approve',['JGKD2'],{collect:true});return n;};
  assert.equal(await ap(async()=>{throw Error('没勾上');}),0,'通过失败不能接着改');
  assert.equal(await ap(async()=>({count:1,action:'通过',confirmed:false})),1);
  assert(/busy=true;bulkCancelled=false;render\(\)/.test(fn('async function bulkApprove(')),'停止读取的旧标记要清掉');
  // v1.0.43
  {let sent=0;assert.equal(await ap(async()=>{sent++;return {count:1};},true),0);assert.equal(sent,0,'正在查看原站状态时连「通过」都不能发');}
  {const three=['JGKD1','JGKD2','JGKD3'].map(id=>({id,flow:'待办'}));const K=mk(null,[]);K.ctx.records.flow=three.slice();
   const K2=mk(null,[{}]);K2.ctx.records.flow=three.slice();
   const runC=new Function('ctx','rows','let busy=false,currentView="orders",activeColumns,activeColumn;const records=ctx.records,render=()=>{},toast=t=>ctx.log.push(t),flowTimeText=t=>t,refreshForCollect=async()=>"",collectOnce=async ids=>{ctx.log.push("c:"+ids);return {rows};};'+fn('async function approveThenCollect(')+';return approveThenCollect;');
   await runC(K.ctx,[{id:'JGKD1',result:'已确认提交（x）'},{id:'JGKD2',result:'已取消，未提交'}])(three,true);
   assert.deepEqual(K.ctx.records.flow.map(o=>o.id),['JGKD2','JGKD3'],'没轮到的单必须留在待办');assert(K.log.some(x=>/JGKD2、JGKD3/.test(x)),'没轮到的单必须列出来');
   K2.ctx.records.query=[{id:'JGKD1',status:'已揽件'}];await runC(K2.ctx,[{id:'JGKD2',result:'已确认提交（x）'},{id:'JGKD3',result:'已确认提交（x）'}])(three,true);
   assert(K2.log.includes('c:JGKD2,JGKD3')&&!K2.log.some(x=>/没有改成/.test(x)),'已经是已揽件的不用再改、也不算失败');}
  {const calls=[];const run=c=>new Function('calls','c','let bulkCancelled=false,lastTodoError="x";const $=()=>({removeAttribute(){}}),todoRows=()=>[],readTodo=async()=>{bulkCancelled=c;return null;},fillTimesFromDone=async()=>{calls.push(1);return {need:0};};'+fn('async function afterQueryRead(')+';return afterQueryRead;')(calls,c)();
   await run(true);assert.equal(calls.length,0,'停止后不能再去已办');await run(false);assert.equal(calls.length,1);}
  {const pg=[];const mkR=total=>new Function('pg','total','let lastTodoError="",bulkCancelled=false;const request=async()=>({}),mergeParsed=()=>{},SourceMapping={normalize:p=>p.rows},FeiHongBulk={scanFlows:async a=>{pg.push(a.pages);return [{rows:[{id:1},{id:2}],total}];}};'+fn('async function readTodo(')+';return readTodo;')(pg,total);
   assert.equal((await mkR(9)({pages:5})).more,7);assert.equal((await mkR(2)()).more,0);assert.deepEqual(pg,[5,50]);
   assert(/readTodo\(\{front:true,pages:5,/.test(fn('async function readTodoNow(')),'读取当前页最多 5 页');}
  for(const n of ['async function read(','async function readTodoNow(',"$('readAll').onclick=async",'async function changePage('])assert(/portalInUse\(\)/.test(live.slice(live.indexOf(n),live.indexOf(n)+260)),n+' 要先看原站是否正被占用');
  {const i=live.indexOf("$('exportExcel').onclick"),code=live.slice(live.indexOf('const shown=',i),live.indexOf('if(!data.length)',i));
   const ex=new Function('filtered','selected','orders','todoRows',code+'return data.map(o=>o.id);'),R=(id,k)=>({id,recordKey:k}),a=R('A','1'),b=R('B','2'),c=R('C','3');
   assert.deepEqual(ex(()=>[a],new Set(['A','B','C']),()=>[a,b],()=>[c]),['A','B','C'],'其他标签里勾选的也要导出');assert.deepEqual(ex(()=>[a],new Set(),()=>[a,b],()=>[c]),['A']);}
  console.log('通过：没轮到的单不丢；原站被占用时不开始；停止后不去已办；读取当前页最多 5 页；导出不漏其他标签的勾选。');
  // v1.0.42：刷新的时机与次数
  assert.deepEqual(B.log.filter(x=>/^refresh|^open/.test(x)),['refreshPortal','open:JGKD2,JGKD3','refreshPortal','open:JGKD2'],'重试前要再刷新一次');
  {const N=mk(null,[{}]);await N.run(two,false);assert(!N.log.includes('refreshPortal'),'都早已通过时先不刷新');
   const R=mk(null,[{JGKD2:'准备失败，未提交'},{}]);await R.run(two.slice(0,1),false);assert.deepEqual(R.log.filter(x=>/^refresh|^open/.test(x)),['open:JGKD2','refreshPortal','open:JGKD2']);
   const X=mk(null,[{JGKD2:'准备失败，未提交'}],'原站表单里 JGKD2 的当前状态是「已签收」');await X.run(two.slice(0,1),true);assert.equal(opens(X).length,1,'状态对不上的不重试');
   const Y=mk(null,[{JGKD2:'准备失败，未提交'},{JGKD2:'准备失败，未提交'}]);Y.ctx.refresh=Error('原因Z');await Y.run(two.slice(0,1),true);assert.equal(opens(Y).length,2,'刷新失败照常改');assert(Y.log.some(x=>/原因Z/.test(x)));}
  const rp=async({saving=0,forms=0,stuck=false,tabsSeq=[['工作台']],lost=false}={})=>{
   const vm=require('node:vm');let listener,T=1e6,loading=0,after=false,opened=0,seen=null;const log=[];
   const ctx={importScripts(){},sourceAction(){},SourceMapping:{},FeiHongWritePolicy:{},FeiHongDates:{},Date:{now:()=>T},setTimeout:(f,ms)=>{const id={};setImmediate(()=>{if(id.off)return;T+=ms||0;f();});return id;},clearTimeout:id=>{if(id)id.off=true;},
    chrome:{action:{onClicked:{addListener(){}},setBadgeText:async()=>{}},runtime:{getURL:p=>'extension://'+p,onMessage:{addListener:x=>listener=x},sendMessage:async()=>{}},storage:{session:{get:async()=>({sourceTabId:1})},local:{get:async()=>({})}},scripting:{},
     tabs:{reload:async()=>{log.push('reload@'+(T-1e6));loading=4;after=true;},get:async()=>({status:loading-->0?'loading':'complete'})}}};
   vm.createContext(ctx);vm.runInContext(fs.readFileSync(D+'worker.js','utf8'),ctx);
   ctx.fr=async c=>{if(c.type==='portalBusy')return [{busy:saving-->0}];if(c.type==='portalState')return [{tabs:[],forms}];if(c.type==='closeFormTab'){log.push('close');if(!stuck)forms=0;}return [];};
   let k=0;ctx.st=async()=>{if(lost||!after)return null;seen=tabsSeq[Math.min(k++,tabsSeq.length-1)];return seen&&seen.map(text=>({text}));};
   ctx.os=async()=>{opened++;log.push('std:'+seen.join(','));return {opened:[]};};
   vm.runInContext('run=fr;stdTabs=st;openStandardPages=os;',ctx);
   const r=await new Promise(res=>listener({type:'refreshPortal'},{url:'extension://index.html',tab:{id:2}},res));return {ok:r.ok,error:r.error,log};};
  let p=await rp({forms:1});assert(p.ok,p.error);assert.equal(p.log[0],'close');assert(Number(p.log[1].split('@')[1])>=2000,'先等「通过」发完再刷新：'+p.log);
  p=await rp({saving:1e6});assert(!p.ok&&!p.log.length,'一直在加载时绝不刷新');
  p=await rp({saving:5});assert(p.ok&&p.log.length===2);
  p=await rp({forms:1,stuck:true});assert(!p.ok&&!p.log.some(x=>/^reload/.test(x)),'调整单关不掉时不刷新');
  p=await rp({tabsSeq:[null,['工作台'],['工作台'],['工作台','快件查询'],['工作台','快件查询','【流程】']]});assert(p.ok,p.error);assert.equal(p.log[1],'std:工作台,快件查询,【流程】','标签陆续恢复时要等它不变了再整理');
  p=await rp({lost:true});assert(!p.ok&&/红色飞鸿图标/.test(p.error));
  console.log('通过：通过后刷新一次原站再改、重试前再刷新；还在加载或调整单关不掉时不刷新；标签恢复完再整理。');
  // v1.0.41：执行 worker.js 原文的 bulkApprove。list：原站待办里的单号；odd：某单的特殊返回
  const wk=async(ids,list,{allowMissing=true,action='approve',odd={},checked}={})=>{
   const vm=require('node:vm');let listener;const clicks=[];let sel=0;
   const ctx={importScripts(){},sourceAction(){},SourceMapping:{},FeiHongWritePolicy:{},FeiHongDates:{},Date,setTimeout:(f)=>setImmediate(f),clearTimeout(){},
    chrome:{action:{onClicked:{addListener(){}},setBadgeText:async()=>{}},runtime:{getURL:p=>'extension://'+p,onMessage:{addListener:x=>listener=x},sendMessage:async()=>{}},storage:{session:{get:async()=>({sourceTabId:1})},local:{get:async()=>({})}},tabs:{},scripting:{}}};
   vm.createContext(ctx);vm.runInContext(fs.readFileSync(D+'worker.js','utf8'),ctx);
   ctx.fr=async c=>{if(c.type==='flowSelect'){if(odd[c.id])return [odd[c.id]];if(list.includes(c.id)){sel++;return [{selected:true,found:true}];}return [{waiting:true,error:'原站当前列表没有完整单号 '+c.id+' 的行，未勾选（列表共 9 行）'}];}
    if(c.type==='flowCheckedCount')return [{checked:checked??sel}];if(c.type==='flowToolbar'||c.type==='flowMenu'){clicks.push(c.label);return [{clicked:true}];}if(c.type==='flowDialogOk')return [{ok:true}];return [];};
   ctx.ws=async()=>{if(!list.length)throw Error('空');};
   vm.runInContext('run=fr;ensureFlowTab=async()=>true;waitSnapshot=ws;',ctx);
   const r=await new Promise(res=>listener({type:'bulkApprove',ids,items:ids.map(id=>({id})),action,allowMissing},{url:'extension://index.html',tab:{id:2}},res));
   return {ok:r.ok,error:r.error,clicks,count:r.data&&r.data.count,missing:r.data&&[...(r.data.missing||[])]};};
  let w=await wk(['JGKD2','JGKD3'],['JGKD2']);assert(w.ok,w.error);assert.deepEqual([w.count,w.missing,w.clicks],[1,['JGKD3'],['批量处理','通过']]);
  w=await wk(['JGKD2'],['JGKD9']);assert(w.ok,w.error);assert.deepEqual([w.count,w.missing,w.clicks],[0,['JGKD2'],[]],'都查不到时不能点通过');
  w=await wk(['JGKD2'],[]);assert(w.ok,w.error);assert.deepEqual([w.missing,w.clicks],[['JGKD2'],[]]);
  for(const o of [{error:'按完整单号匹配到 2 行，无法唯一确定'},{found:true,selected:false},{waiting:true}]){w=await wk(['JGKD2'],['JGKD2'],{odd:{JGKD2:o}});assert(!w.ok&&!w.clicks.length,'其他问题仍要停下：'+JSON.stringify(o));}
  w=await wk(['JGKD2','JGKD3'],['JGKD2'],{checked:2});assert(!w.ok&&!w.clicks.length,'多勾了别的单必须停下');
  w=await wk(['JGKD2'],['JGKD9'],{allowMissing:false});assert(!w.ok,'单独的「通过」查不到仍报错');
  w=await wk(['JGKD2'],['JGKD9'],{action:'reject'});assert(!w.ok,'退回查不到必须报错');
  assert(/allowMissing:collect/.test(fn('async function bulkApprove(')));
  console.log('通过：待办里查不到的单视为已通过、直接改状态；其他异常照样停下；单独的通过 / 退回不变。');
  console.log('通过：通过并揽件两步连着做；不读待办；只重试确定没提交的；「通过」报错时不接着改。');
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
