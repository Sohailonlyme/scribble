import test from 'node:test';
import assert from 'node:assert/strict';
import {createGameEngine,defaults} from '../game-core.mjs';

function startRoom(){
  const players=new Map(['A','B','C','D'].map(id=>[id,{id,name:id,streams:new Set(),score:0}]));
  const room={id:'room',players,settings:{...defaults},messages:[],round:1,hostId:'A'};
  const engine=createGameEngine({rooms:new Map([[room.id,room]])});
  engine.next(room);
  const leave=id=>engine.remove(room,players.get(id));
  return {room,engine,leave};
}

test('host and drawer leave before the reveal ends and the next player gets their turn',()=>{
  const {room,engine,leave}=startRoom();
  engine.next(room);
  leave('B');
  leave('A');
  engine.advancePhase(room);
  assert.equal(room.hostId,'C');
  assert.equal(room.drawerId,'C');
  assert.equal(room.round,1);
});

test('departure of the last drawer advances the round',()=>{
  const {room,engine,leave}=startRoom();
  for(let i=0;i<3;i++)engine.next(room);
  leave('D');
  engine.advancePhase(room);
  assert.equal(room.drawerId,'A');
  assert.equal(room.round,2);
});

test('the final unsolved guesser leaving ends a solved turn immediately',async()=>{
  const {room,engine,leave}=startRoom();
  engine.choose(room,room.choices[0]);
  await engine.action(room,room.players.get('B'),{type:'chat',text:room.word});
  leave('C');
  assert.equal(room.phase,'drawing');
  leave('D');
  assert.equal(room.phase,'reveal');
});

test('a middle drawer leaving gives the next seat its turn',()=>{
  const {room,engine,leave}=startRoom();
  engine.next(room);
  leave('B');
  engine.advancePhase(room);
  assert.equal(room.drawerId,'C');
});
