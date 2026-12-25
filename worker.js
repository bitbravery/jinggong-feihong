importScripts('source.js');
importScripts('write-policy.js');
importScripts('mapping.js');
importScripts('date-range.js');
const COMPONENT_VERSION = '1.0.45';
// Every write requires a unique source record and matching form fields.
const WRITES_ENABLED = true;
chrome.action.onClicked.addListener(async tab=>{
 if(!tab.url?.startsWith('https://ehall.bit.edu.cn/EIP/')){await chrome.action.setBadgeText({text:'原站'});return;}
 await chrome.storage.session.set({sourceTabId:tab.id});await chrome.action.setBadgeText({text:''});await chrome.tabs.create({url:chrome.runtime.getURL('index.html')});
});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function run(command){
 const {sourceTabId}=await chrome.storage.session.get('sourceTabId');if(!sourceTabId)throw Error('请先在已登录的学校页面点击扩展图标建立连接。');
 let result;try{result=await Promise.race([chrome.scripting.executeScript({target:{tabId:sourceTabId,allFrames:true},world:'MAIN',func:sourceAction,args:[command]}),pause(8000).then(()=>({timeout:true}))]);}catch(e){if(/Cannot access contents|must request permission|No tab with id|tab was closed/i.test(e.message||'')){await chrome.storage.session.remove('sourceTabId');throw Error('原站连接或临时访问授权已失效。请切回已登录的学校页面，点击工具栏红色飞鸿图标，使用新打开的工作台；仅刷新本页不能恢复授权。');}throw e;}
 if(result.timeout)return [{timeout:true,command:command.type}];
 return result.map(r=>r.result).filter(Boolean);
}
async function navigate(kind,flowTab){const out=await run({type:'navigate',kind,flowTab});if(out.some(r=>r.timeout))throw Error('原站页面无响应（8秒），已停止本次操作；原站尚未提交。');const fail=out.find(r=>r.error);if(fail)throw Error(fail.error);return out;}
// v1.0.45：新版原站把【流程】拆成「寄件申请信息单-待办」「寄件申请信息单-已办」两个门户标签。门户里有对应分类的新版标签就直接点它（返回 true）；
// 没有（旧版原站）时什么都不点、返回 false，由原来的“点列表页里的待办/已办”接着做。
async function clickSplitFlowTab(flowTab,force){
 try{
  const out=await run({type:'flowSplitTab',flowTab,force:!!force});
  const r=out.find(x=>x&&x.navigated!==undefined)||{};
  if(r.navigated&&r.split)return true;
  // 是新版原站（有别的「寄件申请信息单-…」标签），但目标分类的标签没开：直接说清楚，不白等
  if(r.splitTabs>0)throw Object.assign(Error('原站没有打开“寄件申请信息单-'+flowTab+'”标签，请先在原站任务中心打开它（或点侧栏「打开原站标准页面」），再试一次。'),{noSplit:true});
  return false;
 }catch(e){if(e.noSplit)throw e;return false;}
}
async function formActive(){try{const out=await run({type:'formActive'});return out.some(r=>r&&r.formActive);}catch{return false;}}
// 门户标签必须真的切到“物流状态调整单”，否则填单号/提交都发生在看不见的旧页面上
async function ensureFormActive(stage){
 for(let i=0;i<12;i++){
  try{await run({type:'navigate',kind:'form',force:true});}catch{}
  if(await formActive())return true;
  if(stage)stage('正在切到“物流状态调整单”标签…');
  await pause(120);
 }
 throw Error('门户没有切到「物流状态调整单」（一直停在别的标签），本单未提交，已跳过。');
}
// v0.9.219：按用户 2026-11-02 定的规则——每个操作前先看门户上方标签是不是正确页面。
// 不是正确页面时：等 0.1 秒 → 关掉残留的“物流状态调整单”（保存中绝不关，会卡门户）→ 点回正确标签 → 再继续下一步。
// 切标签只在这里做；注入层只报告“自己是不是前台”，绝不自己点标签，避免来回抢标签把门户卡死。
const PAGE_KINDS={form:{re:/物流状态调整单/,label:'物流状态调整单'},service:{re:/京工飞鸿两校(?:区)?快件系统/,label:'京工飞鸿两校快件系统'},query:{re:/快件查询/,label:'快件查询'},flow:{re:/【流程】|^寄件申请信息单.{0,3}(?:待办|已办|抄送)/,label:'【流程】'}};
const tabText=t=>String(t||'').replace(/\s+/g,'');
async function readPortalState(){
 const out=await run({type:'portalState'});
 if(out.some(r=>r.timeout))throw Error('原站门户页面无响应（8秒），已停止这一步；原站未提交。');
 const found=out.filter(r=>Array.isArray(r.tabs));
 if(found.length>1)throw Error('未唯一识别门户页面，请确认原站停在同一门户页。');
 return found[0]||null;
}
async function closeResidualForm(stage,check){
 // 残留的调整单在保存中绝不关（0.9.195 的教训：关掉会卡“加载中”）；先等它保存完
 if(await portalSaving()){if(stage)stage('残留的“物流状态调整单”还在保存，等它存完再关…');await waitSaved(stage,check);}
 let st=await readPortalState();
 for(let i=0;i<3&&st&&st.forms>0;i++){
  if(stage)stage('关闭残留的“物流状态调整单”（'+st.forms+' 张）…');
  try{await run({type:'closeFormTab'});}catch{}
  await pause(100);
  st=await readPortalState();
 }
 if(st&&st.forms>0)throw Error('残留的“物流状态调整单”关不掉（'+st.forms+' 张）；为避免卡住已停止这一步。请先到原站手动关掉它。');
}
async function ensurePortalPage(kind,stage,generation){
 const spec=PAGE_KINDS[kind]||PAGE_KINDS.form;
 const check=()=>{if(generation!==undefined&&generation!==writeGeneration)throw Error('已取消修改；原站尚未提交。');};
 for(let i=0;i<25;i++){
  check();
  const st=await readPortalState();
  if(!st)return true;
  const active=tabText(st.active);
  if(!active)return true; // 门户没报激活标签时无法判断，不拦（由每一步的 source 守卫兜底）
  if(spec.re.test(active))return true;
  // 顺序按用户要求：先等 0.1 秒 → 关掉残留调整单（目标不是调整单时）→ 点回正确标签
  await pause(100);
  if(kind!=='form'&&kind!=='query')await closeResidualForm(stage,check);
  try{await run({type:'navigate',kind});}catch{}
  await pause(120);
 }
 throw Error('门户上方标签没有切到「'+spec.label+'」（一直停在别的页面），已停止这一步；原站未提交。请到原站确认后再试。');
}
async function waitSnapshot(kind,predicate=()=>true,label='原站列表',flowTab,budget=60000){const end=Date.now()+budget;let last;while(Date.now()<end){const out=await run({type:'snapshot',kind,flowTab});if(out.some(r=>r.timeout)){await pause(250);continue;}const error=out.find(r=>r.error);if(error)throw Error(error.error);let results=out.filter(r=>r.rows);if(results.length>1&&kind==='flow'){const pref=results.filter(r=>flowTab&&r.active===flowTab);results=pref.length?pref:[results[0]];}else if(results.length>1)throw Error('发现多个候选列表，停止读取。');if(results.length){last=results[0];if(predicate(last))return last;}if(kind==='flow')flowStage(label+'：'+describeFlow(out)+(last?'；未就绪：'+notReady(last):''));await pause(200);}throw Error(label+'仍未完成加载（等待60秒；页码 '+(last?.page??'未知')+'，总数 '+(last?.total??'未知')+'）。已读取部分不算完整结果。');}
async function snapshot(kind,flowTab){return waitSnapshot(kind,s=>kind!=='flow'||!flowTab||s.active===undefined||s.active===''||s.active===flowTab,'原站列表',flowTab);}
function pageReady(s,page){if(s.page!==page||!s.pageSize||!Number.isInteger(s.total))return false;const expected=Math.max(0,Math.min(s.pageSize,s.total-(page-1)*s.pageSize));const seq=s.headers.findIndex(h=>h.replace(/\s/g,'')==='序号');return s.rows.length===expected&&(s.kind==='flow'||seq<0||s.rows.every((r,i)=>Number(r[seq])===(page-1)*s.pageSize+i+1));}
async function readPage(direction,kind='query',flowTab){await snapshot(kind);const moved=await waitSource({type:'page',direction,kind,flowTab},'pageRequested','原站翻页入口未就绪');const s=await waitSnapshot(kind,s=>pageReady(s,moved.pageRequested)&&(moved.unchanged||(s.probeToken===moved.token&&s.probeSettled)),'原站第'+moved.pageRequested+'页',flowTab);return kind==='flow'?{...s,flowTab}:s;}
async function formOrder(id){
 const readPortal=async()=>{const out=await run({type:'portalState'});const found=out.filter(r=>Array.isArray(r.tabs));if(found.length!==1)throw Error('未唯一识别门户页面，无法读取原站状态。');return found[0];};
 let portal=await readPortal();
 if(!portal.service)throw Error('原站未打开“京工飞鸿两校快件系统”标签。');
 let reuseTab=false;
 if(portal.forms>0){await pause(1500);portal=await readPortal();}
 if(portal.forms>0){await waitSaved();portal=await readPortal();}
 for(let i=0;i<4&&portal.forms>0;i++){await run({type:'closeFormTab'}).catch(()=>{});await pause(500);portal=await readPortal();}
 if(portal.forms>0)reuseTab=true;
 if(!reuseTab){
  await ensurePortalPage('service');
  await navigate('service');
  await waitSource({type:'openForm'},'openRequested','原站物流状态调整单入口未加载完成',undefined,undefined,60000,undefined,()=>ensurePortalPage('service'));
 }
 await waitSource({type:'navigate',kind:'form'},'navigated','原站状态表单标签未出现');
 await ensurePortalPage('form');
 await waitSource({type:'prepare',order:{id}},'prepared','原站状态表单未加载完成',undefined,undefined,60000,undefined,()=>ensurePortalPage('form'));
 const end=Date.now()+40000;let last=null;
 while(Date.now()<end){
  await ensurePortalPage('form');
  const out=await run({type:'readForm'});const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
  const f=out.find(r=>r&&r.fields);
  if(f){last=f;const vals=Object.values(f.fields);if(f.dh===id&&f.current&&vals.every(v=>v))break;}
  await pause(250);
 }
 // 收尾：等门户自己关标签；关不掉就留着，下次直接复用（下一次会先等它自关）
 try{
  const closeEnd=Date.now()+2000;
  while(Date.now()<closeEnd){
   const st=(await run({type:'portalState'})).filter(r=>Array.isArray(r.tabs))[0];
   if(!st||st.forms===0)break;
   await pause(300);
  }
 }catch{}
 if(!last)throw Error('未能读取原站调整单内容。');
 if(last.dh!==id)throw Error('原站调整单单号未生效（当前“'+last.dh+'”），未读取到状态。');
 // v1.0.17：联系人一个都没联动出来时，“当前状态”只是新表单默认勾的第一项，不是这一单的真实状态
 if(!last.fields||(!last.fields.JJRXM&&!last.fields.SJRXM))throw Error('原站调整单没有联动出这一单的订单信息（寄件人/收件人都为空），读不到真实状态。');
 if(!SourceMapping.statuses.includes(last.current))throw Error('原站当前物流状态无法识别：'+(last.current||'空'));
 const F=last.fields;
 return {id,status:last.current,sender:F.JJRXM,personId:F.JJRGH,phone:F.JJRDH,fromCampus:F.JJDZXQ,building:F.JJDZYL,room:F.JJDZFJH,receiver:F.SJRXM,receiverPhone:F.SJRDH,toCampus:F.SJXQDZ,destinationBuilding:F.SJDZYL,destinationRoom:F.SJDZFJH,duplicateOrder:false};
}

