import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {WebSocket} from 'ws';

const cwd=new URL('../',import.meta.url);
async function startServer(port){
  const entry="import {createGameServer} from './server.mjs';const s=createGameServer();s.listen(Number(process.argv[1]),'127.0.0.1',()=>process.send(s.address().port));";
  const child=spawn(process.execPath,['--input-type=module','-e',entry,String(port)],{
    cwd,stdio:['ignore','ignore','inherit','ipc']
  });
  const [bound]=await once(child,'message',{signal:AbortSignal.timeout(10000)});
  return {child,port:bound};
}
async function stop(child){
  if(child.exitCode!==null||child.signalCode)return;
  const exit=once(child,'exit');
  child.kill('SIGKILL');
  await exit;
}
async function fullRoom(base){
  const child=spawn(process.execPath,['tests/room-load.mjs',base],{cwd,stdio:['ignore','pipe','inherit']});
  let output='';
  child.stdout.on('data',s=>output+=s);
  const [code]=await once(child,'exit');
  assert.equal(code,0,output);
  return output.match(/p95: ([\d.]+)/)?.[1];
}

let {child,port}=await startServer(0);
const base='http://127.0.0.1:'+port;
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  await page.locator('.button-create').click();
  await page.locator('.room.show').waitFor();
  const session=await page.evaluate(()=>JSON.parse(sessionStorage.skribblSession));
  const rooms=await Promise.allSettled(Array.from({length:4},()=>fullRoom(base)));
  for(const result of rooms)assert.equal(result.status,'fulfilled',String(result.reason));
  console.log('Four full rooms, 48 simultaneous players, 14,400 point deliveries. Room p95 ms:',rooms.map(r=>Math.round(r.value)));
  await page.locator('#button-start-game').click();
  await page.locator('.words button').first().click();
  const box=await page.locator('canvas').boundingBox();
  await page.mouse.move(box.x+50,box.y+50);await page.mouse.down();
  await page.mouse.move(box.x+120,box.y+100,{steps:10});
  await stop(child);
  ({child}=await startServer(port));
  await page.mouse.up();
  await page.locator('.button-create').waitFor({timeout:30000});
  assert.equal(await page.evaluate(()=>sessionStorage.skribblSession),undefined);
  await page.locator('.button-create').click();
  await page.locator('.room.show').waitFor();
  const fresh=await page.evaluate(()=>JSON.parse(sessionStorage.skribblSession));
  assert.notEqual(fresh.roomId,session.roomId);
  const socket=new WebSocket(base.replace('http','ws')+'/api/live');
  await once(socket,'open');socket.send(JSON.stringify(fresh));await once(socket,'message');socket.terminate();
  assert.deepEqual(errors,[]);
  console.log('Forced server exit mid-stroke. The browser left the expired session and joined a fresh room on the restarted server.');
}finally{await browser.close();await stop(child);}
