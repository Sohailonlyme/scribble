import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright-core';
import {createGameServer} from '../server.mjs';

const live=process.env.SCRIBBLE_TEST_URL;
const server=live?null:createGameServer();
if(server)await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
try{
  await page.goto(live||'http://127.0.0.1:'+server.address().port);
  await page.locator('.button-create').tap();
  await page.locator('.room.show').waitFor();
  await page.locator('#button-start-game').tap();
  await page.locator('.words button').first().tap();
  await page.locator('#undo').waitFor();
  const input=page.getByRole('textbox',{name:'Message or guess'});
  for(const [width,height,visible] of [[320,568,258],[390,844,420],[430,932,500],[844,390,180],[768,1024,570]]){
    await page.setViewportSize({width,height});
    await page.waitForTimeout(100);
    const geometry=()=>page.evaluate(()=>['#game-bar','#game-canvas','#game-players','.chat-content'].map(s=>{
      const r=document.querySelector(s).getBoundingClientRect();
      return {x:r.x,y:r.y,w:r.width,h:r.height};
    }));
    const before=await geometry();
    await input.tap();
    await input.fill('draft '+width);
    await page.setViewportSize({width,height:visible});
    await page.waitForFunction(()=>document.documentElement.classList.contains('mobile-keyboard-open'));
    assert.equal(await input.inputValue(),'draft '+width);
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    const after=await geometry();
    for(const i of [0,1]){
      for(const key of ['x','y','w','h'])assert.ok(Math.abs(before[i][key]-after[i][key])<=2,JSON.stringify({width,visible,before,after}));
    }
    assert.ok(after[2].h>=32&&after[3].h>=36);
    await page.locator('#game-players .player').first().scrollIntoViewIfNeeded();
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    assert.ok(await input.evaluate(el=>el.getBoundingClientRect().bottom<=visualViewport.offsetTop+visualViewport.height+1));
    await page.getByRole('button',{name:'Send',exact:true}).tap();
    await page.locator('.chat-content p').filter({hasText:'draft '+width}).waitFor();
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    assert.ok(await page.locator('.chat-content p').last().evaluate(el=>el.getBoundingClientRect().bottom<=el.parentElement.getBoundingClientRect().bottom+2));
    await input.fill('enter '+width);await input.press('Enter');
    await page.locator('.chat-content p').filter({hasText:'enter '+width}).waitFor();
    await input.blur();await page.setViewportSize({width,height});
    await page.waitForFunction(()=>!document.documentElement.classList.contains('mobile-keyboard-open'));
  }
  assert.deepEqual(errors,[]);
  console.log('PASS 5 keyboard layouts with unchanged header and drawing canvas, accessible players, chat, Send and Enter');
}finally{
  if(live)await page.evaluate(async()=>{
    const session=JSON.parse(sessionStorage.skribblSession||'null');
    if(session)await fetch('/api/action',{method:'POST',body:JSON.stringify({...session,type:'leave'})});
  }).catch(()=>{});
  await browser.close();
  server?.close();
}
