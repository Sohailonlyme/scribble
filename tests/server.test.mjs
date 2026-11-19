import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGameServer} from '../server.mjs';
test('private multiplayer: permissions, secret words, drawing and scoring',async()=>{
 const server=createGameServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const post=async(path,body)=>{const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()};};
 const state=async(p)=>await(await fetch(base+'/api/state?'+new URLSearchParams(p))).json();
 try{const a=await post('/api/join',{private:true,name:'Alice'});const b=await post('/api/join',{room:a.roomId,name:'Bob'});const act=(p,type,extra={})=>post('/api/action',{...p,type,...extra});
 assert.equal((await act(b,'start')).status,400);await act(a,'start');let sa=await state(a),sb=await state(b);assert.equal(sa.phase,'choosing');assert.equal(sa.choices.length,3);assert.deepEqual(sb.choices,[]);await act(a,'choose',{word:sa.choices[0]});sa=await state(a);sb=await state(b);assert.ok(sa.word);assert.equal(sb.word,'');assert.equal((await act(b,'draw',{stroke:{}})).status,400);
 await act(a,'draw',{stroke:{points:[{x:1,y:2},{x:40,y:50}],color:'#ff0000',width:8}});assert.equal((await state(b)).strokes.length,1);await act(a,'undo');assert.equal((await state(b)).strokes.length,0);await act(b,'chat',{text:sa.word});sb=await state(b);assert.equal(sb.phase,'reveal');assert.ok(sb.players.find(p=>p.id===b.playerId).score>0);assert.ok(sb.players.every(p=>!('token'in p)&&!('identity'in p)));await act(a,'leave');assert.equal((await state(b)).hostId,b.playerId);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});

import {dictionaries,wordsForLanguage} from '../dictionaries.mjs';
test('all language vocabularies exist and preserve phrases',()=>{
 assert.equal(dictionaries.length,28);for(const d of dictionaries)assert.ok(d.words.length>=30,d.language);
 assert.ok(wordsForLanguage(0).includes('ice cream'));assert.ok(!wordsForLanguage(0).includes('cream'));
});
test('language selection, combination, custom-only enforcement and live stroke chunks',async()=>{
 const server=createGameServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const post=async(path,body)=>{const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()};};
 const state=async(p)=>await(await fetch(base+'/api/state?'+new URLSearchParams(p))).json();
 try{for(const language of [1,13]){const p=await post('/api/join',{private:true,language});const act=(type,extra={})=>post('/api/action',{...p,type,...extra});await act('start');let s=await state(p);assert.ok(s.choices.every(w=>wordsForLanguage(language).includes(w)));await act('choose',{word:s.choices[0]});for(const x of [1,2,3])await act('draw',{stroke:{id:'live',points:[{x,y:2}],color:'#ffffff',width:8}});s=await state(p);assert.equal(s.strokes.length,1);assert.equal(s.strokes[0].points.length,3);await act('undo');assert.equal((await state(p)).strokes.length,0);}
 const p=await post('/api/join',{private:true,language:1});const act=(type,extra={})=>post('/api/action',{...p,type,...extra});await act('settings',{settings:{mode:2,customOnly:true,customwords:'one,two'}});assert.equal((await act('start')).status,400);const custom=Array.from({length:10},(_,i)=>`custom${i}`);await act('settings',{settings:{customwords:custom.join(',')}});await act('start');assert.ok((await state(p)).choices.every(w=>w.split(' ').length===2&&w.split(' ').every(part=>custom.includes(part))));
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
