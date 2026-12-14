import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {decodeInk} from '../public/ink.js';
import {createGameServer} from '../server.mjs';

const server=createGameServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const pages=await Promise.all([0,1].map(()=>browser.newPage()));
const [artist,guest]=pages;
const errors=[];
let drop,connections=0,binaryFrames=0;
const legacy=process.argv.includes('--json');
const startTimes=[],continuationTimes=[],uploadBytes=[],viewerBytes=[];
const p95=values=>Math.round(values.sort((a,b)=>a-b)[Math.floor(values.length*.95)]);
const emitted=new Map();
try{
  // A viewer without WebRTC must receive the entire drawing over the server.
  await guest.addInitScript(()=>{window.RTCPeerConnection=undefined;});
  for(const page of pages){
    page.on('pageerror',e=>errors.push(e.message));
    await page.routeWebSocket('**/api/live',client=>{
      const upstream=client.connectToServer();
      let closed=false;
      const timers=new Set();
      // 100 ms propagation and 2 KiB/s capacity in each direction; preserve order.
      function wire(destination){
        let strokeId;
        let available=0;
        return data=>{
          if(closed)return;
          if(legacy&&destination===upstream&&typeof data==='string'){
            const hello=JSON.parse(data);
            if(hello.inkVersion)data=JSON.stringify({...hello,inkVersion:0});
          }
          const received=performance.now();
          const binary=Buffer.isBuffer(data);
          const packet=binary?null:JSON.parse(data);
          const part=binary?decodeInk(new DataView(data.buffer,data.byteOffset,data.byteLength)):packet.stroke;
          if(part?.id)strokeId=part.id;
          const keys=part?part.points.map((_,i)=>strokeId+':'+(part.offset+i)):[];
          if(page===artist&&destination===upstream&&part){
            for(const key of keys)emitted.set(key,received);
            if(!part.offset)uploadBytes.push(Buffer.byteLength(data));
          }
          const sample=page===guest&&destination===client&&part;
          if(sample&&binary&&part.offset)binaryFrames++;
          if(sample&&!part.offset)viewerBytes.push(Buffer.byteLength(data));
          available=Math.max(Date.now(),available)+Buffer.byteLength(data)*1000/2048;
          const timer=setTimeout(()=>{
            timers.delete(timer);
            if(!closed){
              destination.send(data);
              if(sample)for(const [i,key] of keys.entries()){
                const times=part.offset+i===0?startTimes:continuationTimes;
                if(emitted.has(key))times.push(performance.now()-emitted.get(key));
              }
            }
          },available-Date.now()+100);
          timers.add(timer);
        };
      }
      const close=()=>{
        if(closed)return;
        closed=true;
        for(const timer of timers)clearTimeout(timer);
        upstream.close();client.close();
      };
      client.onMessage(wire(upstream));upstream.onMessage(wire(client));
      client.onClose(close);upstream.onClose(close);
      if(page===artist){connections++;drop=close;}
    });
  }
  await artist.goto('http://127.0.0.1:'+server.address().port);
  await artist.locator('.button-create').click();
  await artist.locator('.room.show').waitFor();
  await guest.goto(await artist.locator('#input-invite').inputValue());
  await guest.locator('.button-play').click();
  await guest.locator('.room.show').waitFor();
  assert.ok(await guest.locator('#home-direct').evaluate(el=>el.closest('label').hidden));
  await guest.evaluate(()=>{
    const form=document.querySelector('#game-chat .chat-form');
    for(let i=1;i<=20;i++){
      form.querySelector('input').value='rapid '+i;
      form.requestSubmit();
    }
  });
  await artist.getByText('Player: rapid 20',{exact:true}).first().waitFor();
  assert.equal(await guest.locator('#toast.show').count(),0);
  await artist.locator('#button-start-game').click();
  await artist.locator('.words button').first().click();
  await artist.locator('#undo').waitFor();
  const board=await artist.locator('canvas').boundingBox();
  const move=(x,y,steps=1)=>artist.mouse.move(board.x+x*board.width,board.y+y*board.height,{steps});
  const hasPixel=(page,x,y)=>page.waitForFunction(([x,y])=>document.querySelector('canvas').getContext('2d').getImageData(x,y,1,1).data[0]<100,[x,y]);
  // Short marks pay the full stroke header cost each time. Start once both
  // clients have received the drawing phase, so lobby traffic is excluded.
  await guest.locator('#game-rate').waitFor();
  for(let i=1;i<=8;i++){
    await artist.mouse.click(board.x+board.width*i/10,board.y+board.height*.5);
    await artist.waitForTimeout(40);
  }
  await hasPixel(guest,640,300);
  assert.equal(startTimes.length,8);
  console.log(legacy?'JSON':'Compact','8 rapid marks, p95 upload/viewer bytes per start',p95(uploadBytes),p95(viewerBytes),'delivery p95 ms',p95(startTimes));
  assert.ok([...uploadBytes,...viewerBytes].every(bytes=>legacy?bytes>100:bytes<80),'stroke starts use the negotiated format');
  await move(.1,.25);await artist.mouse.down();await move(.72,.25,110);
  await hasPixel(guest,568,150);
  drop();
  await move(.85,.25,20);await artist.mouse.up();
  await move(.1,.65);await artist.mouse.down();await move(.85,.65,20);await artist.mouse.up();
  await hasPixel(guest,660,390);
  await hasPixel(guest,660,150);
  assert.equal(await guest.locator('.ink-preview').count(),0);
  assert.ok(connections>=2);assert.equal(binaryFrames>0,!legacy);
  const images=await Promise.all(pages.map(p=>p.locator('canvas').evaluate(c=>c.toDataURL())));
  assert.equal(images[0],images[1]);
  assert.deepEqual(errors,[]);
  assert.ok(continuationTimes.length);
  console.log(legacy?'JSON':'Compact','simulated continuation delivery p95 ms',p95(continuationTimes));
  console.log('PASS live ink before release, interrupted stroke, second stroke during recovery and pixel-identical canvases on a 2 KiB/s link');
}finally{await browser.close();server.close();}