// —— v1.0.29：打开原站标准页面（按用户 2026-11-20 的录屏和图文教程重做，旧 v0.9.216 编排整体弃用）——
// 最终只留四个标签：工作台、【流程】、快件查询、京工飞鸿两校（区）快件系统，各一个（新版原站见下方 v1.0.45 说明）。
// 只关多余/重复的，只开缺的；已经标准时再点什么都不动（幂等）。
// 打开路径（与人工操作一致）：
//  【流程】：工作台 → 我的待办 → 寄件申请信息单 行的“待办”数字
//  快件查询：工作台 → 下滑 → 「业务管理中心 »」 → 京工飞鸿两校快件 卡片 → 快件查询 卡片，再关掉两个临时标签
//  京工飞鸿两校快件系统：工作台 → 我的服务 → 「京工飞鸿两…」卡片
// 原站点这些入口时可能整页跳转（录屏里页面会整片变白），所以每次都重新注入、读不到就下一轮再读，不依赖同一个页面对象。
// v1.0.45：新版原站（2026-12）新增“任务中心”，把【流程】拆成“寄件申请信息单-待办”“寄件申请信息单-已办”两个标签，功能和底层页面不变。
// 新旧两版都认：标签栏里有新版流程标签、或有“任务中心”时按新版标准标签整理（工作台与任务中心同时打开时各自最多保留一个，不误关）；否则仍按旧版四个。
const FLOW_TODO='寄件申请信息单-待办',FLOW_DONE='寄件申请信息单-已办',HOME_KEYS=['工作台','任务中心'];
const STD_TABS=[{name:'工作台',re:/^工作台$/},{name:'任务中心',re:/^任务中心$/},{name:'【流程】',re:/^【流程】$/},{name:FLOW_TODO,re:/^寄件申请信息单.{0,3}待办$/},{name:FLOW_DONE,re:/^寄件申请信息单.{0,3}已办$/},{name:'快件查询',re:/^快件查询$/},{name:'京工飞鸿两校快件系统',re:/^京工飞鸿两校(?:区)?快件系统$/}];
const FLOW_KEYS=['【流程】',FLOW_TODO,FLOW_DONE];
const stdKey=t=>{const s=String(t||'').replace(/\s+/g,'');const k=STD_TABS.find(x=>x.re.test(s));return k?k.name:'';};
const stdIs=(t,name)=>Array.isArray(name)?name.some(n=>stdIs(t,n)):(stdKey(t.text)===name||t.text===name);
const stdRaw=t=>String(t&&t.text||'').replace(/\s+/g,'');
// 是不是新版原站：有新版流程标签；或有“任务中心”且没有旧版的“【流程】”
const stdNewSite=tabs=>!!tabs&&(tabs.some(t=>stdIs(t,[FLOW_TODO,FLOW_DONE]))||(tabs.some(t=>stdKey(t.text)==='任务中心')&&!tabs.some(t=>stdKey(t.text)==='【流程】')));
const stdHomes=tabs=>{const hs=HOME_KEYS.filter(h=>(tabs||[]).some(t=>stdKey(t.text)===h));return hs.length?hs:['任务中心'];};
const stdNames=tabs=>stdNewSite(tabs)?[...stdHomes(tabs),FLOW_TODO,FLOW_DONE,'快件查询','京工飞鸿两校快件系统']:['工作台','【流程】','快件查询','京工飞鸿两校快件系统'];
const stdShow=tabs=>stdNames(tabs);
// 一组标准页面是否齐了：【流程】这一组在新版原站要待办、已办两个标签都在
const stdHas=(ts,name)=>name==='【流程】'?(stdNewSite(ts)?[FLOW_TODO,FLOW_DONE].every(n=>ts.some(t=>stdIs(t,n))):ts.some(t=>stdIs(t,'【流程】'))):ts.some(t=>stdIs(t,name));
const stdGroup=n=>FLOW_KEYS.includes(n)?'【流程】':n;
function standardStage(text){try{chrome.runtime.sendMessage({type:'standardStage',text}).catch(()=>{});}catch{}}
let stdLastError='';
async function stdExec(command,frameIds){
 const {sourceTabId}=await chrome.storage.session.get('sourceTabId');if(!sourceTabId)throw Error('请先在已登录的学校页面点击扩展图标建立连接。');
 const target=frameIds?{tabId:sourceTabId,frameIds}:{tabId:sourceTabId,allFrames:true};
 try{
  let timer;const guard=new Promise(res=>{timer=setTimeout(()=>res(null),6000);});
  let r;try{r=await Promise.race([chrome.scripting.executeScript({target,world:'MAIN',func:sourceAction,args:[command]}),guard]);}finally{clearTimeout(timer);}
  return (r||[]).filter(x=>x&&x.result).map(x=>({frameId:x.frameId,...x.result}));
 }catch(e){
  if(/No tab with id|tab was closed/i.test(e.message||''))throw Error('原站标签页已关闭，请重新打开学校门户并点一次飞鸿图标。');
  stdLastError=String(e.message||e).slice(0,160);
  return []; // 原站正在整页跳转时暂时读不到，下一轮再读；最后一次的错误写进失败信息
 }
}
async function stdTabs(){const out=await stdExec({type:'stdTabs'});const f=out.filter(r=>Array.isArray(r.stdTabs));return f.length===1?f[0].stdTabs:null;}
const stdList=tabs=>tabs?(tabs.map(t=>t.text+(t.active?'(当前)':'')).join('、')||'无'):'读不到标签栏';
async function stdWaitTabs(pred,label,budget=30000){
 const end=Date.now()+budget;
 while(Date.now()<end){const ts=await stdTabs();if(ts&&pred(ts))return ts;await pause(150);}
 throw Error(label+'（等了 '+Math.round(budget/1000)+' 秒）');
}
// 计划：每种标准标签留第一个，其余（计划外的、重复的）都要关；缺哪个开哪个
function stdPlan(tabs){
 const need=stdNames(tabs),seen=new Set(),close=[];
 tabs.forEach((t,i)=>{const k=stdKey(t.text);if(k&&need.includes(k)&&!seen.has(k)){seen.add(k);return;}close.push({index:i,text:t.text,closable:t.closable});});
 return {close,missing:need.filter(n=>!seen.has(n))};
}
// 过程记录：每个动作带秒数，成功/失败都附上，方便找出慢在哪、卡在哪
let stdT0=0,stdTrail=[];
const stdSec=ms=>(ms/1000).toFixed(1);
function stdNote(s){stdTrail.push(stdSec(Date.now()-stdT0)+'s '+s);if(stdTrail.length>40)stdTrail.shift();}
async function stdActivate(name){
 for(let i=0;i<4;i++){
  const tabs=await stdWaitTabs(ts=>ts.some(t=>stdIs(t,name)),'门户里没有“'+name+'”标签',10000);
  const idx=tabs.findIndex(t=>stdIs(t,name));
  if(tabs[idx].active)return;
  await stdExec({type:'stdTabClick',index:idx,text:tabs[idx].text});
  try{await stdWaitTabs(ts=>ts.some(t=>stdIs(t,name)&&t.active),'',3000);await pause(200);return;}catch{}
 }
 throw Error('“'+name+'”标签切不到前台');
}
// 从右往左关多余/重复的标签，每关一个都确认少了它；若门户把标准标签也连带关掉，记下来，后面补开
// （现场 2026-11-20：重复的两个【流程】在门户里可能是同一个标签，关掉后一个会把前一个也关掉）
async function stdCloseExtras(){
 let closed=0;
 for(let k=0;k<15;k++){
  const ts=await stdWaitTabs(()=>true,'读不到门户标签栏',10000);
  const pl=stdPlan(ts);
  if(!pl.close.length)return closed;
  const c=pl.close[pl.close.length-1];
  if(!c.closable)throw Error('“'+c.text+'”标签没有关闭按钮，请到原站手动关掉它');
  standardStage('关闭多余标签“'+c.text+'”');
  const out=await stdExec({type:'stdTabClose',index:c.index,text:c.text});
  const bad=out.find(r=>r.stdError);if(bad)throw Error(bad.stdError);
  const after=await stdWaitTabs(t2=>t2.length<ts.length,'点了“'+c.text+'”的关闭按钮，但它没有消失',8000);
  closed++;
  const lost=STD_TABS.map(x=>x.name).filter(n=>ts.some(t=>stdIs(t,n))&&!after.some(t=>stdIs(t,n)));
  stdNote('关掉“'+c.text+'”'+(lost.length?'，门户连带关掉了 '+lost.join('、'):''));
  await pause(150);
 }
 throw Error('多余标签关了 15 次还没关完');
}
// v1.0.35：新标签出现后，等它的页面加载完、再稳一会儿，才去开下一个。
// 现场 2026-11-21：开完一个页面 1～2 秒内就去工作台点下一个入口，门户会把“还在加载的上一个标签”换成新页面
// （诊断里页面都还是 interactive）；用户手动慢慢开，四个都能留住。
async function stdSettle(name,rest=600,budget=12000){
 const t0=Date.now();let ok=false;
 while(Date.now()-t0<budget){
  const out=await stdExec({type:'stdDiag'});
  const vis=out.filter(r=>r.stdDiag&&r.visible&&!r.top);
  if(vis.length&&vis.every(r=>r.ready==='complete')){ok=true;break;}
  await pause(150);
 }
 await pause(rest);
 stdNote('“'+name+'”'+(ok?'页面已加载完':'页面 '+stdSec(budget)+' 秒还没加载完')+'，稳 '+stdSec(rest)+' 秒（共 '+stdSec(Date.now()-t0)+' 秒）');
}
// 打开快件查询途中的两个临时标签：只认这两个名字（精确匹配），别的一概不碰，避免误关
const STD_TEMP=['业务管理中心','京工飞鸿两校快件'];
async function stdCloseTemp(){
 let closed=0;
 for(let k=0;k<6;k++){
  const ts=await stdWaitTabs(()=>true,'读不到门户标签栏',10000);
  let idx=-1;ts.forEach((t,i)=>{if(STD_TEMP.includes(String(t.text||'').replace(/\s+/g,'')))idx=i;});
  if(idx<0)return closed;
  const c=ts[idx];
  if(!c.closable)throw Error('临时标签“'+c.text+'”没有关闭按钮，请到原站手动关掉它');
  standardStage('关掉临时标签“'+c.text+'”');
  const out=await stdExec({type:'stdTabClose',index:idx,text:c.text});
  const bad=out.find(r=>r.stdError);if(bad)throw Error(bad.stdError);
  const after=await stdWaitTabs(t2=>t2.length<ts.length,'点了临时标签“'+c.text+'”的关闭按钮，但它没有消失',8000);
  closed++;
  const lost=STD_TABS.map(x=>x.name).filter(n=>ts.some(t=>stdIs(t,n))&&!after.some(t=>stdIs(t,n)));
  stdNote('关掉临时标签“'+c.text+'”'+(lost.length?'，门户连带关掉了 '+lost.join('、'):''));
  await pause(150);
 }
 throw Error('临时标签关了 6 次还没关完');
}
// 在看得见的页面里找到目标、点一下；找不到就往下滚（工作台下方区块是滚动懒加载）再等
// done(标签栏)：目标标签已经出现就算成功——现场 2026-11-21：点“快件查询”卡片后该帧立刻跳走，
// 注入报 “Frame with ID … was removed”，其实已经点上了；旧版当成没点，又找了 25 秒才报错。
async function stdClickTarget(target,label,budget=25000,done){
 const end=Date.now()+budget;let miss='',scrolls=0,atEnd=false;
 while(Date.now()<end){
  if(done){const ts=await stdTabs();if(ts&&done(ts))return {already:true};}
  const out=await stdExec({type:'stdLocate',target});
  const found=out.find(r=>r.stdFound);
  if(found){
   stdLastError='';
   const res=await stdExec({type:'stdClick',target},[found.frameId]);
   const c=res.find(r=>r.stdClicked);
   if(c)return c;
   if(/was removed|frame.*(removed|detached)/i.test(stdLastError))return {sample:'点后该页面立刻跳转'};
  }
  const m=out.find(r=>r.stdMissing);if(m)miss=m.stdMissing;
  if(m&&m.needScroll&&!atEnd&&scrolls<20){
   const s=await stdExec({type:'stdScroll'});scrolls++;
   atEnd=s.length>0&&s.every(r=>r.atEnd);
   await pause(400);continue;
  }
  await pause(300);
 }
 throw Error(label+'：'+(miss||'页面里找不到这个入口')+'（等了 '+Math.round(budget/1000)+' 秒）');
}
// 点入口 → 等新标签出现。原站整页跳转（暂时读不到标签栏）时只等、不重复点，最多等 45 秒；
// 只有页面完全没反应（没跳转、10 秒内也没出现新标签）才再点一次——避免多开一个重复标签。
async function stdOpenVia(target,label,tabName){
 const tn=Array.isArray(tabName)?tabName.join('”或“'):tabName;
 for(let i=0;i<2;i++){
  const has=ts=>ts.some(t=>stdIs(t,tabName));
  const c=await stdClickTarget(target,label,25000,has);
  if(c.already){stdNote('“'+tn+'”已出现');return;}
  stdNote('点'+label+(c.sample?'（'+c.sample+'）':''));
  const t0=Date.now();let reloading=false;
  while(Date.now()-t0<(reloading?45000:10000)){
   const ts=await stdTabs();
   if(!ts){if(!reloading)stdNote('原站整页跳转中，等它加载');reloading=true;}
   else if(ts.some(t=>stdIs(t,tabName))){stdNote('“'+tn+'”已出现（'+stdSec(Date.now()-t0)+' 秒）');return;}
   await pause(150);
  }
  stdNote('“'+tn+'”'+stdSec(Date.now()-t0)+' 秒没出现'+(i?'':'，再点一次'));
 }
 throw Error('点了'+label+'，但“'+tn+'”标签一直没有出现');
}
async function stdDiagText(){
 try{
  const out=await stdExec({type:'stdDiag'});
  const vis=out.filter(r=>r.stdDiag&&r.visible);
  return vis.map(f=>(f.top?'顶层':'')+(f.path||'/')+(f.ready!=='complete'?'('+f.ready+')':'')+'：'+(f.marks.join('/')||'无关键字')+(f.found.length?'；能找到 '+f.found.join(','):'')).join('｜').slice(0,700)||'没有看得见的页面';
 }catch(e){return '诊断失败：'+e.message;}
}
// 激活首页标签：流程入口优先去“任务中心”（没有就去“工作台”），服务/查询入口优先去“工作台”（没有就去“任务中心”）
async function stdActivateHome(prefer='工作台'){
 const ts=await stdWaitTabs(x=>x.some(t=>stdIs(t,HOME_KEYS)),'门户里没有“工作台”或“任务中心”标签',10000);
 const pick=ts.some(t=>stdIs(t,prefer))?prefer:HOME_KEYS.find(h=>ts.some(t=>stdIs(t,h)));
 return stdActivate(pick);
}
// 三个标准页面各自的打开方法（与人工操作一致）
const STD_OPEN={
 '【流程】':{title:'从工作台“我的待办”点“待办”数字，打开【流程】（新版原站：在任务中心点“待办”“已办”数字，打开寄件申请信息单-待办、已办）',async run(){
  await stdActivateHome('任务中心');
  await stdExec({type:'stdScroll',to:'top'});
  let ts=await stdWaitTabs(()=>true,'读不到门户标签栏',10000);
  // 旧版点“待办”数字开出【流程】，新版开出“寄件申请信息单-待办”，哪个出现都算打开了
  if(!ts.some(t=>stdIs(t,['【流程】',FLOW_TODO]))){
   await stdOpenVia('todoCount','“我的待办”里寄件申请信息单的“待办”数字',['【流程】',FLOW_TODO]);
   ts=await stdWaitTabs(()=>true,'读不到门户标签栏',10000);
  }
  // 新版原站还要再开“寄件申请信息单-已办”：先等待办页加载完、稳住，再回任务中心点“已办”数字
  if(stdNewSite(ts)&&!ts.some(t=>stdIs(t,FLOW_DONE))){
   if(ts.some(t=>stdIs(t,FLOW_TODO)))await stdSettle(FLOW_TODO);
   standardStage('在任务中心点寄件申请信息单的“已办”数字');
   await stdActivateHome('任务中心');
   await stdExec({type:'stdScroll',to:'top'});
   await stdOpenVia('doneCount','“我的待办”里寄件申请信息单的“已办”数字',FLOW_DONE);
  }
  return 0;
 }},
 '快件查询':{title:'打开快件查询（业务管理中心 → 京工飞鸿两校快件 → 快件查询），再关掉这两个临时标签',async run(){
  await stdActivateHome('工作台');
  standardStage('下滑工作台，点「业务管理中心 »」');
  await stdOpenVia('centerButton','工作台下方的「业务管理中心 »」','业务管理中心');
  await stdActivate('业务管理中心');
  standardStage('在业务管理中心点“京工飞鸿两校快件”');
  await stdOpenVia('packageCard','业务管理中心里的“京工飞鸿两校快件”卡片','京工飞鸿两校快件');
  await stdActivate('京工飞鸿两校快件');
  standardStage('在“京工飞鸿两校快件”页面点“快件查询”');
  await stdOpenVia('queryCard','“京工飞鸿两校快件”页面里的“快件查询”','快件查询');
  standardStage('关掉“业务管理中心”“京工飞鸿两校快件”两个临时标签');
  return stdCloseTemp();
 }},
 '京工飞鸿两校快件系统':{title:'从工作台“我的服务”打开京工飞鸿两校快件系统',async run(){
  await stdActivateHome('工作台');
  standardStage('在工作台找到“我的服务”，点「京工飞鸿两…」');
  await stdOpenVia('serviceCard','“我的服务”里的「京工飞鸿两…」卡片','京工飞鸿两校快件系统');
  return 0;
 }},
};
async function openStandardPages(){
 stdLastError='';stdT0=Date.now();stdTrail=[];
 await bringPortalFront();
 let no=0;
 const step=async(title,fn)=>{
  no++;const t0=Date.now();standardStage(title);stdNote('第 '+no+' 步：'+title);
  try{const r=await fn();stdNote('第 '+no+' 步完成（'+stdSec(Date.now()-t0)+' 秒）');return r;}
  catch(e){let ts=null;try{ts=await stdTabs();}catch{}throw Error('卡在第 '+no+' 步「'+title+'」：'+e.message+'。当前原站标签：'+stdList(ts)+'。页面诊断：'+await stdDiagText()+(stdLastError?'。最近一次注入出错：'+stdLastError:'')+'。过程：'+stdTrail.slice(-14).join(' → '));}
 };
 const tabs=await step('检查原站标签',async()=>{
  const ts=await stdWaitTabs(()=>true,'没有读到门户标签栏，请回到学校门户首页，点一次红色飞鸿图标重新连接',10000);
  if(!ts.some(t=>stdIs(t,HOME_KEYS)))throw Error('门户里没有“工作台”（新版原站叫“任务中心”）标签，请先回到门户首页');
  return ts;
 });
 const first=stdPlan(tabs);
 if(!first.close.length&&!first.missing.length){
  await step('切到“快件查询”',()=>stdActivate('快件查询'));
  return {already:true,tabs:stdShow(tabs),opened:[],closed:0,seconds:Math.round((Date.now()-stdT0)/1000)};
 }
 let closed=0;const opened=[],lost=[];
 if(tabs.some(t=>t.text==='物流状态调整单')&&await portalSaving())
  await step('等原站“物流状态调整单”保存完',async()=>{try{await waitSaved(standardStage);}catch{throw Error('90 秒内没有保存完，为避免门户卡死已停止');}});
 closed+=await step('关闭多余和重复的标签',stdCloseExtras);
 // v1.0.34（按用户 2026-11-21 的要求）：三个页面各开各的，顺序固定 快件查询 →【流程】→ 京工飞鸿两校快件系统；
 // 每次开之前重新看标签栏，只开这时还缺的；不再来回补开（现场：开【流程】和开系统页会互相把对方弄没，来回补只会打转）。
 // 每开一个都等它加载完、稳住再开下一个；开的时候把别的标准页面弄没了就记下，最后统一再补开一轮（同样等加载完）
 const openOne=async(name,again)=>{
  const before=await stdWaitTabs(()=>true,'读不到门户标签栏',10000);
  if(stdHas(before,name))return;
  closed+=(await step((again?'补开：':'')+STD_OPEN[name].title,async()=>{const r=await STD_OPEN[name].run();await stdSettle(name,again?1500:600);return r;}))||0;
  const after=await stdWaitTabs(()=>true,'读不到门户标签栏',10000);
  opened.push(name==='【流程】'&&stdNewSite(after)?FLOW_TODO+'、'+FLOW_DONE:name);
  const gone=STD_TABS.map(x=>x.name).filter(n=>stdGroup(n)!==name&&before.some(t=>stdIs(t,n))&&!after.some(t=>stdIs(t,n)));
  if(gone.length){lost.push({by:name,gone});stdNote('打开“'+name+'”后，原站的 '+gone.join('、')+' 不见了');}
 };
 const ORDER=['快件查询','【流程】','京工飞鸿两校快件系统'];
 for(const name of ORDER)await openOne(name,false);
 if(lost.length)for(const name of ORDER)await openOne(name,true); // 只补一轮，不来回打转
 let finalTabs=null;
 await step('最后核对：只留标准标签',async()=>{
  let pl=stdPlan(finalTabs=await stdWaitTabs(()=>true,'读不到门户标签栏',10000));
  if(pl.close.length){closed+=await stdCloseExtras();pl=stdPlan(finalTabs=await stdWaitTabs(()=>true,'读不到门户标签栏',10000));}
  if(pl.missing.length){
   const why=lost.filter(l=>l.gone.some(g=>pl.missing.includes(g))).map(l=>'打开“'+l.by+'”时，原站把 '+l.gone.filter(g=>pl.missing.includes(g)).join('、')+' 关掉或替换了');
   throw Error('还缺 '+pl.missing.join('、')+(why.length?'（'+[...new Set(why)].join('；')+'）':'')+'。请在原站手动打开缺的页面');
  }
  if(pl.close.length)throw Error('还有多余标签 '+pl.close.map(c=>c.text).join('、'));
 });
 await step('切到“快件查询”',()=>stdActivate('快件查询'));
 return {already:false,tabs:stdShow(finalTabs),opened:[...new Set(opened)],closed,seconds:Math.round((Date.now()-stdT0)/1000),trail:stdTrail.slice()};
}

