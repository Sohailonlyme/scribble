import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createGameServer} from '../server.mjs';

const voice=process.argv.includes('--voice');
const server=createGameServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({
  executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']
});
const pages=await Promise.all([browser.newPage(),browser.newPage()]);
const [artist,guest]=pages;
const errors=[];
const held=[];
let hold=false;
const board=page=>page.locator('#game-canvas canvas:not(.ink-preview)');
const images=()=>Promise.all(pages.map(page=>board(page).evaluate(canvas=>canvas.toDataURL())));
try{
  for(const page of pages){
    page.on('pageerror',error=>errors.push(error.message));
    if(voice)await page.context().grantPermissions(['microphone']);
    await page.addInitScript(()=>{
      const send=RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send=function(data){
        if(this.label==='ink-preview-v1')window.previewSent=true;
        return send.call(this,data);
      };
      const create=RTCPeerConnection.prototype.createDataChannel;
      RTCPeerConnection.prototype.createDataChannel=function(...args){
        const channel=create.apply(this,args);
        channel.addEventListener('open',()=>window.channelOpen=true);
        return channel;
      };
    });
  }
  // Buffer everything after the first stroke, including ticks, to keep revisions ordered.
  await guest.routeWebSocket('**/api/live',client=>{
    const upstream=client.connectToServer();
    upstream.onMessage(data=>{
      if(hold&&(held.length||Buffer.isBuffer(data)||JSON.parse(data).type==='ink')){
        held.push(()=>client.send(data));
      }else client.send(data);
    });
  });
  await artist.goto('http://127.0.0.1:'+server.address().port);
  await artist.locator('.button-create').click();
  await artist.locator('.room.show').waitFor();
  await guest.goto(await artist.locator('#input-invite').inputValue());
  await guest.locator('.button-play').click();
  await guest.locator('.room.show').waitFor();
  for(const page of pages){
    if(voice){
      await page.locator('.voice-toggle').click();
      await page.locator('.voice-join').click();
      await page.locator('.voice-mute').waitFor();
      await page.locator('.voice-toggle').click();
    }else{
      await page.locator('#game-settings').click();
      await page.locator('#pref-direct').check();
      await page.waitForFunction(()=>!document.querySelector('#pref-direct').disabled);
      await page.locator('#modal .close').click();
    }
  }
  await artist.locator('#button-start-game').click();
  await artist.locator('.words button').first().click();
  await guest.locator('#game-rate').waitFor();
  await Promise.any(pages.map(page=>page.waitForFunction(()=>window.channelOpen,null,{timeout:8000})));
  for(const page of pages)assert.equal(await page.locator('.voice-audio audio').count(),voice?1:0);
  const box=await board(artist).boundingBox();
  await artist.mouse.move(box.x+box.width*.25,box.y+box.height*.5);
  hold=true;
  await artist.mouse.down();
  await artist.mouse.move(box.x+box.width*.75,box.y+box.height*.5,{steps:8});
  await guest.waitForFunction(()=>document.querySelector('canvas.ink-preview')
    ?.getContext('2d').getImageData(400,300,1,1).data[3]===255,null,{timeout:2000});
  assert.ok(held.length,'server ink is delayed');
  assert.equal(await board(guest).evaluate(c=>c.getContext('2d').getImageData(400,300,1,1).data[0]),255);
  await artist.mouse.up();
  hold=false;
  for(const deliver of held)deliver();
  await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d')
    .getImageData(600,300,1,1).data[0]===0&&!document.querySelector('canvas.ink-preview'));
  const [local,remote]=await images();
  assert.ok(local===remote,'server confirmation must produce identical canvases');
  assert.ok(await artist.evaluate(()=>window.previewSent));
  if(voice){
    await artist.locator('.voice-toggle').click();
    await artist.locator('.voice-join').click();
    await guest.waitForFunction(()=>!document.querySelector('.voice-audio audio'));
  }else{
    await artist.locator('#game-settings').click();
    await artist.locator('#pref-direct').uncheck();
    await artist.waitForFunction(()=>!document.querySelector('#pref-direct').disabled);
    await artist.locator('#modal .close').click();
  }
  await artist.evaluate(()=>window.previewSent=false);
  await artist.mouse.click(box.x+box.width*.5,box.y+box.height*.75);
  await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d')
    .getImageData(400,450,1,1).data[0]===0);
  assert.equal(await guest.locator('canvas.ink-preview').count(),0);
  assert.equal(await artist.evaluate(()=>window.previewSent),false);
  await artist.mouse.move(box.x+box.width*.5,box.y+box.height*.25);
  await artist.mouse.down();
  await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d')
    .getImageData(400,150,1,1).data[0]===0);
  await artist.keyboard.press('u');
  await artist.mouse.up();
  for(const page of pages)await page.waitForFunction(()=>document.querySelector('canvas').getContext('2d')
    .getImageData(400,150,1,1).data[0]===255);
  const [afterUndo,other]=await images();
  assert.ok(afterUndo===other,'undo during a stroke must reach both players');
  assert.deepEqual(errors,[]);
  console.log('PASS direct preview before server delivery, pixel-identical confirmation and drawing after disabling the direct connection');
}finally{
  await browser.close();
  server.close();
}
