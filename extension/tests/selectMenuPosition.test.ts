import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSelectMenuPosition } from '../src/content/ui/selectMenuPosition.ts';

test('menu opens below a trigger with enough available space', () => {
  const p = getSelectMenuPosition({top:100,bottom:150,right:390,width:360},{width:420,height:700},3);
  assert.equal(p.top,156);
  assert.equal(p.width,360); // use all available trigger width
  assert.equal(p.bottom,undefined);
  assert.ok(p.left + p.width <= 412);
});
test('menu opens upward when the trigger is near the viewport bottom', () => {
  const p = getSelectMenuPosition({top:620,bottom:670,right:390,width:360},{width:420,height:700},5);
  assert.equal(p.bottom,86);
  assert.equal(p.top,undefined);
  assert.ok(p.maxHeight <= 606);
});
test('menu remains within the viewport at narrow widths', () => {
  const p = getSelectMenuPosition({top:90,bottom:130,right:90,width:85},{width:150,height:220},5);
  assert.equal(p.width,134);
  assert.equal(p.left,8);
  assert.ok(p.left+p.width <= 142);
  assert.ok(p.maxHeight <= 76);
});
