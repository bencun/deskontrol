import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { deskName } from './src/idasen';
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
  const { status, devices, message, scan, connect, disconnect } = useDesk();
  const [showOtherDevices, setShowOtherDevices] = useState(false);
  const knownDesks = devices.filter(({ likelyDesk }) => likelyDesk);
  const otherDevices = devices.filter(({ likelyDesk }) => !likelyDesk);
  const visibleDevices = showOtherDevices ? [...knownDesks, ...otherDevices] : knownDesks;
  const connected = status.kind === 'connected';
  const scanning = status.kind === 'scanning';
  const connecting = status.kind === 'connecting';
  const busy = status.kind === 'preparing' || status.kind === 'closing' || connecting;
  const title = connected || connecting ? status.name : 'IDÅSEN';
  const stateLabel = connected ? 'Connected' : connecting ? 'Connecting' : scanning ? 'Scanning' : 'Disconnected';

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.brand}>Deskontrol</Text>
          <View style={styles.status}>
            <View style={[styles.dot, connected && styles.connectedDot]} />
            <Text style={styles.statusText}>{stateLabel}</Text>
          </View>
        </View>

        <View style={styles.heightCard}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <Text style={styles.secondary}>{connected && status.live ? 'Live height' : 'Desk height'}</Text>
          <View style={styles.readout} accessible accessibilityLabel={connected ? `${status.heightCm.toFixed(1)} centimeters` : 'Height unavailable'}>
            <Text style={styles.height}>{connected ? status.heightCm.toFixed(1) : '—'}</Text>
            <Text style={styles.unit}>cm</Text>
          </View>
        </View>

        {connected || connecting || scanning ? (
          <Action
            label={scanning ? 'Stop scan' : connecting ? 'Cancel connection' : 'Disconnect'}
            onPress={disconnect}
          />
        ) : (
          <Action label="Scan for desk" onPress={scan} busy={busy} />
        )}

        {message && <Text style={styles.message} accessibilityLiveRegion="polite">{message}</Text>}

        {!connected && !connecting && (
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
                onPress={() => void connect(device)}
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
  message: { color: '#FFD4AC', lineHeight: 22 },
  devices: { gap: 10 },
  otherDevices: { minHeight: 48, justifyContent: 'center' },
  sectionTitle: { color: '#EDF6EC', fontSize: 17, fontWeight: '700' },
  device: { borderWidth: 1, borderColor: '#314237', borderRadius: 16, padding: 14, gap: 12, flexDirection: 'row', alignItems: 'center' },
  deviceText: { flex: 1 },
  deviceName: { color: '#EDF6EC', fontSize: 16, fontWeight: '600' },
  connect: { color: '#BBF5A8', fontWeight: '600' },
});
