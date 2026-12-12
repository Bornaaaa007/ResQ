import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Screen } from '../../components/Screen';
import { FlowHeader } from '../../components/Headers';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { RootProps } from '../../navigation/types';
import { useAuth } from '../../state/auth';
import { isEmail } from '../../utils/format';

export default function LoginScreen({ navigation }: RootProps<'Login'>) {
  const auth = useAuth();
  const toast = useToast();
  const [id, setId] = useState('');
  const [pw, setPw] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [resetEmail, setResetEmail] = useState('');

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!isEmail(id)) e.id = 'Enter the email you registered with.';
    if (pw.length < 8) e.pw = 'Password must be at least 8 characters.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try { await auth.signIn(id, pw); }                 // success changes the auth state; the navigator swaps by itself
    catch (err: any) { setErrors({ [err.field === 'email' ? 'id' : 'pw']: err.message }); }
    finally { setBusy(false); }
  };

  const google = async () => { try { await auth.signInWithGoogle(); } catch (err: any) { if (err?.message) toast.show(err.message); } };

  const sendReset = async () => {
    try { await auth.resetPassword(resetEmail); setForgot(false); toast.show('If an account exists for that email, a reset link is on its way.'); }
    catch (err: any) { toast.show(err.message); }
  };

  return (
    <Screen variant="ivory" header={<FlowHeader title="Log in" />}>
      <View style={{ gap: 6 }}>
        <Chip label="Secure login" icon="shield" tone="pink" />
        <AppText variant="h1" style={{ marginTop: 6 }}>Welcome back</AppText>
        <AppText variant="body" tone="muted">Log in to see your circle, journeys and safety settings.</AppText>
      </View>

      <Card style={{ gap: 16 }}>
        <Input label="Email address" icon="mail" placeholder="you@example.com" value={id} onChangeText={setId} autoCapitalize="none" keyboardType="email-address" textContentType="emailAddress" error={errors.id} />
        <View style={{ gap: 6 }}>
          <Input label="Password" icon="lock" secure placeholder="Your password" value={pw} onChangeText={setPw} error={errors.pw} />
          <Pressable onPress={() => setForgot(true)} accessibilityRole="button" style={styles.forgot}>
            <AppText variant="bodyStrong" tone="link">Forgot password?</AppText>
          </Pressable>
        </View>
        <Button label="Log in" iconRight="arrow-right" loading={busy} onPress={submit} />
        <Button label="Continue with Google" variant="secondary" icon="globe" onPress={google} />
        <Pressable onPress={() => navigation.replace('CreateAccount')} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
          <AppText center>New to ResQ? <AppText variant="bodyStrong" tone="link">Create an account</AppText></AppText>
        </Pressable>
      </Card>

      <Card tone="navy" style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <AppText variant="h3" style={{ flex: 1 }}>Your circle, journeys and reports stay private to your account.</AppText>
      </Card>

      <Sheet visible={forgot} onClose={() => setForgot(false)} title="Reset your password">
        <AppText variant="body" tone="muted">Enter your email and we’ll send you a link to choose a new password.</AppText>
        <Input icon="mail" placeholder="you@example.com" value={resetEmail} onChangeText={setResetEmail} keyboardType="email-address" autoCapitalize="none" />
        <Button label="Send reset link" disabled={!isEmail(resetEmail)} onPress={sendReset} />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  forgot: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
});
