import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Screen } from '../../components/Screen';
import { TopBar } from '../../components/Headers';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Avatar } from '../../components/Avatar';
import { Icon, IconName } from '../../components/Icon';
import { IconBadge, BadgeTone } from '../../components/IconBadge';
import { Toggle } from '../../components/Toggle';
import { colors } from '../../theme';
import { RootNav } from '../../navigation/types';
import { useApp } from '../../state/store';
import { incidentLabel } from '../../data/categories';
import { Alert, Linking, Platform } from 'react-native';
import { autoSmsSupported, requestSmsPermissionResult, smsPermissionNext } from '../../services/sms';
import { showSmsBlockedHelp, useSmsPermission } from '../../services/smsHelp';
import { openBatterySettings, protectionSupported } from '../../services/protection';
import { useAuth } from '../../state/auth';
import { requestLocationPermission } from '../../services/device';
import { formatPhone } from '../../services/mappers';
import { useToast } from '../../components/Toast';
import { Settings } from '../../types';
import { timeOfDay } from '../../utils/format';
import { phoneVerifiedLabel } from '../../services/inviteLogic';

const SETTINGS: { key: keyof Settings; icon: IconName; tone: BadgeTone; title: string; text: string }[] = [
  { key: 'shakeToSos', icon: 'smartphone', tone: 'bordeaux', title: 'Shake to SOS', text: 'Shake firmly to start an alert' },
  { key: 'discreetMode', icon: 'eye-off', tone: 'navy', title: 'Quiet mode', text: 'Mute the siren and dim the screen' },
  { key: 'shareLocationOnJourney', icon: 'navigation', tone: 'horizon', title: 'Share journeys', text: 'Let your circle follow your trips' },
  { key: 'priorityAlerts', icon: 'bell', tone: 'pink', title: 'Priority alerts', text: 'Hear circle alerts straight away' },
  { key: 'locationAccess', icon: 'map-pin', tone: 'safe', title: 'Location access', text: 'Used for journeys and SOS' },
];