// v1.0.42：刷新原站（等于人工按一次刷新），再把四个标准标签整理齐。
// 现场 2026-11-30：刚「通过」的单，调整单里填了单号联动不出信息，手动刷新原站后就好了。
// 刷新会打断没发完的请求、丢掉没保存的表单，所以：先等 2 秒让「通过」发完；还在加载/保存就等，等不到不刷新；调整单关不掉也不刷新。
async function refreshPortal(){
 const {sourceTabId}=await chrome.storage.session.get('sourceTabId');if(!sourceTabId)throw Error('请先在已登录的学校页面点击扩展图标建立连接。');
 const t0=Date.now();
 await pause(2000);
 const quiet=Date.now()+20000;let calm=0;
 while(calm<2){
  if(await portalSaving())calm=0;else calm++;
  if(calm>=2)break;
  if(Date.now()>quiet)throw Error('原站一直在加载，没有刷新');
  await pause(300);
 }
 const forms=async()=>{const p=(await run({type:'portalState'})).filter(r=>Array.isArray(r.tabs));if(p.length!==1)throw Error('读不到门户标签，没有刷新');return p[0].forms||0;};
 for(let i=0;i<3&&await forms()>0;i++){await run({type:'closeFormTab'}).catch(()=>{});await pause(300);}
 if(await forms()>0)throw Error('物流状态调整单标签关不掉，没有刷新');
 await chrome.tabs.reload(sourceTabId);
 // 先等它真的开始加载（最多 3 秒），再等加载完（最多 45 秒）
 const status=async()=>(await chrome.tabs.get(sourceTabId)).status;
 for(const end=Date.now()+3000;Date.now()<end&&await status()!=='loading';)await pause(100);
 for(const end=Date.now()+45000;await status()!=='complete';){if(Date.now()>end)throw Error('原站刷新后 45 秒还没加载完');await pause(200);}
 // 门户可能会陆续恢复原来的标签：标签栏 1.5 秒不再变化才动手，免得开重
 let last='',since=Date.now();
 for(const end=Date.now()+30000;;){
  const ts=await stdTabs(),key=ts?ts.map(t=>t.text).join('|'):'';
  if(key!==last){last=key;since=Date.now();}
  if(key&&/(^|\|)(?:工作台|任务中心)(\||$)/.test(key)&&Date.now()-since>=1500)break;
  if(Date.now()>end)throw Error('原站刷新后读不到门户标签栏，请回到原站点一次红色飞鸿图标重新连接');
  await pause(200);
 }
 const r=await openStandardPages();
 return {refreshed:true,opened:r.opened,seconds:Math.round((Date.now()-t0)/1000)};
}

