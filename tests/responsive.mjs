import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright-core';
import {createGameServer} from '../server.mjs';

const sizes=[
  [320,568],[360,640],[375,667],[390,844],[412,915],[430,932],[540,720],
  [320,480],[360,540],[480,360],[540,400],[600,400],[600,600],[704,705],[705,704],[800,540],[960,640],[1200,800],[1280,800],[1366,1024],[1920,1080],[280,653],[1024,600],[706,648],[768,1024],[820,1180],[1024,1366],[1024,768],
  [568,320],[640,360],[667,375],[740,360],[844,390],[915,412],[932,430],
  [1180,820],[1280,720],[1366,768],[1440,900]
];
const server=createGameServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({
  executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
});
const errors=[];
try{
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:706,height:648}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.locator('.button-create').click();
  await page.locator('#button-start-game').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  for(const phase of ['lobby','drawing']){
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      const issues=await page.evaluate(phase=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const board=rect('#game-canvas');
        const errors=[];
        const selectors=['#game-bar','#game-canvas','#game-players','#game-chat .chat-content','.chat-form input'];
        if(phase==='lobby')selectors.push('#button-start-game','#copy-invite');
        else selectors.push('#undo','#clear','.size-preview','[data-tool="pen"]');
        for(const selector of selectors){
          const el=Array.from(document.querySelectorAll(selector)).find(e=>e.getBoundingClientRect().width);
          const r=el?.getBoundingClientRect();
          if(!r||r.left< -1||r.top< -1||r.right>innerWidth+1||r.bottom>innerHeight+1||r.height<18)errors.push(selector+' '+(r?[r.x,r.y,r.width,r.height].map(Math.round):'hidden'));
        }
        if(Math.abs(board.width-board.height*4/3)>2)errors.push('distorted');
        if(board.width<Math.min(innerWidth*.6,innerHeight*.84,800))errors.push('small '+Math.round(board.width));
        if(document.documentElement.scrollWidth>innerWidth+1)errors.push('overflow');
        return errors;
      },phase);
      if(issues.length)errors.push([phase,width,height,...issues]);
      if(process.env.SCRIBBLE_CAPTURE&&[280,390,568,706,844].includes(width)){
        await page.screenshot({path:'/tmp/scribble-'+phase+width+'.png',animations:'disabled'});
      }
    }
    if(phase==='lobby'){
      await page.locator('#button-start-game').click();
      await page.locator('.words button').first().click();
      await page.locator('#undo').waitFor();
    }
  }
  console.log(sizes.length,'sizes, two phases',errors);
  assert.equal(errors.length,0);
}finally{await browser.close();server.close();}
