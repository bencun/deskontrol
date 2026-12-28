export type PresetIndex = 0 | 1 | 2;

export type PresetConfirmation = {
  deskId: string;
  index: PresetIndex;
  savedHeight: number;
  expiresAt: number;
};

const CONFIRMATION_WINDOW_MS = 5_000;

// A null result means the slot is empty or the overwrite was confirmed.
export function nextPresetConfirmation(
  pending: PresetConfirmation | null,
  deskId: string,
  index: PresetIndex,
  savedHeight: number | null,
  now: number,
): PresetConfirmation | null {
  if (savedHeight === null ||
      (pending?.deskId === deskId && pending.index === index &&
        pending.savedHeight === savedHeight && now < pending.expiresAt)) return null;
  return { deskId, index, savedHeight, expiresAt: now + CONFIRMATION_WINDOW_MS };
}
