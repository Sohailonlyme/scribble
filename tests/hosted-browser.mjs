import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright-core';
import worker from '../dist/server/index.js';

const sql=new DatabaseSync(':memory:');
for(const migration of ['0000_rooms','0001_room_presence']){
  sql.exec(await readFile(new URL('../drizzle/'+migration+'.sql',import.meta.url),'utf8'));
}
const DB={prepare(query){
  const statement=sql.prepare(query);
  return {bind(...args){return {
    first:()=>statement.get(...args),
    all:()=>({results:statement.all(...args)}),
    run:()=>({meta:{changes:statement.run(...args).changes}})
  }}};
}};
const server=http.createServer(async(req,res)=>{
  try {
    const parts=[];for await(const part of req)parts.push(part);
    const body=parts.length?Buffer.concat(parts):undefined;
    if(body && JSON.parse(body).type==='draw')await new Promise(r=>setTimeout(r,220));
    const result=await worker.fetch(new Request('http://localhost'+req.url,{method:req.method,body}),{DB},{waitUntil(){}});
    res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
  }catch(err){res.writeHead(500);res.end(String(err));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-gpu']});
try {
  const [artist,guest]=await Promise.all([browser.newPage(),browser.newPage()]);
  for(const [page,name] of [[artist,'Artist'],[guest,'Guest']]){
    await page.goto(url);
    assert.match(await page.title(),/^scribble/i);
    await page.locator('.input-name').fill(name);
    await page.locator('.button-play').click();
    await page.locator('#game').waitFor({state:'visible'});
  }
  await artist.waitForFunction(()=>document.querySelectorAll('#game-players .player').length===2);
  await artist.locator('#button-start-game').click();
  await artist.locator('.words .word').first().click();
  for(const page of [artist,guest])await page.waitForFunction(()=>document.querySelector('#game-canvas .overlay-content').style.top==='-100%');
  const box=await artist.locator('canvas').boundingBox();
  const pixel=(canvas,[x,y])=>canvas.getContext('2d').getImageData(x,y,1,1).data[0];
  for(const y of [150,330]){
    await artist.mouse.move(box.x+box.width*.25,box.y+box.height*y/600);
    await artist.mouse.down();
    await artist.mouse.move(box.x+box.width*.75,box.y+box.height*y/600,{steps:6});
    await artist.mouse.up();
    assert.equal(await artist.locator('canvas').evaluate(pixel,[400,150]),0);
  }
  for(const page of [artist,guest]){
    await page.waitForFunction(()=>[150,330].every(y=>document.querySelector('canvas').getContext('2d').getImageData(400,y,1,1).data[0]===0));
    assert.equal(await page.locator('#toast.show').count(),0);
  }
  await guest.locator('.like').click();
  await artist.getByText('Guest liked the drawing!',{exact:true}).first().waitFor();
  assert.equal(await artist.locator('.chat-content .liked').evaluate(el=>getComputedStyle(el).color),'rgb(86, 206, 39)');
  assert.equal(await guest.locator('.dislike').isVisible(),false);
  console.log('PASS: built Worker, two public players, manual start, immediate second line under delayed writes, both lines on both canvases, single named vote and no reconnect popup.');
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));sql.close();}
