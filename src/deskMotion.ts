export type Direction = 'up' | 'down';
export type Move = Direction | number;
export type DeskPosition = { heightCm: number; speedCmPerSecond: number };

const COMMAND = { up: 0x47, down: 0x46, stop: 0xff };
const COMMAND_INTERVAL_MS = 120;
const COMMAND_TIMEOUT_MS = 400;
const MAX_MOVE_MS = 35_000;
const STALL_MS = 1_800;
const SAMPLE_TIMEOUT_MS = 800;
const POSITION_TOLERANCE_CM = 0.5;

type Motion = {
  direction?: Direction;
  target?: number;
  startedAt: number;
  progressAt: number;
  bestHeight?: number;
  command?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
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
  ) {}

  start(move: Move): boolean {
    if (this.movement || this.stopping || !this.canMove() ||
        (typeof move === 'number' && !Number.isFinite(move))) return false;
    const now = performance.now();
    const motion: Motion = {
      direction: typeof move === 'string' ? move : undefined,
      target: typeof move === 'number' ? move : undefined,
      startedAt: now,
      progressAt: now,
    };
    this.movement = motion;
    void this.begin(motion);
    return true;
  }

  update(position: DeskPosition) {
    this.position = position;
    this.sampleAt = performance.now();
    const motion = this.movement;
    if (motion?.target !== undefined && motion.command && this.arrived(motion, position)) {
      void this.stop();
    }
  }

  stopManual(direction: Direction) {
    if (this.movement?.target === undefined && this.movement?.direction === direction) {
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
      motion.bestHeight = initial.heightCm;
      motion.progressAt = performance.now();
      if (motion.target !== undefined) {
        motion.direction = motion.target > initial.heightCm ? 'up' : 'down';
        if (Math.abs(motion.target - initial.heightCm) <= POSITION_TOLERANCE_CM) {
          await this.stop();
          return;
        }
      }
      await this.tick(motion);
    } catch {
      if (this.movement === motion) await this.stop('Could not read the desk before moving.');
    }
  }

  private arrived(motion: Motion, position: DeskPosition) {
    if (motion.target === undefined || !motion.direction) return false;
    const sign = motion.direction === 'up' ? 1 : -1;
    const remaining = sign * (motion.target - position.heightCm);
    // Allow for travel between the last notification and the motor coming to rest.
    const brakingDistance = Math.min(1, Math.max(0, sign * position.speedCmPerSecond) * 0.2);
    return remaining <= Math.max(POSITION_TOLERANCE_CM, brakingDistance);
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

    if (progress < -0.5 || now - motion.progressAt >= STALL_MS || now - motion.startedAt >= MAX_MOVE_MS ||
        now - this.sampleAt > SAMPLE_TIMEOUT_MS) {
      await this.stop('Desk movement stopped. Check the desk before trying again.');
      return;
    }

    const sentAt = performance.now();
    try {
      motion.command = withTimeout(this.write([COMMAND[motion.direction], 0]), COMMAND_TIMEOUT_MS);
      await motion.command;
    } catch {
      if (this.movement === motion) await this.stop('Lost the Bluetooth connection while moving.');
      return;
    }
    if (this.movement === motion) {
      motion.timer = setTimeout(() => void this.tick(motion), Math.max(0, COMMAND_INTERVAL_MS - (performance.now() - sentAt)));
    }
  }

  private async finish(motion: Motion, message?: string) {
    // Keep Stop behind the last issued write, with a bound on both operations.
    await motion.command?.catch(() => undefined);
    let stopped = true;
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
