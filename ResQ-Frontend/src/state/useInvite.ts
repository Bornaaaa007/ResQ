import { useCallback } from 'react';
import { Alert } from 'react-native';
import { useApp, errorText } from './store';
import { useToast } from '../components/Toast';
import { Contact } from '../types';

/** Sends a contact the free invite text, and the "invite them now?" question shown after adding someone. */
export function useInvite() {
  const { actions } = useApp();
  const toast = useToast();
  const first = (c: Pick<Contact, 'name'>) => c.name.trim().split(/\s+/)[0] || 'them';

  const invite = useCallback(async (c: Pick<Contact, 'id' | 'name'>) => {
    try {
      const r = await actions.inviteContact(c.id);
      if (r === 'auto' || r === 'sent') toast.show(`Invite texted to ${first(c)}`);
      else if (r === 'opened') toast.show(`Send the text to ${first(c)} in your messaging app`);
      else if (r === 'cancelled') toast.show('Invite not sent');
      else if (r === 'failed') toast.show('The text could not be sent. Check your signal and try again.');
      else toast.show('This phone cannot send texts');
    } catch (e) { toast.show(errorText(e)); }
  }, [actions, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Asks once; resolves after the choice (and the text, if chosen) so the caller can then leave the screen. */
  const offer = useCallback((c: Pick<Contact, 'id' | 'name'>) => new Promise<void>((done) => {
    Alert.alert(`Invite ${first(c)} to ResQ?`,
      `We'll text ${first(c)} a link from your phone (a normal SMS from your plan, free for ResQ). When they open it in ResQ, your SOS alerts also reach their app, not only by text.`,
      [
        { text: 'Not now', style: 'cancel', onPress: () => done() },
        { text: `Invite ${first(c)}`, onPress: () => { invite(c).finally(done); } },
      ], { cancelable: true, onDismiss: () => done() });
  }), [invite]); // eslint-disable-line react-hooks/exhaustive-deps

  return { invite, offer };
}
