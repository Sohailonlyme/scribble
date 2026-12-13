import assert from 'node:assert/strict';
import {createGameServer} from '../server.mjs';
import {encodeInk,encodeInkStart,decodeInk} from '../public/ink.js';
import {WebSocket} from 'ws';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const server=process.argv[2]?null:createGameServer();
if(server)await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=process.argv[2]||`http://127.0.0.1:${server.address().port}`;
async function post(path,data){
  const response=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await response.json();
  assert.ok(response.ok,result.error);
  return result;
}
const players=[],times=[],sent=[];
let bytes=0,measuring=false;
const act=(i,type,extra={})=>post('action',{...players[i].session,type,...extra});
async function join(i){
  const session=await post('join',{name:'Player'+i,private:!i,room:players[0]?.session.roomId});
  const socket=new WebSocket(base.replace(/^http/,'ws')+'/api/live');
  const inkVersion=i===1?1:i===2?0:2;
  const player={session,socket,ink:0,leak:false,seen:false};
  players[i]=player;
  socket.on('message',(raw,binary)=>{
    const packet=binary?{type:'ink',stroke:decodeInk(new DataView(raw.buffer,raw.byteOffset,raw.byteLength))}:JSON.parse(raw);
    if(measuring)bytes+=raw.length;
    if(raw.includes('secret-test'))player.seen=true;
    if(i>1&&player.seen)player.leak=true;
    if(packet.type==='ink'){
      assert.equal(binary,inkVersion===2||inkVersion===1&&packet.stroke.offset>0);
      times.push(performance.now()-sent[packet.stroke.offset]);
      player.ink+=packet.stroke.points.length;
    }
    if(packet.state)player.state=packet.state;
  });
  await once(socket,'open');
  socket.send(JSON.stringify({...session,liveVersion:2,inkVersion}));
  await once(socket,'message');
}
try{
  await join(0);
  assert.equal(players[0].state.settings.slots,12);
  await Promise.all(Array.from({length:11},(_,i)=>join(i+1)));
  await act(0,'start');
  for(let n=0;n<100&&!players[0].state.choices.length;n++)await delay(25);
  const word=players[0].state.choices[0];
  await act(0,'choose',{word});
  await act(0,'chat',{text:'secret-test'});
  await act(1,'chat',{text:word});
  await act(0,'chat',{text:'fast second message'});
  await act(1,'chat',{text:'secret-test reply'});
  const snapshot=async i=>{
    const params=new URLSearchParams(players[i].session);
    return (await fetch(base+'/api/state?'+params)).json();
  };
  const [artist,solved,unsolved]=await Promise.all([0,1,2].map(snapshot));
  for(const state of [artist,solved]){
    assert.equal(state.messages.filter(m=>m.restricted).length,3);
    assert.ok(state.messages.every(m=>!m.audience));
  }
  assert.ok(!JSON.stringify(unsolved).includes('secret-test'));
  const cpu=process.cpuUsage(),start=performance.now();
  measuring=true;
  const chats=[];
  const first=encodeInkStart(artist.turnId,{
    id:'1234567890abcdef1234567890abcdef',points:[{x:0,y:50}],width:4,color:'#000000',tool:'brush'
  });
  for(let i=0;i<300;i++){
    sent.push(performance.now());
    players[0].socket.send(i?encodeInk(i,[{x:i,y:50}]):first);
    if(i%10===0)chats.push(act(2+(i/10)%10,'chat',{text:'guess '+i}));
    await delay(16);
  }
  await Promise.all(chats);
  for(let n=0;n<200&&players.some(p=>p.ink<300);n++)await delay(25);
  measuring=false;
  const usage=process.cpuUsage(cpu);
  times.sort((a,b)=>a-b);
  console.log({players:players.length,points:players.map(p=>p.ink),bytes,p50:times[Math.floor(times.length*.5)],p95:times[Math.floor(times.length*.95)],...(server?{combinedCPU:(usage.user+usage.system)/(1000*(performance.now()-start)),combinedRSS:process.memoryUsage().rss}:{})});
  assert.ok(players.every(p=>p.ink===300));
  assert.ok(players[0].seen&&players[1].seen,'drawer and successful guesser share chat');
  assert.ok(players.every(p=>!p.leak),'unsolved clients never receive hidden text');
}finally{
  await Promise.allSettled(players.map((p,i)=>act(i,'leave')));
  for(const p of players) p?.socket.terminate();
  server?.close();
}
