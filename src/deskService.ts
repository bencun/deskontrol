import { requireNativeModule, type NativeModule } from 'expo';

import type { PresetIndex } from './presetConfirmation';

export type PresetMoveState = {
  revision: number;
  active: boolean;
  heightCm: number | null;
  message: string | null;
};

type DeskServiceEvents = { moveChanged: (state: PresetMoveState) => void };

declare class DeskontrolService extends NativeModule<DeskServiceEvents> {
  getMoveState(): Promise<PresetMoveState>;
  acquireUiConnection(): Promise<number | null>;
  releaseUiConnection(token: number): Promise<void>;
  prepareNotifications(): Promise<boolean>;
  startPreset(device: string, slot: PresetIndex): Promise<void>;
  stopPreset(): Promise<void>;
  refreshWidget(): Promise<void>;
}

export default requireNativeModule<DeskontrolService>('DeskontrolService');
