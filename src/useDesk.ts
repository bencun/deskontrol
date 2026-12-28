import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import BleManager, { BleScanMode, BleState, type Peripheral } from 'react-native-ble-manager';

import { decodeHeightCm, deskName, HEIGHT_CHARACTERISTIC, HEIGHT_SERVICE, isDesk } from './idasen';

type Status =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'scanning' }
  | { kind: 'connecting'; name: string }
  | { kind: 'connected'; name: string; heightCm: number; live: boolean }
  | { kind: 'closing' };

type Session =
  | { kind: 'preparing' }
  | { kind: 'scan' }
  | { kind: 'connection'; id: string; timer?: ReturnType<typeof setTimeout>; heightCm?: number };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function requestPermissions(): Promise<void> {
  const permissions = Number(Platform.Version) >= 31
    ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
    : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const grants = await PermissionsAndroid.requestMultiple(permissions);

  if (permissions.some((permission) => grants[permission] !== PermissionsAndroid.RESULTS.GRANTED)) {
    const permissionName = Number(Platform.Version) >= 31 ? 'Nearby devices' : 'Location';
    throw new Error(`Allow ${permissionName} in this app's Android settings, then scan again.`);
  }
}

export function useDesk() {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [pairedDevices, setPairedDevices] = useState<Peripheral[]>([]);
  const [discoveredDevices, setDiscoveredDevices] = useState<Peripheral[]>([]);
  const [message, setMessage] = useState<string>();
  const sessionRef = useRef<Session | null>(null);
  const cleanupRef = useRef<Promise<void> | null>(null);
  const mounted = useRef(false);

  const refreshPairedDesks = useCallback(async () => {
    if (Number(Platform.Version) >= 31 &&
        !await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)) {
      if (mounted.current) setPairedDevices([]);
      return;
    }

    await BleManager.start({ showAlert: false });
    const paired = await BleManager.getBondedPeripherals();
    if (mounted.current) setPairedDevices(paired);
  }, []);

  const endSession = useCallback(async (message?: string) => {
    const session = sessionRef.current;
    sessionRef.current = null;

    if (session?.kind === 'connection') clearTimeout(session.timer);

    if (session?.kind === 'scan' || session?.kind === 'connection') {
      if (mounted.current) setStatus({ kind: 'closing' });
      const cleanup = session.kind === 'scan' ? BleManager.stopScan() : BleManager.disconnect(session.id);
      cleanupRef.current = cleanup.catch(() => undefined);
      await cleanupRef.current;
      cleanupRef.current = null;
    }

    if (mounted.current) {
      setStatus({ kind: 'idle' });
      setMessage(message);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const subscriptions = [
      BleManager.onDiscoverPeripheral((device) => {
        if (sessionRef.current?.kind !== 'scan' || device.advertising.isConnectable === false) return;

        setDiscoveredDevices((old) => old.some(({ id }) => id === device.id)
          ? old.map((entry) => entry.id === device.id ? device : entry)
          : [...old, device]);
      }),
      BleManager.onStopScan(({ status: scanStatus }) => {
        if (sessionRef.current?.kind !== 'scan') return;
        sessionRef.current = null;
        setStatus({ kind: 'idle' });
        if (scanStatus !== undefined && scanStatus !== 0 && scanStatus !== 10) {
          setMessage(`Android could not finish the scan (code ${scanStatus}). Try again.`);
        }
      }),
      BleManager.onDisconnectPeripheral(({ peripheral }) => {
        const session = sessionRef.current;
        if (session?.kind === 'connection' && peripheral === session.id) {
          void endSession('The desk disconnected. Tap it to reconnect.');
        }
      }),
      BleManager.onDidUpdateValueForCharacteristic(({ peripheral, service, characteristic, value }) => {
        const session = sessionRef.current;
        if (session?.kind !== 'connection' || peripheral !== session.id ||
            service.toLowerCase() !== HEIGHT_SERVICE || characteristic.toLowerCase() !== HEIGHT_CHARACTERISTIC) return;

        const heightCm = decodeHeightCm(value);
        if (heightCm === null) return;
        session.heightCm = heightCm;
        setStatus((previous) => previous.kind === 'connected' ? { ...previous, heightCm } : previous);
      }),
      AppState.addEventListener('change', (state) => {
        if (state === 'active' && !sessionRef.current) {
          void refreshPairedDesks().catch(() => undefined);
        } else if (state !== 'active' && sessionRef.current && sessionRef.current.kind !== 'preparing') {
          void endSession();
        }
      }),
      BleManager.onDidUpdateState(({ state }) => {
        if (state === BleState.On && !sessionRef.current) {
          void refreshPairedDesks().catch(() => undefined);
        } else if (state === BleState.Off) {
          setPairedDevices([]);
          setDiscoveredDevices([]);
        }
      }),
    ];
    void refreshPairedDesks().catch(() => undefined);

    return () => {
      mounted.current = false;
      subscriptions.forEach((subscription) => subscription.remove());
      void endSession();
    };
  }, [endSession, refreshPairedDesks]);

  async function scan() {
    if (sessionRef.current || cleanupRef.current) return;

    const preparing: Session = { kind: 'preparing' };
    sessionRef.current = preparing;
    setStatus({ kind: 'preparing' });
    setMessage(undefined);
    setDiscoveredDevices([]);
    let activeSession: Session = preparing;

    try {
      await requestPermissions();
      if (sessionRef.current !== preparing) return;
      await BleManager.start({ showAlert: false });
      if (sessionRef.current !== preparing) return;
      const bluetoothState = await BleManager.checkState();
      if (sessionRef.current !== preparing) return;
      if (bluetoothState !== BleState.On) throw new Error('Turn on Bluetooth, then scan again.');
      await refreshPairedDesks();
      if (sessionRef.current !== preparing) return;
      if (AppState.currentState === 'background') {
        await endSession();
        return;
      }

      activeSession = { kind: 'scan' };
      sessionRef.current = activeSession;
      setStatus({ kind: 'scanning' });
      await BleManager.scan({ seconds: 10, scanMode: BleScanMode.LowLatency });
    } catch (error) {
      if (sessionRef.current === activeSession) await endSession(errorMessage(error));
    }
  }

  async function connect(device: Peripheral) {
    const previous = sessionRef.current;
    if ((previous && previous.kind !== 'scan') || cleanupRef.current) return;

    const name = deskName(device);
    const session: Extract<Session, { kind: 'connection' }> = {
      kind: 'connection', id: device.id,
    };
    sessionRef.current = session;
    setStatus({ kind: 'connecting', name });
    setMessage(undefined);

    try {
      if (previous?.kind === 'scan') await BleManager.stopScan();
      if (sessionRef.current !== session) return;

      session.timer = setTimeout(() => {
        if (sessionRef.current === session) void endSession('Connection timed out. Wake the desk and try again.');
      }, 15000);
      await BleManager.connect(device.id, { autoconnect: false });
      if (sessionRef.current !== session) return;

      const services = await BleManager.retrieveServices(device.id);
      if (sessionRef.current !== session) return;
      const characteristic = services.characteristics?.find((entry) =>
        entry.service.toLowerCase() === HEIGHT_SERVICE &&
        entry.characteristic.toLowerCase() === HEIGHT_CHARACTERISTIC,
      );
      if (!characteristic) throw new Error('This device does not expose the IDÅSEN height characteristic.');

      const live = Boolean(characteristic.properties.Notify || characteristic.properties.Indicate);
      if (live) {
        await BleManager.startNotification(device.id, HEIGHT_SERVICE, HEIGHT_CHARACTERISTIC);
        if (sessionRef.current !== session) return;
      }

      const firstReading = await BleManager.read(device.id, HEIGHT_SERVICE, HEIGHT_CHARACTERISTIC);
      if (sessionRef.current !== session) return;
      const heightCm = decodeHeightCm(firstReading);
      if (heightCm === null) throw new Error('The desk returned an invalid height reading.');

      clearTimeout(session.timer);
      setStatus({ kind: 'connected', name, heightCm: session.heightCm ?? heightCm, live });
    } catch (error) {
      if (sessionRef.current === session) await endSession(`Could not read the desk. ${errorMessage(error)}`);
    }
  }

  const devices = [
    ...pairedDevices.map((device) => ({
      device,
      paired: true,
      likelyDesk: isDesk(device) || discoveredDevices.some((nearby) => nearby.id === device.id && isDesk(nearby)),
    })),
    ...discoveredDevices
      .filter((device) => !pairedDevices.some((paired) => paired.id === device.id))
      .map((device) => ({ device, paired: false, likelyDesk: isDesk(device) })),
  ];

  return { status, devices, message, scan, connect, disconnect: () => endSession() };
}
