import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Screen } from '../../components/Screen';
import { FlowHeader } from '../../components/Headers';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Input } from '../../components/Input';
import { Icon } from '../../components/Icon';
import { IconBadge } from '../../components/IconBadge';
import { LiveMap } from '../../components/LiveMap';
import { currentFix } from '../../services/device';
import { StepBar } from '../../components/Progress';
import { colors, radius } from '../../theme';
import { RootProps } from '../../navigation/types';
import { safeBack } from '../../navigation/safeBack';
import { useApp } from '../../state/store';

export default function ReportLocationScreen({ navigation }: RootProps<'ReportLocation'>) {
  const { state, dispatch } = useApp();
  const { locationMode, landmark } = state.draft;
  const pin = state.draft.pin ?? null;
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(true);
  useEffect(() => { currentFix(6000).then((f) => setHere(f ? { lat: f.lat, lng: f.lng } : null)).finally(() => setLocating(false)); }, []);

  const mode = (m: 'current' | 'map') => {
    dispatch({ type: 'patchDraft', patch: { locationMode: m, pin: m === 'map' ? (pin ?? here) : null } });
  };
  const spot = locationMode === 'map' ? pin : here;
  const canContinue = landmark.trim().length >= 3 && (locationMode === 'current' || !!pin);

  return (
    <Screen
      variant="ivory"
      header={<FlowHeader title="Report an incident" step="Step 2 of 4" />}
      footer={
        <>
          <Button label="Continue to details" iconRight="arrow-right" disabled={!canContinue} onPress={() => navigation.navigate('ReportDetails')} />
          <Button label="Back to incident type" variant="ghost" icon="arrow-left" onPress={() => safeBack(navigation, 'ReportType')} />
        </>
      }
    >
      <StepBar total={4} current={2} />
      <View style={{ gap: 6 }}>
        <AppText variant="h1">Where did it happen?</AppText>
        <AppText variant="body" tone="muted">Set the spot. We blur it slightly to protect your privacy.</AppText>
      </View>

      <View style={styles.seg}>
        {([['current', 'Current location', 'crosshair'], ['map', 'Choose on map', 'map-pin']] as const).map(([id, label, icon]) => {
          const on = locationMode === id;
          return (
            <Pressable key={id} onPress={() => mode(id)} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.segItem, on && styles.segOn]}>
              <Icon name={icon} size={17} color={on ? colors.ivory : colors.navy} />
              <AppText variant="bodyStrong" style={{ color: on ? colors.ivory : colors.navy, fontSize: 14 }}>{label}</AppText>
            </Pressable>
          );
        })}
      </View>

      <LiveMap
        height={250}
        markers={spot ? [{ id: 'spot', lat: spot.lat, lng: spot.lng, kind: 'incident', label: 'Incident spot (approx.)' }] : []}
        circle={spot ? { lat: spot.lat, lng: spot.lng, radiusM: 50 } : null}
        onPress={locationMode === 'map' ? (p) => dispatch({ type: 'patchDraft', patch: { pin: p } }) : undefined}
      >
        <View style={styles.badge} pointerEvents="none"><Icon name="target" size={14} color={colors.navy} />
          <AppText variant="caption">{locationMode === 'current' ? (locating ? 'Finding your location…' : here ? 'Using your location' : 'Location unavailable') : pin ? 'Tap the map to move the pin' : 'Tap the map to drop a pin'}</AppText>
        </View>
        {locationMode === 'map' && here ? (
          <Pressable onPress={() => dispatch({ type: 'patchDraft', patch: { pin: here } })} accessibilityRole="button" style={styles.reset}><AppText variant="caption" tone="onColor">Reset</AppText></Pressable>
        ) : null}
      </LiveMap>
      {locationMode === 'current' && !locating && !here ? (
        <AppText variant="small" tone="accent">We couldn’t get your location. Turn on location or choose the spot on the map.</AppText>
      ) : null}

      <Card>
        <View style={styles.between}>
          <AppText variant="h3">Street or landmark</AppText>
          <Chip label="Required" tone="pink" />
        </View>
        <View style={{ marginTop: 10 }}>
          <Input icon="map-pin" placeholder="Dhanmondi Lake Walkway, near Bridge 2" value={landmark} onChangeText={(t: string) => dispatch({ type: 'patchDraft', patch: { landmark: t } })}
            hint="Add something recognisable, like a tea stall or gate number." />
        </View>
      </Card>

      <Card tone="pink" style={{ flexDirection: 'row', gap: 12 }}>
        <IconBadge name="shield" tone="bordeaux" size={42} round />
        <View style={{ flex: 1 }}>
          <AppText variant="h3">Location privacy</AppText>
          <AppText variant="small" tone="muted">Reports show a general area (about 50 m) instead of your exact position.</AppText>
        </View>
      </Card>

      <View style={{ gap: 6 }}>
        <AppText variant="small" tone="muted">Your report uses your phone’s location or the pin you dropped (snapped to about 50 m for privacy). The landmark helps moderators understand where it happened.</AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: 'row', backgroundColor: colors.horizonSoft, borderRadius: radius.lg, padding: 4, gap: 4 },
  segItem: { flex: 1, minHeight: 48, borderRadius: radius.md + 2, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: colors.navy },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badge: { position: 'absolute', left: 10, top: 10, flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: colors.ivoryLight, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill },
  reset: { position: 'absolute', right: 10, bottom: 10, backgroundColor: colors.navy, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', borderRadius: radius.pill },
});
