import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { AppText } from '../../components/AppText';
import { colors } from '../../theme';

/** Shown while Firebase restores the saved session and while the first data load runs. */
export default function BootScreen({ label = 'Loading your safety space…' }: { label?: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center', gap: 14 }} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.horizon} size="large" />
      <AppText variant="body" tone="muted">{label}</AppText>
    </View>
  );
}
