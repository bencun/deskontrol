import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import BleManager, { BleScanMode, BleState, type Peripheral } from 'react-native-ble-manager';

import { DeskMotion, type DeskPosition, type Direction } from './deskMotion';
import DeskService, { type PresetMoveState } from './deskService';
import {
  COMMAND_CHARACTERISTIC, COMMAND_SERVICE, decodePosition, deskName,
  HEIGHT_CHARACTERISTIC, HEIGHT_SERVICE, REFERENCE_CHARACTERISTIC, REFERENCE_SERVICE, isDesk,
} from './idasen';
import { EMPTY_PRESETS, readPreferences, writePreferences, type Preferences, type Presets } from './preferences';
import type { PresetIndex } from './presetConfirmation';
import { readProfileNames, type ProfileNames } from './profileNames';

type Status =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'scanning' }
  | { kind: 'connecting'; name: string }
  | { kind: 'connected'; id: string; name: string; heightCm: number; live: boolean; canMove: boolean; canUsePresets: boolean }
  | { kind: 'closing' };

type Connection = {
  kind: 'connection';
  id: string;
  lease?: number;
  timer?: ReturnType<typeof setTimeout>;
  position?: DeskPosition;
  motion?: DeskMotion;
};

type Session = { kind: 'preparing' } | { kind: 'scan' } | Connection;
const INITIAL_PRESET_MOVE: PresetMoveState = { revision: -1, active: false, heightCm: null, message: null };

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

async function readPosition(id: string): Promise<DeskPosition> {
  const value = await BleManager.read(id, HEIGHT_SERVICE, HEIGHT_CHARACTERISTIC);
  const position = decodePosition(value);
  if (!position) throw new Error('The desk returned an invalid height reading.');
  return position;
}

