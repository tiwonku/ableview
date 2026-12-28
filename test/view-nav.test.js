import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHiddenNavView, navVisibleViews, viewIdFromPath } from '../public/shared/view-nav.js';

test('viewIdFromPath reads /views/:id', () => {
  assert.equal(viewIdFromPath('/views/band'), 'band');
  assert.equal(viewIdFromPath('/views/visuals'), 'visuals');
  assert.equal(viewIdFromPath('/views/settings'), 'settings');
  assert.equal(viewIdFromPath('/views/band/'), 'band');
  assert.equal(viewIdFromPath('/health'), null);
  assert.equal(viewIdFromPath('/'), null);
});

test('breath viz stays off the operator view nav', () => {
  assert.equal(isHiddenNavView('breath-viz'), true);
  assert.equal(isHiddenNavView('breath'), false);
  assert.deepEqual(
    navVisibleViews([
      { id: 'band', title: 'Band' },
      { id: 'breath', title: 'Breath' },
      { id: 'breath-viz', title: 'Breath viz' },
    ]).map((v) => v.id),
    ['band', 'breath'],
  );
});
