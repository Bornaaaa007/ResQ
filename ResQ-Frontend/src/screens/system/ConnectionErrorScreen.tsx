import React from 'react';
import { View } from 'react-native';
import { Screen } from '../../components/Screen';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { IconBadge } from '../../components/IconBadge';

/** Honest failure state. The app never pretends to be connected and never falls back to sample data. */
export default function ConnectionErrorScreen({ title, message, onRetry, onSignOut }: { title: string; message: string; onRetry?: () => void; onSignOut?: () => void }) {
  return (
    <Screen variant="navy">
      <View style={{ flex: 1, justifyContent: 'center', gap: 14, alignItems: 'center' }}>
        <IconBadge name="wifi-off" tone="bordeaux" size={64} round />
        <AppText variant="h1" center>{title}</AppText>
        <AppText variant="body" tone="muted" center>{message}</AppText>
        {onRetry ? <Button label="Try again" icon="rotate-ccw" onPress={onRetry} /> : null}
        {onSignOut ? <Button label="Log out" variant="ghost" onPress={onSignOut} /> : null}
      </View>
    </Screen>
  );
}
