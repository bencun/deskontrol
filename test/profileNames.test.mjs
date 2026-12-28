import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_PROFILE_NAMES, PROFILE_NAME_MAX_LENGTH, readProfileNames } from '../src/profileNames.ts';

test('preferences saved before profiles use the default names', () => {
  assert.deepEqual(readProfileNames(undefined), ['Sitting', 'Standing', 'Custom']);
});

test('custom names stay in their slots and empty names restore their defaults', () => {
  const names = ['  Focus  ', ' ', 'x'.repeat(PROFILE_NAME_MAX_LENGTH + 1)];
  assert.deepEqual(readProfileNames(names), ['Focus', 'Standing', 'x'.repeat(PROFILE_NAME_MAX_LENGTH)]);
  assert.deepEqual(DEFAULT_PROFILE_NAMES, ['Sitting', 'Standing', 'Custom']);
});
