export type Direction = 'up' | 'down';
export type Move = Direction | number;
export type DeskPosition = { heightCm: number; speedCmPerSecond: number };

const COMMAND = { up: 0x47, down: 0x46, stop: 0xff, wake: 0xfe };
const COMMAND_INTERVAL_MS = 120;
const REFERENCE_INTERVAL_MS = 100;
const REFERENCE_POLL_MS = 250;
const REFERENCE_ABORT = [0x01, 0x80];
const COMMAND_TIMEOUT_MS = 400;
const MAX_MOVE_MS = 35_000;
const STALL_MS = 1_800;
const SAMPLE_TIMEOUT_MS = 800;

type Motion = {
  direction?: Direction;
  startedAt: number;
  progressAt: number;
  initialHeight?: number;
  bestHeight?: number;
  command?: Promise<unknown>;
  timer?: ReturnType<typeof setTimeout>;
  reference?: { heightCm: number; targetBytes: number[]; write: (value: number[]) => Promise<void>; sent: boolean };
};

function withTimeout<T>(operation: Promise<T>, timeout: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Bluetooth response timed out.')), timeout);
  });
  return Promise.race([operation, deadline]).finally(() => clearTimeout(timer));
}

export class DeskMotion {
  private movement?: Motion;
  private stopping?: Promise<void>;
  private position?: DeskPosition;
  private sampleAt = 0;

  constructor(
    private readonly read: () => Promise<DeskPosition>,
    private readonly write: (command: number[]) => Promise<void>,
    private readonly canMove: () => boolean,
    private readonly finished: (message?: string) => void,
    private readonly stopFailed: () => void,
    private readonly writeReference?: (value: number[]) => Promise<void>,
  ) {}

  start(move: Move): boolean {
    if (this.movement || this.stopping || !this.canMove()) return false;
    const now = performance.now();
    const motion: Motion = {
      direction: typeof move === 'string' ? move : undefined,
      startedAt: now,
      progressAt: now,
    };
    if (typeof move === 'number') {
      if (!this.writeReference || !Number.isFinite(move) || move < 62 || move > 127) return false;
      const travel = Math.round((move - 62) * 100);
      motion.reference = {
        heightCm: move, targetBytes: [travel & 0xff, travel >>> 8], write: this.writeReference, sent: false,
      };
    }
    this.movement = motion;
    void this.begin(motion);
    return true;
  }

  update(position: DeskPosition) {
    this.position = position;
    this.sampleAt = performance.now();
    const reference = this.movement?.reference;
    if (reference?.sent && Math.abs(position.speedCmPerSecond) <= 0.1 &&
        reference.heightCm.toFixed(1) === position.heightCm.toFixed(1)) {
      void this.stop();
    }
  }

  stopManual(direction: Direction) {
    if (this.movement?.direction === direction && !this.movement.reference) {
      void this.stop();
    }
  }

  stop(message?: string): Promise<void> {
    if (this.stopping) return this.stopping;
    const motion = this.movement;
    if (!motion) return Promise.resolve();

    this.movement = undefined;
    clearTimeout(motion.timer);
    this.stopping = this.finish(motion, message);
    return this.stopping;
  }

  private async begin(motion: Motion) {
    try {
      const initial = await withTimeout(this.read(), 1_000);
      if (this.movement !== motion) return;
      this.update(initial);
      if (Math.abs(initial.speedCmPerSecond) > 0.1) {
        await this.stop('Wait for the desk to stop before starting another move.');
        return;
      }
      motion.initialHeight = motion.bestHeight = initial.heightCm;
      motion.progressAt = performance.now();
      if (motion.reference) {
        motion.direction = motion.reference.heightCm > initial.heightCm ? 'up' : 'down';
        if (initial.heightCm === motion.reference.heightCm) {
          await this.stop();
          return;
        }
      }
    } catch {
      if (this.movement === motion) await this.stop('Could not read the desk before moving.');
      return;
    }

    if (motion.reference) {
      try {
        for (const command of [COMMAND.wake, COMMAND.stop]) {
          if (this.movement !== motion) return;
          if (!this.canMove()) {
            await this.stop();
            return;
          }
          motion.command = withTimeout(this.write([command, 0]), COMMAND_TIMEOUT_MS);
          await motion.command;
        }
      } catch {
        if (this.movement === motion) await this.stop('Could not initialize direct target movement.');
        return;
      }
      motion.progressAt = performance.now();
    }
    await this.tick(motion);
  }

  private async tick(motion: Motion) {
    const position = this.position;
    if (this.movement !== motion || !position || !motion.direction || motion.bestHeight === undefined) return;
    if (!this.canMove()) {
      await this.stop();
      return;
    }

    const now = performance.now();
    const sign = motion.direction === 'up' ? 1 : -1;
    const progress = sign * (position.heightCm - motion.bestHeight);
    if (progress >= 0.15) {
      motion.bestHeight = position.heightCm;
      motion.progressAt = now;
    }

    const noProgress = now - motion.progressAt >= STALL_MS;
    const staleHeight = now - this.sampleAt > SAMPLE_TIMEOUT_MS;
    const awaitingDirectStart = motion.reference && motion.bestHeight === motion.initialHeight;
    if (progress < -0.5 || noProgress || now - motion.startedAt >= MAX_MOVE_MS ||
        (staleHeight && !awaitingDirectStart)) {
      await this.stop(awaitingDirectStart && noProgress
        ? 'The desk did not move in response to the direct target.'
        : 'Desk movement stopped. Check the desk before trying again.');
      return;
    }

    const sentAt = performance.now();
    try {
      if (motion.reference) {
        motion.reference.sent = true;
        motion.command = withTimeout(motion.reference.write(motion.reference.targetBytes), COMMAND_TIMEOUT_MS);
      } else {
        motion.command = withTimeout(this.write([COMMAND[motion.direction], 0]), COMMAND_TIMEOUT_MS);
      }
      await motion.command;
      if (motion.reference && this.movement === motion && performance.now() - this.sampleAt >= REFERENCE_POLL_MS) {
        const readback = withTimeout(this.read(), COMMAND_TIMEOUT_MS);
        motion.command = readback;
        const latest = await readback;
        if (this.movement === motion) this.update(latest);
      }
    } catch {
      if (this.movement === motion) await this.stop('Lost the Bluetooth connection while moving.');
      return;
    }
    if (this.movement === motion) {
      const interval = motion.reference ? REFERENCE_INTERVAL_MS : COMMAND_INTERVAL_MS;
      motion.timer = setTimeout(() => void this.tick(motion), Math.max(0, interval - (performance.now() - sentAt)));
    }
  }

  private async finish(motion: Motion, message?: string) {
    // Keep Stop behind the last issued write, with a bound on both operations.
    await motion.command?.catch(() => undefined);
    let stopped = true;
    if (motion.reference?.sent) {
      try {
        await withTimeout(motion.reference.write(REFERENCE_ABORT), COMMAND_TIMEOUT_MS);
      } catch {
        stopped = false;
      }
    }
    if (motion.command) {
      try {
        await withTimeout(this.write([COMMAND.stop, 0]), COMMAND_TIMEOUT_MS);
      } catch {
        stopped = false;
      }
    }
    this.stopping = undefined;
    this.finished(message);
    if (!stopped) this.stopFailed();
  }
}
