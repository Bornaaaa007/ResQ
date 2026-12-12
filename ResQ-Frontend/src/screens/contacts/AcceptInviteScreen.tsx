import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Screen } from '../../components/Screen';
import { FlowHeader } from '../../components/Headers';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { Button } from '../../components/Button';
import { IconBadge } from '../../components/IconBadge';
import { useToast } from '../../components/Toast';
import { RootProps } from '../../navigation/types';
import { useApp, errorText } from '../../state/store';
import { useAuth } from '../../state/auth';
import { api } from '../../services/api';
import { parseInviteLink } from '../../services/inviteLogic';
import { safeBack } from '../../navigation/safeBack';
import { clearPendingInvite } from '../../services/invites';

type View_ = { kind: 'code' } | { kind: 'loading' } | { kind: 'ready'; inviter: string } | { kind: 'invalid'; message: string };

/**
 * Someone added this person to their trusted circle and texted them an invite link. Accepting proves this number
 * received the text (so it counts as verified, for free) and lets that person's SOS alerts reach this app.
 */
export default function AcceptInviteScreen({ navigation, route }: RootProps<'AcceptInvite'>) {
  const { actions } = useApp();
  const auth = useAuth();
  const toast = useToast();
  const [token, setToken] = useState<string | null>(parseInviteLink(route.params?.token));
  const [view, setView] = useState<View_>(token ? { kind: 'loading' } : { kind: 'code' });
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    let live = true;
    setView({ kind: 'loading' });
    api.viewInvite(token)
      .then((v) => { if (live) setView({ kind: 'ready', inviter: v.inviterFirstName || 'Someone' }); })
      .catch((e) => { if (live) setView({ kind: 'invalid', message: errorText(e) }); });
    return () => { live = false; };
  }, [token]);

  const submitCode = () => {
    const t = parseInviteLink(code);
    if (!t) { setCodeError('Paste the whole link from the text, or the code from the invite page.'); return; }
    setCodeError(undefined); setToken(t);
  };

  const accept = async () => {
    if (!token || view.kind !== 'ready') return;
    setBusy(true);
    try {
      const r = await api.acceptInvite(token);
      await clearPendingInvite();
      await auth.refresh().catch(() => undefined);           // the profile now shows the number as verified (via invite)
      actions.reload().catch(() => undefined);
      toast.show(`You’re in ${r.inviterFirstName || view.inviter}’s circle`);
      safeBack(navigation);
    } catch (e) { setView({ kind: 'invalid', message: errorText(e) }); }
    finally { setBusy(false); }
  };

  const leave = () => { clearPendingInvite(); safeBack(navigation); };

  const footer = view.kind === 'ready'
    ? <><Button label="Accept invite" icon="check" loading={busy} onPress={accept} /><Button label="Not now" variant="ghost" onPress={leave} /></>
    : view.kind === 'code'
      ? <Button label="Continue" iconRight="arrow-right" onPress={submitCode} />
      : view.kind === 'invalid'
        ? <><Button label="Enter a code" variant="secondary" onPress={() => { setToken(null); setCode(''); setView({ kind: 'code' }); }} /><Button label="Close" variant="ghost" onPress={leave} /></>
        : undefined;

  return (
    <Screen variant="ivory" header={<FlowHeader title="Circle invite" onBack={leave} />} footer={footer}>
      {view.kind === 'code' ? (
        <>
          <AppText variant="h1">I have an invite</AppText>
          <AppText variant="body" tone="muted">If someone added you to their ResQ circle, they texted you a link. Paste the link or the code from the invite page.</AppText>
          <Card style={{ gap: 12 }}>
            <Input label="Invite link or code" icon="link" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} placeholder="https://…/i/…" error={codeError} />
          </Card>
        </>
      ) : view.kind === 'loading' ? (
        <AppText variant="body" tone="muted">Checking the invite…</AppText>
      ) : view.kind === 'invalid' ? (
        <Card tone="pink" style={styles.center}>
          <IconBadge name="alert-circle" tone="bordeaux" size={54} round />
          <AppText variant="h3" center>This invite can’t be used</AppText>
          <AppText variant="small" tone="muted" center>{view.message}</AppText>
          <AppText variant="small" tone="muted" center>Each invite works once and expires after 72 hours. Ask them to send a new one from their trusted circle.</AppText>
        </Card>
      ) : (
        <>
          <View style={styles.center}>
            <IconBadge name="users" tone="navy" size={64} round />
            <AppText variant="h1" center>{view.inviter} wants you in their safety circle</AppText>
          </View>
          <Card style={{ gap: 10 }}>
            <AppText variant="body">If {view.inviter} sends an SOS, ResQ will alert you here in the app as well as by text, with their live location.</AppText>
            <AppText variant="small" tone="muted">Accepting confirms that the number this invite was texted to is yours, so ResQ marks it as verified on your account. {view.inviter} will see that you joined.</AppText>
          </Card>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ center: { alignItems: 'center', gap: 10 } });
