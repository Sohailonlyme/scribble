import {chromium} from 'playwright-core';
import {createGameServer} from '../server.mjs';
import assert from 'node:assert/strict';
const server = createGameServer();
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(3012,'127.0.0.1',ok)});
const browser = await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const state=()=>page.evaluate(async()=>{const s=JSON.parse(sessionStorage.getItem('skribblSession'));return(await fetch(`/api/state?room=${s.roomId}&player=${s.playerId}&token=${s.token}`)).json()});
const touch=async(type,points)=>{await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id,radiusX:2,radiusY:2,force:1}))});await page.waitForTimeout(30)};
try {
await page.goto('http://127.0.0.1:3012');
await page.locator('.button-create').click();
await page.locator('#button-start-game').waitFor({state:'visible'});
await page.locator('#button-start-game').click();
await page.locator('#game-canvas .words button').first().click();
await page.waitForFunction(()=>document.querySelector('#game-canvas .overlay-content').style.top==='-100%');
const rect=await page.locator('#game-canvas').boundingBox();
const cy=rect.y+rect.height*.5,cx=rect.x+rect.width*.5;
async function pinch(from,to){
  await touch('touchStart',[[cx-from,cy],[cx+from,cy]]);
  for(let n=1;n<=12;n++){
    const span=from+(to-from)*n/12;
    await touch('touchMove',[[cx-span,cy],[cx+span,cy]]);
  }
  await touch('touchEnd',[]);
}
await pinch(30,100);
const scale=await page.evaluate(()=>visualViewport.scale);
assert.ok(scale>1.3,'canvas pinch must magnify the page: '+scale);
await pinch(120,18);
await page.waitForFunction(()=>visualViewport.scale<1.05);
assert.equal((await state()).strokes.length,0,'page zoom leaves no drawing marks');
await touch('touchStart',[[cx,cy]]);await touch('touchMove',[[cx+15,cy+10]]);await touch('touchEnd',[]);
await page.waitForTimeout(200);assert.equal((await state()).strokes.length,1,'one finger draws after page zoom');
await page.screenshot({path:'docs/research/mobile-pinch-drawing.png'});
await page.locator('#game-chat input').focus();
await page.setViewportSize({width:390,height:430});
await page.waitForFunction(()=>document.documentElement.classList.contains('mobile-keyboard-open'));
const geometry=await page.evaluate(()=>({canvas:document.querySelector('#game-canvas').getBoundingClientRect().toJSON(),input:document.querySelector('#game-chat input').getBoundingClientRect().toJSON(),height:visualViewport.height,top:visualViewport.offsetTop,width:document.documentElement.scrollWidth,viewportWidth:innerWidth}));
assert.ok(geometry.canvas.y>=geometry.top-1&&geometry.canvas.bottom<=geometry.top+geometry.height,'canvas remains above keyboard');
assert.ok(geometry.input.y>=geometry.top&&geometry.input.bottom<=geometry.top+geometry.height+1,'guess input remains above keyboard');
assert.ok(geometry.canvas.height>=80,'canvas has a usable minimum size');assert.ok(geometry.width<=geometry.viewportWidth,'no horizontal overflow');
await page.screenshot({path:'docs/research/mobile-keyboard-visible.png'});
await page.locator('#game-chat input').blur();await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>!document.documentElement.classList.contains('mobile-keyboard-open'));
assert.deepEqual(errors,[]);
console.log('PASS: native page zoom in and out from the canvas, no pinch marks, one-finger drawing, keyboard viewport canvas/input visibility, no JS errors.');
console.log('Limit: keyboard occlusion emulated by visual viewport resize; physical iOS/Android verification still required.');
}finally{await browser.close();server.closeAllConnections();await new Promise(ok=>server.close(ok))}