export default function ProfileScreen() {
  const nav = useNavigation<RootNav>();
  const { state, dispatch } = useApp();
  const { user, contacts, settings, reports, savedZones } = state;
  const mine = reports.filter((r) => r.own);
  const saved = state.zones.filter((z) => savedZones.includes(z.id));
  const auth = useAuth();
  const toast = useToast();

  const logOut = () => { auth.signOut(); };         // the auth state change swaps the navigator back to Welcome
  const removeAccount = () => Alert.alert('Delete your account?', 'Your contacts, journeys and vault are erased. Past reports stay but are anonymised. This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => auth.deleteAccount().catch((e) => toast.show(e.message)) },
  ]);
  const ask = (title: string, text: string, ok: string) => new Promise<boolean>((res) => Alert.alert(title, text, [
    { text: 'Not now', style: 'cancel', onPress: () => res(false) }, { text: ok, onPress: () => res(true) },
  ], { cancelable: true, onDismiss: () => res(false) }));

  const [smsOk, setSmsOk] = useSmsPermission();
  const smsBlocked = settings.autoSms && !smsOk;
  const onAutoSms = async (v: boolean) => {
    if (!v) { dispatch({ type: 'setSettings', patch: { autoSms: false } }); return; }
    if (!smsOk && !smsBlocked && !(await ask('Send SOS texts automatically?', 'When an SOS goes out, ResQ texts your trusted circle your live link from your own SIM, without you tapping Send. Normal SMS rates of your plan apply. ResQ never texts anyone at any other time.', 'Continue'))) return;
    const r = await requestSmsPermissionResult(); setSmsOk(r === 'granted');
    const next = smsPermissionNext(r);
    dispatch({ type: 'setSettings', patch: { autoSms: next.autoSms } });
    if (next.showSettingsHelp) showSmsBlockedHelp();
    else if (r !== 'granted') toast.show('SMS permission is off. ResQ will open your messaging app instead.');
  };
  const onProtection = async (v: boolean) => {
    if (!v) { dispatch({ type: 'setSettings', patch: { protectionMode: false } }); return; }
    if (!(await ask('Turn on protection mode?', 'ResQ keeps running in the background with a “ResQ is protecting you” notification, so shaking your phone 3 times starts an SOS even when it is in your pocket. It uses location and some battery. Some phones may still stop it to save battery: use “Battery optimisation” below to prevent that.', 'Turn on'))) return;
    if (!settings.locationAccess && !(await requestLocationPermission())) { toast.show('Protection mode needs location access.'); return; }
    dispatch({ type: 'setSettings', patch: { protectionMode: true, locationAccess: true } });
  };

  const onToggle = async (key: keyof Settings, v: boolean) => {
    if (key !== 'locationAccess') { dispatch({ type: 'setSettings', patch: { [key]: v } }); return; }
    if (v) dispatch({ type: 'setSettings', patch: { locationAccess: await requestLocationPermission() } });
    else { toast.show('Turn location off in your phone settings'); Linking.openSettings().catch(() => undefined); }
  };

  return (
    <Screen variant="ivory" tabbed header={<TopBar />}>
      <Card tone="navy" style={{ gap: 14 }}>
        <View style={styles.row}>
          <Avatar name={user.name || 'You'} size={68} index={1} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="h2" numberOfLines={1}>{user.name || 'Your profile'}</AppText>
            {user.phone ? <AppText variant="small" tone="muted">{formatPhone(user.phone)} · {phoneVerifiedLabel(user)}</AppText> : null}
            {user.email ? <AppText variant="small" tone="muted" numberOfLines={1}>{user.email}</AppText> : null}
          </View>
        </View>
        <View>
          <AppText variant="label" tone="muted" style={{ marginBottom: 8 }}>How you appear in emergencies</AppText>
          <View style={styles.seg}>
            {([['firstName', 'First name'], ['anonymous', 'Anonymous']] as const).map(([id, label]) => {
              const on = user.identityMode === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => dispatch({ type: 'updateUser', patch: { identityMode: id } })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.pill, on && styles.pillOn]}
                >
                  <AppText variant="bodyStrong" style={{ color: on ? colors.navy : colors.ivory, fontSize: 14 }}>{label}</AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Card>

      {user.phone && !user.phoneVerified ? (
        <Card tone="horizon" style={{ gap: 10 }}>
          <View style={styles.row}>
            <IconBadge name="smartphone" tone="navy" size={44} />
            <View style={{ flex: 1 }}>
              <AppText variant="h3">Phone not verified</AppText>
              <AppText variant="small" tone="muted">Your SOS and texts to your circle work without it. Verify so that alerts from people who add you to their circle reach your ResQ app. Got a ResQ invite text? Accepting it verifies your number for free.</AppText>
            </View>
          </View>
          <Button label="Verify" variant="secondary" icon="check" onPress={() => nav.navigate('Otp')} />
          <Button label="I have an invite" variant="ghost" icon="link" onPress={() => nav.navigate('AcceptInvite')} />
        </Card>
      ) : null}

      <Card onPress={() => nav.navigate('TrustedCircle')} accessibilityLabel="Trusted circle">
        <View style={styles.row}>
          <IconBadge name="users" tone="navy" size={50} />
          <View style={{ flex: 1 }}>
            <AppText variant="h3">Trusted circle</AppText>
            <AppText variant="small" tone="muted">{contacts.length ? contacts.map((c) => c.name.split(' ')[0]).join(', ') : 'No one added yet'}</AppText>
          </View>
          <Chip label={`${contacts.length}`} tone="pink" />
          <Icon name="chevron-right" size={20} color={colors.navy} />
        </View>
      </Card>

      <Card onPress={() => nav.navigate('AcceptInvite')} accessibilityLabel="I have an invite code">
        <View style={styles.row}>
          <IconBadge name="link" tone="horizon" size={50} />
          <View style={{ flex: 1 }}>
            <AppText variant="h3">I have an invite code</AppText>
            <AppText variant="small" tone="muted">Join someone's circle from the link they texted you</AppText>
          </View>
          <Icon name="chevron-right" size={20} color={colors.navy} />
        </View>
      </Card>

      <AppText variant="h2">Safety settings</AppText>
      <Card padding={6}>
        {SETTINGS.map((s, i) => (
          <View key={s.key} style={[styles.setting, i > 0 && styles.divider]}>
            <IconBadge name={s.icon} tone={s.tone} size={40} />
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{s.title}</AppText>
              <AppText variant="small" tone="muted">{s.text}</AppText>
            </View>
            <Toggle value={settings[s.key]} onValueChange={(v) => onToggle(s.key, v)} label={s.title} />
          </View>
        ))}
      </Card>

      {Platform.OS === 'android' && protectionSupported() ? (
        <>
          <AppText variant="h2">On this phone</AppText>
          <Card padding={6}>
            {autoSmsSupported() ? (
              <View style={styles.setting}>
                <IconBadge name="message-square" tone="bordeaux" size={40} />
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyStrong">Send SOS texts automatically</AppText>
                  <AppText variant="small" tone={smsBlocked ? 'accent' : 'muted'}>{smsBlocked ? 'Automatic texts: off (phone blocked it). Tap the switch for how to allow it.' : 'From your own SIM, no tap needed (normal SMS rates)'}</AppText>
                </View>
                <Toggle value={settings.autoSms && smsOk} onValueChange={onAutoSms} label="Send SOS texts automatically" />
              </View>
            ) : null}
            <View style={[styles.setting, autoSmsSupported() && styles.divider]}>
              <IconBadge name="shield" tone="navy" size={40} />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">Protection mode</AppText>
                <AppText variant="small" tone="muted">Keeps shake to SOS working in your pocket. Best effort: some phones may still stop it.</AppText>
              </View>
              <Toggle value={settings.protectionMode} onValueChange={onProtection} label="Protection mode" />
            </View>
            <View style={[styles.setting, styles.divider]}>
              <IconBadge name="battery" tone="horizon" size={40} />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">Battery optimisation</AppText>
                <AppText variant="small" tone="muted">Set ResQ to “Don’t optimise” so protection keeps running</AppText>
              </View>
              <Button label="Open" variant="secondary" onPress={openBatterySettings} />
            </View>
          </Card>
        </>
      ) : null}

      <View style={styles.between}>
        <AppText variant="h2">My reports</AppText>
        <Button label="New" icon="plus" variant="secondary" onPress={() => nav.navigate('ReportType')} />
      </View>
      {mine.length === 0 ? (
        <Card tone="horizon" style={{ alignItems: 'center', gap: 6 }}>
          <IconBadge name="flag" tone="navy" size={50} round />
          <AppText variant="h3" center>No reports yet</AppText>
          <AppText variant="small" tone="muted" center>When you flag a hazard, you can follow its status here.</AppText>
        </Card>
      ) : mine.map((r) => (
        <Card key={r.id}>
          <View style={styles.row}>
            <IconBadge name="file-text" tone="horizon" />
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{incidentLabel(r.type)}</AppText>
              <AppText variant="small" tone="muted" numberOfLines={1}>{r.landmark} · {timeOfDay(r.createdAt)}</AppText>
            </View>
            <Chip label={r.status} tone={r.status === 'Live' ? 'safe' : 'warn'} dot />
          </View>
        </Card>
      ))}

      {saved.length > 0 ? (
        <>
          <AppText variant="h2">Saved help zones</AppText>
          {saved.map((z) => (
            <Card key={z.id} onPress={() => nav.navigate('ZoneDetail', { id: z.id })} accessibilityLabel={z.name}>
              <View style={styles.row}>
                <IconBadge name="bookmark" tone="pink" />
                <View style={{ flex: 1 }}><AppText variant="bodyStrong">{z.name}</AppText><AppText variant="small" tone="muted">{z.distanceKm.toFixed(1)} km · {z.open}</AppText></View>
                <Icon name="chevron-right" size={20} color={colors.navy} />
              </View>
            </Card>
          ))}
        </>
      ) : null}

      <Button label="Log out" variant="outline" icon="log-out" onPress={logOut} />
      <Button label="Delete my account" variant="ghost" icon="trash-2" onPress={removeAccount} />
      <AppText variant="caption" tone="muted" center>ResQ · Version 1.0</AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  seg: { flexDirection: 'row', gap: 8 },
  pill: { minHeight: 44, paddingHorizontal: 18, borderRadius: 22, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineLight },
  pillOn: { backgroundColor: colors.horizon, borderColor: colors.horizon },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, minHeight: 64 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
});
