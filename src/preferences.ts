import { File, Paths } from 'expo-file-system';

import { readProfileNames, type ProfileNames } from './profileNames';

export type Presets = [number | null, number | null, number | null];
export type Preferences = { lastDesk?: string; presets: Record<string, Presets>; profileNames: ProfileNames };

export const EMPTY_PRESETS: Presets = [null, null, null];

function preferencesFile() {
  return new File(Paths.document, 'deskontrol.json');
}

export function readPreferences(): Preferences {
  try {
    const file = preferencesFile();
    if (file.exists) {
      const data = JSON.parse(file.textSync());
      const presets: Preferences['presets'] = {};
      for (const [id, values] of Object.entries(data.presets ?? {})) {
        if (Array.isArray(values) && values.length === 3) {
          const height = (index: number) => Number.isFinite(values[index]) ? Number(values[index]) : null;
          presets[id] = [height(0), height(1), height(2)];
        }
      }
      return {
        lastDesk: typeof data.lastDesk === 'string' ? data.lastDesk : undefined,
        presets,
        profileNames: readProfileNames(data.profileNames),
      };
    }
  } catch {
    // A missing or unreadable preferences file should still allow manual connection.
  }
  return { presets: {}, profileNames: readProfileNames(undefined) };
}

export function writePreferences(preferences: Preferences) {
  preferencesFile().writeSync(JSON.stringify(preferences));
}
