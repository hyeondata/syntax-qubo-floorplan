// 빌드한 정적 사이트와 전용 브라우저를 같은 컴퓨터에서만 실행한다.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspectSite } from './site-result.mjs';
import { runQuery } from '../src/scripts/free-outline.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const args=process.argv.slice(2);
const specified=args[0]==='--stage23';
const stage23=specified ? args.splice(0,2)[1] : 'ml';
if (!['base','ml'].includes(stage23)) throw Error('배치 방식은 base 또는 ml이어야 합니다.');
const hand=args[0]==='--hand' && args.length===2 ? args.splice(0,2)[1] : undefined;
function input() {
  if (!args.length) return join(root,'data','hand-outlines.json');
  if (args.length!==2 || args[0]!=='--local' || !/^[\p{L}\d_-]+\.json$/u.test(args[1]))
    throw Error('로컬 입력은 --local 옵션 뒤에 JSON 파일 이름 하나를 넣으세요.');
  const dir=join(root,'data','local');
  const path=realpathSync(join(dir,args[1]));
  if (realpathSync(dir)!==dir || !path.startsWith(dir+sep)) throw Error('입력 폴더 밖의 파일입니다.');
  return path;
}
const {cases:all}=JSON.parse(readFileSync(input(),'utf8'));
const cases=hand===undefined ? all : all.filter(c=>c.unit===hand);
if (!Array.isArray(cases) || !cases.length) throw Error('cases 배열에 외곽이 필요합니다.');
const dist=realpathSync(join(root,'dist'));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css',
  '.wasm':'application/wasm','.svg':'image/svg+xml','.json':'application/json'};
const server=createServer((req,res)=>{
  try {
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    const path=realpathSync(join(dist,pathname,pathname.endsWith('/')?'index.html':''));
    if (!path.startsWith(dist+sep) || !statSync(path).isFile()) throw Error();
    const body=readFileSync(path);
    res.writeHead(200,{'content-type':types[extname(path)]??'application/octet-stream','cache-control':'no-store'});
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const profile=mkdtempSync(join(tmpdir(),'hand-'));
const chrome=spawn(process.env.CHROME||'google-chrome',[
  '--headless=new','--no-first-run','--disable-sync','--disable-background-networking',
  '--disable-gpu','--remote-debugging-pipe','--user-data-dir='+profile,'about:blank'
],{stdio:['ignore','ignore','ignore','pipe','pipe']});
const stopped=once(chrome,'close').catch(()=>{});
const waiting=new Map();
let seq=0, buffer='';
chrome.stdio[4].setEncoding('utf8').on('data',chunk=>{
  buffer+=chunk;
  for (let i;(i=buffer.indexOf('\0'))>=0;) {
    const msg=JSON.parse(buffer.slice(0,i));
    buffer=buffer.slice(i+1);
    waiting.get(msg.id)?.(msg);
  }
});
function failPending() {
  for (const done of waiting.values()) done({error:true});
}
chrome.on('error', failPending);
chrome.on('close', failPending);
chrome.stdio[3].on('error', failPending);
function send(method,params={},sessionId=undefined) {
  return new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>done({error:true}),20000);
    function done(msg) {
      clearTimeout(timer);
      waiting.delete(id);
      if (msg.error) reject(Error('브라우저 명령에 실패했습니다. '+method));
      else resolve(msg.result);
    }
    waiting.set(id,done);
    chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
  });
}
async function run(outline) {
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  try {
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const q=new URLSearchParams(runQuery({...outline,stage23,seed:1,det:true,south:outline.south??'down'}));
    if (!specified) q.delete('stage23'); // 방식이 없는 실행 주소에서도 M0를 쓰는지 검사한다.
    await send('Page.navigate',{url:base+'/free/run/?'+q},sessionId);
    const start=Date.now();
    while (Date.now()-start<3_600_000) {
      await sleep(500);
      const expression = `(${inspectSite.toString()})(window.__freeLog, !!document.querySelector('[data-final] svg'), '${stage23}')`;
      const out=await send('Runtime.evaluate',{returnByValue:true,expression:
        expression+" ?? (document.querySelector('[data-status]')?.textContent.startsWith('오류') ? {valid:false,pass:false} : null)"},sessionId);
      if (out.exceptionDetails) throw Error('사이트 검사 중 오류가 발생했습니다.');
      if (out.result?.value) return out.result.value;
    }
    return {valid:false,pass:false};
  } finally { await send('Target.closeTarget',{targetId}); }
}
try {
  let valid=0,passed=0;
  for (const c of cases) {
    const result=await run(c);
    if (result.valid) valid++;
    if (result.pass) passed++;
  }
  console.log(stage23+' 도면·문 연결·SVG 확인 '+valid+'/'+cases.length+' · 최종 점검 통과 '+passed+'/'+cases.length);
  if (valid!==cases.length || (stage23==='ml' && passed!==cases.length)) process.exitCode=1;
} finally {
  if (chrome.pid && chrome.exitCode===null && chrome.signalCode===null) {
    await send('Browser.close').catch(()=>chrome.kill());
  }
  await stopped;
  server.close();
  rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
