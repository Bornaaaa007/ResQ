import React from 'react';
import { View } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { Fraunces_600SemiBold, Fraunces_700Bold } from '@expo-google-fonts/fraunces';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { AppProvider } from './src/state/store';
import { AuthProvider } from './src/state/auth';
import { ToastProvider } from './src/components/Toast';
import RootNavigator from './src/navigation/RootNavigator';
import { navRef } from './src/navigation/navRef';
import { colors } from './src/theme';

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.navy, card: colors.navy, text: colors.ivory, border: colors.line, primary: colors.horizon } };

export default function App() {
  const [loaded] = useFonts({ Fraunces_600SemiBold, Fraunces_700Bold, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  if (!loaded) return <View style={{ flex: 1, backgroundColor: colors.navy }} />;
  return (
    <SafeAreaProvider>
      <ToastProvider>
        <AuthProvider>
          <AppProvider>
            <NavigationContainer theme={navTheme} ref={navRef}>
              <RootNavigator />
            </NavigationContainer>
          </AppProvider>
        </AuthProvider>
      </ToastProvider>
    </SafeAreaProvider>
  );
}
