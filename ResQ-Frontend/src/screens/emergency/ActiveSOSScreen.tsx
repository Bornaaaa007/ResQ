import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Screen } from '../../components/Screen';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { SurfaceContext } from '../../components/Surface';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Icon } from '../../components/Icon';
import { Avatar } from '../../components/Avatar';
import { IconBadge } from '../../components/IconBadge';
import { MapCanvas } from '../../components/MapCanvas';
import { HoldButton } from '../../components/HoldButton';
import { CallSheet } from '../../components/CallSheet';
import { useToast } from '../../components/Toast';
import { colors, config, radius } from '../../theme';
import { RootProps } from '../../navigation/types';
import { Share } from 'react-native';
import { useApp, errorText } from '../../state/store';
import { api } from '../../services/api';
import { deliveryLabel } from '../../services/mappers';
import { clock } from '../../utils/format';

export default function ActiveSOSScreen({ navigation }: RootProps<'ActiveSOS'>) {
  const { state, actions } = useApp();
  const toast = useToast();
  const [now, setNow] = useState(Date.now());
  const [call, setCall] = useState<{ name: string; number: string; emergency?: boolean } | null>(null);
  const started = state.sos.startedAt ?? now;
  const elapsed = (now - started) / 1000;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const end = async () => {
    try { await actions.resolveSos(); navigation.replace('EmergencyResolved'); }
    catch (e) { toast.show(errorText(e)); }
  };

  const sos = state.sos;
  const circle = (sos.notifications ?? []).filter((n) => n.level === 1);
  const responders = (sos.notifications ?? []).filter((n) => n.level === 2);

  /** Creates a real expiring link (only its hash is stored) and lets the user send it with any app. */
  const shareLink = async () => {
    const c = state.contacts[0];
    if (!sos.id) { toast.show('The alert has not reached the server yet. Try again in a moment.'); return; }
    if (!c) { toast.show('Add a trusted contact first.'); return; }
    try { const l = await api.createSosShareLink(sos.id, c.id); await Share.share({ message: `I need help. Follow my live location (expires automatically): ${l.url}` }); }
    catch (e) { toast.show(errorText(e)); }
  };

  return (
    <Screen variant="sos" gap={14}>
      <View style={styles.top}>
        <Button label="Minimise" variant="outline" icon="chevron-down" onPress={() => navigation.navigate('Main')} />
      </View>

      <Card tone="sos" style={{ gap: 10 }}>
        <View style={styles.between}>
          <Chip label="SOS active" icon="radio" tone="navy" />
          <View style={styles.timer}>
            <Icon name="clock" size={15} color={colors.sosDeep} />
            <AppText variant="bodyStrong" style={{ color: colors.sosDeep, fontVariant: ['tabular-nums'] }}>{clock(elapsed)}</AppText>
          </View>
        </View>
        <AppText variant="h1" tone="onColor">{sos.queued ? 'Sending your alert…' : 'Your alert is recorded'}</AppText>
        <AppText variant="small" tone="onColor">{sos.queued ? 'No connection yet. Your phone keeps trying and will send it automatically. Call someone now if you can.' : 'Your circle is being notified. Stay where it feels safe if you can.'}</AppText>
        <View style={styles.stats}>
          {[['GPS', sos.accuracyM ? `±${Math.round(sos.accuracyM)} m` : 'No fix'], ['Battery', sos.batteryPct != null ? `${sos.batteryPct}%` : '—'], ['Responders', `${responders.length} notified`]].map(([k, v]) => (
            <SurfaceContext.Provider key={k} value="light">
              <View style={styles.stat}>
                <AppText variant="caption" tone="muted">{k}</AppText>
                <AppText variant="bodyStrong" style={{ fontSize: 14 }}>{v}</AppText>
              </View>
            </SurfaceContext.Provider>
          ))}
        </View>
      </Card>

      <MapCanvas
        height={200}
        halo={{ x: 50, y: 48, radius: 60 }}
        pins={[
          { id: 'me', x: 50, y: 48, kind: 'you', label: 'You' },
        ]}
      />

      <Card style={{ gap: 12 }}>
        <View style={styles.between}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <IconBadge name="shield" tone="safe" size={40} />
            <View>
              <AppText variant="h3">Nearby responders</AppText>
              <AppText variant="small" tone={responders.length ? 'safe' : 'muted'}>{responders.length ? `${responders.length} verified responder(s) notified` : 'None on duty nearby right now'}</AppText>
            </View>
          </View>
        </View>
        {responders.map((r, i) => (
          <View key={r.id} style={styles.person}>
            <Avatar name="Responder" size={46} index={i} />
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">Verified responder</AppText>
              <AppText variant="small" tone="muted">{deliveryLabel(r.deliveryStatus)}</AppText>
            </View>
          </View>
        ))}
        <View style={styles.note}>
          <Icon name="lock" size={15} color={colors.inkMuted} />
          <AppText variant="small" tone="muted" style={{ flex: 1 }}>Responders see only an approximate area until they arrive.</AppText>
        </View>
      </Card>

      <Card style={{ gap: 10 }}>
        <View style={styles.between}>
          <AppText variant="h2">Your circle</AppText>
          <AppText variant="caption" tone="muted">{circle.length} queued or sent</AppText>
        </View>
        {state.contacts.length === 0 ? <AppText variant="small" tone="muted">No trusted contacts yet.</AppText> : null}
        {state.contacts.map((c, i) => (
          <View key={c.id} style={styles.person}>
            <Avatar name={c.name} size={42} index={i + 1} />
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{c.name}</AppText>
              <AppText variant="small" tone="muted">{sos.queued ? 'Waiting for connection' : deliveryLabel(circle.find((n) => n.contactId === c.id)?.deliveryStatus ?? 'QUEUED')}</AppText>
            </View>
            <Button label="Call" variant="secondary" icon="phone" onPress={() => setCall({ name: c.name, number: c.phone })} />
          </View>
        ))}
      </Card>

      <View style={{ gap: 10 }}>
        <Button label={`Call emergency services (${config.emergencyNumber})`} variant="sos" icon="phone" size="lg" onPress={() => setCall({ name: 'Emergency services', number: config.emergencyNumber, emergency: true })} />
        <Button label="Share live tracking link" variant="secondary" icon="share-2" onPress={shareLink} />
      </View>

      <Card tone="glass" style={{ gap: 10 }}>
        <AppText variant="h3" center>Reached safety?</AppText>
        <AppText variant="small" tone="muted" center>Press and hold for 3 seconds to end the alert and let your circle know you’re okay.</AppText>
        <HoldButton label="Hold to end SOS" onComplete={end} />
      </Card>

      {call ? <CallSheet visible onClose={() => setCall(null)} name={call.name} number={call.number} emergency={call.emergency} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'flex-start' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.ivoryLight, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: colors.ivoryLight, borderRadius: radius.md, padding: 10, gap: 2 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  note: { flexDirection: 'row', gap: 8, backgroundColor: colors.horizonMist, borderRadius: radius.md, padding: 10, alignItems: 'center' },
});
