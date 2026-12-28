import type { Peripheral } from 'react-native-ble-manager';

import type { DeskPosition } from './deskMotion';

export const COMMAND_SERVICE = '99fa0001-338a-1024-8a49-009c0215f78a';
export const COMMAND_CHARACTERISTIC = '99fa0002-338a-1024-8a49-009c0215f78a';
export const HEIGHT_SERVICE = '99fa0020-338a-1024-8a49-009c0215f78a';
export const HEIGHT_CHARACTERISTIC = '99fa0021-338a-1024-8a49-009c0215f78a';
export const REFERENCE_SERVICE = '99fa0030-338a-1024-8a49-009c0215f78a';
export const REFERENCE_CHARACTERISTIC = '99fa0031-338a-1024-8a49-009c0215f78a';

export function deskName(device: Peripheral): string {
  return device.advertising.localName || device.name || device.id;
}

export function isDesk(device: Peripheral): boolean {
  const advertisedName = device.advertising.localName || device.name || '';
  const hasDeskService = device.advertising.serviceUUIDs?.some(
    (uuid) => [COMMAND_SERVICE, HEIGHT_SERVICE].includes(uuid.toLowerCase()),
  );
  return device.advertising.isConnectable !== false &&
    (Boolean(hasDeskService) || /^(?:desk|linak|id[åa]sen)(?:[\s_-]|\d|$)/i.test(advertisedName));
}

// LINAK reports travel in tenths of a millimeter, followed by signed speed.
// The stock IDÅSEN's reference desktop height is 62 cm.
export function decodePosition(payload: number[]): DeskPosition | null {
  if (payload.length !== 4) return null;
  const travel = payload[0] + payload[1] * 256;
  const speed = payload[2] + payload[3] * 256;
  return { heightCm: 62 + travel / 100, speedCmPerSecond: (speed < 0x8000 ? speed : speed - 0x10000) / 100 };
}