async function framePaths(){try{const out=await run({type:'frameReport'});return out.filter(r=>r&&r.path).map(r=>r.path);}catch{return [];}}
let flowCancelled=false;
let syncCancelled=false; // v1.0.17：「实际状态回查」可中途停止（cancelSync 不排队，立即生效）
let lastFlowSwitch='';
// —— 第 0 级诊断：把流程读取的每一步写进进度条和「诊断」，只报告，不改变任何点击、等待和判断 ——
let flowT0=0,flowTrace=[];
function flowBegin(label){flowT0=Date.now();flowTrace=[];flowStage(label);}
function flowStage(text){
 try{
  const sec=((Date.now()-(flowT0||Date.now()))/1000).toFixed(1);
  const last=flowTrace[flowTrace.length-1];
  if(last&&last.text===text)last.n++;else{flowTrace.push({sec,text,n:1});if(flowTrace.length>80)flowTrace.shift();}
  chrome.runtime.sendMessage({type:'flowStage',text:text+'（已 '+sec+' 秒）'}).catch(()=>{});
 }catch{}
}
// 门户页面文件名 → 中文名（界面与提示一律显示中文；认不出的显示“其他页面”）
const PAGE_NAMES={'framework.htm':'门户外壳','opencooperative.htm':'办理页外壳','h8jpsdrafk3yxn3mdxt3dbgkekzxxiwt.htm':'京工飞鸿业务介绍页','3c9e2b168f194a628014fa4dd672971e.htm':'物流状态调整单','queryresult.htm':'快件查询结果页','todolist.htm':'待办列表','havetodolist.htm':'已办列表','makecopelist.htm':'抄送列表','printcooperative.htm':'打印页'};
function pageName(p){const f=String(p||'').split('/').pop().toLowerCase();return PAGE_NAMES[f]||'其他页面';}
function describeFlow(out){
 const tail=pageName;
 const parts=(out||[]).map(r=>!r?'':r.timeout?'原站无响应（8秒）':r.error?'错误：'+r.error:r.rows?tail(r.path)+' '+r.rows.length+' 行/共 '+(r.total??'?')+' 条/第 '+(r.page??'?')+' 页'+(r.active?'/识别为'+r.active:''):r.hiddenFrame?tail(r.path)+' 被隐藏':r.waiting?tail(r.path)+' '+(r.why||'等待中'):'').filter(Boolean);
 return parts.length?parts.join('；'):'没有任何流程列表帧响应';
}
function notReady(s){return '第 '+s.page+' 页，'+s.rows.length+' 行，每页 '+(s.pageSize??'?')+'，共 '+(s.total??'?')+(s.probeToken?'，刷新信号'+(s.probeSettled?'已到':'未到'):'');}
// —— v0.9.178：按“哪张分类列表页正在显示”判断（现场诊断确认 toDoList=待办、haveToDoList=已办、makeCopeList=抄送给我）——
async function flowWhere(){try{return (await run({type:'flowWhere'})).filter(r=>r&&r.flowWhere);}catch{return [];}}
const whereKnown=w=>w.length>0&&w.some(x=>x.visible===true||x.visible===false);
const whereShowing=w=>(w.find(x=>x.visible)||{}).tab||'';
const whereText=w=>w.map(x=>pageName(x.file)+(x.visible?' 显示中':' 隐藏')).join('；');
async function openFlowPage(flowTab){
 const where=await flowWhere();
 if(whereKnown(where)){
  flowStage('检查流程页：'+whereText(where));
  if(whereShowing(where))return true;
  // 三张分类页都隐藏 = 门户停在别的标签（如快件查询）：切回【流程】标签（新版原站是「寄件申请信息单-待办/已办」），等任一分类页显示
  flowStage('流程页没有显示，点门户【流程】标签'+(flowTab?'（新版：寄件申请信息单-'+flowTab+'）':''));
  await navigate('flow',flowTab);
  const end=Date.now()+25000;
  while(Date.now()<end){
   if(flowCancelled)throw Error('已停止读取流程。');
   await pause(500);
   const w=await flowWhere();
   if(whereShowing(w)){flowStage('检查流程页：'+whereText(w));return true;}
  }
  flowStage('点了【流程】标签 25 秒，分类列表页仍没有显示');
  return false;
 }
 // 认不出分类页显示状态时，沿用原来的判断方式
 const probe=async()=>{try{const out=await run({type:'snapshot',kind:'flow'});flowStage('检查流程列表：'+describeFlow(out));return out.some(r=>r&&r.rows);}catch(e){flowStage('检查流程列表出错：'+e.message);return false;}};
 if(await probe())return true;
 flowStage('没读到流程列表行，点门户【流程】标签'+(flowTab?'（新版：寄件申请信息单-'+flowTab+'）':''));
 await navigate('flow',flowTab);
 const end=Date.now()+25000;
 while(Date.now()<end){
  if(flowCancelled)throw Error('已停止读取流程。');
  await pause(500);
  if(await probe())return true;
 }
 flowStage('等了 25 秒仍没读到流程列表行，继续下一步');
 return false;
}
async function ensureFlowTab(flowTab){
 if(flowCancelled)throw Error('已停止读取流程。');
 await openFlowPage(flowTab);
 const where=await flowWhere();
 if(whereKnown(where)){
  // 已经显示目标分类页：不点。否则像人工一样点一次就等，5 秒仍没切过去才补点，最多 3 次。
  if(whereShowing(where)===flowTab){flowStage('切到「'+flowTab+'」：已在该分类（'+whereText(where)+'）');return true;}
  let clicks=0,lastClick=0,w=where;const end=Date.now()+20000;
  while(Date.now()<end){
   if(flowCancelled)throw Error('已停止读取流程。');
   if(clicks<3&&(!clicks||Date.now()-lastClick>=5000)){
    // v1.0.45：新版原站待办/已办是两个门户标签，先点门户标签；没有这种标签（旧版）再点【流程】页里的分类按钮
    const split=await clickSplitFlowTab(flowTab,clicks>0);
    const out=split?[{clicked:true}]:await run({type:'flowTab',flowTab,force:true});clicks++;lastClick=Date.now();
    flowStage('切到「'+flowTab+'」：'+(split?'点了门户「'+FLOW_TODO.replace('待办',flowTab)+'」标签（第 '+clicks+' 次）':out.some(r=>r.clicked)?'点了「'+flowTab+'」（第 '+clicks+' 次）':out.some(r=>r.candidates===0)?'没找到「'+flowTab+'」按钮':out.some(r=>r.timeout)?'原站无响应（8秒）':'未点到')+'；当前显示「'+(whereShowing(w)||'无')+'」');
   }
   await pause(300);
   w=await flowWhere();
   if(whereShowing(w)===flowTab){flowStage('切到「'+flowTab+'」：已切换（'+whereText(w)+'）');return true;}
  }
  flowStage('点了 '+clicks+' 次，20 秒内「'+flowTab+'」仍没有显示（当前显示「'+(whereShowing(w)||'无')+'」）');
  return false;
 }
 // 认不出分类页显示状态时，沿用原来的样式判断方式（新版原站有对应的门户标签时先点它）
 if(await clickSplitFlowTab(flowTab)){flowStage('切到「'+flowTab+'」：点了门户「'+FLOW_TODO.replace('待办',flowTab)+'」标签');await pause(1500);return true;}
 const click=async()=>{
  const out=await run({type:'flowTab',flowTab});
  const states=out.filter(r=>r.active!==undefined).map(r=>r.active||'未识别').join('、');
  if(states)lastFlowSwitch='各帧激活 '+states;
  flowStage('切到「'+flowTab+'」：'+(out.some(r=>r.flowSelected)?'已在该分类':out.some(r=>r.clicked)?'点了「'+flowTab+'」，等待切换':out.some(r=>r.candidates===0)?'没找到「'+flowTab+'」按钮':out.some(r=>r.timeout)?'原站无响应（8秒）':'未确认')+(states?'；识别到 '+states:''));
  return out.some(r=>r.flowSelected);
 };
 if(await click())return true;
 await pause(1200);
 if(await click())return true;
 // 确实不在流程页时才切过去
 flowStage('两次都没确认切到「'+flowTab+'」，点门户【流程】标签后反复重试（最多 20 秒）');
 await navigate('flow',flowTab);
 const end=Date.now()+20000;
 while(Date.now()<end){
  if(flowCancelled)throw Error('已停止读取流程。');
  if(await click())return true;
  await pause(600);
 }
 flowStage('20 秒内没确认切到「'+flowTab+'」，按当前列表继续读取');
 return false;
}
// 读到的列表必须来自目标分类页，否则不把别的分类的数据记成这个分类
function checkFlowPage(s,flowTab){if(s&&s.pathTab&&s.pathTab!==flowTab)throw Error('原站当前显示的是「'+s.pathTab+'」，不是「'+flowTab+'」，未读取（以免把「'+s.pathTab+'」的数据记成「'+flowTab+'」）。请稍后再读一次，或在原站手动点一下「'+flowTab+'」。');}
// v1.0.20：切到分类后，原站常常先出表头、过一会儿才出行。刚切过去就读会读到 0 行（用户实测：第一次读待办 0 条，再点一次 5 条）。
// 读到 0 行时最多再等 8 秒，期间一出行就用；8 秒后仍是 0 行才认定原站这一类确实是空的。
const FLOW_EMPTY_WAIT=8000;
async function flowSnapshotSettled(flowTab){
 let snap=await snapshot('flow',flowTab);
 if(snap&&Array.isArray(snap.rows)&&snap.rows.length)return snap;
 flowStage('「'+flowTab+'」列表暂时是空的，等原站加载（最多 '+FLOW_EMPTY_WAIT/1000+' 秒）');
 try{snap=await waitSnapshot('flow',s=>Array.isArray(s.rows)&&s.rows.length>0&&(!s.active||s.active===flowTab),'「'+flowTab+'」列表',flowTab,FLOW_EMPTY_WAIT);}
 catch{snap=await snapshot('flow',flowTab);if(snap)snap={...snap,emptyConfirmed:true};}
 return snap;
}
async function flowFirst(flowTab){
 await ensureFlowTab(flowTab);
 await flowSnapshotSettled(flowTab);
 flowStage('回到第 1 页并核对行数');
 const first=await readPage('first','flow',flowTab);
 checkFlowPage(first,flowTab);
 // 前面已等过加载（flowSnapshotSettled），这里仍是 0 行就是原站确实没有
 return {...first,flowTab,emptyConfirmed:!(first.rows&&first.rows.length),pageCount:first.total>0?Math.max(1,Math.ceil(first.total/first.pageSize)):1};
}
let preparedWrite=null,writeGeneration=0;
// v1.0.22：等调整单加载出输入框的上限。原来 10 秒——历史记录里 13 批有 7 批第一单就因此失败（冷启动加载慢，平时 0.2 秒）。
// 这一步还没填单号，多等不会有副作用。
const FORM_READY_WAIT=30000;
// 原站是否正在“加载中”（点「确定」后保存期间整页蒙灰；v0.9.178 现场截图）
// 诊断：本单点了几次「确定」、间隔多久、浏览器网络请求记录有多少条（满 250 条时“已点过就别再点”的判断会失效）
async function pressNote(token){try{const p=(await run({type:'pressInfo',token})).find(r=>r&&r.pressInfo);if(!p)return '';if(!p.count)return '没有记录到点「确定」';return '点「确定」'+p.count+' 次'+(p.gaps&&p.gaps.length?'（间隔 '+p.gaps.join('、')+' 秒）':'')+(p.mini?'，含一次控件点击事件':'')+'；浏览器网络请求记录 '+p.buf+' 条'+(p.buf>=250?'（已满 250 条，“已点过就别再点”的判断失效）':'');}catch{return '';}}
// v1.0.24：浏览器会给后台标签页限速（Edge 还会让它休眠），门户切标签、加载调整单都靠页面里的定时器和渲染，
// 原站在后台时就会慢到超时——这是“网不好时批量大片失败、先刷新原站会好些、切过去看一眼又好了”的原因。
// 长操作期间把原站标签页（连同它的窗口）切到前台；做完由工作台切回来。
let frontReturnTab=null;
async function bringPortalFront(){
 try{
  const {sourceTabId}=await chrome.storage.session.get('sourceTabId');if(!sourceTabId)return false;
  const tab=await chrome.tabs.get(sourceTabId);
  if(!tab.active)await chrome.tabs.update(sourceTabId,{active:true});
  if(chrome.windows&&chrome.windows.update)try{await chrome.windows.update(tab.windowId,{focused:true});}catch{}
  if(!tab.active)await pause(300); // 刚从后台/休眠回来，给页面一点时间恢复
  return true;
 }catch{return false;}
}
// v1.0.23 诊断：原站标签页在前台还是后台（只记录，不改行为）
async function visNote(){try{const out=await Promise.race([run({type:'pageVisibility'}),pause(1500).then(()=>[])]);const v=out.find(r=>r&&r.pageVisibility);if(!v)return '';return v.hidden?'原站标签页在后台'+(v.hiddenFor?'（已 '+Math.round(v.hiddenFor/1000)+' 秒）':''):'原站标签页在前台';}catch{return '';}}
async function portalSaving(){try{return (await run({type:'portalBusy'})).some(r=>r&&r.busy);}catch{return false;}}
// 点「确定」后像人工一样等：每轮 15 秒找“提交成功”或标签自动关闭；原站仍在“加载中”就继续等（最长 90 秒），
// 期间不回查、不重试、不关标签。超过 90 秒仍在加载：报结果不明，不自动重试。
async function confirmPatiently(command,label,onTick,alt,stage,generation){
 const hardEnd=Date.now()+90000;
 const check=()=>{if(generation!==undefined&&generation!==writeGeneration)throw Object.assign(Error('已取消等待：本单提交已发出，结果不明；请稍后到原站核对，勿重复提交。'),{cancelled:true,unknown:true});};
 while(true){
  check();
  try{return await waitSource(command,'confirmed',label,generation,onTick,15000,alt);}
  catch(e){
   check();
   if(!/（已等待\d+秒/.test(e.message))throw e;
   if(!(await portalSaving()))throw e;
   if(Date.now()>=hardEnd){const x=Error('原站点「确定」后保存超过 90 秒仍在“加载中”，提交结果不明，勿重复提交；请等原站加载结束后到原站核对该单。');x.stillSaving=true;throw x;}
   if(stage)stage('原站正在保存（加载中…），继续等它完成');
  }
 }
}
// v0.9.196 成功口径 = 门户弹出“提交成功” 且 调整单标签自动关闭，两样都出现才算。
// v1.0.17：批量改状态与“改回原状态”共用这一个判据（原来改回只要其一）。
async function waitDoneSignals(confirmHit,cs,stage,check,next){
 let sawToast=!!(confirmHit&&(confirmHit.via==='toast'||confirmHit.toast));
 let sawClosed=!!(confirmHit&&confirmHit.submissionComplete);
 let closedAt=sawClosed?Date.now():0;
 const sigEnd=Date.now()+15000;
 if(stage)stage('等待门户完成：'+(sawToast?'已看到提交成功':'等提交成功')+'、'+(sawClosed?'标签已关':'等标签关闭'));
 while(Date.now()<sigEnd&&!(sawToast&&sawClosed)){
  if(check)check();
  await pause(120);
  if(!sawClosed){
   try{const st=(await run({type:'portalState'})).filter(r=>Array.isArray(r.tabs))[0];if(st&&st.forms===0){sawClosed=true;closedAt=Date.now();}}catch{}
  }
  if(!sawToast){
   try{const t=await run({type:'toastState'});if(t.some(r=>r&&r.toast))sawToast=true;}catch{}
  }
  if(sawClosed&&!sawToast&&Date.now()-closedAt>2000)break;
  const sec=Math.round((Date.now()-cs)/1000);
  if(stage)stage('等待门户完成（'+sec+' 秒）：'+(sawToast?'已看到提交成功':'等提交成功')+'、'+(sawClosed?'标签已关':'等标签关闭'));
 }
 if(!(sawToast&&sawClosed)){
  throw Error('提交后没有同时出现“提交成功”和调整单自动关闭（'+(sawToast?'已看到提交成功':'未看到提交成功')+'、'+(sawClosed?'标签已关闭':'标签仍未关闭')+'）；本次记结果不明'+(next?'，'+next:'')+'，可稍后到原站核对。');
 }
 return {sawToast,sawClosed};
}
// 遗留的调整单若还在“加载中”（上一单保存未完），先等它完成，绝不在保存中途关掉
async function waitSaved(stage,check){
 const end=Date.now()+90000;
 while(Date.now()<end&&await portalSaving()){if(check)check();if(stage)stage('上一单原站仍在保存（加载中…），等它完成后再继续…');await pause(250);}
 if(await portalSaving())throw Error('上一单原站保存超过 90 秒仍在“加载中”，本单未提交；请等原站加载结束后再继续。');
}
// 原站只有一套标签/表单：所有会驱动原站的操作在这里排队，一次只跑一个。
// 准备成功到提交之间（准备令牌有效期内）挡住其他工作台的操作，避免改动已核对的表单；
// 同一工作台自己按 准备→提交 串行，不挡（否则工作台刷新后会被自己的旧令牌卡 2 分钟）。
const PORTAL_OPS=new Set(['openStandardPages','endRead','refreshPortal','syncFlowStatus','statusPreflight','read','page','flowFirst','flowDate','bulkApprove','flowFirstPage','flowNextPage','flowNext','beginAll','prepare','submit','verify','revert','printDetail','statusOf','openFlow']);
let portalBusy='';
const writeHeld=(type,owner)=>!!preparedWrite&&Date.now()-preparedWrite.at<=120000&&type!=='submit'&&preparedWrite.owner!==owner;
// 持有令牌的工作台已关闭：令牌作废，不再挡别人
async function dropOrphanWrite(){const owner=preparedWrite&&preparedWrite.owner;if(owner===undefined||!chrome.tabs?.get)return;let alive=true;try{alive=!!(await chrome.tabs.get(owner));}catch{alive=false;}if(!alive&&preparedWrite&&preparedWrite.owner===owner)preparedWrite=null;}
async function withPortal(type,owner,fn){
 if(!PORTAL_OPS.has(type))return fn();
 const end=Date.now()+180000;
 while(portalBusy||writeHeld(type,owner)){
  if(!portalBusy)await dropOrphanWrite();
  if(!writeHeld(type,owner)&&!portalBusy)break;
  if(Date.now()>end)throw Error('原站正被另一项操作占用（'+(portalBusy||'改状态已核对、等待提交')+'），已等待 3 分钟，本次操作未执行。');
  await pause(200);
 }
 portalBusy=type;
 try{return await fn();}finally{portalBusy='';}
}
// 等调整单联动出这一单：单号一致、至少一个联系人已出、当前状态已勾选；没出就按 点空白→回车 补触发，共 3 次。
async function waitLinked(id,stage){
 const linked=async budget=>{const end=Date.now()+budget;while(Date.now()<end){const out=await run({type:'readForm'});const bad=out.find(r=>r&&r.error);if(bad)throw Error(bad.error);const f=out.find(r=>r&&r.fields);if(f&&f.dh===id&&f.current&&(f.fields.JJRXM||f.fields.SJRXM))return f;await pause(250);}return null;};
 for(let attempt=0;attempt<3;attempt++){
  if(attempt){await run({type:attempt===1?'pokeForm':'pressEnter'}).catch(()=>{});if(stage)stage('第 '+(attempt+1)+' 次触发联动（'+(attempt===1?'点空白':'回车')+'）…');}
  const f=await linked(4000);if(f)return f;
 }
 return null;
}
async function waitSource(command,flag,label,generation,onTick,budget=60000,alt,onWrongTab){const end=Date.now()+budget;let detail='',holes=0,ticks=0,altTicks=0,seen=false,btn=-1,clicked=false,cdiag='',noToast=false;while(Date.now()<end){if(generation!==undefined&&generation!==writeGeneration)throw Error('已取消修改；原站尚未提交。');const out=await run(command);if(out.some(r=>r.timeout)){if(++holes>=4)throw Error('原站页面连续无响应（约30秒），已停止操作'+(['confirmSubmit','submissionComplete'].includes(command.type)?'；提交已发出，结果不明，勿重复提交':generation!==undefined?'；原站尚未提交':'')+'。请检查原站是否卡在弹窗或加载中。');await pause(120);continue;}holes=0;const error=out.find(r=>r.error);if(error)throw Error(error.error);if(onWrongTab&&out.some(r=>r&&r.wrongTab)){await onWrongTab();continue;}let done=out.filter(r=>r[flag]);if(done.length>1&&command.kind==='flow')done=[done[0]];else if(done.length>1)throw Error('发现多个匹配页面，停止操作。');if(done.length===1)return done[0];if(alt&&++altTicks%4===0){let ao=null;try{ao=await run(alt.command);}catch{}if(ao){const bad=ao.find(r=>r&&r.error&&/提交失败|保存失败|操作失败|系统错误|发生异常|不能提交/.test(r.error));if(bad)throw Error(bad.error);const good=ao.find(r=>r&&r[alt.flag]);if(good)return good;}}const hit=out.find(r=>r.seen!==undefined);if(hit){if(hit.seen)seen=true;if(hit.closedNoToast)noToast=true;if(typeof hit.buttons==='number')btn=hit.buttons;if(hit.clickedButOpen){clicked=true;if(hit.diag)cdiag=hit.diag;}}const miss=out.find(r=>r.mismatch);detail=miss?.mismatch?.join('、')||'';if(miss&&typeof miss.filled==='number')detail+=(detail?'；':'')+'已联动 '+miss.filled+'/12 个字段';if(onTick&&++ticks%20===0){try{await onTick(detail,miss);}catch{}}await pause(120);}throw Error(label+'（已等待'+Math.round(budget/1000)+'秒，'+(['confirmSubmit','submissionComplete'].includes(command.type)?'提交结果不明，勿重复提交':'未提交')+'）'+(command.type==='confirmSubmit'?(seen?(noToast?'；已点「确定」、确认框已关闭，但没有看到“提交成功”，调整单标签也没有自动关闭':clicked?'；已点击“确定”，但弹窗仍未关闭（'+(cdiag||'无诊断信息')+'）':'；弹窗已出现，但未识别到唯一的“确定”按钮（候选 '+btn+' 个）'):'；没有看到确认弹窗'):'')+(detail?'；未匹配字段：'+detail:['confirmSubmit','submissionComplete'].includes(command.type)?'；请人工回查原站状态。':'；请在原站打开物流状态调整单并确认字段出现后重试。'));}
async function clearQueryTags(){
 for(let i=0;i<8;i++){
  const out=await run({type:'clearTags'});const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
  const found=out.filter(r=>typeof r.active==='number');
  if(!found.length)return;
  if(found[0].active<=0)return;
  await pause(150);
 }
 throw Error('门户快捷标签未能全部清除，按单号回查会被旧条件干扰，已停止。');
}
async function queryOneRaw(id,{allowEmpty=false}={}){
 await navigate('query');
 await ensurePortalPage('query');
 await clearQueryTags();
 await waitSource({type:'queryField',id},'fieldSelected','原站单号查询字段未加载完成',undefined,undefined,60000,undefined,()=>ensurePortalPage('query'));
 const {token}=await waitSource({type:'queryOrder',id},'queryRequested','原站未能发起单号查询');
 const end=Date.now()+60000;while(Date.now()<end){const out=await run({type:'snapshot',kind:'query'});if(out.some(r=>r.timeout)){await pause(250);continue;}const error=out.find(r=>r.error);if(error)throw Error(error.error);const results=out.filter(r=>r.rows&&r.probeToken===token&&r.probeSettled);if(results.length>1)throw Error('原站存在多个查询页面');if(results.length===1){const s=results[0];if(s.total===0&&allowEmpty)return s;if(s.total!==1||s.rows.length!==1)throw Error('原站按单号查询命中 '+(s.total??'未知')+' 条，不是唯一一条，停止操作。'+(s.scope&&s.scope!=='沿用原站当前查询条件；当前页'?'；门户当前查询条件：'+s.scope:''));const orders=SourceMapping.normalize(s);if(orders[0].id!==id||orders[0].duplicateOrder)throw Error('回查单号不匹配或重复');return s;}await pause(250);}throw Error('原站按单号查询未完成，请人工核验。');
}
async function closeQueryPanel(){
 // 循环：先逐个点掉条件行的红色错号（一次一个），全部清完后再点「关闭查询」；失败给一次重试
 for(let i=0;i<12;i++){
  let out;try{out=await run({type:'closeQuery'});}catch{return false;}
  if(!out.length)return false;
  if(out.some(r=>r&&r.error))return false;
  if(out.some(r=>r&&r.wrongTab))return false; // 快件查询不在前台：这次关不了，如实返回未关闭
  if(out.some(r=>r&&r.closed)){await pause(150);return true;}
  if(out.some(r=>r&&r.cleared)){await pause(120);continue;}
  if(out.some(r=>r&&r.none))return false;
  await pause(120);
 }
 return false;
}
// 门户的条件查询会一直停在“查询条件”面板，查完必须点「关闭查询」回到列表（用户要求：任何查询完成都要关）
async function queryOne(id,opts){
 try{return await queryOneRaw(id,opts);}
 finally{try{await closeQueryPanel();}catch{}}
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
 if(sender.url!==chrome.runtime.getURL('index.html'))return;
 withPortal(msg.type,sender.tab?.id,async()=>{
   if(msg.type==='hello')return {version:COMPONENT_VERSION,recentRead:true,readOnly:!WRITES_ENABLED};
    if(msg.type==='pageFont'){
     const key='feihongPageFont';
     if(msg.action==='get'){
      try{const o=await chrome.storage.local.get(key);const px=Number(o&&o[key]);return {px:Number.isFinite(px)&&px>=10&&px<=40?px:null};}catch{return {px:null};}
     }
     if(msg.action==='set'){
      // v1.0.17：与工作台一致（10–40，默认 30）；原来上限 26，默认 30 只在首次生效
      const px=Math.min(40,Math.max(10,Math.round(Number(msg.px)||30)));
      try{await chrome.storage.local.set({[key]:px});}catch{}
      return {px};
     }
     return {px:null};
    }
   if(['prepare','submit'].includes(msg.type)&&!FeiHongWritePolicy.allowed([msg.order]))throw Error('无效单号或重复记录，禁止提交。');
   if(!WRITES_ENABLED&&['prepare','submit'].includes(msg.type))throw Error('当前版本锁定为只读验收，不填写或提交物流调整表单。');
   if(msg.type==='read'){
    if(msg.kind==='flow'){
      // 读取当前页：不重新打开流程页，也不做查询，直接点分类后读当前列表
      flowBegin('读取当前页（'+msg.flowTab+'）');
      await openFlowPage(msg.flowTab);
      if(whereKnown(await flowWhere())){
       // 认得出分类页显示状态：确认目标分类页在显示再读（点一次就等，不连点）
       await ensureFlowTab(msg.flowTab);
       const snap=await flowSnapshotSettled(msg.flowTab);
       checkFlowPage(snap,msg.flowTab);
       return {...snap,flowTab:msg.flowTab};
      }
      let ok=false,split=false;
      try{split=await clickSplitFlowTab(msg.flowTab);if(split)flowStage('切到「'+msg.flowTab+'」：点了门户「'+FLOW_TODO.replace('待办',msg.flowTab)+'」标签，1.5 秒后直接读');}catch(e){if(e.noSplit)throw e;}
      if(!split){try{const out=await run({type:'flowTab',flowTab:msg.flowTab});ok=out.some(r=>r.flowSelected);flowStage('切到「'+msg.flowTab+'」：'+(ok?'已在该分类':out.some(r=>r.clicked)?'点了「'+msg.flowTab+'」，1.5 秒后直接读':'未确认，1.5 秒后直接读'));}catch(e){flowStage('切换分类出错：'+e.message);}}
      if(!ok)await pause(1500);
      let snap=await flowSnapshotSettled(msg.flowTab);
      // v1.0.14：认不出分类状态时，1.5 秒后读到的可能还是上一分类（第一次读待办会读成已办 9 条）。
      // 先按页面名核对；不是目标分类就重新切一次再读，仍不对则明确报错，绝不把别的分类记成待办/已办。
      try{checkFlowPage(snap,msg.flowTab);}
      catch(first){
       flowStage('原站还停在「'+(snap.pathTab||'其他分类')+'」，重新切「'+msg.flowTab+'」后再读');
       await ensureFlowTab(msg.flowTab);
       snap=await flowSnapshotSettled(msg.flowTab);
       checkFlowPage(snap,msg.flowTab);
      }
      return {...snap,flowTab:msg.flowTab};
    }
    await navigate(msg.kind);
    let snap=await snapshot(msg.kind);
    if(!snap||!Array.isArray(snap.rows)||snap.rows.length===0){
      await pause(900);
      try{snap=await snapshot(msg.kind);}catch{}
    }
    return snap;
    return await snapshot(msg.kind);
   }
   if(msg.type==='page'){if(!['next','prev','first'].includes(msg.direction))throw Error('无效分页方向');await navigate('query');return readPage(msg.direction);}
   if(msg.type==='cancelFlow'){flowCancelled=true;return {cancelled:true};}
   if(msg.type==='cancelSync'){syncCancelled=true;return {cancelled:true};}
   if(msg.type==='portalFront'){
    if(msg.on){frontReturnTab=sender.tab?.id??frontReturnTab;return {front:await bringPortalFront()};}
    const back=frontReturnTab??sender.tab?.id;frontReturnTab=null;
    if(back)try{const t=await chrome.tabs.update(back,{active:true});if(t&&chrome.windows&&chrome.windows.update)await chrome.windows.update(t.windowId,{focused:true}).catch(()=>{});}catch{}
    return {back:!!back};
   }
   if(msg.type==='badge'){try{await chrome.action.setBadgeText({text:String(msg.text||'').slice(0,4)});if(msg.text)await chrome.action.setBadgeBackgroundColor({color:'#146b59'});}catch{}return {ok:true};}
   if(msg.type==='flowFirst'){flowCancelled=false;flowBegin('读取前 N 页（'+msg.flowTab+'）');return flowFirst(msg.flowTab);}
    if(msg.type==='flowDate'){
     if(msg.flowTab)await ensureFlowTab(msg.flowTab);
     let out=await run({type:'flowDate',from:msg.from,to:msg.to});
     if(out.some(r=>r.expanded)){
       await pause(600);
       out=await run({type:'flowDate',from:msg.from,to:msg.to});
     }
     const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
     const hit=out.find(r=>r.queried);
     if(!hit)throw Error('流程页没有接受日期条件（可能没有“发起日期”查询项）。');
     const before=String(hit.before||'');
     const end=Date.now()+8000;let changed=false,ids=before;
     while(Date.now()<end){
       await pause(400);
       const list=(await run({type:'flowRowIds'})).map(r=>r.ids).filter(v=>typeof v==='string');
       if(!list.length)continue;
       ids=list[0];
       if(ids!==before){changed=true;break;}
     }
     if(!changed){
       let dump='';
       try{const d2=(await run({type:'flowQueryDump'})).find(r=>r&&r.queryDump);
         if(d2)dump='；查询区：'+(d2.html||'（未取到）')+'；可点元素：'+d2.els.map(e=>e.tag+(e.cls?'['+e.cls+']':'')+'“'+e.t+'”').join(' / ');
       }catch{}
       throw Error('日期已填入，但流程列表 8 秒内没有刷新（没找到会触发查询的按钮，回车也未生效）'+dump);
     }
     await pause(300);
     return {applied:true,via:hit.via};
    }
   if(msg.type==='bulkApprove'){
    if(!Array.isArray(msg.ids)||!msg.ids.length)throw Error('没有选中任何单号。');
    const action=msg.action==='reject'?'退回':'通过';
    // v1.0.41：通过并揽件（allowMissing）——待办里查不到的单就是已经通过了，跳过它、只通过其余的；由工作台接着直接改状态。
    // 只认“列表里没有这个完整单号”和“待办列表是空的”；匹配到多行、勾不上、数量不符等仍然报错停下。退回不适用。
    const missing=[],allowMissing=!!msg.allowMissing&&action==='通过';
    let step='切换分类';
    try{
     const ok=await ensureFlowTab('待办');
     if(!ok)throw Error('未能在门户切到“待办”');
     step='等待列表出现';
     let listed=false;try{await waitSnapshot('flow',s=>Array.isArray(s.rows)&&s.rows.length>0,'原站待办列表','待办',15000);listed=true;}catch{}
     if(!listed&&allowMissing)return {count:0,action,confirmed:false,missing:[...msg.ids],step:'待办里没有单'};
     if(!listed)throw Error('原站“待办”列表 15 秒内没有出现');
     await pause(400);
     step='清空原站勾选';
     await run({type:'flowClearSelection'});
     step='勾选单据';
      for(const item of (msg.items&&msg.items.length?msg.items:msg.ids.map(id=>({id,index:0})))){
       const id=item.id;
       let ok=false,last='',lastOut=[];
       for(let attempt=0;attempt<3&&!ok;attempt++){
        const out=await run({type:'flowSelect',id,index:item.index||0});
        lastOut=out;
        ok=out.some(r=>r.selected);
        if(!ok){const bad=out.find(r=>r.error);const sm=out.find(r=>r.sample);last=bad?bad.error:(sm&&sm.sample&&sm.sample.length?('列表样例：'+sm.sample.join(' / ')):'原站列表暂无行');if(bad&&/匹配到 \d+ 行/.test(bad.error))break;await pause(700);}
       }
       const found=lastOut.some(r=>r.found);
       if(!ok&&allowMissing&&!found&&lastOut.some(r=>/^原站当前列表没有完整单号/.test(r.error||''))){missing.push(id);continue;}
       if(!ok)throw Error('没有勾上 '+id+(item.index?('（第 '+item.index+' 行）'):'')+'：'+(found?('行已找到但勾选状态未变化（遮罩'+lastOut.filter(r=>r.hasMask).length+'/输入框'+lastOut.filter(r=>r.hasInput).length+'）'):(last||'原站列表暂无行')));
      }
      if(missing.length===msg.ids.length)return {count:0,action,confirmed:false,missing,step:'都不在待办'};
     step='核对勾选数量';
     await pause(600);
     const cnt=await run({type:'flowCheckedCount'});
     const counts=cnt.map(r=>r.checked).filter(v=>typeof v==='number');
     const n=counts.length?Math.max(...counts):null;
     const want=msg.ids.length-missing.length;
     if(n!==want)throw Error('原站勾选 '+(n??'未知')+' 个，应为 '+want+' 个');
     step='点“批量处理”';
     const tb=await run({type:'flowToolbar',label:'批量处理'});
     if(!tb.some(r=>r.clicked))throw Error('没有找到“批量处理”按钮');
     await pause(900);
     step='点“'+action+'”';
     await run({type:'dialogMark'}).catch(()=>{});
     const menu=await run({type:'flowMenu',label:action});
     if(!menu.some(r=>r.clicked))throw Error('“批量处理”菜单里没有“'+action+'”');
     await pause(1200);
     step='确认弹窗';
     let confirmed=false;const end=Date.now()+8000;
     while(Date.now()<end){
      const c=await run({type:'flowDialogOk'});
      if(c.some(r=>r.ok)){confirmed=true;break;}
      await pause(400);
     }
     return {count:want,action,confirmed,missing,step:'完成'};
    }catch(err){
     const e=Error('批量'+action+'停在「'+step+'」：'+err.message);
     e.step=step;
     throw e;
    }
   }
   if(msg.type==='flowFirstPage'){
    const out=await run({type:'flowFirstPage'});
    const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
    await pause(600);
    return {done:true,atFirst:out.some(r=>r.atFirst)};
   }
   if(msg.type==='flowNextPage'){
    flowStage('点「下一页」');
    const out=await run({type:'flowNext'});
    const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
    if(out.some(r=>r.atEnd))return {atEnd:true};
    const clicked=out.find(r=>r.clicked);if(!clicked)throw Error('原站“下一页”不可用。');
    const end=Date.now()+8000;
    while(Date.now()<end){
     await pause(350);
     const s=await snapshot('flow',msg.flowTab);
     if(s&&s.rowIds&&s.rowIds.join(',')!==clicked.before)return {...s,flowTab:msg.flowTab};
    }
    const s=await snapshot('flow',msg.flowTab);
    return {...s,flowTab:msg.flowTab,stale:true};
   }
   if(msg.type==='flowNext')return readPage('next','flow',msg.flowTab);
   if(msg.type==='endRead'){
    // v0.9.217：自定义时段/近一个月批量读取结束后，把原站「快件查询」的查询条件面板关掉
    // 顺序按现场：先点条件行右侧红色错号，再点「关闭查询」（source.js closeQuery）
    await pause(250);
    let closed=false;try{closed=await closeQueryPanel();}catch{}
    // 第一次没关上（多半是读取中途门户切到了别的标签）：先切回「快件查询」再关一次
    if(!closed){await pause(400);try{await ensurePortalPage('query');closed=await closeQueryPanel();}catch{}}
    return {ended:true,closed};
   }
   if(msg.type==='beginAll'){
     const stage=text=>chrome.runtime.sendMessage({type:'readStage',readId:msg.readId,text}).catch(()=>{});
     stage('正在打开原站查询并设置每页条数…');
     await navigate('query');
     await ensurePortalPage('query');
     let qFrames=[];const qEnd=Date.now()+8000;
     do{qFrames=await framePaths();if(qFrames.some(p=>p.endsWith('/queryResult.htm')))break;await pause(300);}while(Date.now()<qEnd);
     if(!qFrames.some(p=>p.endsWith('/queryResult.htm')))throw Error('门户里没有“快件查询”结果页（当前页面：'+(qFrames.map(pageName).join('、')||'未取到')+'）。请在该标签里点一次“查询”，或刷新门户页后重新点击飞鸿图标连接。');
     try{await snapshot('query');}catch(e){throw Error(e.message+'；当前页面：'+((await framePaths()).map(pageName).join('、')||'未取到'));}
     const range=msg.range||FeiHongDates.recentMonth();
     if(!/^\d{4}-\d{2}-\d{2}$/.test(range.from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(range.to||'')||!/^\d{4}-\d{2}-\d{2}$/.test(range.endExclusive||'')||range.from>range.to||range.to>=range.endExclusive)throw Error('读取起止日期无效。');
     stage('正在设置下单日期：'+range.from+' 至 '+range.to+'…');
     let selected=false,selStep='',selStart=Date.now(),lastSay=0;const selEnd=Date.now()+60000;
     while(Date.now()<selEnd){
       const out=await run({type:'queryDateField'});const error=out.find(r=>r.error);if(error)throw Error(error.error);
       if(out.some(r=>r.fieldSelected)){selected=true;break;}
       const w=out.find(r=>r.step);if(w)selStep=w.step;
       if(Date.now()-lastSay>3000){lastSay=Date.now();stage('正在准备下单日期条件：'+(selStep||'等待查询页响应')+'（已 '+Math.round((Date.now()-selStart)/1000)+' 秒）');}
       await pause(150);
     }
     if(!selected)throw Error('原站高级查询控件未加载（60秒：'+(selStep||'未取到页面状态')+'）；请确认门户“快件查询”页仍登录、高级查询区域可展开。');
     let token,lastStep='';const setEnd=Date.now()+60000;
     while(Date.now()<setEnd){
       const out=await run({type:'queryRecent',from:range.from,endExclusive:range.endExclusive});const error=out.find(r=>r.error);if(error)throw Error(error.error);
       const done=out.find(r=>r.queryRequested);if(done){token=done.token;break;}
       const w=out.find(r=>r.step);if(w)lastStep=w.step+(w.value!==undefined?'，当前值“'+w.value+'”':'');
       await pause(150);
     }
     stage(lastStep?'日期条件尚未生效：'+lastStep:'日期条件已填入，等待原站返回查询总数…');
     if(!token)throw Error('未能在原站设置所选下单时间范围'+(lastStep?'（停在'+lastStep+'）':'')+'；请确认门户“快件查询”页仍处于登录状态、高级查询区域可见。');
     await waitSnapshot('query',s=>s.probeToken===token&&s.probeSettled,'日期查询');
     stage('日期查询已完成，正在设置并核对每页条数…');
     const sizeEnd=Date.now()+60000;let size;
     while(Date.now()<sizeEnd){const out=await run({type:'pageSize'}),error=out.find(r=>r.error);if(error)throw Error(error.error);size=out.find(r=>r.pageSizeSelected||r.pageSizeUnchanged);if(size)break;await pause(200);}
     if(!size)throw Error('每页条数控件未就绪，未开始翻页');
     if(size.pageSizeSelected)await waitSnapshot('query',s=>s.pageSize===size.requestedSize&&s.probeToken===size.token&&s.probeSettled,'每页条数刷新');
     stage('查询和每页条数已就绪，正在核对首页…');
     const first=await readPage('first');return {...first,dateRange:range,scope:'下单时间 '+range.from+' 至 '+range.to+'，所有物流状态'};
   }
    if(msg.type==='syncFlowStatus'){
 const valid=Array.isArray(msg.ids)?msg.ids.filter(x=>/^JGKD\d+$/.test(x)):[];
 const ids=valid.slice(0,300);
 const statuses={},failures=[];
 // 一次最多 300 个；超出的不能悄悄丢掉，记进失败清单（工作台正常按 200 个一批发，不会走到这里）
 for(const id of valid.slice(300))failures.push({id,reason:'超出单次 300 个上限，本次未查'});
 const batchEnd=Date.now()+15*60*1000;let consecutive=0;syncCancelled=false;
 try{
  // 只要原站有「快件查询」就能查；其他页面开没开、关没关都不管
  await navigate('query');
  await ensurePortalPage('query');
  try{await clearQueryTags();}catch{}
  for(let i=0;i<ids.length;i++){
   if(syncCancelled){for(let k=i;k<ids.length;k++)failures.push({id:ids[k],reason:'已停止（手动取消）'});break;}
   if(Date.now()>batchEnd||consecutive>=8){for(let k=i;k<ids.length;k++)failures.push({id:ids[k],reason:'已停止（超时或连续失败）'});break;}
   const id=ids[i];
   let ok=false,lastErr='';
   for(let attempt=0;attempt<2&&!ok;attempt++){
    try{
     if(attempt)await pause(600);
     await waitSource({type:'queryField',id},'fieldSelected','原站单号查询字段未加载完成',undefined,undefined,60000,undefined,()=>ensurePortalPage('query'));
     const {token}=await waitSource({type:'queryOrder',id},'queryRequested','原站未能发起单号查询',undefined,undefined,60000,undefined,()=>ensurePortalPage('query'));
     const end=Date.now()+60000;
     while(Date.now()<end){
      const out=await run({type:'snapshot',kind:'query'});
      if(out.some(r=>r.timeout)){await pause(250);continue;}
      const error=out.find(r=>r.error);if(error)throw Error(error.error);
      const results=out.filter(r=>r.rows&&r.probeToken===token&&r.probeSettled);
      if(results.length===1){
       const s=results[0];
       if(s.total===1){const rec=SourceMapping.normalize(s)[0]||{};if(rec.id!==id){lastErr='回读单号不匹配（'+(rec.id||'空')+'）';}else{const st=rec.status;if(st){statuses[id]=st;ok=true;}else lastErr='原站没有状态';}}
       else lastErr='原站命中 '+(s.total??'?')+' 条';
       break;
      }
      await pause(200);
     }
    }catch(e){lastErr=e.message;}
   }
   if(!ok)failures.push({id,reason:lastErr||'未查到'});
   consecutive=ok?0:consecutive+1;
   // 工作台按 200 个一批发来：进度按整批换算（offset=本批之前已发的个数，grand=总数）
   try{chrome.runtime.sendMessage({type:'statusSync',done:(Number(msg.offset)||0)+i+1,total:Number(msg.grand)||ids.length,id,status:statuses[id]||'',ok}).catch(()=>{});}catch{}
  }
 }finally{
  // 批量全部查完，最后统一“先点红色错号、再点关闭查询”
  try{await closeQueryPanel();}catch{}
 }
 return {statuses,total:valid.length,done:Object.keys(statuses).length,failures};
}
if(msg.type==='statusPreflight'){
     const readPortal=async()=>{const out=await run({type:'portalState'});const found=out.filter(r=>Array.isArray(r.tabs));if(found.length!==1)throw Error('未唯一识别门户页面，无法读取原站状态。');return found[0];};
     let portal=await readPortal();
     if(!portal.service)throw Error('原站没有打开“京工飞鸿两校快件系统”标签。请先在门户打开它（点一次办理入口即可），再开始批量修改。');
     let closed=0;
     // v1.0.0 修复：保存中绝不关调整单（0.9.195 的教训），先等门户保存完再关
     if(portal.forms>0&&await portalSaving()){
       // v1.0.17：等不完就停下，不再吞掉超时继续关标签（保存中关调整单会卡住门户）
       await waitSaved();
       portal=await readPortal();
     }
     for(let i=0;i<3&&portal.forms>0;i++){
      try{await run({type:'closeFormTab'});}catch{}
      await pause(120);
      const before=portal.forms;
      portal=await readPortal();
      closed+=Math.max(0,before-portal.forms);
     }
     return {service:true,closed,forms:portal.forms};
    }
   if(msg.type==='cancelWrite'){preparedWrite=null;writeGeneration++;try{await run({type:'confirmCancel'});}catch{}return {cancelled:true};}
    if(msg.type==='prepare'){
     preparedWrite=null;const generation=++writeGeneration;
     const stage=text=>chrome.runtime.sendMessage({type:'writeStage',text}).catch(()=>{});
     const check=()=>{if(generation!==writeGeneration)throw Error('已取消修改；原站尚未提交。');};
     const T0=Date.now(),timing={},mark=k=>{timing[k]=Date.now()-T0;};
     const inventory=async()=>{try{const out=await run({type:'frameReport'});const rows=out.filter(r=>r&&r.path);return rows.map(r=>pageName(r.path)+'（'+(r.ready==='complete'?'已加载':'加载中')+(r.dh?'，有单号框':'')+(r.radios?'，'+r.radios+' 个单选':'')+'）').join('、');}catch{return '';}};
     if(msg.front)await bringPortalFront();
     try{await run({type:'pageVisibility'});}catch{}
     stage('检查门户标签…');
     const readPortal=async()=>{const out=await run({type:'portalState'});const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);if(out.some(r=>r.timeout))throw Error('原站门户页面无响应（8秒），未开始核对；原站尚未提交。');const found=out.filter(r=>Array.isArray(r.tabs));if(found.length!==1)throw Error('未唯一识别门户页面，无法核对门户标签；请确认原站停在同一门户页。');return found[0];};
     let portal=await readPortal();check();
     if(!portal.service)throw Error('原站未打开“京工飞鸿两校快件系统”标签，请先打开该业务标签。');
     let reuse=false;
     const preAlert=(await run({type:'formAlert'}).catch(()=>[])).find(r=>r&&r.alert);
     if(preAlert)stage('已关闭上一单残留的门户提示：'+preAlert.alert.slice(0,40));
     // v0.9.196：加载中只等不关（关掉会中断保存、把门户卡在加载中）；保存结束后再关，最多 3 次
     if(portal.forms>0&&await portalSaving()){
       stage('上一单仍在保存，等它结束（不关标签）…');
       await waitSaved(stage,check);
       portal=await readPortal();
     }
     for(let i=0;i<3&&portal.forms>0;i++){
       stage('关闭残留的调整单标签（'+portal.forms+' 张）…');
       try{await run({type:'closeFormTab'});}catch{}
       check();
       await pause(120);
       portal=await readPortal();
     }
     if(portal.forms>0){
       // 关不掉但门户不在保存：直接沿用这张标签继续（不中断整批）
       stage('残留的调整单标签关不掉，沿用现有标签继续…');
       reuse=true;
     }
           // v0.9.197：残留确认框点两次（间隔 200ms）；仍关不掉就跳过本单，不再空等 2 分钟
      for(let t=0;t<2;t++){
        const res=await run({type:'confirmResidue'}).catch(()=>[]);
        const left=res.reduce((m,r)=>Math.max(m,(r&&r.residue)||0),0);
        const where=res.filter(r=>r&&r.residue).map(r=>r.where).filter(Boolean).join('；');
        if(!left)break;
        stage('清理上一次遗留的确认框…');
        try{await run({type:'confirmDismiss'});}catch{}
        await pause(200);
        if(t===1)throw Error('原站残留的“您确定要提交吗”确认框关不掉；本单已跳过，不影响后续单，可稍后手动处理。'+(where?'（诊断：'+where+'）':''));
      }
mark('portal');
     if(reuse){
       stage('切换到现有调整单标签…');
       await ensurePortalPage('form',stage,generation);
       await ensureFormActive(stage);
     }else{
       stage('打开业务介绍页的办理入口…');
       await ensurePortalPage('service',stage,generation);
       await navigate('service');
       await waitSource({type:'openForm'},'openRequested','原站物流状态调整办理入口未加载完成',generation,undefined,60000,undefined,()=>ensurePortalPage('service',stage,generation));
     }
     stage('等待“物流状态调整单”标签出现…');
     try{await waitSource({type:'navigate',kind:'form'},'navigated','原站状态表单标签未出现',generation);}
     catch(e){const inv=await inventory();throw Error(e.message+(inv?'；原站页面：'+inv:''));}
     mark('form');
     await ensurePortalPage('form',stage,generation);
     await ensureFormActive(stage);
     try{await closeQueryPanel();}catch{}
     await ensurePortalPage('form',stage,generation);
     stage('等待调整单加载出输入框（最多 '+FORM_READY_WAIT/1000+' 秒，尚未填写单号）…');
     try{await waitSource({type:'prepare',order:msg.order},'prepared','未能识别或准备物流调整单输入控件；尚未完成单号填写，不代表单号无效',generation,undefined,FORM_READY_WAIT,undefined,()=>ensurePortalPage('form',stage,generation));}
     catch(e){const inv=await inventory();let tabs='';try{const p2=await readPortal();tabs='；调整单标签 '+(p2.forms??'?')+' 张'+(p2.formActive?'（活动）':'');}catch{}throw Error(e.message+(inv?'；原站页面：'+inv:'')+tabs+(/未加载完成/.test(e.message)?'。若“物流状态调整单”标签已经消失，说明原站打开后又关闭了该表单，请看门户页面的提示。':''));}
     // 回车后没联动出订单信息时，每 1 秒补按一次回车，最多再补两次（共 3 次），仍无则跳过本单
           let matched=false,lastErr=null,names=null,freshRetry=false,attempt=0;
      while(attempt<3&&!matched){
       check();
       await ensurePortalPage('form',stage,generation);
       if(attempt){
        await pause(250);
        const al=(await run({type:'formAlert'}).catch(()=>[])).find(r=>r&&r.alert);
        if(al){try{await run({type:'closeFormTab'});}catch{}throw Error('原站提示「'+al.alert+'」；本单未提交，已跳过并继续下一单。');}
        await ensurePortalPage('form',stage,generation);
        if(attempt===1)await run({type:'pokeForm'}).catch(()=>{});
        else await run({type:'pressEnter'}).catch(()=>{});
        stage('第 '+(attempt+1)+' 次触发联动（'+(attempt===1?'点空白':'回车')+'），等待订单信息…');
       }else{
        stage('单号已回车，等待订单信息…');
       }
       try{
        const hit=await waitSource({type:'inspect',order:msg.order},'matched','触发联动后未出订单信息',generation,undefined,4000,undefined,()=>ensurePortalPage('form',stage,generation));
        matched=true;names=hit&&hit.names||null;mark('linked'+(attempt+1));
       }catch(e){
        // 沿用的旧标签表单里可能还留着别的单/旧状态：关掉重开一次再试（首单常见）
        if(/当前状态是「/.test(e.message)&&reuse&&!freshRetry){
         freshRetry=true;attempt=0;stage('旧标签里的表单状态与工作台不一致，关掉重开一次…');
         try{await run({type:'closeFormTab'});}catch{}
         await pause(200);
         await ensurePortalPage('service',stage,generation);
         await navigate('service');
         await waitSource({type:'openForm'},'openRequested','原站物流状态调整办理入口未加载完成',generation,undefined,60000,undefined,()=>ensurePortalPage('service',stage,generation));
         await waitSource({type:'navigate',kind:'form'},'navigated','原站状态表单标签未出现',generation);
         await ensurePortalPage('form',stage,generation);
         await waitSource({type:'prepare',order:msg.order},'prepared','未能识别或准备物流调整单输入控件；尚未完成单号填写，不代表单号无效',generation,undefined,FORM_READY_WAIT,undefined,()=>ensurePortalPage('form',stage,generation));
         continue;
        }
        if(!/未联动|未出订单信息|未加载完成/.test(e.message))throw e;
        lastErr=e;
        stage('第 '+(attempt+1)+' 次回车后仍无订单信息…');
       }
       attempt++;
      }
     if(!matched){
       const al=(await run({type:'formAlert'}).catch(()=>[])).find(r=>r&&r.alert);
       try{await run({type:'closeFormTab'});}catch{}
       if(al)throw Error('原站提示「'+al.alert+'」；本单未提交，已跳过并继续下一单。');
       throw Error('单号 '+msg.order.id+' 连续 3 次触发联动（点空白/回车）仍未出订单信息；本单未提交，已跳过并继续下一单。');
     }
     check();
     // names 只用于记录“联动出的联系人与工作台是否一致”，本版本不据此拦截；timing 记录各阶段用时
     preparedWrite={order:msg.order,at:Date.now(),owner:sender.tab?.id};return {matched:true,names,timing};
    }
   if(msg.type==='submit'){
    if(!preparedWrite||preparedWrite.owner!==sender.tab?.id||Date.now()-preparedWrite.at>120000||SourceMapping.fingerprint(preparedWrite.order)!==SourceMapping.fingerprint(msg.order)||preparedWrite.order.status!==msg.order.status){preparedWrite=null;throw Error('提交准备已失效，请重新核对。');}
    preparedWrite=null;
    const stage=text=>chrome.runtime.sendMessage({type:'writeStage',text}).catch(()=>{});
    const generation=writeGeneration;
    const T0=Date.now(),timing={},mark=k=>{timing[k]=Date.now()-T0;};
    const checkPre=()=>{if(generation!==writeGeneration)throw Error('已取消修改；原站尚未提交。');};
    const cancelledAfterSubmit=()=>Object.assign(Error('已取消等待：本单提交已发出，结果不明；请稍后到原站核对，勿重复提交。'),{cancelled:true,unknown:true});
     await ensurePortalPage('form',stage,generation);
     await ensureFormActive(stage);
    checkPre();
    await waitSource({type:'armSubmission',order:msg.order,target:msg.target},'armed','原站门户提交上下文未就绪',generation,undefined,60000,undefined,()=>ensurePortalPage('form',stage,generation));
    // 点提交前：各帧此刻看得见的“提交成功”标为旧的，之后只认点「确定」后新出现的
    let staleToast=0;try{staleToast=(await run({type:'toastMark'})).reduce((n,r)=>n+((r&&r.visible)||0),0);}catch{}
    const staleNote=staleToast?'；提交前页面上已有 '+staleToast+' 处“提交成功”字样（已忽略）':'';
    await ensurePortalPage('form',stage,generation);
    checkPre();
    stage('正在点击原站提交…');
    const out=await run({type:'submit',order:msg.order,target:msg.target});const error=out.find(r=>r.error);if(error)throw Error(error.error);if(out.filter(r=>r.submitted).length!==1)throw Error('原站表单不匹配或提交结果不明，勿自动重试。');
    mark('clicked');
    const cs=Date.now(),confirmToken='c'+cs.toString(36)+Math.random().toString(36).slice(2,8);
    const confirmTick=async()=>{
     let tip='等待原站点“确定”';
     try{
      const ps=(await run({type:'confirmProbe'})).filter(r=>r&&typeof r.dialog==='number');
      const p=ps.find(r=>r.dialog>0)||ps[0];
      if(p&&p.dialog){
       tip=(p.off?'弹窗已出现，但「确定」按钮处于禁用状态：等它可用后自动点':
            p.noBtn?'弹窗已出现，但没找到可点的“确定”':
            p.clicked?'已点击“确定”但弹窗未关闭'+(p.diag?'（'+p.diag+'）':'')+'：扩展会继续等它关闭':
            '弹窗已出现，正在点击“确定”');
      }else{
       const st=(await run({type:'submissionStatus'})).filter(r=>r&&typeof r.forms==='number')[0];
       tip+=(st?(st.confirmOpen?'；弹窗已出现':'；弹窗尚未出现'):'；未取到门户状态');
      }
     }catch{tip+='；未取到弹窗状态';}
     stage(tip);
    };
    let confirmHit=null;
    try{confirmHit=await confirmPatiently({type:'confirmSubmit',order:msg.order,target:msg.target,token:confirmToken},'原站提交确认未完成',confirmTick,{command:{type:'submissionComplete',order:msg.order,target:msg.target,token:confirmToken},flag:'submissionComplete'},stage,generation);}
    catch(e){
      if(/提示框连续点 3 次/.test(e.message)){
        // v1.0.17：原站若正在保存（加载中），绝不关调整单（0.9.195 的教训）；只记结果不明
        if(await portalSaving())throw Error('提示框点了 3 次「确定」仍未关闭，且原站正在保存（加载中）；为避免卡住门户未关闭调整单，本单结果不明，勿重复提交，请稍后到原站核对。');
        try{await run({type:'closeFormTab'});}catch{}throw Error('提示框点了 3 次「确定」仍未关闭，已关闭“物流状态调整单”并跳过本单，继续下一单。');
      }
      if(e.stillSaving)throw Error(e.message+staleNote+'；'+(await pressNote(confirmToken)));
      // v1.0.22：原站校验没通过（多为“数据不完整”）＝确认框根本没出来、这单没有提交。历史里 23 单这样被拒的，之后没有一单改成功过：
      // 是这单的地址值原站已不认（楼宇改名或下线），要在原站手动改好地址。按“原站拒绝，未提交”报，不再记成结果不明。
      if(/本单未提交/.test(e.message)&&!/提交已发出|结果不明/.test(e.message)){
        try{await run({type:'formAlert'});}catch{}
        const f=e.message.match(/控件【([^】]+)】数据不完整,值是:([^,，]*)/);
        throw Object.assign(Error('原站拒绝提交，本单未提交：'+(f?'「'+f[1]+'」的值“'+f[2].replace(/@#@/g,'').trim()+'”原站已不认（多半是楼宇改名或已下线），需要先在原站把地址改成列表里有的选项，再改状态。':e.message.replace(/；?本单未提交.*$/,'')+'。')),{rejected:true});
      }
      if(/原站拒绝提交|原站提示.*未改成功/.test(e.message)){
        try{await run({type:'formAlert'});}catch{}
        throw Error(e.message);
      }
      stage('确认未返回，先清理残留确认框…');
      try{await run({type:'confirmDismiss'});}catch{}
      await pause(150);
      let extra='';try{const d=await run({type:'confirmDump'});extra=d.filter(r=>r&&r.confirmDump&&(r.has||r.boxes)).map(r=>r.path+':文本'+(r.has?'有':'无')+' 弹窗'+r.boxes+' 按钮['+(r.btns||[]).join('/')+']').join('；');}catch{}
      let open='';try{const g=await run({type:'confirmGone'});const o=g.find(r=>r&&r.html);if(o&&o.html)open='（弹窗仍在 '+o.html+'）';}catch{}
      // v0.9.199：不再跳回“快件查询”按单号回读（既慢又抢门户标签）；记结果不明，由下一单继续
      throw Error(e.message+(extra?'（'+extra+'）':'')+open+staleNote+'；本次不跳回“快件查询”回读，请稍后在历史里看结果或手动核对。');
    }
    mark('confirmed');
    await waitDoneSignals(confirmHit,cs,stage,()=>{if(generation!==writeGeneration)throw cancelledAfterSubmit();},'已继续下一单');
    mark('settled');stage('已提交');
    return {submitted:true,confirmed:true,resubmitted:!!(confirmHit&&confirmHit.resubmitted),completion:'confirmed',timing,basis:'提交成功+调整单自动关闭',staleToast,presses:[await pressNote(confirmToken),await visNote()].filter(Boolean).join('；')};
   }
   if(msg.type==='verify'){
    if(!/^JGKD\d+$/.test(msg.id||''))throw Error('无效回查单号');
    if(!SourceMapping.statuses.includes(msg.target))throw Error('无效核验目标状态');
    const end=Date.now()+60000;let last;do{const s=await queryOne(msg.id,{allowEmpty:true});last=s;if(s.total===1&&SourceMapping.normalize(s)[0].status===msg.target)return s;await pause(1500);}while(Date.now()<end);
    throw Error((last&&last.total===0?'原站按完整单号仍查不到该单（可能尚未生效或被门户查询条件限制），已停止。':'原站未回读到目标状态。')+'请人工核验，勿重复提交。');
   }
    if(msg.type==='revert'){
    if(!/^JGKD\d+$/.test(msg.id||''))throw Error('无效单号');
    if(!SourceMapping.statuses.includes(msg.from))throw Error('无效的原状态');
    // to = 上次改成的状态；原站现状必须仍是它才改回，否则说明之后被别人改过，不覆盖。
    if(!SourceMapping.statuses.includes(msg.to)||msg.to===msg.from)throw Error('这条记录缺少上次修改的目标状态，无法核对原站现状，未改回。');
    const stage=text=>chrome.runtime.sendMessage({type:'writeStage',text}).catch(()=>{});
    const readPortal=async()=>{const out=await run({type:'portalState'});const found=out.filter(r=>Array.isArray(r.tabs));if(found.length!==1)throw Error('未唯一识别门户页面，无法改回。');return found[0];};
    let portal=await readPortal();
    if(!portal.service)throw Error('原站未打开“京工飞鸿两校快件系统”标签，请先打开该业务标签。');
    if(portal.forms>0){await waitSaved(stage);portal=await readPortal();}
     for(let i=0;i<3&&portal.forms>0;i++){stage('关闭遗留的调整单标签…');try{await run({type:'closeFormTab'});}catch{}await pause(120);portal=await readPortal();}
     if(portal.forms>0)stage('遗留的调整单标签关不掉，沿用现有标签继续…');
    stage('打开业务介绍页的办理入口…');
    await ensurePortalPage('service',stage);
    await navigate('service');
    await waitSource({type:'openForm'},'openRequested','原站物流状态调整办理入口未加载完成',undefined,undefined,60000,undefined,()=>ensurePortalPage('service',stage));
    stage('等待“物流状态调整单”标签出现…');
    await waitSource({type:'navigate',kind:'form'},'navigated','原站状态表单标签未出现');
    stage('填写完整单号并回车…');
     await ensurePortalPage('form',stage);
     await ensureFormActive(stage);
    await waitSource({type:'prepare',order:{id:msg.id}},'prepared','原站状态表单未加载完成',undefined,undefined,60000,undefined,()=>ensurePortalPage('form',stage));
    stage('等待原站联动出订单信息…');
    // 新表单“当前状态”默认勾着第一项：必须等联系人联动出来，读到的才是这一单的真实状态。
    const linked=await waitLinked(msg.id,stage);
    if(!linked)throw Error('原站表单连续 3 次触发联动（点空白/回车）仍未出订单信息（单号 '+msg.id+'），未改回。');
    const cur=linked.current;
    if(cur===msg.from)return {already:true,current:cur};
    if(cur!==msg.to)throw Error('原站当前是「'+cur+'」，不是上次改成的「'+msg.to+'」，可能已被他人修改；为避免覆盖，未改回。');
    stage('选择目标状态并提交…');
    await ensurePortalPage('form',stage);
    await waitSource({type:'armSubmission',order:{id:msg.id},target:msg.from},'armed','原站门户提交上下文未就绪',undefined,undefined,60000,undefined,()=>ensurePortalPage('form',stage));
    try{await run({type:'toastMark'});}catch{}
    const out=await run({type:'submitBare',order:{id:msg.id},target:msg.from,expect:msg.to});const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
    if(!out.some(r=>r.submitted)){
     // 只有注入脚本 8 秒没回话时才可能已经点了提交；调整单不在前台、表单还没就绪都发生在点击之前
     if(out.some(r=>r&&r.timeout))throw Error('原站 8 秒没有响应，改回是否已提交不确定（结果不明），勿重复改回，请稍后到原站核对。');
     throw Error(out.some(r=>r&&r.wrongTab)?'“物流状态调整单”不在门户前台，未提交，未改回。':'原站表单还没准备好，未提交，未改回。');
    }
    stage('等待原站点“确定”…');
    // 与批量改状态同一判据：点「确定」后新出现“提交成功”，或调整单标签自动关闭；都没有就报结果不明
    const rs=Date.now(),rtoken='r'+rs.toString(36)+Math.random().toString(36).slice(2,6);
    // 点了提交之后的任何失败都是“结果不明”：工作台据此记历史，提示勿重复改回
    try{
     const hit=await confirmPatiently({type:'confirmSubmit',order:{id:msg.id},target:msg.from,token:rtoken},'原站提交确认未完成',undefined,{command:{type:'submissionComplete',order:{id:msg.id},target:msg.from,token:rtoken},flag:'submissionComplete'},stage);
     await waitDoneSignals(hit,rs,stage);
    }catch(e){
     // 原站明确拒绝（数据不完整、提交失败）= 没改成，照原样报；其余情况提交已发出，按结果不明处理
     if(/结果不明/.test(e.message)||/原站拒绝提交|本单未提交|未改成功|原站返回失败提示/.test(e.message))throw e;
     throw Error(e.message+'；改回提交已发出，结果不明，勿重复改回。');
    }
    return {submitted:true,from:cur,to:msg.from,basis:'提交成功+调整单自动关闭'};
   }
   if(msg.type==='notices'){
    const out=await run({type:'notices'});
    const all=out.flatMap(r=>(r&&r.notices)||[]);
    const seen=new Set();const list=[];
    for(const n of all){const k=n.body+'|'+n.time;if(seen.has(k))continue;seen.add(k);list.push(n);}
    return {notices:list.slice(0,5)};
   }
   if(msg.type==='printDetail'){
    if(msg.flow)await ensureFlowTab(msg.flow);
    const tabsBefore=new Set((await chrome.tabs.query({currentWindow:true})).map(t=>t.id));
    const out=await run({type:'openDetail',id:msg.id});
    const bad=out.find(r=>r.error);if(bad)throw Error(bad.error);
    if(!out.some(r=>r.detailRequested))throw Error('未在流程列表里找到该单号所在行，请先切到对应分类并读取。');
    const {sourceTabId}=await chrome.storage.session.get('sourceTabId');
    await chrome.tabs.update(sourceTabId,{active:true});
    const end=Date.now()+25000;let ready=false;
    while(Date.now()<end){const o=await run({type:'detailFrame'});if(o.some(r=>r.detailFrame)){ready=true;break;}await pause(300);}
    if(!ready)throw Error('事项详情没有在 25 秒内出现，请检查原站标签后重试。');
    await pause(600);
    const p=await run({type:'detailPrint'});
    if(!p.some(r=>r.printRequested))throw Error('详情页没有识别到打印图标，请手动点右上角打印。');
    const end2=Date.now()+10000;let confirmed=false,lastStep='';
    while(Date.now()<end2){
     const c=await run({type:'printConfirm'});
     if(c.some(r=>r.confirmed)){confirmed=true;break;}
     const wait=c.find(r=>r.step);if(wait)lastStep=wait.step;
     await pause(300);
    }
    if(!confirmed)throw Error('已打开打印图标，但“选择打印内容”弹窗未确认'+(lastStep?'（'+lastStep+'）':'')+'，请手动点确定。');
    // 确认后会新开打印页标签：切过去，剩下的一下“打印”由你点
    const end3=Date.now()+12000;let newTab=null;
    while(Date.now()<end3){
     const list=await chrome.tabs.query({currentWindow:true});
     newTab=list.find(t=>!tabsBefore.has(t.id));
     if(newTab){await chrome.tabs.update(newTab.id,{active:true}).catch(()=>{});break;}
     await pause(400);
    }
    return {opened:true,newTab:!!newTab};
   }
   if(msg.type==='statusOf'){
          if(!/^JGKD\d+$/.test(msg.id||''))throw Error('无效单号');
const order=await formOrder(msg.id);
return {id:order.id,status:order.status,order};
    }
if(msg.type==='diagnose'){
    const portalOut=await run({type:'portalState'});
    const portal=portalOut.filter(r=>Array.isArray(r.tabs))[0]||null;
    const rowDumpOut=await run({type:'rowDump'});
    const rowDump=rowDumpOut.filter(r=>r&&r.rowDump);
    const flowOut=await run({type:'flowFrames'});
    const flowFrames=flowOut.filter(r=>r&&r.frame).map(f=>({path:f.path.split('/').pop(),name:pageName(f.path),total:f.total,count:f.count,first:f.first,size:f.size}));
    const flowDebugOut=await run({type:'flowDebug'});
    const flowDebug=flowDebugOut.filter(r=>r&&r.flowDebug).map(r=>({...r,name:pageName(r.path)}));
    const preflightOut=await run({type:'preflight'});const preflight=preflightOut.filter(r=>r&&r.preflight).map(r=>({...r,name:pageName(r.path)}));
    const frameOut=await run({type:'frameReport'});
    const frames=frameOut.filter(r=>r&&r.path).map(r=>({path:r.path,name:pageName(r.path),ready:r.ready,dh:!!r.dh,radios:r.radios||0}));
    let flowProbe=[];try{flowProbe=(await run({type:'flowProbe'})).filter(r=>r&&r.flowProbe).map(r=>({...r,name:pageName(r.path)}));}catch{}
    return {flowProbe,flowTrace:flowTrace.slice(),rowDump,flowDebug,preflight,lastFlowSwitch,version:COMPONENT_VERSION,writes:WRITES_ENABLED,prepared:!!preparedWrite,portal:portal?{tabs:portal.tabs,forms:portal.forms,formActive:portal.formActive,service:portal.service,frames:portal.frames}:null,frames};
   }
   if(msg.type==='openStandardPages')return openStandardPages();
   if(msg.type==='refreshPortal')return refreshPortal();
   if(msg.type==='openFlow'){const {sourceTabId}=await chrome.storage.session.get('sourceTabId');await navigate('flow');await chrome.tabs.update(sourceTabId,{active:true});return {opened:true};}
   throw Error('不支持的操作');
 }).then(async data=>{if(['verify'].includes(msg.type)&&sender.tab?.id&&frontReturnTab===null)await chrome.tabs.update(sender.tab.id,{active:true}).catch(()=>{});respond({ok:true,data});}).catch(async e=>{if(['prepare','submit'].includes(msg.type)){const v=await visNote();if(v)e=Object.assign(Error(e.message+'（'+v+'）'),{rejected:e.rejected});}if(['prepare','submit','verify','beginAll'].includes(msg.type)&&sender.tab?.id&&frontReturnTab===null)await chrome.tabs.update(sender.tab.id,{active:true}).catch(()=>{});respond({ok:false,error:e.message});});return true;
});
