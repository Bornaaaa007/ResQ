/**
 * Dynamic Expo config. Static values live in app.json; this file adds the native Firebase / Google / location setup.
 * Firebase client config (google-services.json / GoogleService-Info.plist) is read from the project root. These two files
 * are client configuration, not secrets, and they are committed so that EAS Build can see them (EAS only uploads files git tracks).
 * Alternative: define EAS *file* environment variables GOOGLE_SERVICES_JSON / GOOGLE_SERVICES_PLIST; they take precedence.
 * See docs/AUTHENTICATION_SETUP.md.
 */
const fs = require('fs');
const has = (f) => fs.existsSync(`${__dirname}/${f}`);
const KEEP = ['expo-font', 'expo-status-bar', 'expo-splash-screen'];

const androidServices = process.env.GOOGLE_SERVICES_JSON || (has('google-services.json') ? './google-services.json' : undefined);
const iosServices = process.env.GOOGLE_SERVICES_PLIST || (has('GoogleService-Info.plist') ? './GoogleService-Info.plist' : undefined);

// On EAS a missing Android Firebase file otherwise surfaces as an obscure native build error; fail early with the reason.
if (process.env.EAS_BUILD === 'true' && process.env.EAS_BUILD_PLATFORM === 'android' && !androidServices) {
  throw new Error('google-services.json was not found in this build. Make sure it is committed (not git-ignored) or define the EAS file variable GOOGLE_SERVICES_JSON. See RUN_GUIDE.md, Part 3.');
}

// Expo passes the app.json values in as `config`; fall back to reading app.json for tools that call this with no argument.
module.exports = ({ config } = {}) => {
  const base = config && Object.keys(config).length ? config : require('./app.json').expo;
  return {
  ...base,
  ios: {
    ...base.ios,
    ...(iosServices ? { googleServicesFile: iosServices } : {}),
    infoPlist: {
      NSLocationWhenInUseUsageDescription: 'ResQ uses your location only during an SOS, a journey, or when you ask for nearby help zones.',
      NSContactsUsageDescription: 'ResQ lets you pick a trusted contact from your phone. Nothing is uploaded except the contact you choose.',
      NSMotionUsageDescription: 'ResQ listens for three firm shakes to start an SOS while the app is open.',
      NSLocationAlwaysAndWhenInUseUsageDescription: 'During an SOS or a journey ResQ keeps sharing your location with your circle while the phone is locked.',
    },
  },
  android: {
    ...base.android,
    ...(androidServices ? { googleServicesFile: androidServices } : {}),
    // SEND_SMS: automatic SOS texts from the user's own SIM. FOREGROUND_SERVICE(_LOCATION) + WAKE_LOCK: protection mode.
    // No ACCESS_BACKGROUND_LOCATION: the service is always started while the app is on screen, which Android allows without it.
    permissions: ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS', 'VIBRATE', 'CAMERA', 'SEND_SMS', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'WAKE_LOCK'],
    blockedPermissions: ['android.permission.ACCESS_BACKGROUND_LOCATION'],
  },
  plugins: [
    ...base.plugins.filter((p) => KEEP.includes(Array.isArray(p) ? p[0] : p)),
    // Pin the Firebase Android BoM: newer BoMs ship firebase-auth built with Kotlin 2.4, which this RN/Expo Kotlin (2.2) cannot compile against.
    ['./plugins/withFirebaseBom.js', { bom: '34.19.0' }],
    '@react-native-firebase/app',
    '@react-native-firebase/auth',
    // iOS URL scheme = REVERSED_CLIENT_ID from GoogleService-Info.plist (only needed for Google sign-in on iOS)
    ['@react-native-google-signin/google-signin', { iosUrlScheme: process.env.GOOGLE_IOS_URL_SCHEME || 'com.googleusercontent.apps.REPLACE_ME' }],
    ['expo-build-properties', { ios: { useFrameworks: 'static' } }],
    ['expo-location', {
      locationWhenInUsePermission: 'ResQ uses your location only during an SOS, a journey, protection mode, or when you ask for nearby help zones.',
      isAndroidForegroundServiceEnabled: true,
      isAndroidBackgroundLocationEnabled: false,
      isIosBackgroundLocationEnabled: true,
    }],
    ['expo-contacts', { contactsPermission: 'ResQ lets you pick a trusted contact from your phone.' }],
    // Push through the free Expo push service. Android delivery needs FCM V1 credentials uploaded once with `eas credentials` (free).
    ['expo-notifications', { color: '#C8102E' }],
    ['expo-image-picker', { photosPermission: 'ResQ lets you attach photos to a safety report. Only moderators see them.', cameraPermission: 'ResQ lets you take a photo for a safety report.', microphonePermission: false }],
    'expo-task-manager',
    ['expo-sensors', { motionPermission: 'ResQ listens for three firm shakes to start an SOS while the app is open.' }],
  ],
  extra: {
    ...(base.extra || {}),
    // Filled in by `eas init` (free). Needed for push tokens. Can also be given as EXPO_PUBLIC_EAS_PROJECT_ID.
    eas: { ...((base.extra || {}).eas || {}), ...(process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : {}) },
  },
  };
};
