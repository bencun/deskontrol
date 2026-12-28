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

for (const [target, command, near, speed] of [[85, 0x47, 84.4, 3.5], [75, 0x46, 75.6, -3.5]]) {
  test(`preset at ${target} cm uses live height to brake in the direction of travel`, async () => {
    const { motion, commands } = controller();
    assert.equal(motion.start(target), true);
    await delay(0);
    motion.update({ heightCm: near, speedCmPerSecond: speed });
    await motion.stop();
    assert.deepEqual(commands, [command, 0xff]);
  });
}

test('decodes signed speed and absolute desk height', () => {
  assert.deepEqual(decodePosition([0xd8, 0x0e, 0x2c, 0xff]), { heightCm: 100, speedCmPerSecond: -2.12 });
});
