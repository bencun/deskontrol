import assert from 'node:assert/strict';
import test from 'node:test';

import { nextPresetConfirmation } from '../src/presetConfirmation.ts';

test('saving an empty preset needs only one tap', () => {
  assert.equal(nextPresetConfirmation(null, 'desk-a', 0, null, 0), null);
});

test('overwriting requires a second tap on the same saved preset', () => {
  const pending = nextPresetConfirmation(null, 'desk-a', 0, 76.4, 0);
  assert.notEqual(pending, null);
  assert.equal(nextPresetConfirmation(pending, 'desk-a', 0, 76.4, 1000), null);
  assert.notEqual(nextPresetConfirmation(pending, 'desk-a', 1, 76.4, 1000), null);
  assert.notEqual(nextPresetConfirmation(pending, 'desk-b', 0, 76.4, 1000), null);
  assert.notEqual(nextPresetConfirmation(pending, 'desk-a', 0, 80, 1000), null);
});

test('an expired confirmation requires a fresh first tap', () => {
  const pending = nextPresetConfirmation(null, 'desk-a', 0, 76.4, 0);
  assert.notEqual(nextPresetConfirmation(pending, 'desk-a', 0, 76.4, pending.expiresAt), null);
});
