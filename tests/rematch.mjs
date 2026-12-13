import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createGameServer} from '../server.mjs';

const live=process.argv[2];
const server=live?null:createGameServer({tickMs:180,revealSeconds:2});
if(server)await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const host=await browser.newPage({viewport:{width:706,height:648}});
const guest=await browser.newPage({viewport:{width:375,height:667},isMobile:true,hasTouch:true});
const errors=[];
for(const page of [host,guest]){
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(live?15000:5000);
}
const session=page=>page.evaluate(()=>sessionStorage.skribblSession);
async function chat(page,text){
  const input=page.locator('.chat-form input:visible');
  await input.fill(text);
  await input.press('Enter');
}
try{
  await host.goto(live||'http://127.0.0.1:'+server.address().port);
  await host.locator('.button-create').click();
  await host.locator('#button-start-game').waitFor();
  await guest.goto(await host.locator('#input-invite').inputValue());
  await guest.locator('.button-play').click();
  await guest.locator('#button-start-game').waitFor();
  const sessions=await Promise.all([host,guest].map(session));
  await host.locator('#item-settings-rounds').selectOption('2');
  await guest.waitForFunction(()=>document.querySelector('#item-settings-rounds').value==='2');
  await host.locator('#button-start-game').click();
  for(let turn=0;turn<4;turn++){
    const [artist,guesser]=turn%2?[guest,host]:[host,guest];
    const button=artist.locator('.words button').first();
    await button.waitFor();
    if(!turn){
      await chat(artist,'private while choosing');
      await artist.locator('.chat-content .restricted').waitFor();
      assert.equal(await guesser.getByText(/private while choosing/).count(),0);
    }
    const word=await button.innerText();
    await button.click();
    await guesser.locator('#game-rate').waitFor();
    await chat(guesser,word);
    await artist.locator('.reveal.show').waitFor();
  }
  await host.locator('.result.show').waitFor();
  assert.equal(await host.locator('.result button').count(),0);
  assert.equal(await guest.locator('.result button').count(),0);
  await Promise.all([host,guest].map(page=>page.locator('.room.show').waitFor()));
  assert.deepEqual(await Promise.all([host,guest].map(session)),sessions);
  assert.equal(await host.locator('#game-players .player').count(),2);
  // A slow settings request must finish before an immediate tap on Start.
  await host.route('**/api/action',async route=>{
    if(route.request().postDataJSON().type==='settings')await new Promise(resolve=>setTimeout(resolve,350));
    await route.continue();
  });
  await host.locator('#item-settings-slots').selectOption('10');
  await host.locator('#item-settings-rounds').selectOption('4');
  await host.locator('#button-start-game').click();
  await host.locator('.words button').first().waitFor();
  await guest.locator('.room.show').waitFor({state:'hidden'});
  assert.equal(await guest.locator('#item-settings-slots').inputValue(),'10');
  assert.match(await guest.locator('#game-round').innerText(),/1 of 4/);
  assert.deepEqual(errors,[]);
  console.log('PASS choosing privacy, four turns, automatic return of both players to settings, new game with edited options');
}finally{await browser.close();server?.close();}
