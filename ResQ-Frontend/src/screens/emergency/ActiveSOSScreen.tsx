import React, { useEffect, useRef, useState } from 'react';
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
import { LiveMap } from '../../components/LiveMap';
import { HoldButton } from '../../components/HoldButton';
import { CallSheet } from '../../components/CallSheet';
import { useToast } from '../../components/Toast';
import { colors, config, radius } from '../../theme';
import { RootProps } from '../../navigation/types';
import { useApp, errorText } from '../../state/store';
import { contactAlertLabel, deliveryLabel, helpersOnTheWay } from '../../services/mappers';
import { clock } from '../../utils/format';

export default function ActiveSOSScreen({ navigation }: RootProps<'ActiveSOS'>) {
  const { state, actions } = useApp();
  const toast = useToast();
  const [now, setNow] = useState(Date.now());
  const [call, setCall] = useState<{ name: string; number: string; emergency?: boolean } | null>(null);
  const started = state.sos.startedAt ?? now;
  const elapsed = (now - started) / 1000;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const sos = state.sos;
  const circle = (sos.notifications ?? []).filter((n) => n.level === 1);
  const responders = (sos.notifications ?? []).filter((n) => n.level === 2);
  const onTheWay = helpersOnTheWay(sos);
  const counting = sos.status === 'countdown';
  const leftS = counting && sos.countdownEndsAt ? Math.max(0, Math.ceil((sos.countdownEndsAt - now) / 1000)) : 0;

  /* ---- 10 s cancel window: when it runs out the alert goes out by itself ---- */
  const confirming = useRef(false);
  const confirm = async () => {
    if (confirming.current) return; confirming.current = true;
    try { await actions.confirmSos(); } catch (e) { toast.show(errorText(e)); confirming.current = false; }
  };
  useEffect(() => { if (counting && sos.countdownEndsAt && now >= sos.countdownEndsAt) confirm(); }, [counting, now, sos.countdownEndsAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = async () => { await actions.cancelSos(); toast.show('SOS cancelled. Nobody was alerted.'); navigation.navigate('Main'); };
  useEffect(() => { if (sos.status === 'idle') navigation.navigate('Main'); }, [sos.status, navigation]);

  /* ---- free SMS: open the phone's messaging app once, with the live link, as soon as the alert is active ---- */
  const texted = useRef(false);
  const textCircle = async (once = false) => {
    try {
      const r = await actions.textCircle('sos', { once });
      if (r === 'nocontacts') toast.show('Add a trusted contact first.');
      else if (r === 'unavailable') toast.show('This phone can’t send SMS. Call someone instead.');
      else if (r === 'auto') toast.show('Texts sent automatically from your phone.');
      else if (r === 'failed') toast.show('The texts could not be sent. Call your contacts.');
    } catch (e) { toast.show(errorText(e)); }
  };
  useEffect(() => {
    if (sos.status === 'active' && !sos.smsSentAt && !texted.current && state.contacts.length && (sos.id || sos.queued)) { texted.current = true; textCircle(true); }
  }, [sos.status, sos.id, sos.queued]); // eslint-disable-line react-hooks/exhaustive-deps

  const end = async () => {
    try { await actions.resolveSos(); navigation.replace('EmergencyResolved'); }
    catch (e) { toast.show(errorText(e)); }
  };

  const fix = sos.lastFix ?? sos.startLocation ?? null;

  if (counting) {
    return (
      <Screen variant="sos" gap={18}>
        <Card tone="sos" style={{ gap: 14, alignItems: 'center', paddingVertical: 28 }}>
          <Chip label={sos.trigger === 'SHAKE' ? 'Shake detected' : 'SOS starting'} icon="radio" tone="navy" />
          <AppText variant="metric" tone="onColor" style={{ fontSize: 96, lineHeight: 104 }} accessibilityLiveRegion="assertive">{leftS}</AppText>
          <AppText variant="h2" tone="onColor" center>Alerting your circle in {leftS} s</AppText>
          <AppText variant="small" tone="onColor" center>Cancel now if this was a mistake. Nobody has been alerted yet.</AppText>
        </Card>
        <Button label="Cancel, I’m okay" variant="outline" icon="x" size="lg" onPress={cancel} />
        <Button label="Send now" variant="sos" icon="send" size="lg" onPress={confirm} />
      </Screen>
    );
  }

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
        <AppText variant="small" tone="onColor">{sos.queued ? 'No connection yet. Your phone keeps trying and will send it automatically. Call someone now if you can.' : sos.smsSentAt ? 'Your circle has your live link. Stay where it feels safe if you can.' : 'Send the text to your circle so they get your live location.'}</AppText>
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

      {onTheWay.length ? (
        <Card tone="horizon" edge={colors.safe} style={styles.person}>
          <IconBadge name="navigation" tone="safe" size={42} round />
          <View style={{ flex: 1 }}>
            <AppText variant="h3">Help is on the way</AppText>
            <AppText variant="small" tone="muted">{onTheWay.map((n) => n.contactName ?? 'A contact').join(', ')} said they’re coming.</AppText>
          </View>
        </Card>
      ) : null}

      {fix ? (
        <LiveMap height={200} markers={[{ id: 'me', lat: fix.lat, lng: fix.lng, kind: 'you', label: 'You' }]}
          circle={sos.lastFix?.accuracyM ? { lat: fix.lat, lng: fix.lng, radiusM: sos.lastFix.accuracyM, color: colors.horizonDeep } : null} />
      ) : (
        <Card tone="glass"><AppText variant="small" tone="muted" center>Waiting for a GPS fix. Your alert works without it.</AppText></Card>
      )}

      <Card style={{ gap: 12 }}>
        <View style={styles.between}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <IconBadge name="shield" tone="safe" size={40} />
            <View>
              <AppText variant="h3">Nearby responders</AppText>
              <AppText variant="small" tone={responders.length ? 'safe' : 'muted'}>{responders.length ? `${responders.length} verified responder${responders.length === 1 ? '' : 's'} notified` : 'None on duty nearby right now'}</AppText>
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
          <AppText variant="caption" tone="muted">{circle.filter((n) => n.deliveryStatus === 'SENT' || n.deliveryStatus === 'DELIVERED').length} of {state.contacts.length} reached</AppText>
        </View>
        {state.contacts.length === 0 ? <AppText variant="small" tone="muted">No trusted contacts yet.</AppText> : null}
        {state.contacts.map((c, i) => (
          <View key={c.id} style={styles.person}>
            <Avatar name={c.name} size={42} index={i + 1} />
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{c.name}</AppText>
              <AppText variant="small" tone={circle.find((n) => n.contactId === c.id)?.responseStatus === 'ACKNOWLEDGED' ? 'safe' : 'muted'}>{sos.queued ? 'Waiting for connection' : contactAlertLabel(circle.find((n) => n.contactId === c.id), sos.smsResults?.[c.id])}</AppText>
            </View>
            <Button label="Call" variant="secondary" icon="phone" onPress={() => setCall({ name: c.name, number: c.phone })} />
          </View>
        ))}
      </Card>

      <View style={{ gap: 10 }}>
        <Button label={`Call emergency services (${config.emergencyNumber})`} variant="sos" icon="phone" size="lg" onPress={() => setCall({ name: 'Emergency services', number: config.emergencyNumber, emergency: true })} />
        <Button label={sos.smsSentAt ? 'Text my circle again' : 'Text my circle my live location'} variant="secondary" icon="message-square" onPress={() => textCircle(false)} />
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
