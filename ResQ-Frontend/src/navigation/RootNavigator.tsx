import React, { useEffect } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { RootStackParamList } from './types';
import { colors } from '../theme';
import { useAuth } from '../state/auth';
import { useApp } from '../state/store';
import MainTabs from './MainTabs';
import { navRef } from './navRef';
import { useShake } from '../services/useShake';
import { thresholdFor } from '../services/shake';
import { handleNotificationTaps, registerForPush } from '../services/push';
import { useToast } from '../components/Toast';
import { attachUi, syncProtection } from '../services/protection';
import { protectionWanted } from '../services/protectionLogic';
import { Linking, Platform } from 'react-native';
import { onInviteLink, receiveInviteLink, takePendingInvite } from '../services/invites';
import { isInviteUrl } from '../services/inviteLogic';
import BootScreen from '../screens/system/BootScreen';
import ConnectionErrorScreen from '../screens/system/ConnectionErrorScreen';
import SplashScreen from '../screens/onboarding/SplashScreen';
import FeatureCarouselScreen from '../screens/onboarding/FeatureCarouselScreen';
import WelcomeScreen from '../screens/onboarding/WelcomeScreen';
import LoginScreen from '../screens/auth/LoginScreen';
import CreateAccountScreen from '../screens/auth/CreateAccountScreen';
import OtpScreen from '../screens/auth/OtpScreen';
import ProfileSetupScreen from '../screens/setup/ProfileSetupScreen';
import SetupContactsScreen from '../screens/setup/SetupContactsScreen';
import PermissionsScreen from '../screens/setup/PermissionsScreen';
import MotionTestScreen from '../screens/setup/MotionTestScreen';
import SOSCountdownScreen from '../screens/emergency/SOSCountdownScreen';
import ActiveSOSScreen from '../screens/emergency/ActiveSOSScreen';
import EmergencyResolvedScreen from '../screens/emergency/EmergencyResolvedScreen';
import ReportTypeScreen from '../screens/report/ReportTypeScreen';
import ReportLocationScreen from '../screens/report/ReportLocationScreen';
import ReportDetailsScreen from '../screens/report/ReportDetailsScreen';
import ReportReviewScreen from '../screens/report/ReportReviewScreen';
import ReportSubmittedScreen from '../screens/report/ReportSubmittedScreen';
import ZoneDetailScreen from '../screens/zones/ZoneDetailScreen';
import TrustedCircleScreen from '../screens/contacts/TrustedCircleScreen';
import ContactFormScreen from '../screens/contacts/ContactFormScreen';
import AcceptInviteScreen from '../screens/contacts/AcceptInviteScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();
const opts = { headerShown: false, animation: 'slide_from_right' as const, contentStyle: { backgroundColor: colors.navy } };

