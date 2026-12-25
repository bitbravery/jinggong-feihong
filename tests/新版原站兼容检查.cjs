// v1.0.45：新版原站（2026-12）把「工作台」改叫「任务中心」，把【流程】拆成「寄件申请信息单-待办」「寄件申请信息单-已办」两个门户标签，功能和底层页面不变。
// 检查：新旧两版都能用——注入层切标签、后台切分类、打开原站标准页面都认新版标签，旧版行为不变。
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const D=__dirname+'/../';
const read=f=>fs.readFileSync(D+f,'utf8');
const worker=read('worker.js'),source=read('source.js'),live=read('live.js');
const TODO='寄件申请信息单-待办',DONE='寄件申请信息单-已办';

// —— 1) 注入层 navigate：用假门户标签栏执行 source.js 原文 ——
function sourceRun(tabNames,activeIdx,command){
 const tabs=tabNames.map((t,i)=>({textContent:t,clicks:0,classList:{contains:c=>c==='mini-tab-active'&&i===activeIdx},click(){this.clicks++;}}));
 const document={querySelectorAll:s=>s==='.mini-tab'?tabs:[],getElementById:()=>null,body:{}};
 const win={addEventListener(){},document};
 const ctx={location:{origin:'https://ehall.bit.edu.cn',pathname:'/EIP/mixportal/framework.htm',href:'https://ehall.bit.edu.cn/EIP/mixportal/framework.htm'},document,window:win,top:win,getComputedStyle:()=>({}),URL};
 win.top=win;ctx.self=win;
 vm.createContext(ctx);vm.runInContext(source,ctx);
 // window!==top 的判断：让 window 和 top 是同一个对象
 const r=vm.runInContext('sourceAction',ctx)(command);
 return {r,tabs};
}
{
 // 新版：切「待办」点「寄件申请信息单-待办」，切「已办」点「寄件申请信息单-已办」
 let x=sourceRun(['任务中心',TODO,DONE,'快件查询'],0,{type:'navigate',kind:'flow',flowTab:'已办'});
 assert.equal(x.r.navigated,true);assert.equal(x.r.split,true);assert.equal(x.tabs[2].clicks,1);assert.equal(x.tabs[1].clicks,0);
 x=sourceRun(['任务中心',TODO,DONE],2,{type:'navigate',kind:'flow',flowTab:'待办'});
 assert.equal(x.tabs[1].clicks,1,'要点「寄件申请信息单-待办」');
 // 标签名里的空白、全角横线也认
 x=sourceRun(['任务中心','寄件申请信息单 — 待办'],0,{type:'navigate',kind:'flow',flowTab:'待办'});
 assert.equal(x.tabs[1].clicks,1,'标签名中间是别的横线也要认');
 // 已经在目标标签：不点
 x=sourceRun(['任务中心',TODO,DONE],1,{type:'navigate',kind:'flow',flowTab:'待办'});
 assert.equal(x.tabs[1].clicks,0);assert.equal(x.r.navigated,true);
 // 没指定分类：点当前显示的或第一个新版标签
 x=sourceRun(['任务中心',TODO,DONE,'快件查询'],3,{type:'navigate',kind:'flow'});
 assert.equal(x.tabs[1].clicks,1);
 // 新版只开了待办、要已办：报清楚缺哪个标签
 x=sourceRun(['任务中心',TODO],0,{type:'navigate',kind:'flow',flowTab:'已办'});
 assert(/寄件申请信息单-已办/.test(x.r.error),x.r.error);
 // flowSplitTab：没有对应的新版标签时不点任何东西、不报错，并告诉后台门户里有几个新版标签
 x=sourceRun(['任务中心',TODO],0,{type:'flowSplitTab',flowTab:'已办'});
 assert.deepEqual({...x.r},{navigated:false,split:false,splitTabs:1});assert(x.tabs.every(t=>t.clicks===0));
 x=sourceRun(['任务中心',TODO,DONE],1,{type:'flowSplitTab',flowTab:'已办'});
 assert.equal(x.r.navigated,true);assert.equal(x.tabs[2].clicks,1);
 // 旧版：照旧点【流程】；flowSplitTab 时什么都不点
 x=sourceRun(['工作台','【流程】','快件查询'],2,{type:'navigate',kind:'flow',flowTab:'已办'});
 assert.equal(x.tabs[1].clicks,1);assert.equal(x.r.split,false);
 x=sourceRun(['工作台','【流程】','快件查询'],2,{type:'flowSplitTab',flowTab:'已办'});
 assert.equal(x.r.splitTabs,0);assert(x.tabs.every(t=>t.clicks===0),'旧版 flowSplitTab 不能点任何标签');
 x=sourceRun(['工作台','快件查询'],1,{type:'navigate',kind:'flow'});
 assert(/【流程】/.test(x.r.error),'都没有时要提示打开【流程】（新版为待办/已办）');
 // 其他页面的切换不受影响
 x=sourceRun(['任务中心','快件查询','京工飞鸿两校快件系统'],0,{type:'navigate',kind:'query'});
 assert.equal(x.tabs[1].clicks,1);
 console.log('通过：注入层切流程标签——新版点「寄件申请信息单-待办/已办」，旧版照旧点【流程】，缺标签时说清楚缺哪个。');
}

