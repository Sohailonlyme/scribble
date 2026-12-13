import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeInk,encodeInk,encodeInkStart} from '../public/ink.js';

const turnId='00ab123456789abcdef0123456789abc';
const line={
  id:'000000000000000000001234ffffffff',
  points:[{x:0,y:600},{x:800,y:0}],
  width:12.3456789,color:'#0000ff',tool:'brush'
};

test('compact starts preserve brush pressure, zero-padded ids, style and all points',()=>{
  const frame=encodeInkStart(turnId,line,42);
  assert.ok(frame.byteLength<64);
  assert.deepEqual(decodeInk(new DataView(frame)),{...line,turnId,offset:0,revision:42});
  const fill=encodeInkStart(turnId,{...line,tool:'fill'});
  assert.equal(decodeInk(new DataView(fill)).tool,'fill');
  assert.throws(()=>decodeInk(new DataView(frame,0,50)));
  assert.throws(()=>decodeInk(new DataView(frame,0,frame.byteLength-1)));
});

test('continuations retain the six-byte header and require an offset',()=>{
  const frame=encodeInk(19,line.points,43);
  assert.equal(frame.byteLength,14);
  assert.deepEqual(decodeInk(new DataView(frame)),{offset:19,points:line.points,revision:43});
  assert.throws(()=>decodeInk(new DataView(encodeInk(0,line.points))));
});