export function useDesk() {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [pairedDevices, setPairedDevices] = useState<Peripheral[]>([]);
  const [discoveredDevices, setDiscoveredDevices] = useState<Peripheral[]>([]);
  const [message, setMessage] = useState<string>();
  const [movement, setMovement] = useState<Direction | null>(null);
  const [presetMove, setPresetMove] = useState(INITIAL_PRESET_MOVE);
  const [preferences, setPreferences] = useState(readPreferences);
  const prefsRef = useRef(preferences);
  const sessionRef = useRef<Session | null>(null);
  const cleanupRef = useRef<Promise<void> | null>(null);
  const mounted = useRef(false);
  const foreground = useRef(AppState.currentState !== 'background');
  const focused = useRef(true);
  const autoAttempted = useRef(false);
  const presetMoveRef = useRef(INITIAL_PRESET_MOVE);
  const startingPreset = useRef(false);

  const publishPosition = useCallback((session: Connection, position: DeskPosition) => {
    if (sessionRef.current !== session) return;
    session.position = position;
    setStatus((previous) => previous.kind === 'connected' ? { ...previous, heightCm: position.heightCm } : previous);
  }, []);

  const savePreferences = useCallback((next: Preferences) => {
    try {
      writePreferences(next);
      prefsRef.current = next;
      setPreferences(next);
      void DeskService.refreshWidget().catch(() => undefined);
      return true;
    } catch {
      setMessage('Could not save your desk settings.');
      return false;
    }
  }, []);

  const refreshPairedDesks = useCallback(async () => {
    if (Number(Platform.Version) >= 31 &&
        !(await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT))) {
      if (mounted.current && foreground.current) setPairedDevices([]);
      return [];
    }
    if (!mounted.current || !foreground.current) return [];

    await BleManager.start({ showAlert: false });
    if (!mounted.current || !foreground.current) return [];

    const paired = await BleManager.getBondedPeripherals();
    if (mounted.current && foreground.current) setPairedDevices(paired);
    return paired;
  }, []);

  const endSession = useCallback(async (notice?: string) => {
    if (cleanupRef.current) return cleanupRef.current;
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;

    if (session.kind === 'connection') clearTimeout(session.timer);

    if (session.kind === 'scan' || session.kind === 'connection') {
      if (mounted.current) setStatus({ kind: 'closing' });
      const cleanup = async () => {
        if (session.kind === 'scan') {
          await BleManager.stopScan();
        } else if (session.lease !== undefined) {
          try {
            await session.motion?.stop();
          } finally {
            try {
              await BleManager.disconnect(session.id);
            } finally {
              await DeskService.releaseUiConnection(session.lease);
            }
          }
        }
      };
      cleanupRef.current = cleanup().catch(() => undefined);
      await cleanupRef.current;
      cleanupRef.current = null;
    }

    if (mounted.current) {
      setMovement(null);
      setStatus({ kind: 'idle' });
      setMessage(notice);
    }
  }, []);

  const connect = useCallback(async (device: Peripheral) => {
    const previous = sessionRef.current;
    if (!mounted.current || !foreground.current || presetMoveRef.current.active ||
        (previous && previous.kind !== 'scan') || cleanupRef.current) return;

    autoAttempted.current = true;
    const name = deskName(device);
    const session: Connection = { kind: 'connection', id: device.id };
    sessionRef.current = session;
    setStatus({ kind: 'connecting', name });
    setMessage(undefined);

    try {
      if (previous?.kind === 'scan') await BleManager.stopScan();
      if (sessionRef.current !== session) return;

      const lease = await DeskService.acquireUiConnection();
      if (sessionRef.current !== session) {
        if (lease !== null) await DeskService.releaseUiConnection(lease);
        return;
      }
      if (lease === null) {
        await endSession();
        return;
      }
      session.lease = lease;

      session.timer = setTimeout(() => {
        if (sessionRef.current === session) void endSession('Connection timed out. Wake the desk and try again.');
      }, 15000);
      await BleManager.connect(device.id, { autoconnect: false });
      if (sessionRef.current !== session) return;

      const services = await BleManager.retrieveServices(device.id);
      if (sessionRef.current !== session) return;
      const characteristics = services.characteristics ?? [];
      const height = characteristics.find((entry) =>
        entry.service.toLowerCase() === HEIGHT_SERVICE &&
        entry.characteristic.toLowerCase() === HEIGHT_CHARACTERISTIC,
      );
      if (!height) throw new Error('This device does not expose the IDÅSEN height characteristic.');

      const live = Boolean(height.properties.Notify || height.properties.Indicate);
      if (live) {
        await BleManager.startNotification(device.id, HEIGHT_SERVICE, HEIGHT_CHARACTERISTIC);
        if (sessionRef.current !== session) return;
      }

      const initialPosition = await readPosition(device.id);
      if (sessionRef.current !== session) return;
      session.position ??= initialPosition;

      const command = characteristics.find((entry) =>
        entry.service.toLowerCase() === COMMAND_SERVICE &&
        entry.characteristic.toLowerCase() === COMMAND_CHARACTERISTIC,
      );
      const write = command?.properties.WriteWithoutResponse ? BleManager.writeWithoutResponse.bind(BleManager)
        : command?.properties.Write ? BleManager.write.bind(BleManager) : undefined;
      const reference = characteristics.find((entry) =>
        entry.service.toLowerCase() === REFERENCE_SERVICE &&
        entry.characteristic.toLowerCase() === REFERENCE_CHARACTERISTIC,
      );
      const canUsePresets = Boolean(write && (reference?.properties.Write || reference?.properties.WriteWithoutResponse));

      if (live && write) {
        session.motion = new DeskMotion(
          async () => {
            const position = await readPosition(device.id);
            publishPosition(session, position);
            return position;
          },
          (value) => write(device.id, COMMAND_SERVICE, COMMAND_CHARACTERISTIC, value),
          () => foreground.current && focused.current && sessionRef.current === session &&
            AppState.currentState === 'active',
          (notice) => {
            if (sessionRef.current === session) {
              setMovement(null);
              if (notice) setMessage(notice);
            }
          },
          () => {
            if (sessionRef.current === session) void endSession('Bluetooth stopped responding. The desk was disconnected.');
          },
        );
      }

      clearTimeout(session.timer);
      setStatus({
        kind: 'connected', id: device.id, name, heightCm: session.position.heightCm,
        live, canMove: Boolean(session.motion), canUsePresets,
      });
      if (prefsRef.current.lastDesk !== device.id) {
        savePreferences({ ...prefsRef.current, lastDesk: device.id });
      }
    } catch (error) {
      if (sessionRef.current === session) await endSession(`Could not read the desk. ${errorMessage(error)}`);
    }
  }, [endSession, publishPosition, savePreferences]);

  useEffect(() => {
    mounted.current = true;
    let checkingPaired = false;

    async function activate() {
      if (checkingPaired || !foreground.current || sessionRef.current || presetMoveRef.current.active) return;
      checkingPaired = true;
      try {
        await cleanupRef.current;
        if (!mounted.current || !foreground.current || sessionRef.current || presetMoveRef.current.active) return;
        const paired = await refreshPairedDesks();
        if (!mounted.current || !foreground.current || sessionRef.current ||
            autoAttempted.current || presetMoveRef.current.active) return;
        const candidates = paired.filter(isDesk);
        const desk = paired.find((device) => device.id === prefsRef.current.lastDesk) ??
          (candidates.length === 1 ? candidates[0] : undefined);
        if (desk) void connect(desk);
      } catch {
        // A later foreground entry or a manual scan can retry the lookup.
      } finally {
        checkingPaired = false;
      }
    }

    function observePreset(next: PresetMoveState) {
      if (!mounted.current || next.revision <= presetMoveRef.current.revision) return;
      const wasActive = presetMoveRef.current.active;
      presetMoveRef.current = next;
      setPresetMove(next);
      if (next.active && !wasActive) {
        setMessage(undefined);
        void endSession();
      } else if (!next.active && wasActive) {
        autoAttempted.current = false;
        void activate();
      }
    }

    const subscriptions = [
      DeskService.addListener('moveChanged', observePreset),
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

        const position = decodePosition(value);
        if (!position) return;
        publishPosition(session, position);
        session.motion?.update(position);
      }),
      AppState.addEventListener('change', (state) => {
        foreground.current = state === 'active';
        if (foreground.current) {
          void activate();
        } else {
          autoAttempted.current = false;
          // Keep the permission prompt intact. No scan or connection runs in this phase.
          if (sessionRef.current?.kind !== 'preparing') void endSession();
        }
      }),
      AppState.addEventListener('blur', () => {
        focused.current = false;
        const session = sessionRef.current;
        if (session?.kind === 'connection') void session.motion?.stop();
      }),
      AppState.addEventListener('focus', () => {
        focused.current = true;
      }),
      BleManager.onDidUpdateState(({ state }) => {
        if (state === BleState.On) {
          void activate();
        } else if (state === BleState.Off) {
          if (sessionRef.current?.kind !== 'preparing') void endSession();
          setPairedDevices([]);
          setDiscoveredDevices([]);
        }
      }),
    ];
    void DeskService.getMoveState().then(observePreset).catch(() => undefined).finally(activate);
    void DeskService.refreshWidget().catch(() => undefined);

    return () => {
      mounted.current = false;
      subscriptions.forEach((subscription) => subscription.remove());
      void endSession();
    };
  }, [connect, endSession, publishPosition, refreshPairedDesks]);

  async function scan() {
    if (sessionRef.current || cleanupRef.current || !foreground.current || presetMoveRef.current.active) return;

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
      if (!foreground.current) {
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

  function startMove(move: Direction) {
    const session = sessionRef.current;
    if (session?.kind !== 'connection' || !session.motion || presetMoveRef.current.active || startingPreset.current) return;
    if (session.motion.start(move)) {
      setMovement(move);
      setMessage(undefined);
    }
  }

  async function startPreset(index: PresetIndex) {
    const session = sessionRef.current;
    if (session?.kind !== 'connection' || movement !== null || !foreground.current ||
        presetMoveRef.current.active || startingPreset.current || prefsRef.current.presets[session.id]?.[index] == null) return;
    startingPreset.current = true;
    setMessage(undefined);
    try {
      let notifications = await DeskService.prepareNotifications();
      if (!notifications && Number(Platform.Version) >= 33) {
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        notifications = await DeskService.prepareNotifications();
      }
      if (!notifications) throw new Error('Allow Deskontrol notifications in Android settings to use Stop during preset moves.');
      if (sessionRef.current !== session || !foreground.current) {
        if (mounted.current) setMessage('Notifications are enabled. Tap the preset again to move the desk.');
        return;
      }
      await DeskService.startPreset(session.id, index);
    } catch (error) {
      if (mounted.current) setMessage(errorMessage(error));
    } finally {
      startingPreset.current = false;
    }
  }

  function stopMove(direction?: Direction) {
    if (!direction && presetMoveRef.current.active) {
      void DeskService.stopPreset().catch((error) => setMessage(errorMessage(error)));
      return;
    }
    const session = sessionRef.current;
    if (session?.kind !== 'connection') return;
    if (direction) session.motion?.stopManual(direction);
    else void session.motion?.stop();
  }

  function savePreset(index: 0 | 1 | 2) {
    const session = sessionRef.current;
    if (session?.kind !== 'connection' || !session.position || movement !== null ||
        presetMoveRef.current.active || startingPreset.current ||
        Math.abs(session.position.speedCmPerSecond) > 0.1) return;
    const previous = prefsRef.current;
    const presets: Presets = [...(previous.presets[session.id] ?? EMPTY_PRESETS)];
    presets[index] = session.position.heightCm;
    setMessage(undefined);
    savePreferences({ ...previous, presets: { ...previous.presets, [session.id]: presets } });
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
  const presets = status.kind === 'connected' ? preferences.presets[status.id] ?? EMPTY_PRESETS : EMPTY_PRESETS;

  return {
    status, devices, message: message ?? presetMove.message, scan, connect, disconnect: () => endSession(),
    movement, presetMove, startMove, startPreset, stopMove, presets, savePreset,
    profileNames: preferences.profileNames,
    saveProfileNames: (names: ProfileNames) =>
      savePreferences({ ...prefsRef.current, profileNames: readProfileNames(names) }),
  };
}
