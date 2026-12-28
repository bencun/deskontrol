import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import type { Direction } from './src/deskMotion';
import { deskName } from './src/idasen';
import { nextPresetConfirmation, type PresetConfirmation, type PresetIndex } from './src/presetConfirmation';
import { DEFAULT_PROFILE_NAMES, PROFILE_NAME_MAX_LENGTH, PROFILE_SLOTS, type ProfileNames } from './src/profileNames';
import { useDesk } from './src/useDesk';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <DeskScreen />
    </SafeAreaProvider>
  );
}

function DeskScreen() {
  const {
    status, devices, message, scan, connect, disconnect, movement, presetMove,
    startMove, startPreset, stopMove, presets, savePreset, profileNames, saveProfileNames,
  } = useDesk();
  const [showOtherDevices, setShowOtherDevices] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<PresetConfirmation | null>(null);
  const [nameDraft, setNameDraft] = useState<ProfileNames | null>(null);
  const knownDesks = devices.filter(({ likelyDesk }) => likelyDesk);
  const otherDevices = devices.filter(({ likelyDesk }) => !likelyDesk);
  const visibleDevices = showOtherDevices ? [...knownDesks, ...otherDevices] : knownDesks;
  const connected = status.kind === 'connected';
  const scanning = status.kind === 'scanning';
  const connecting = status.kind === 'connecting';
  const busy = status.kind === 'preparing' || status.kind === 'closing' || connecting;
  const title = connected || connecting ? status.name : 'IDÅSEN';
  const stateLabel = presetMove.active ? 'Moving' : connected ? 'Connected' : connecting ? 'Connecting' : scanning ? 'Scanning' : 'Disconnected';
  const height = presetMove.active ? presetMove.heightCm : connected ? status.heightCm : null;

  useEffect(() => {
    if (!pendingUpdate) return;
    const timer = setTimeout(() => setPendingUpdate((current) => current === pendingUpdate ? null : current),
      Math.max(0, pendingUpdate.expiresAt - performance.now()));
    return () => clearTimeout(timer);
  }, [pendingUpdate]);

  useEffect(() => {
    const blur = AppState.addEventListener('blur', () => setPendingUpdate(null));
    const state = AppState.addEventListener('change', (next) => {
      if (next !== 'active') setPendingUpdate(null);
    });
    return () => {
      blur.remove();
      state.remove();
    };
  }, []);

  function moveDesk(move: Direction) {
    setPendingUpdate(null);
    startMove(move);
  }

  function pressPresetSave(index: PresetIndex) {
    if (status.kind !== 'connected' || movement !== null) return;
    const next = nextPresetConfirmation(pendingUpdate, status.id, index, presets[index], performance.now());
    setPendingUpdate(next);
    if (!next) savePreset(index);
  }

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.brand}>Deskontrol</Text>
          <View style={styles.status}>
            <View style={[styles.dot, (connected || presetMove.active) && styles.connectedDot]} />
            <Text style={styles.statusText}>{stateLabel}</Text>
          </View>
        </View>

        <View style={styles.heightCard}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <Text style={styles.secondary}>{presetMove.active || (connected && status.live) ? 'Live height' : 'Desk height'}</Text>
          <View style={styles.readout} accessible accessibilityLabel={height === null ? 'Height unavailable' : `${height.toFixed(1)} centimeters`}>
            <Text style={styles.height}>{height === null ? '—' : height.toFixed(1)}</Text>
            <Text style={styles.unit}>cm</Text>
          </View>
        </View>

        {!presetMove.active && connected && (status.canMove || status.canUsePresets) && (
          <View style={styles.devices}>
            {status.canMove && <View style={styles.movementRow}>
              {(['up', 'down'] as const).map((direction: Direction) => (
                <Pressable
                  key={direction}
                  accessibilityRole="button"
                  accessibilityLabel={direction === 'up' ? 'Hold to raise desk' : 'Hold to lower desk'}
                  disabled={movement !== null && movement !== direction}
                  onPressIn={() => moveDesk(direction)}
                  onPressOut={() => stopMove(direction)}
                  style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
                >
                  <Text style={styles.arrowText}>{direction === 'up' ? '↑' : '↓'}</Text>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                disabled={movement === null}
                onPress={() => stopMove()}
                style={({ pressed }) => [styles.stop, movement === null && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.stopText}>Stop</Text>
              </Pressable>
            </View>}
            <Text style={styles.sectionTitle} accessibilityRole="header">Profiles</Text>
            <View style={styles.movementRow}>
              {PROFILE_SLOTS.map((index) => {
                const height = presets[index];
                const label = profileNames[index];
                const disabled = !status.canUsePresets || height === null || movement !== null;
                const confirming = pendingUpdate?.deskId === status.id && pendingUpdate.index === index;
                return (
                  <View key={index} style={styles.presetCell}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={disabled}
                      accessibilityLabel={height === null ? `${label}, empty` : `${label}, ${height.toFixed(1)} centimeters`}
                      onPress={() => {
                        setPendingUpdate(null);
                        void startPreset(index);
                      }}
                      style={({ pressed }) => [styles.preset, disabled && styles.disabled, pressed && styles.pressed]}
                    >
                      <Text style={styles.deviceName} numberOfLines={2}>{label}</Text>
                      <Text style={styles.secondary}>{height === null ? 'Empty' : `${height.toFixed(1)} cm`}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={confirming
                        ? `Tap again to confirm updating ${label}`
                        : `${height === null ? 'Save' : 'Update'} ${label}`}
                      disabled={movement !== null}
                      onPress={() => pressPresetSave(index)}
                      style={({ pressed }) => [styles.savePreset, pressed && styles.pressed, movement !== null && styles.disabled]}
                    >
                      <Text style={[styles.connect, confirming && styles.confirmUpdate]} accessibilityLiveRegion="polite">
                        {confirming ? 'Tap again to confirm' : height === null ? 'Save' : 'Update'}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
            {!status.canUsePresets && (
              <Text style={styles.secondary}>Profiles require a desk with direct LINAK height control.</Text>
            )}
          </View>
        )}

        {!presetMove.active && (nameDraft ? (
          <View style={styles.nameEditor}>
            <Text style={styles.sectionTitle} accessibilityRole="header">Rename profiles</Text>
            {PROFILE_SLOTS.map((slot) => (
              <TextInput
                key={slot}
                accessibilityLabel={`Profile ${slot + 1} name`}
                autoCapitalize="words"
                maxLength={PROFILE_NAME_MAX_LENGTH}
                placeholder={DEFAULT_PROFILE_NAMES[slot]}
                placeholderTextColor="#A3B5A7"
                style={styles.nameInput}
                underlineColorAndroid="transparent"
                value={nameDraft[slot]}
                onChangeText={(name) => {
                  setNameDraft((draft) => {
                    if (!draft) return null;
                    const next: ProfileNames = [...draft];
                    next[slot] = name;
                    return next;
                  });
                }}
              />
            ))}
            <View style={styles.editorActions}>
              <Pressable accessibilityRole="button" onPress={() => setNameDraft(null)} style={styles.nameAction}>
                <Text style={styles.secondary}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (saveProfileNames(nameDraft)) setNameDraft(null);
                }}
                style={styles.nameAction}
              >
                <Text style={styles.connect}>Save names</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            style={styles.renameButton}
            onPress={() => {
              setPendingUpdate(null);
              setNameDraft([...profileNames]);
            }}
          >
            <Text style={styles.connect}>Rename profiles</Text>
          </Pressable>
        ))}

        {presetMove.active ? (
          <Action label="Stop" onPress={() => stopMove()} />
        ) : connected || connecting || scanning ? (
          <Action
            label={scanning ? 'Stop scan' : connecting ? 'Cancel connection' : 'Disconnect'}
            onPress={() => {
              setPendingUpdate(null);
              disconnect();
            }}
          />
        ) : (
          <Action label="Scan for desk" onPress={scan} busy={busy} />
        )}

        {message && <Text style={styles.message} accessibilityLiveRegion="polite">{message}</Text>}

        {!presetMove.active && !connected && !connecting && (
          <View style={styles.devices}>
            {knownDesks.length > 0 ? (
              <Text style={styles.sectionTitle} accessibilityRole="header">Desks</Text>
            ) : (
              <Text style={styles.secondary} accessibilityLiveRegion="polite">
                {scanning
                  ? 'Looking for nearby desks…'
                  : 'Press the Bluetooth button on the desk until its light blinks, then scan.'}
              </Text>
            )}
            {otherDevices.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showOtherDevices }}
                onPress={() => setShowOtherDevices((visible) => !visible)}
                style={styles.otherDevices}
              >
                <Text style={styles.connect}>
                  {showOtherDevices ? 'Hide other Bluetooth devices' : 'Show other Bluetooth devices'}
                </Text>
              </Pressable>
            )}
            {visibleDevices.map(({ device, paired }) => (
              <Pressable
                key={device.id}
                style={({ pressed }) => [styles.device, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Connect to ${deskName(device)}${paired ? ', paired in Android' : ''}`}
                disabled={busy}
                  onPress={() => {
                    setPendingUpdate(null);
                    void connect(device);
                  }}
              >
                <View style={styles.deviceText}>
                  <Text style={styles.deviceName}>{deskName(device)}</Text>
                  <Text style={styles.secondary}>{paired ? 'Paired in Android' : 'Nearby'}</Text>
                </View>
                <Text style={styles.connect}>Connect</Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Action({ label, onPress, busy }: { label: string; onPress: () => void; busy?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!busy, busy: !!busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      {busy ? <ActivityIndicator color="#16231A" /> : <Text style={styles.actionText}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111714' },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', padding: 24, gap: 18 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 8 },
  brand: { color: '#EDF6EC', fontSize: 24, fontWeight: '700', flexShrink: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#87938B' },
  connectedDot: { backgroundColor: '#BBF5A8' },
  statusText: { color: '#BDCBC1', fontSize: 13 },
  heightCard: { backgroundColor: '#1C2820', borderColor: '#314237', borderWidth: 1, borderRadius: 24, padding: 22 },
  title: { color: '#EDF6EC', fontSize: 26, fontWeight: '700', marginBottom: 4 },
  secondary: { color: '#BDCBC1', fontSize: 14, lineHeight: 21 },
  readout: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 16 },
  height: { color: '#EDF6EC', fontSize: 62, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1 },
  unit: { color: '#BDCBC1', fontSize: 20 },
  action: { backgroundColor: '#BBF5A8', borderRadius: 16, alignItems: 'center', justifyContent: 'center', minHeight: 54, padding: 14 },
  actionText: { color: '#16231A', fontSize: 16, fontWeight: '700' },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.55 },
  movementRow: { flexDirection: 'row', gap: 8 },
  arrow: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    minHeight: 54, borderRadius: 16, backgroundColor: '#25372A',
  },
  arrowText: { color: '#EDF6EC', fontSize: 28, fontWeight: '700' },
  stop: { flex: 1.15, alignItems: 'center', justifyContent: 'center', minHeight: 54, borderRadius: 16, backgroundColor: '#F6B4AE' },
  stopText: { color: '#3D1817', fontSize: 16, fontWeight: '700' },
  presetCell: { flex: 1 },
  preset: { minHeight: 66, justifyContent: 'center', padding: 8, borderRadius: 13, backgroundColor: '#25372A' },
  savePreset: { minHeight: 45, alignItems: 'center', justifyContent: 'center' },
  confirmUpdate: { color: '#FFD4AC', textAlign: 'center' },
  renameButton: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  nameEditor: { padding: 14, gap: 8, borderRadius: 16, backgroundColor: '#1C2820' },
  nameInput: {
    minHeight: 48, borderRadius: 10, borderWidth: 1, borderColor: '#314237',
    paddingHorizontal: 12, color: '#EDF6EC', fontSize: 16,
  },
  editorActions: { flexDirection: 'row', justifyContent: 'flex-end' },
  nameAction: { paddingHorizontal: 12, minHeight: 48, justifyContent: 'center' },
  message: { color: '#FFD4AC', lineHeight: 22 },
  devices: { gap: 10 },
  otherDevices: { minHeight: 48, justifyContent: 'center' },
  sectionTitle: { color: '#EDF6EC', fontSize: 17, fontWeight: '700' },
  device: { borderWidth: 1, borderColor: '#314237', borderRadius: 16, padding: 14, gap: 12, flexDirection: 'row', alignItems: 'center' },
  deviceText: { flex: 1 },
  deviceName: { color: '#EDF6EC', fontSize: 16, fontWeight: '600' },
  connect: { color: '#BBF5A8', fontWeight: '600' },
});
