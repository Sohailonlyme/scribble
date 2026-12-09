import {chromium} from 'playwright-core';
import {createGameServer} from '../server.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const server=createGameServer();
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(3011,'127.0.0.1',resolve)});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-gpu','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const checks=[],errors=[],failures=[];
await mkdir(new URL('../docs/research/',import.meta.url),{recursive:true});
const evidence=name=>new URL(`../docs/research/${name}.png`,import.meta.url).pathname;
const a=await browser.newContext({viewport:{width:1440,height:1000}}),b=await browser.newContext({viewport:{width:1440,height:1000}});
const host=await a.newPage(),guest=await b.newPage();
for(const page of [host,guest])page.setDefaultTimeout(4000);
for(const p of [host,guest])p.on('pageerror',e=>errors.push(e.message));
async function check(name,fn){try{await fn();checks.push(name);console.log('PASS',name)}catch(e){failures.push(`${name}: ${e.message}`);console.log('FAIL',name,e.message)}}
try{
await host.goto('http://127.0.0.1:3011');await host.locator('.logo-big .avatar').first().waitFor();await host.evaluate(()=>document.fonts.ready);await host.screenshot({path:evidence('local-desktop'),fullPage:true});
await check('avatar selection changes sprite',async()=>{const before=await host.locator('.avatar-customizer .color').getAttribute('style');await host.locator('.arrows.right [data-avatar-index="0"]').click();assert.notEqual(await host.locator('.avatar-customizer .color').getAttribute('style'),before)});
await host.locator('.input-name').fill('Alice');await host.locator('.button-create').click();await host.locator('#game').waitFor({state:'visible'});await host.locator('#input-invite').waitFor({state:'visible'});
await check('private room created',async()=>{await host.waitForFunction(()=>document.querySelector('#input-invite').value.includes('room='));assert.match(host.url(),/room=/);await host.screenshot({path:evidence('local-lobby'),fullPage:true})});
const invite=await host.locator('#input-invite').inputValue();await guest.goto(invite);await guest.locator('.input-name').fill('Bob');await guest.locator('.button-play').click();await guest.locator('#game').waitFor({state:'visible'});
await check('second browser joins same room',async()=>{await host.waitForFunction(()=>document.querySelectorAll('#game-players .player').length===2);assert.match(await guest.locator('#game-players').innerText(),/Alice/);assert.match(await host.locator('#game-players').innerText(),/Bob/)});
await check('non-host cannot change lobby settings',async()=>{assert.equal(await guest.locator('#item-settings-rounds').isDisabled(),true)});
await check('opt-in voice exchanges audio tracks and supports mute and leave',async()=>{
  for(const page of [host,guest]){
    await page.context().grantPermissions(['microphone']);
    await page.locator('.voice-toggle').click();
    await page.locator('.voice-join').click();
    await page.locator('.voice-mute').waitFor({state:'visible'});
  }
  for(const page of [host,guest]) await page.waitForFunction(()=>document.querySelector('.voice-audio audio')?.srcObject?.getAudioTracks().some(t=>t.readyState==='live'&&!t.muted),null,{timeout:15000});
  await host.locator('.voice-mute').click();
  assert.equal(await host.locator('.voice-mute').innerText(),'Unmute mic');
  await host.locator('.voice-join').click();
  await guest.waitForFunction(()=>!document.querySelector('.voice-audio audio'));
  await guest.locator('.voice-join').click();
});
await check('host settings synchronize',async()=>{await host.locator('#item-settings-rounds').selectOption('2');await guest.waitForFunction(()=>document.querySelector('#item-settings-rounds').value==='2')});
await check('lobby chat reaches other player',async()=>{await guest.locator('#game-chat input').fill('hello Alice');await guest.locator('#game-chat input').press('Enter');await host.waitForFunction(()=>document.querySelector('#game-chat .chat-content').textContent.includes('hello Alice'))});
await check('duplicate Start taps and stale start responses stay quiet',async()=>{
  let requests=0;
  await host.route('**/api/action',async route=>{
    if(route.request().postDataJSON().type!=='start')return route.continue();
    requests++;
    await new Promise(resolve=>setTimeout(resolve,120));
    await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Cannot start'})});
  });
  try{
    await host.locator('#button-start-game').evaluate(button=>{button.click();button.click()});
    await host.waitForFunction(()=>!document.querySelector('#button-start-game').disabled);
    assert.equal(requests,1);
    assert.equal(await host.locator('#toast.show').filter({hasText:'Cannot start'}).count(),0);
  }finally{await host.unroute('**/api/action');}
});
await host.locator('#button-start-game').click();await host.locator('#game-canvas .words .word').first().waitFor({state:'visible'});const word=await host.locator('#game-canvas .words .word').first().innerText();await host.locator('#game-canvas .words .word').first().click();
await host.waitForFunction(()=>document.querySelector('#game-canvas .overlay-content').style.top==='-100%');
await check('word hidden from guesser',async()=>{assert.notEqual(await guest.locator('#game-word .word').innerText(),word);assert.equal(await host.locator('#game-word .word').innerText(),word)});
await check('drawer has highlighted private chat hidden from guessers',async()=>{
  const input=host.locator('#game-chat input');
  assert.match(await input.getAttribute('placeholder'),/correct guessers/);
  await input.fill('Secret drawing chat');
  await input.press('Enter');
  const row=host.locator('.chat-content .restricted');
  await row.waitFor();
  assert.match(await row.innerText(),/Private.*Alice: Secret drawing chat/i);
  assert.equal(await guest.locator('body').getByText(/Secret drawing chat/).count(),0);
});
await check('live ink reaches the guest before pointer-up with delayed HTTP responses',async()=>{
  await host.route('**/api/action',async route=>{
    const response=await route.fetch();
    if(route.request().postDataJSON().type==='draw')await new Promise(resolve=>setTimeout(resolve,1000));
    await route.fulfill({response});
  });
  const rect=await host.locator('canvas').boundingBox();
  await host.mouse.move(rect.x+rect.width/4,rect.y+rect.height/2);
  await host.mouse.down();
  try {
    await host.mouse.move(rect.x+rect.width*.75,rect.y+rect.height/2,{steps:10});
    await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(550,300,1,1).data[0]<100,null,{timeout:500});
  } finally {
    await host.mouse.up();
    await host.unrouteAll({behavior:'wait'});
    await host.locator('#clear').click();
  }
});
const box=await host.locator('#game-canvas canvas').boundingBox();await host.mouse.move(box.x+box.width*.25,box.y+box.height*.3);await host.mouse.down();await host.mouse.move(box.x+box.width*.7,box.y+box.height*.7,{steps:12});await host.mouse.up();
await check('drawing synchronized to second browser',async()=>{await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(200,180,1,1).data[0]<100);await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(560,420,1,1).data[0]<100);let same=false; for(let attempt=0;attempt<30&&!same;attempt++){const [a,b]=await Promise.all([host,guest].map(page=>page.locator('canvas').evaluate(c=>c.toDataURL())));same=a===b;if(!same)await new Promise(resolve=>setTimeout(resolve,80));}assert.ok(same,'completed stroke must converge pixel-for-pixel');await host.screenshot({path:evidence('local-drawing'),fullPage:true})});
await check('undo synchronizes',async()=>{await host.locator('#undo').click();await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(200,180,1,1).data[0]===255)});
await check('fill and clear synchronize',async()=>{await host.locator('[data-tool="fill"]').click();await host.locator('[data-color="#ef130b"]').click();await host.locator('canvas').click({position:{x:30,y:30}});await guest.waitForFunction(()=>{const d=document.querySelector('canvas').getContext('2d').getImageData(10,10,1,1).data;return d[0]===239&&d[1]===19});await host.locator('#clear').click();await guest.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(10,10,1,1).data[1]===255)});
await check('chat distinguishes votes and player names',async()=>{
  await guest.locator('#game-rate .dislike').click();
  await host.locator('.chat-content .disliked').waitFor();
  assert.equal(await host.locator('.chat-content .disliked').evaluate(el=>getComputedStyle(el).color),'rgb(224, 19, 19)');
  assert.ok(await host.locator('.chat-content .chat strong').count());
});
await check('correct guess reveals word and awards score',async()=>{await guest.locator('#game-chat input').fill(word);await guest.locator('#game-chat input').press('Enter');await host.locator('#game-canvas .reveal.show').waitFor({state:'visible'});assert.equal(await host.locator('#game-canvas .reveal .word').innerText(),word);assert.equal(await host.locator('.reveal .reason').innerText(),'Everyone guessed the word!');assert.equal(await host.locator('.chat-content .correct').evaluate(el=>getComputedStyle(el).color),'rgb(86, 206, 39)');await guest.locator('.reveal.show').waitFor();assert.match(await guest.locator('#game-players').innerText(),/[1-9]\d+ points/)});
await check('settings and theme persist',async()=>{await host.locator('#game-settings').click();await host.locator('#pref-dark').check();assert.equal(await host.locator('html').getAttribute('data-theme'),'dark');await host.locator('#modal .close').click()});
await check('mobile homepage fits viewport',async()=>{const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto('http://127.0.0.1:3011');await p.locator('.logo-big .avatar').first().waitFor();await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:evidence('local-mobile'),fullPage:true});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.locator('.input-name').fill('Mobile');await p.locator('.button-create').click();await p.locator('#game').waitFor({state:'visible'});await p.screenshot({path:evidence('local-mobile-lobby'),fullPage:true});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.locator('#button-start-game').tap();
const option=p.locator('#game-canvas .words .word').first();
await option.waitFor({state:'visible'});
const first=await option.elementHandle();
const initialTime=await p.locator('#game-clock .text').innerText();
await p.waitForFunction(t=>Number(document.querySelector('#game-clock .text').textContent)<=Number(t)-2,initialTime);
assert.ok(await first.evaluate(el=>el.isConnected),'word button survives timer updates');
await option.tap();
await p.locator('canvas').tap({position:{x:70,y:60}});
await p.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(0,0,800,600).data.some((c,i)=>i%4===0&&c===0));
await c.close()});
await check('no uncaught browser exceptions',async()=>assert.deepEqual(errors,[]));
} catch(e){failures.push(`Test flow stopped: ${e.stack}`)} finally{
await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
const report=`# Browser QA\n\nRun: ${new Date().toISOString()}\n\nChrome desktop 1440×1000 and mobile emulation 390×844. Two separate browser contexts use an isolated local server on port 3011.\n\n## Passed\n\n${checks.map(s=>'- '+s).join('\n')}\n\n## Failures\n\n${failures.length?failures.map(s=>'- '+s).join('\n'):'None.'}\n\n## Limits\n\nMobile emulation does not replace physical phone checks. These checks validate local functionality, not exact parity with the original private server, word databases, scoring, or audio. Deployment status is tracked separately by Sites.\n`;
await writeFile(new URL('../docs/QA.md',import.meta.url),report);console.log(JSON.stringify({passed:checks.length,failures,errors},null,2));if(failures.length)process.exitCode=1;
}
