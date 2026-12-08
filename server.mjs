import {WebSocketServer,WebSocket} from 'ws';
import http from 'node:http';
import {readFile,appendFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('./public/',import.meta.url));
import {createGameEngine,defaults,id} from './game-core.mjs';
export function createGameServer({tickMs=1000,revealSeconds=5}={}){
 const rooms=new Map();
 const {draw,editCanvas,view,next,choose,reveal,remove,message,action}=createGameEngine({rooms,broadcast,revealSeconds,report:record=>appendFile(new URL('./reports.jsonl',import.meta.url),JSON.stringify(record)+'\n')});
 function broadcast(r,full=false,delta=null){
   r.revision=(r.revision||0)+1;
   const ink=delta&&JSON.stringify({type:'ink',revision:r.revision,stroke:delta});
   for(const player of r.players.values()){
     for(const client of player.streams){
       if(client.send&&ink){client.send(ink);continue;}
       const state=view(r,player);
       if(client.send){
         if(!full&&r.phase!=='choosing')delete state.strokes;
         client.send(JSON.stringify({type:'state',state}));
       }else client.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
     }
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
   let room,player;
   const authTimeout=setTimeout(()=>socket.terminate(),10000);
   const client={
     send(data){if(socket.readyState===WebSocket.OPEN)socket.send(data);},
     write(){client.send(JSON.stringify({type:'removed'}));},
     end(){socket.close();}
   };
   socket.on('error',()=>socket.terminate());
   socket.on('close',()=>{
     clearTimeout(authTimeout);
     if(player){player.streams.delete(client);player.lastSeen=Date.now();}
   });
   socket.on('message',raw=>{
     try{
       const data=JSON.parse(raw);
       if(!player){
         room=rooms.get(data.roomId);
         const member=room?.players.get(data.playerId);
         if(!member||member.token!==data.token)return socket.close(1008);
         clearTimeout(authTimeout);
         player=member;
         player.streams.add(client);
         client.send(JSON.stringify({type:'state',state:view(room,player)}));
         return;
       }
       if(room.players.get(player.id)!==player)return socket.close(1008);
       if(data.type==='draw'){
         const delta=draw(room,player,data.stroke);
         if(delta.points.length)broadcast(room,false,delta);
       }else if(data.type==='undo'||data.type==='clear'){
         editCanvas(room,player,data.type);
         broadcast(room,true);
       }
     }catch{
       if(!player)return socket.close(1008);
       client.send(JSON.stringify({type:'reset',state:view(room,player)}));
     }
   });
 });
 const timer=setInterval(()=>{for(const r of rooms.values()){for(const p of [...r.players.values()])if(!p.streams.size&&Date.now()-p.lastSeen>60000)remove(r,p);if(['choosing','drawing','reveal'].includes(r.phase)){if(--r.timeLeft<=0){if(r.phase==='choosing')choose(r,r.choices[0]);else if(r.phase==='drawing')reveal(r);else next(r);}}broadcast(r);}},tickMs);timer.unref();
 async function body(req){let s='';for await(const c of req){s+=c;if(s.length>250000)throw Error('Request too large');}return JSON.parse(s||'{}');}
 const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');const json=(v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};try{
 if(url.pathname==='/healthz' && (req.method==='GET' || req.method==='HEAD')) return json({ok:true});
 if(req.method==='POST'&&url.pathname==='/api/join'){const b=await body(req);let r=b.room?rooms.get(b.room):!b.private?[...rooms.values()].find(r=>!r.private&&r.players.size<r.settings.slots&&r.settings.language===Number(b.language||0)):null;if(b.room&&!r)return json({error:'Room not found'},404);if(!r){r={id:id(),private:!!b.private,players:new Map(),settings:{...defaults,language:Number(b.language||0)},phase:'lobby',round:1,timeLeft:0,drawerId:null,word:'',choices:[],strokes:[],messages:[],likes:{},banned:new Set()};rooms.set(r.id,r);}if(r.players.size>=r.settings.slots)return json({error:'Room is full'},409);const identity=String(b.clientId||id()).slice(0,100);if(r.banned.has(identity))return json({error:'You are banned from this room'},403);const p={id:id(),token:id(),name:String(b.name||'Player').slice(0,21),avatar:Array.isArray(b.avatar)?b.avatar.slice(0,3):[0,0,0],score:0,guessed:false,streams:new Set(),lastSeen:Date.now(),votes:new Set(),identity};r.players.set(p.id,p);r.hostId??=p.id;message(r,`${p.name} joined the room!`,'join');broadcast(r);return json({playerId:p.id,token:p.token,roomId:r.id,transport:'ws'});}
 if(url.pathname.startsWith('/api/')){const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);const r=rooms.get(b.roomId||b.room);const p=r?.players.get(b.playerId||b.player);if(!p||p.token!==b.token)return json({error:'Session expired'},403);p.lastSeen=Date.now();if(url.pathname==='/api/events'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});p.streams.add(res);res.write(`event: state\ndata: ${JSON.stringify(view(r,p))}\n\n`);req.on('close',()=>{p.streams.delete(res);p.lastSeen=Date.now();});return;}if(url.pathname==='/api/state')return json(view(r,p));if(url.pathname!=='/api/action')return json({error:'Not found'},404);
 await action(r,p,b);broadcast(r,['draw','undo','clear'].includes(b.type));return json({ok:true});}
 if(req.method!=='GET')return json({error:'Not found'},404);const path=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!path.startsWith(root))return json({error:'Forbidden'},403);try{const data=await readFile(path);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.gif':'image/gif','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.mp3':'audio/mpeg','.ogg':'audio/ogg','.ttf':'font/ttf'})[extname(path)]||'application/octet-stream'});res.end(data);}catch{return json({error:'Not found'},404);}
 }catch(e){json({error:e.message},400);}});server.on('upgrade',(req,socket,head)=>{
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