/** 1. unauthenticated */
function SignedOutStack() {
  return (
    <Stack.Navigator initialRouteName="Splash" screenOptions={opts}>
      <Stack.Screen name="Splash" component={SplashScreen} options={{ animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen name="Carousel" component={FeatureCarouselScreen} options={{ animation: 'fade' }} />
      <Stack.Screen name="Welcome" component={WelcomeScreen} />
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="CreateAccount" component={CreateAccountScreen} />
    </Stack.Navigator>
  );
}

/** 2. signed in, profile setup not finished */
function OnboardingStack() {
  const { needsPhoneVerification } = useAuth();
  return (
    <Stack.Navigator initialRouteName={needsPhoneVerification ? 'Otp' : 'ProfileSetup'} screenOptions={opts}>
      <Stack.Screen name="Otp" component={OtpScreen} options={{ gestureEnabled: false }} />
      <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
      <Stack.Screen name="SetupContacts" component={SetupContactsScreen} />
      <Stack.Screen name="Permissions" component={PermissionsScreen} />
      <Stack.Screen name="MotionTest" component={MotionTestScreen} options={{ gestureEnabled: false }} />
      <Stack.Screen name="ContactForm" component={ContactFormScreen} options={{ animation: 'slide_from_bottom' }} />
    </Stack.Navigator>
  );
}

/** App-wide behaviour that only runs when signed in: push registration, notification taps, shake to SOS. */
function SignedInEffects() {
  const { state, actions } = useApp();
  const toast = useToast();
  const sosRef = React.useRef(state.sos.status); sosRef.current = state.sos.status;
  useEffect(() => {
    registerForPush().then((r) => { if (!r.ok && r.reason) console.log('[ResQ] push not registered:', r.reason); });
    return handleNotificationTaps((data) => {
      actions.reload().catch(() => undefined);
      // e.g. "Asha is on the way" while your own SOS is running: take the user straight back to it
      if (navRef.isReady() && data.type === 'INBOX' && sosRef.current === 'active') navRef.navigate('ActiveSOS');
      // "SOS in 10 s. Tap to cancel" (shake while the phone was in a pocket): open the SOS screen, where Cancel is
      if (navRef.isReady() && data.type === 'OWN_SOS') navRef.navigate('ActiveSOS');
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const s = state.sos.status;
  const onShake = () => {
    if (sosRef.current === 'active' || sosRef.current === 'countdown') return;
    actions.beginSos('SHAKE')
      .then(() => { if (navRef.isReady()) navRef.navigate('ActiveSOS'); })
      .catch(() => toast.show('Shake detected, but the SOS could not start. Hold the SOS button instead.'));
  };

  /* Protection mode: foreground service during an SOS, a journey, or while the user keeps it on (Android). */
  const want = protectionWanted({ os: Platform.OS, signedIn: true, sosActive: s === 'active' || s === 'countdown', journeyActive: state.journey.status === 'active', protectionMode: state.settings.protectionMode });
  const [nativeShake, setNativeShake] = React.useState(false);
  useEffect(() => {
    let live = true;
    syncProtection(want, { shakeToSos: state.settings.shakeToSos }).then((r) => {
      if (!live) return;
      setNativeShake(r.nativeShake);
      if (want && !r.running && r.reason && state.settings.protectionMode) toast.show(`Protection mode is not running: ${r.reason}`);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [want, state.settings.shakeToSos]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { syncProtection(false, { shakeToSos: false }).catch(() => undefined); }, []);   // signed out

  // native detector (works in the pocket) while the service runs; otherwise the foreground-only expo-sensors one
  const onShakeRef = React.useRef(onShake); onShakeRef.current = onShake;
  useEffect(() => {
    attachUi({
      onShake: () => onShakeRef.current(),
      onSos: (n) => { const cur = sosRef.current; if (cur === 'idle' || cur === 'resolved' || cur === 'countdown') actions.reload().catch(() => undefined); },
    });
    return () => attachUi(null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useShake(state.settings.shakeToSos && !nativeShake && s !== 'active' && s !== 'countdown', onShake, { threshold: thresholdFor(3) });

  // circle invite (resq://invite/<token>): opened now, or kept from before sign-in / onboarding and opened here
  useEffect(() => {
    let live = true;
    const open = (token: string) => {
      if (!navRef.isReady()) { setTimeout(() => live && open(token), 300); return; }
      navRef.navigate('AcceptInvite', { token });
    };
    takePendingInvite().then((t) => { if (t && live) open(t); }).catch(() => undefined);
    const off = onInviteLink(() => { takePendingInvite().then((t) => { if (t && live) open(t); }).catch(() => undefined); });
    return () => { live = false; off(); };
  }, []);

  // missed journey check-in raised an SOS on the server: show it (the SOS screen texts the circle)
  useEffect(() => {
    if (s === 'active' && state.sos.trigger === 'JOURNEY_TIMEOUT' && navRef.isReady()) navRef.navigate('ActiveSOS');
  }, [s, state.sos.trigger]);
  return null;
}

/** 3. signed in with a completed profile */
function AppStack() {
  return (
    <>
    <SignedInEffects />
    <Stack.Navigator initialRouteName="Main" screenOptions={opts}>
      <Stack.Screen name="Main" component={MainTabs} options={{ animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen name="SOSCountdown" component={SOSCountdownScreen} options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="ActiveSOS" component={ActiveSOSScreen} options={{ animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen name="EmergencyResolved" component={EmergencyResolvedScreen} options={{ animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen name="ReportType" component={ReportTypeScreen} />
      <Stack.Screen name="ReportLocation" component={ReportLocationScreen} />
      <Stack.Screen name="ReportDetails" component={ReportDetailsScreen} />
      <Stack.Screen name="ReportReview" component={ReportReviewScreen} />
      <Stack.Screen name="ReportSubmitted" component={ReportSubmittedScreen} options={{ gestureEnabled: false }} />
      <Stack.Screen name="ZoneDetail" component={ZoneDetailScreen} />
      <Stack.Screen name="TrustedCircle" component={TrustedCircleScreen} />
      <Stack.Screen name="ContactForm" component={ContactFormScreen} options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="Otp" component={OtpScreen} />
      <Stack.Screen name="AcceptInvite" component={AcceptInviteScreen} options={{ animation: 'slide_from_bottom' }} />
    </Stack.Navigator>
    </>
  );
}

/** Invite links can arrive at any time (cold start or while running), signed in or not: keep the token until it can be shown. */
function useInviteLinks() {
  useEffect(() => {
    Linking.getInitialURL().then((u) => { if (isInviteUrl(u)) receiveInviteLink(u); }).catch(() => undefined);
    const sub = Linking.addEventListener('url', ({ url }) => { if (isInviteUrl(url)) receiveInviteLink(url); });
    return () => sub.remove();
  }, []);
}

export default function RootNavigator() {
  const auth = useAuth();
  const { state, actions } = useApp();
  useInviteLinks();

  switch (auth.status) {
    case 'initializing': return <BootScreen label="Restoring your session…" />;
    case 'fatal': return <ConnectionErrorScreen title="Sign-in is unavailable" message={auth.errorMessage ?? 'Firebase could not start.'} onRetry={auth.retry} />;
    case 'error': return <ConnectionErrorScreen title="Can’t reach ResQ" message={auth.errorMessage ?? 'Please check your connection.'} onRetry={auth.retry} onSignOut={auth.signOut} />;
    case 'signedOut': return <SignedOutStack />;
  }
  // signed in: wait for the first successful load of the user's real data; never show stale or sample data
  if (state.sync.status === 'idle' || state.sync.status === 'loading') return <BootScreen />;
  if (state.sync.status === 'error') return <ConnectionErrorScreen title="Can’t load your data" message={state.sync.error ?? 'Please try again.'} onRetry={actions.reload} onSignOut={auth.signOut} />;
  return auth.status === 'onboarding' ? <OnboardingStack /> : <AppStack />;
}
