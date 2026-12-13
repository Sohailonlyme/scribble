import {WebSocketServer,WebSocket} from 'ws';
import {encodeInk,encodeInkStart,decodeInk} from './public/ink.js';
import http from 'node:http';
import {readFile,appendFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('./public/',import.meta.url));
import {createGameEngine,defaults,id} from './game-core.mjs';
export function createGameServer({tickMs=1000,revealSeconds=5}={}){
 const rooms=new Map();
 const {mask,visibleTo,clientMessage,draw,editCanvas,view,advancePhase,remove,message,action}=createGameEngine({rooms,broadcast,revealSeconds,report:record=>appendFile(new URL('./reports.jsonl',import.meta.url),JSON.stringify(record)+'\n')});
 // Serialize shared events once. Only snapshots contain player-specific state.
 function broadcast(r,full=false,packet=null,eligible=null){
   r.revision=(r.revision||0)+1;
   let data,packed;
   const wireText=()=>data??=JSON.stringify({...packet,revision:r.revision});
   const part=packet?.type==='ink'&&packet.stroke;
   // Older clients may use arbitrary stroke ids or fractional coordinates.
   const packable=part&&(part.offset||/^[0-9a-f]{32}$/.test(part.id))&&
     part.points.every(p=>Number.isInteger(p.x)&&Number.isInteger(p.y));
   for(const player of r.players.values()){
     if(eligible&&!eligible(player))continue;
     for(const client of player.streams){
       if(client.writableLength>4*1024*1024){client.destroy();continue;}
       const incremental=packet?.type==='edit'?client.inkVersion===2:client.incremental;
       if(packet&&(incremental||client.send&&packet.type==='ink')){
         if(packable&&client.inkVersion>=(part.offset?1:2)){
           packed??=part.offset?encodeInk(part.offset,part.points,r.revision):encodeInkStart(r.turnId,part,r.revision);
           client.send(packed);
         }else if(client.send)client.send(wireText());
         else client.write(`event: packet\ndata: ${wireText()}\n\n`);
         continue;
       }
       const state=view(r,player);
       if(client.send||client.incremental){
         if(!full&&r.phase!=='choosing')delete state.strokes;
         if(client.incremental)delete state.signals;
       }
       if(client.send)client.send(JSON.stringify({type:'state',state}));
       else client.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
     }
   }
 }
 function ink(r,delta){
   const {id,offset,points}=delta;
   if(points.length)broadcast(r,false,{type:'ink',stroke:offset?{id,offset,points}:delta});
 }
 function canvasEdited(r,edit){
   // Older clients still need the full snapshot after an undo or clear.
   broadcast(r,true,{type:'edit',edit,turnId:r.turnId});
 }
 function speaking(r,p,active){
   broadcast(r,false,{type:'speaking',id:p.id,active});
 }
 async function handleAction(r,p,b){
   const previous=r.messages.at(-1);
   const lastSignal=r.signals?.at(-1);
   const result=await action(r,p,b);
   if(b.type==='draw'){
     if(result)ink(r,result);
     return;
   }
   if(b.type==='signal'){
     const signal=r.signals?.at(-1);
     if(signal!==lastSignal)broadcast(r,false,{type:'signal',signal},x=>x.id===signal.to);
   }else if(b.type==='speaking'){
     speaking(r,p,!!p.speakingAt);
   }else if(b.type==='chat'&&r.messages.at(-1)?.kind!=='correct'&&r.messages.at(-1)?.kind!=='answer'){
     const start=previous?r.messages.indexOf(previous)+1:0;
     for(const item of r.messages.slice(start)){
       broadcast(r,false,{type:'chat',message:clientMessage(item)},x=>visibleTo(item,x));
     }
   }else if(b.type==='undo'||b.type==='clear'){
     canvasEdited(r,b.type);
   }else if(b.type!=='leave'){
     broadcast(r);
   }
 }
 const sockets=new WebSocketServer({noServer:true,maxPayload:64000});
 const heartbeat=setInterval(()=>{
   for(const socket of sockets.clients){
     if(!socket.alive){socket.terminate();continue;}
     socket.alive=false;
     socket.ping();
   }
 },25000);
 heartbeat.unref();
 sockets.on('connection',socket=>{
   socket.alive=true;
   socket.on('pong',()=>{socket.alive=true;});
   let room,player,activeStroke,activeTurn;
   function acceptStroke(stroke,turnId){
     if(turnId&&turnId!==room.turnId)throw Error('Turn expired');
     const delta=draw(room,player,stroke);
     activeStroke=room.strokes.at(-1);
     activeTurn=room.turnId;
     ink(room,delta);
   }
   const authTimeout=setTimeout(()=>socket.terminate(),10000);
   const client={
     send(data){
       if(socket.readyState!==WebSocket.OPEN)return;
       if(socket.bufferedAmount>4*1024*1024)return socket.terminate();
       socket.send(data);
     },
     write(){client.send(JSON.stringify({type:'removed'}));},
     end(){socket.close();}
   };
   socket.on('error',()=>socket.terminate());
   socket.on('close',()=>{
     clearTimeout(authTimeout);
     if(player){player.streams.delete(client);player.lastSeen=Date.now();}
   });
   socket.on('message',(raw,binary)=>{
     try{
       if(binary){
         if(!player||!client.inkVersion||room.players.get(player.id)!==player)throw Error('Invalid session');
         const part=decodeInk(new DataView(raw.buffer,raw.byteOffset,raw.byteLength));
         if(!part.offset&&client.inkVersion===2)return acceptStroke(part,part.turnId);
         if(!part.offset||!activeStroke||activeStroke.tool==='fill'||activeTurn!==room.turnId||room.strokes.at(-1)!==activeStroke)throw Error('Invalid continuation');
         const {id,color,width,tool}=activeStroke;
         ink(room,draw(room,player,{id,color,width,tool,offset:part.offset,points:part.points}));
         return;
       }
       const data=JSON.parse(raw);
       if(!player){
         room=rooms.get(data.roomId);
         const member=room?.players.get(data.playerId);
         if(!member||member.token!==data.token)return socket.close(1008);
         clearTimeout(authTimeout);
         player=member;
         client.inkVersion=[1,2].includes(data.inkVersion)?data.inkVersion:0;
         client.incremental=data.liveVersion===2;
         const direct=room.private&&client.inkVersion===2&&data.direct===true;
         const changed=!!player.direct!==direct;
         player.direct=direct;
         player.streams.add(client);
         client.send(JSON.stringify({type:'state',state:view(room,player),inkVersion:client.inkVersion}));
         if(changed)broadcast(room,false,null,peer=>peer!==player);
         return;
       }
       if(room.players.get(player.id)!==player)return socket.close(1008);
       if(data.type==='draw'){
         acceptStroke(data.stroke,data.turnId);
       }else if(data.type==='undo'||data.type==='clear'){
         editCanvas(room,player,data.type);
         canvasEdited(room,data.type);
       }
     }catch{
       if(!player)return socket.close(1008);
       client.send(JSON.stringify({type:'reset',state:view(room,player)}));
     }
   });
 });
 const timer=setInterval(()=>{
   const now=Date.now();
   for(const r of rooms.values()){
     for(const p of r.players.values()){
       if(!p.streams.size&&now-p.lastSeen>60000)remove(r,p);
       else if(p.speakingAt&&now-p.speakingAt>=3500){
         p.speakingAt=0;
         speaking(r,p,false);
       }
     }
     if(!['choosing','drawing','reveal','results'].includes(r.phase))continue;
     if(--r.timeLeft>0){
       broadcast(r,false,{type:'tick',timeLeft:r.timeLeft,mask:mask(r)});
       continue;
     }
     advancePhase(r);
     broadcast(r,r.phase==='lobby');
   }
 },tickMs);
 timer.unref();
 async function body(req){let s='';for await(const c of req){s+=c;if(s.length>250000)throw Error('Request too large');}return JSON.parse(s||'{}');}
 const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');const json=(v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};try{
 if(url.pathname==='/healthz' && (req.method==='GET' || req.method==='HEAD')) return json({ok:true});
 if(req.method==='POST'&&url.pathname==='/api/join'){const b=await body(req);let r=b.room?rooms.get(b.room):!b.private?[...rooms.values()].find(r=>!r.private&&r.players.size<r.settings.slots&&r.settings.language===Number(b.language||0)):null;if(b.room&&!r)return json({error:'Room not found'},404);if(!r){r={id:id(),private:!!b.private,players:new Map(),settings:{...defaults,language:Number(b.language||0)},phase:'lobby',round:1,timeLeft:0,drawerId:null,word:'',choices:[],strokes:[],messages:[],likes:{},banned:new Set()};rooms.set(r.id,r);}if(r.players.size>=r.settings.slots)return json({error:'Room is full'},409);const identity=String(b.clientId||id()).slice(0,100);if(r.banned.has(identity))return json({error:'You are banned from this room'},403);const p={id:id(),token:id(),name:String(b.name||'Player').slice(0,21),avatar:Array.isArray(b.avatar)?b.avatar.slice(0,3):[0,0,0],score:0,guessed:false,streams:new Set(),lastSeen:Date.now(),votes:new Set(),identity};r.players.set(p.id,p);r.hostId??=p.id;message(r,`${p.name} joined the room!`,'join');broadcast(r);return json({playerId:p.id,token:p.token,roomId:r.id,transport:'ws'});}
 if(url.pathname.startsWith('/api/')){const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);const r=rooms.get(b.roomId||b.room);const p=r?.players.get(b.playerId||b.player);if(!p||p.token!==b.token)return json({error:'Session expired'},403);p.lastSeen=Date.now();if(url.pathname==='/api/events'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});res.incremental=b.liveVersion==='2';
 res.on('error',()=>res.destroy());
 p.streams.add(res);res.write(`event: state\ndata: ${JSON.stringify(view(r,p))}\n\n`);req.on('close',()=>{p.streams.delete(res);p.lastSeen=Date.now();});return;}if(url.pathname==='/api/state')return json(view(r,p));if(url.pathname!=='/api/action')return json({error:'Not found'},404);
 await handleAction(r,p,b);return json({ok:true});}
 if(req.method!=='GET')return json({error:'Not found'},404);const path=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!path.startsWith(root))return json({error:'Forbidden'},403);try{const data=await readFile(path);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.gif':'image/gif','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.mp3':'audio/mpeg','.ogg':'audio/ogg','.ttf':'font/ttf'})[extname(path)]||'application/octet-stream'});res.end(data);}catch{return json({error:'Not found'},404);}
 }catch(e){json({error:e.message},e.status||400);}});server.on('upgrade',(req,socket,head)=>{
   if(req.url!=='/api/live')return socket.destroy();
   sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws));
 });
 server.on('close',()=>{clearInterval(timer);clearInterval(heartbeat);});return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.RENDER === 'true' ? '0.0.0.0' : process.env.HOST || '127.0.0.1';
  createGameServer().listen(port, host, () => console.log(`Listening on http://${host}:${port}`));
}