// —— 2) 后台：切分类（ensureFlowTab）在新版点门户标签，在旧版点列表页里的分类按钮 ——
function workerCtx(){
 const ctx={importScripts(){},sourceAction:()=>null,SourceMapping:{},FeiHongWritePolicy:{},FeiHongDates:{recentMonth:()=>({})},
  setTimeout:(fn)=>{setImmediate(fn);return 0;},clearTimeout(){},
  chrome:{action:{onClicked:{addListener(){}},setBadgeText:async()=>{}},runtime:{getURL:p=>p,onMessage:{addListener(){}},sendMessage:async()=>{}},
   storage:{session:{get:async()=>({sourceTabId:1})},local:{get:async()=>({}),set:async()=>{}}},tabs:{update:async()=>({}),get:async()=>({active:true})},windows:{update:async()=>{}},scripting:{executeScript:async()=>[]}}};
 vm.createContext(ctx);vm.runInContext(worker,ctx);return ctx;
}
(async()=>{
 {
  // 新版：待办、已办是两个门户标签，显示中的是已办；切待办 = 点门户「寄件申请信息单-待办」
  const ctx=workerCtx();const S={showing:'已办',log:[]};
  ctx.fr=async c=>{
   S.log.push(c.type+(c.flowTab?':'+c.flowTab:''));
   if(c.type==='flowWhere')return [{flowWhere:true,file:'toDoList.htm',tab:'待办',visible:S.showing==='待办'},{flowWhere:true,file:'haveToDoList.htm',tab:'已办',visible:S.showing==='已办'}];
   if(c.type==='flowSplitTab'){S.showing=c.flowTab;return [{navigated:true,split:true}];}
   if(c.type==='flowTab')return [{waiting:true,candidates:0}];
   return [];
  };
  vm.runInContext('run=fr;',ctx);
  const ok=await vm.runInContext('ensureFlowTab',ctx)('待办');
  assert.equal(ok,true);assert.equal(S.showing,'待办');
  assert(S.log.includes('flowSplitTab:待办'),'要点门户的待办标签：'+S.log);
  assert(!S.log.includes('flowTab:待办'),'新版不该再去点列表页里的分类按钮：'+S.log);
 }
 {
  // 新版：门户停在快件查询（两张分类页都隐藏）：先点对应分类的门户标签
  const ctx=workerCtx();const S={showing:'',log:[]};
  ctx.fr=async c=>{
   S.log.push(c.type+(c.flowTab?':'+c.flowTab:''));
   if(c.type==='flowWhere')return [{flowWhere:true,file:'toDoList.htm',tab:'待办',visible:S.showing==='待办'},{flowWhere:true,file:'haveToDoList.htm',tab:'已办',visible:S.showing==='已办'}];
   if(c.type==='navigate'){S.showing=c.flowTab||'待办';return [{navigated:true,split:true}];}
   return [];
  };
  vm.runInContext('run=fr;',ctx);
  assert.equal(await vm.runInContext('ensureFlowTab',ctx)('已办'),true);
  assert.equal(S.showing,'已办','两张分类页都隐藏时要直接切到「寄件申请信息单-已办」：'+S.log);
 }
 {
  // 新版只开了待办、要读已办：马上说清楚，不白等 20 秒
  const ctx=workerCtx();
  ctx.fr=async c=>{
   if(c.type==='flowWhere')return [{flowWhere:true,file:'toDoList.htm',tab:'待办',visible:true}];
   if(c.type==='flowSplitTab')return [{navigated:false,split:false,splitTabs:1}];
   if(c.type==='flowTab')return [{waiting:true,candidates:0}];
   return [];
  };
  vm.runInContext('run=fr;',ctx);
  await assert.rejects(vm.runInContext('ensureFlowTab',ctx)('已办'),/寄件申请信息单-已办/);
 }
 {
  // 旧版：没有新版标签，照旧点【流程】页里的「已办」
  const ctx=workerCtx();const S={showing:'待办',log:[]};
  ctx.fr=async c=>{
   S.log.push(c.type+(c.flowTab?':'+c.flowTab:''));
   if(c.type==='flowWhere')return ['待办','已办','抄送给我'].map((t,i)=>({flowWhere:true,file:['toDoList.htm','haveToDoList.htm','makeCopeList.htm'][i],tab:t,visible:S.showing===t}));
   if(c.type==='flowSplitTab')return [{navigated:false,split:false,splitTabs:0}];
   if(c.type==='flowTab'){S.showing=c.flowTab;return [{waiting:true,clicked:true}];}
   return [];
  };
  vm.runInContext('run=fr;',ctx);
  assert.equal(await vm.runInContext('ensureFlowTab',ctx)('已办'),true);
  assert(S.log.includes('flowTab:已办'),'旧版要点列表页里的「已办」：'+S.log);
 }
 console.log('通过：后台切分类——新版点门户「寄件申请信息单-待办/已办」标签，缺标签时立即说明；旧版照旧点【流程】页里的分类。');

 // —— 3) 打开原站标准页面：新版五个标准标签 ——
 const OPENS={todoCount:TODO,doneCount:DONE,centerButton:'业务管理中心',packageCard:'京工飞鸿两校快件',queryCard:'快件查询',serviceCard:'京工飞鸿两校快件系统'};
 const HOME=['任务中心','工作台'];
 const ON={todoCount:HOME,doneCount:HOME,centerButton:HOME,serviceCard:HOME,packageCard:['业务管理中心'],queryCard:['京工飞鸿两校快件']};
 function portal(start,opens=OPENS){
  const P={tabs:start.map((t,i)=>({text:t,active:i===0})),clicks:[],closes:[]};
  P.active=()=>P.tabs.find(t=>t.active);
  P.exec=async({args:[c]})=>{
   const top=r=>[{frameId:0,result:r}],frame=r=>[{frameId:7,result:r}];
   if(c.type==='stdTabs')return top({stdTabs:P.tabs.map(t=>({text:t.text,active:t.active,closable:true}))});
   if(c.type==='stdTabClick'){const t=P.tabs[c.index];if(!t||t.text!==c.text)return top({stdError:'变了'});P.tabs.forEach(x=>x.active=x===t);return top({stdDone:true});}
   if(c.type==='stdTabClose'){const t=P.tabs[c.index];if(!t||t.text!==c.text)return top({stdError:'变了'});P.closes.push(t.text);const was=t.active;P.tabs.splice(c.index,1);if(was)P.tabs[0].active=true;return top({stdDone:true});}
   if(c.type==='stdScroll')return frame({stdScrolled:true,atEnd:false});
   if(c.type==='stdDiag')return frame({stdDiag:true,top:false,path:'x.htm',visible:true,ready:'complete',marks:[],found:[]});
   if(c.type==='stdLocate'||c.type==='stdClick'){
    if(!ON[c.target].includes(P.active().text))return [];
    if(c.type==='stdLocate')return frame({stdFound:true,sample:c.target});
    P.clicks.push(c.target);P.tabs.forEach(x=>x.active=false);P.tabs.push({text:opens[c.target],active:true});
    return frame({stdClicked:true,sample:c.target});
   }
   return [];
  };
  return P;
 }
 function boot(P){
  let T=1e6,listener;
  const ctx={importScripts(){},sourceAction:()=>null,SourceMapping:{},FeiHongWritePolicy:{},FeiHongDates:{recentMonth:()=>({})},
   Date:{now:()=>T},setTimeout:(fn,ms)=>{const id={};setImmediate(()=>{if(id.off)return;T+=ms||0;fn();});return id;},clearTimeout:id=>{if(id)id.off=true;},
   chrome:{action:{onClicked:{addListener(){}},setBadgeText:async()=>{}},runtime:{getURL:p=>p,onMessage:{addListener:fn=>listener=fn},sendMessage:async()=>{}},
    storage:{session:{get:async()=>({sourceTabId:1})},local:{get:async()=>({}),set:async()=>{}}},
    tabs:{update:async()=>({}),get:async()=>({active:true,windowId:1})},windows:{update:async()=>{}},scripting:{executeScript:P.exec}}};
  vm.createContext(ctx);vm.runInContext(worker,ctx);
  ctx.fakeRun=async c=>c.type==='portalBusy'?[{busy:false}]:[];vm.runInContext('run=fakeRun;',ctx);
  return msg=>new Promise(res=>listener(msg,{url:'index.html',tab:{id:2}},res));
 }
 const NEW=['任务中心',TODO,DONE,'快件查询','京工飞鸿两校快件系统'];
 const sorted=P=>P.tabs.map(t=>t.text).sort();
 {
  const P=portal([...NEW]);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r));assert.equal(r.data.already,true);assert.deepEqual(P.clicks,[]);assert.deepEqual(P.closes,[]);
  assert.deepEqual([...r.data.tabs],NEW,'成功提示里的标签名要按新版显示（任务中心）');
  assert.equal(P.active().text,'快件查询');
 }
 {
  const P=portal(['任务中心']);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r)+' clicks='+P.clicks);
  assert.deepEqual(P.clicks,['centerButton','packageCard','queryCard','todoCount','doneCount','serviceCard'],'新版：从任务中心依次点待办、已办数字：'+P.clicks);
  assert.deepEqual(sorted(P),[...NEW].sort());assert.equal(P.active().text,'快件查询');
  assert(r.data.opened.some(x=>/寄件申请信息单-待办、寄件申请信息单-已办/.test(x)),JSON.stringify(r.data.opened));
 }
 {
  // 只缺已办：只点“已办”数字
  const P=portal(['任务中心',TODO,'快件查询','京工飞鸿两校快件系统']);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r));assert.deepEqual(P.clicks,['doneCount']);assert.deepEqual(sorted(P),[...NEW].sort());
 }
 {
  // 新版里多出来的旧【流程】、重复的待办都要关掉
  const P=portal(['任务中心',TODO,'【流程】',DONE,'快件查询',TODO,'京工飞鸿两校快件系统']);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r));assert.deepEqual(P.clicks,[]);assert.deepEqual([...P.closes].sort(),['【流程】',TODO].sort());assert.deepEqual(sorted(P),[...NEW].sort());
 }
 {
  // 首页还叫“工作台”、但点“待办”数字开出的是新版标签：照样认出新版，接着开已办
  const P=portal(['工作台','快件查询','京工飞鸿两校快件系统']);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r)+' clicks='+P.clicks);assert.deepEqual(P.clicks,['todoCount','doneCount']);
  assert.deepEqual(sorted(P),['工作台',TODO,DONE,'快件查询','京工飞鸿两校快件系统'].sort());
 }
 {
  // 工作台和任务中心同时打开时：两个各留第一个，不误关
  const P=portal(['工作台','任务中心',TODO,DONE,'快件查询','京工飞鸿两校快件系统']);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r));assert.equal(r.data.already,true);assert.deepEqual(P.closes,[]);assert.deepEqual(P.clicks,[]);
 }
 {
  // 隐藏的 0 行待办帧（含外层容器 iframe 隐藏、内层有尺寸）：flowNext / flowFirstPage 必须返回 null，不能误报 atEnd 截断已办翻页
  const topWin={getComputedStyle:()=>({display:'none',visibility:'visible'})};topWin.top=topWin;
  const outer={top:topWin,parent:topWin,frameElement:{getBoundingClientRect:()=>({width:0,height:0})},getComputedStyle:()=>({display:'block',visibility:'visible'})};
  const inner={addEventListener(){},top:topWin,parent:outer,frameElement:{getBoundingClientRect:()=>({width:1200,height:600})}};
  const pager={querySelector:()=>({classList:{contains:()=>true}})};
  const doc={querySelector:s=>s==='.mini-pager'?pager:null,querySelectorAll:()=>[],body:{}};
  const ctx={location:{origin:'https://ehall.bit.edu.cn',pathname:'/EIP/cooperative/toDoList.htm',href:'https://ehall.bit.edu.cn/EIP/cooperative/toDoList.htm?flowId=8a8082dc7fdeefce017ffdbfb7ec4c15'},document:doc,window:inner,top:topWin,getComputedStyle:()=>({}),URL};
  vm.createContext(ctx);vm.runInContext(source,ctx);
  const act=vm.runInContext('sourceAction',ctx);
  assert.equal(act({type:'flowWhere'}).visible,false,'外层标签 iframe 隐藏时 flowWhere 应识别为不可见');
  assert.equal(act({type:'flowNext'}),null,'隐藏的 0 行待办帧在 flowNext 中必须返回 null，不能误报 atEnd');
  assert.equal(act({type:'flowFirstPage'}),null,'隐藏的 0 行待办帧在 flowFirstPage 中必须返回 null');
 }
 {
  // 旧版不受影响：只有工作台时仍开【流程】，不去点“已办”
  const OLD={...OPENS,todoCount:'【流程】'};
  const P=portal(['工作台'],OLD);const r=await boot(P)({type:'openStandardPages'});
  assert(r.ok,JSON.stringify(r));assert.deepEqual(P.clicks,['centerButton','packageCard','queryCard','todoCount','serviceCard']);
  assert.deepEqual(sorted(P),['工作台','【流程】','快件查询','京工飞鸿两校快件系统'].sort());
  assert.deepEqual([...r.data.tabs],['工作台','【流程】','快件查询','京工飞鸿两校快件系统']);
 }
 console.log('通过：打开原站标准页面——新版整理成任务中心、寄件申请信息单-待办、寄件申请信息单-已办、快件查询、京工飞鸿两校快件系统；旧版仍是四个。');

 // —— 4) 静态约束 ——
 assert(/target==='doneCount'/.test(source),'注入层要能找“已办”数字');
 assert(/任务中心/.test(source)&&/任务中心/.test(worker),'要认“任务中心”');
 assert(/r\.tabs\.join\('、'\)/.test(live),'成功提示按后台返回的实际标签显示');
 console.log('通过：注入层能找“已办”数字、认“任务中心”；工作台成功提示按实际标签显示。');
})().catch(e=>{console.error(e);process.exitCode=1;});
