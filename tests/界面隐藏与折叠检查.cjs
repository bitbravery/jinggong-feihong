// v0.9.200：前端隐藏「读取日期段」入口；侧栏折叠（图标模式）要显示「重要提示」图标。
const assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const live=fs.readFileSync(__dirname+'/../live.js','utf8');
const css=fs.readFileSync(__dirname+'/../style.css','utf8');

// 1) 日期段入口已隐藏
assert(!html.includes('readFlowByDate'),'前端不应再有「读取日期段」按钮');
assert(!html.includes('id="flowFrom"'),'日期框也应一并隐藏');
assert(!live.includes("$('readFlowByDate')"),'前端不应再绑定日期段按钮');
assert(!/FeiHongDates\.selected\(\$\('flowFrom'\)/.test(live),'日期段处理函数应移除');
// 读取前 N 页仍保留
assert(!html.includes('readFlowPages')&&!html.includes('data-view="flow"'),'v1.0.44：「流程办理」页已删除');
assert(live.includes("$('diagnose').hidden=v!=='tips'"),'诊断移到「重要提示」页，不能跟着流程页一起消失');

// 2) 折叠后图标：四个原有 + 重要提示
for(const v of ['orders','settings','history','tips']){
  assert(css.includes(`[data-view=${v}]:before`),'折叠模式缺少图标：'+v);
}
assert(/\[data-view=tips\]:before\{content:'⚠'\}/.test(css),'「重要提示」折叠图标应为 ⚠');

// v0.9.205：撤回 0.9.202 的整页横向滚动限制（用户要求）
assert(!/html,body\{overflow-x:hidden\}/.test(css),'不再强制整页禁止横向滚动');
// 表格自适应宽度
assert(/\.style\.width='100%'/.test(fs.readFileSync(__dirname+'/../table-layout.js','utf8')),'快件表要始终撑满容器');
console.log('通过：读取日期段入口已隐藏；折叠模式下「重要提示」图标已补齐。');
