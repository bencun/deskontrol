import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { DeskMotion } from '../src/deskMotion.ts';
import { decodePosition } from '../src/idasen.ts';

const stoppedAt = (heightCm) => ({ heightCm, speedCmPerSecond: 0 });

function controller({ read = async () => stoppedAt(80), write = async () => {} } = {}) {
  const commands = [];
  let foreground = true;
  const motion = new DeskMotion(
    read,
    async (command) => {
      commands.push(command[0]);
      await write(command[0]);
    },
    () => foreground,
    () => {},
    () => assert.fail('Unexpected stop failure'),
  );
  return { motion, commands, leave: () => { foreground = false; } };
}

function directController() {
  const commands = [];
  const targets = [];
  const finished = Promise.withResolvers();
  const firstTarget = Promise.withResolvers();
  const motion = new DeskMotion(
    async () => stoppedAt(80),
    async (command) => { commands.push(command); },
    () => true,
    finished.resolve,
    () => assert.fail('Unexpected stop failure'),
    async (target) => {
      targets.push(target);
      firstTarget.resolve();
    },
  );
  return { motion, commands, targets, finished: finished.promise, firstTarget: firstTarget.promise };
}

test('releasing an arrow before the initial GATT read prevents any movement', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { motion, commands } = controller({ read: () => promise });
  assert.equal(motion.start('up'), true);
  motion.stopManual('up');
  resolve(stoppedAt(80));
  await motion.stop();
  await delay(0);
  assert.deepEqual(commands, []);
});

test('Stop follows an in-flight write and suppresses future movement writes', async () => {
  const inFlight = Promise.withResolvers();
  const issued = Promise.withResolvers();
  const { motion, commands, leave } = controller({
    write: async (command) => {
      if (command === 0xff) return;
      issued.resolve();
      await inFlight.promise;
    },
  });
  assert.equal(motion.start('down'), true);
  await issued.promise;

  leave();
  const stopping = motion.stop();
  assert.equal(motion.start('up'), false);
  assert.deepEqual(commands, [0x46]);
  inFlight.resolve();
  await stopping;
  await delay(160);
  assert.deepEqual(commands, [0x46, 0xff]);
});

test('decodes signed speed and absolute desk height', () => {
  assert.deepEqual(decodePosition([0xd8, 0x0e, 0x2c, 0xff]), { heightCm: 100, speedCmPerSecond: -2.12 });
});

test('direct preset sends the saved height on reference input and lets the desk brake', { timeout: 1000 }, async () => {
  const { motion, commands, targets, finished, firstTarget } = directController();
  assert.equal(motion.start(76.4), true);
  await firstTarget;
  assert.deepEqual(commands, [[0xfe, 0], [0xff, 0]]);
  assert.deepEqual(targets, [[0xa0, 0x05]]);

  motion.update({ heightCm: 76.4, speedCmPerSecond: -0.5 });
  await delay(120);
  assert.ok(targets.length >= 2);
  assert.ok(targets.every(([low, high]) => low === 0xa0 && high === 0x05));
  motion.update(stoppedAt(76.4));
  assert.equal(await finished, undefined);
  assert.deepEqual(targets.at(-1), [1, 0x80]);
  assert.deepEqual(commands, [[0xfe, 0], [0xff, 0], [0xff, 0]]);
});

test('stopping a direct preset aborts reference input and cancels future writes', { timeout: 1000 }, async () => {
  const { motion, commands, targets, firstTarget } = directController();
  assert.equal(motion.start(76.4), true);
  await firstTarget;
  await motion.stop();
  await delay(150);
  assert.deepEqual(targets, [[0xa0, 0x05], [1, 0x80]]);
  assert.deepEqual(commands, [[0xfe, 0], [0xff, 0], [0xff, 0]]);
});

test('a direct preset with no reference writer does not start a regular move', async () => {
  const { motion, commands } = controller();
  assert.equal(motion.start(76.4), false);
  await delay(0);
  assert.deepEqual(commands, []);
});
