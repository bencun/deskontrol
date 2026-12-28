export type ProfileNames = [string, string, string];

export const DEFAULT_PROFILE_NAMES: ProfileNames = ['Sitting', 'Standing', 'Custom'];
export const PROFILE_NAME_MAX_LENGTH = 24;
export const PROFILE_SLOTS = [0, 1, 2] as const;

export function readProfileNames(value: unknown): ProfileNames {
  const names: ProfileNames = [...DEFAULT_PROFILE_NAMES];
  if (Array.isArray(value)) {
    for (const slot of PROFILE_SLOTS) {
      const name = value[slot];
      if (typeof name === 'string') {
        names[slot] = name.trim().slice(0, PROFILE_NAME_MAX_LENGTH).trim() || names[slot];
      }
    }
  }
  return names;
}
