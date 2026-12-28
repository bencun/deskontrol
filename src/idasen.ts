import type { Peripheral } from 'react-native-ble-manager';

const DESK_ADVERTISING_SERVICE = '99fa0001-338a-1024-8a49-009c0215f78a';
export const HEIGHT_SERVICE = '99fa0020-338a-1024-8a49-009c0215f78a';
export const HEIGHT_CHARACTERISTIC = '99fa0021-338a-1024-8a49-009c0215f78a';

export function deskName(device: Peripheral): string {
  return device.advertising.localName || device.name || device.id;
}

export function isDesk(device: Peripheral): boolean {
  const advertisedName = device.advertising.localName || device.name || '';
  const hasDeskService = device.advertising.serviceUUIDs?.some(
    (uuid) => [DESK_ADVERTISING_SERVICE, HEIGHT_SERVICE].includes(uuid.toLowerCase()),
  );
  return device.advertising.isConnectable !== false &&
    (Boolean(hasDeskService) || /^(?:desk|linak|id[åa]sen)(?:[\s_-]|\d|$)/i.test(advertisedName));
}

// LINAK reports travel in tenths of a millimeter, followed by signed speed.
// The stock IDÅSEN's reference desktop height is 62 cm.
export function decodeHeightCm(payload: number[]): number | null {
  if (payload.length !== 4) return null;
  const travel = payload[0] + payload[1] * 256;
  return 62 + travel / 100;
}
