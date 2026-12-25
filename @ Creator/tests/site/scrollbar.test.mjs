/*
 * Purpose: tests for the maths of the floating scrollbar (core/scrollbar.js): thumb size and place, where a press on the track
 *   leads, one page step that never passes the pointer, and dragging.
 * Added: v1.2.1
 * Notes: no browser needed; the DOM part is checked by hand on a real desktop (see the owner checklist).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { thumbGeometry, scrollTopForPointer, stepToward, scrollTopForDrag } from '../../../public/js/core/scrollbar.js';

const page = { scrollHeight: 3000, clientHeight: 1000 };

test('scrollbar: no thumb when the page does not scroll', () => {
  assert.equal(thumbGeometry({ scrollTop: 0, scrollHeight: 800, clientHeight: 800 }).visible, false);
  assert.equal(thumbGeometry({ scrollTop: 0, scrollHeight: 700, clientHeight: 800 }).visible, false);
});

test('scrollbar: thumb size follows the visible share, never below the minimum, and sits at the ends', () => {
  const top = thumbGeometry({ scrollTop: 0, ...page });
  assert.equal(Math.round(top.size), 333);
  assert.equal(top.offset, 0);
  const bottom = thumbGeometry({ scrollTop: 2000, ...page });
  assert.equal(Math.round(bottom.offset + bottom.size), 1000);
  const huge = thumbGeometry({ scrollTop: 0, scrollHeight: 200000, clientHeight: 1000 });
  assert.equal(huge.size, 40);
  assert.equal(thumbGeometry({ scrollTop: -50, ...page }).offset, 0, 'overscroll is clamped');
});

test('scrollbar: a press on the track leads to the position under the pointer, clamped', () => {
  const g = thumbGeometry({ scrollTop: 0, ...page });
  assert.equal(scrollTopForPointer(0, g), 0);
  assert.equal(scrollTopForPointer(5000, g), 2000);
  const middle = scrollTopForPointer(500, g);
  assert.ok(middle > 900 && middle < 1100, String(middle));
  assert.equal(scrollTopForPointer(10, thumbGeometry({ scrollTop: 0, scrollHeight: 500, clientHeight: 500 })), 0);
});

test('scrollbar: one page step goes toward the goal and stops at it', () => {
  assert.equal(stepToward(0, 2000, 1000), 900);
  assert.equal(stepToward(900, 2000, 1000), 1800);
  assert.equal(stepToward(1800, 2000, 1000), 2000, 'the last step stops at the goal');
  assert.equal(stepToward(1500, 300, 1000), 600, 'upward');
  assert.equal(stepToward(300, 300, 1000), 300);
});

test('scrollbar: dragging the thumb moves the page in proportion and stays inside the page', () => {
  const g = thumbGeometry({ scrollTop: 0, ...page });
  assert.equal(scrollTopForDrag(0, 0, g), 0);
  assert.equal(Math.round(scrollTopForDrag(0, g.maxOffset / 2, g)), 1000);
  assert.equal(scrollTopForDrag(0, 99999, g), 2000);
  assert.equal(scrollTopForDrag(500, -99999, g), 0);
  assert.equal(scrollTopForDrag(400, 50, thumbGeometry({ scrollTop: 0, scrollHeight: 500, clientHeight: 500 })), 400);
});
