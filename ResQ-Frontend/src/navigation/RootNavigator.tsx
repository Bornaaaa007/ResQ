import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { RootStackParamList } from './types';
import { colors } from '../theme';
import { useAuth } from '../state/auth';
import { useApp } from '../state/store';
import MainTabs from './MainTabs';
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

/** 3. signed in with a completed profile */
function AppStack() {
  return (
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
    </Stack.Navigator>
  );
}

export default function RootNavigator() {
  const auth = useAuth();
  const { state, actions } = useApp();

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
