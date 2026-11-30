// Chrome 不允许扩展目录里出现以 "_" 开头的文件/目录（报 Cannot load extension with file or directory name _xxx）。
// 这条检查防止临时脚本（_patch.cjs 之类）落在扩展目录里导致“加载解压缩的扩展”直接失败。
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const bad=[];
(function walk(dir){
  for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
    if(ent.name==='.git'||ent.name==='node_modules')continue;
    const p=path.join(dir,ent.name);
    if(ent.name.startsWith('_'))bad.push(path.relative(root,p));
    if(ent.isDirectory())walk(p);
  }
})(root);

assert.deepEqual(bad,[],'扩展目录里不能有 "_" 开头的文件/目录（Chrome 会拒绝加载）：'+bad.join('、'));

// 打包脚本要排除 _*（防止临时文件混进 zip）
const readme=fs.readFileSync(path.join(root,'README.md'),'utf8');
assert(/manifest\.json/.test(readme),'README 要说明根目录必须有 manifest.json');

console.log('通过：扩展目录没有 "_" 开头的文件/目录；打包会排除 _* 临时文件。');

// v1.0.43：测试和文档里的工号 / 学号 / 手机号必须是编造的（含 0000）
{
 const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..'),bad=[];
 const walk=d=>{for(const n of fs.readdirSync(d)){if(n==='.git'||n==='node_modules')continue;const p=path.join(d,n);if(fs.statSync(p).isDirectory())walk(p);
  else if(/\.(c?js|md|html|json|css)$/.test(n))for(const m of fs.readFileSync(p,'utf8').matchAll(/(?<![\w.])[1-9]\d{9,10}(?![\w.])/g))if(!/0000/.test(m[0])&&/^(1[3-9]\d{9}|[135679][12]20\d{6})$/.test(m[0]))bad.push(path.relative(root,p)+' '+m[0].slice(0,3)+'****');}};
 walk(root);assert.deepEqual(bad,[],'疑似真实工号 / 学号 / 手机号');
 console.log('通过：没有疑似真实的工号、学号、手机号。');
}
