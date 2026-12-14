import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createGameServer} from '../server.mjs';

const voice=process.argv.includes('--voice');
const publicRoom=process.argv.includes('--public');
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
      // Either peer can initiate the connection. Observe both ends before
      // drawing, then close the viewer's side to simulate a lost link.
      const watch=channel=>{
        if(channel.label==='ink-preview-v1')window.previewChannel=channel;
      };
      window.RTCPeerConnection=class extends RTCPeerConnection{
        constructor(...args){
          super(...args);
          this.addEventListener('datachannel',event=>watch(event.channel));
        }
        createDataChannel(...args){
          const channel=super.createDataChannel(...args);
          watch(channel);
          return channel;
        }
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
  assert.ok(await artist.locator('#home-direct').isChecked());
  await artist.locator(publicRoom?'.button-play':'.button-create').click();
  await artist.locator('.room.show').waitFor();
  await guest.goto(publicRoom?'http://127.0.0.1:'+server.address().port:await artist.locator('#input-invite').inputValue());
  assert.ok(await guest.locator('#home-direct').isChecked());
  await guest.locator('.button-play').click();
  await guest.locator('.room.show').waitFor();
  if(voice){
    for(const page of pages){
      await page.locator('.voice-toggle').click();
      await page.locator('.voice-join').click();
      await page.locator('.voice-mute').waitFor();
      await page.locator('.voice-toggle').click();
    }
  }
  await artist.locator('#button-start-game').click();
  await artist.locator('.words button').first().click();
  await guest.locator('#game-rate').waitFor();
  await Promise.all(pages.map(page=>page.waitForFunction(
    ()=>window.previewChannel?.readyState==='open',null,{timeout:8000})));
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
  await guest.evaluate(()=>window.previewChannel.close());
  await artist.waitForFunction(()=>window.previewChannel.readyState==='closed');
  hold=false;
  for(const deliver of held)deliver();
  await artist.mouse.move(box.x+box.width*.875,box.y+box.height*.5,{steps:4});
  await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d')
    .getImageData(700,300,1,1).data[0]===0&&!document.querySelector('canvas.ink-preview'));
  await artist.mouse.up();
  const [local,remote]=await images();
  assert.ok(local===remote,'server fallback mid-stroke must produce identical canvases');
  await artist.locator('#game-settings').click();
  assert.ok(await artist.locator('#pref-direct').isChecked());
  await artist.locator('#pref-direct').uncheck();
  await artist.waitForFunction(()=>!document.querySelector('#pref-direct').disabled);
  assert.equal(await artist.locator('#pref-direct').isChecked(),false);
  await artist.locator('#modal .close').click();
  if(voice){
    await artist.locator('.voice-toggle').click();
    await artist.locator('.voice-join').click();
    await guest.waitForFunction(()=>!document.querySelector('.voice-audio audio'));
  }
  await artist.mouse.click(box.x+box.width*.5,box.y+box.height*.75);
  await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d')
    .getImageData(400,450,1,1).data[0]===0);
  assert.equal(await guest.locator('canvas.ink-preview').count(),0);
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
  await artist.goto('http://127.0.0.1:'+server.address().port);
  assert.equal(await artist.locator('#home-direct').isChecked(),false,'opt-out survives reload');
  assert.deepEqual(errors,[]);
  console.log('PASS',publicRoom?'public':'private',voice?'with voice':'without voice',
    'default direct preview, mid-stroke channel loss, server fallback, synchronized undo and saved opt-out');
}finally{
  await browser.close();
  server.close();
}
