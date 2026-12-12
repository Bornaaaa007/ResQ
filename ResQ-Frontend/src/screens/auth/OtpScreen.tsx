import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Screen } from '../../components/Screen';
import { FlowHeader } from '../../components/Headers';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Icon } from '../../components/Icon';
import { IconBadge } from '../../components/IconBadge';
import { StepBar } from '../../components/Progress';
import { useToast } from '../../components/Toast';
import { colors, fonts, radius } from '../../theme';
import { RootProps } from '../../navigation/types';
import { useAuth } from '../../state/auth';
import { clock } from '../../utils/format';
import { safeBack } from '../../navigation/safeBack';
import { formatPhone } from '../../services/mappers';

export default function OtpScreen({ navigation }: RootProps<'Otp'>) {
  const auth = useAuth();
  const toast = useToast();
  const input = useRef<React.ElementRef<typeof TextInput>>(null);
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(0);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);

  /** Real SMS from Firebase. The code is checked by Firebase when we link it to the account, never locally. */
  const send = async (force: boolean) => {
    setError('');
    try { await auth.sendPhoneCode(force); setSent(true); setLeft(60); setCode(''); if (force) toast.show('New code sent by SMS'); }
    catch (e: any) { setSent(false); setError(e.message); }
  };
  useEffect(() => { send(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** In onboarding the next step is the profile; opened later from Profile, it just goes back. */
  const inApp = auth.status === 'ready';
  const next = () => (inApp ? safeBack(navigation) : navigation.navigate('ProfileSetup'));
  const verify = async () => {
    setBusy(true);
    try { await auth.confirmPhoneCode(code); setError(''); toast.show('Phone number verified'); next(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <Screen
      variant="ivory"
      header={<FlowHeader title="Verify phone" step={inApp ? undefined : 'Step 2 of 4'} />}
      footer={
        <>
          <Button label="Verify & continue" iconRight="arrow-right" loading={busy} disabled={code.length < 6 || !sent} onPress={verify} />
          <Button label="Verify later" variant="ghost" onPress={next} />
        </>
      }
    >
      {inApp ? null : <StepBar total={4} current={2} />}
      <IconBadge name="smartphone" tone="navy" size={60} />
      <View style={{ gap: 6 }}>
        <AppText variant="h1">Verify your phone number</AppText>
        <AppText variant="body" tone="muted">
          We send a 6-digit code to <AppText variant="bodyStrong">{formatPhone(auth.profile?.phone ?? '') || 'your phone'}</AppText>. Enter it below to confirm this is your number.
        </AppText>
      </View>

      <Card style={{ alignItems: 'center', gap: 14 }}>
        <Pressable onPress={() => input.current?.focus()} accessibilityRole="button" accessibilityLabel="Enter verification code" style={styles.boxes}>
          {Array.from({ length: 6 }, (_, i) => {
            const active = i === code.length;
            return (
              <View key={i} style={[styles.box, active && styles.boxActive, !!error && { borderColor: colors.sos }]}>
                <AppText variant="h1" style={{ fontVariant: ['tabular-nums'] }}>{code[i] ?? ''}</AppText>
              </View>
            );
          })}
        </Pressable>
        <TextInput
          ref={input}
          value={code}
          onChangeText={(t) => { setCode(t.replace(/\D/g, '').slice(0, 6)); setError(''); }}
          keyboardType="number-pad"
          maxLength={6}
          autoFocus
          textContentType="oneTimeCode"
          style={styles.hidden}
          accessibilityLabel="Verification code"
        />
        {error ? <AppText variant="small" tone="sos" center>{error}</AppText> : <AppText variant="small" tone="muted">{sent ? 'Tap the boxes to open the keypad' : 'Sending your code…'}</AppText>}
        {left > 0 ? <Chip label={`Resend code in ${clock(left)}`} icon="clock" tone="horizon" /> : null}
        <View style={styles.resend}>
          <View style={{ flex: 1 }}><Button label="Resend SMS" variant="outline" icon="message-square" disabled={left > 0} onPress={() => send(true)} /></View>
        </View>
      </Card>

      <Card tone="horizon" style={styles.why}>
        <IconBadge name="shield" tone="navy" size={42} />
        <View style={{ flex: 1 }}>
          <AppText variant="h3">Why verify?</AppText>
          <AppText variant="small" tone="muted">You can use ResQ without it: SOS, texts to your circle, journeys and reports all work. A verified number means that when someone adds you to their circle, their alerts also reach your ResQ app as a notification.</AppText>
        </View>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  edit: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  boxes: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  box: { width: 46, height: 58, borderRadius: radius.md, backgroundColor: colors.horizonMist, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  boxActive: { borderColor: colors.horizonDeep, backgroundColor: colors.horizonSoft },
  hidden: { position: 'absolute', opacity: 0, height: 1, width: 1, fontFamily: fonts.body },
  resend: { flexDirection: 'row', gap: 10, width: '100%' },
  why: { flexDirection: 'row', gap: 12, alignItems: 'center' },
});
