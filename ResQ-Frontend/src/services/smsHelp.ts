import { useEffect, useState } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { smsPermissionGranted } from './sms';

export const SMS_BLOCKED_TITLE = 'Your phone blocked automatic texts';
export const SMS_BLOCKED_TEXT =
  'Android blocks SMS for apps installed outside Google Play until you allow it. To allow: Settings > Apps > ResQ > ⋮ (top right) > ' +
  '"Allow restricted settings", then Permissions > SMS > Allow. Until then, during an SOS ResQ opens your messaging app with the message ready.';

/** The sheet shown when Android refuses SEND_SMS without asking (restricted settings / "don't ask again"). */
export function showSmsBlockedHelp() {
  Alert.alert(SMS_BLOCKED_TITLE, SMS_BLOCKED_TEXT, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open settings', onPress: () => { Linking.openSettings().catch(() => undefined); } },
  ]);
}

/** Whether SEND_SMS is granted, checked again whenever the app comes back to the screen (e.g. from Settings). */
export function useSmsPermission() {
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    let live = true;
    const check = () => { smsPermissionGranted().then((g) => { if (live) setGranted(g); }).catch(() => undefined); };
    check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => { live = false; sub.remove(); };
  }, []);
  return [granted, setGranted] as const;
}
