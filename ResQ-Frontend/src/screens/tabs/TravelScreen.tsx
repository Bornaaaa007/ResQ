import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Screen } from '../../components/Screen';
import { TopBar } from '../../components/Headers';
import { AppText } from '../../components/AppText';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Input } from '../../components/Input';
import { Icon } from '../../components/Icon';
import { IconBadge } from '../../components/IconBadge';
import { LiveMap, MapLine, MapMarker } from '../../components/LiveMap';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';
import { colors, radius } from '../../theme';
import { RootNav } from '../../navigation/types';
import { useApp, errorText } from '../../state/store';
import { api } from '../../services/api';
import { ApiError } from '../../services/http';
import { composeSms } from '../../services/sms';
import { currentFix, Fix } from '../../services/device';
import { estimateWalkMinutes, routeKm, routeMinutes, scoreLabel } from '../../services/mappers';
import { RouteOption } from '../../types';
import { clock } from '../../utils/format';
import { useNow } from '../../utils/useNow';

type Place = { name: string; address: string; lat: number; lng: number };
type Plan =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'routes'; routes: RouteOption[]; sameRoute: boolean; disclaimer: string }
  | { kind: 'estimate'; minutes: number; reason: string };

export default function TravelScreen() {
  const nav = useNavigation<RootNav>();
  const { state, dispatch, actions } = useApp();
  const toast = useToast();
  const now = useNow();
  const { journey, contacts, settings } = state;
  const active = journey.status === 'active';

  const [here, setHere] = useState<Fix | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [dest, setDest] = useState<Place | null>(null);
  const [plan, setPlan] = useState<Plan>({ kind: 'none' });
  const [pick, setPick] = useState<'FASTEST' | 'SAFER'>('SAFER');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { currentFix(6000).then(setHere); }, []);

  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } catch (e) { toast.show(errorText(e)); } finally { setBusy(false); } };

  /* ---- place search (server proxies OpenStreetMap Nominatim, 1 request/second, cached) ---- */
  const onQuery = (t: string) => {
    setQuery(t); setError('');
    if (dest && t !== dest.name) { setDest(null); setPlan({ kind: 'none' }); }
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (t.trim().length < 3) { setResults([]); return; }
    searchTimer.current = setTimeout(async () => {
      setSearching(true);
      try { setResults((await api.geocode(t.trim(), here)).slice(0, 5)); } catch { setResults([]); } finally { setSearching(false); }
    }, 900);
  };

  const choose = async (p: Place) => {
    setDest(p); setQuery(p.name); setResults([]);
    const from = here ?? (await currentFix(5000));
    if (!from) { setPlan({ kind: 'none' }); setError('Turn on location to plan a route from where you are.'); return; }
    setHere(from);
    setPlan({ kind: 'loading' });
    try {
      const r = await api.routes(from, p);
      setPlan({ kind: 'routes', ...r }); setPick(r.sameRoute ? 'FASTEST' : 'SAFER');
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setPlan({ kind: 'estimate', minutes: estimateWalkMinutes(from.lat, from.lng, p.lat, p.lng),
        reason: code === 'ROUTING_UNAVAILABLE' ? 'The road map for this area is not imported yet, so this is a straight-line walking estimate.'
          : code === 'NO_ROUTE' ? 'No connected walking route was found, so this is a straight-line estimate.'
          : 'Route planning is unavailable right now, so this is a straight-line estimate.' });
    }
  };

  const chosen: RouteOption | null = plan.kind === 'routes' ? plan.routes.find((r) => r.kind === pick) ?? plan.routes[0] ?? null : null;

  const start = () => {
    if (!dest && query.trim().length < 3) { setError('Where are you heading?'); return; }
    setError('');
    const minutes = chosen ? routeMinutes(chosen) : plan.kind === 'estimate' ? plan.minutes : 20;
    run(() => actions.startJourney({
      destination: dest?.name ?? query.trim(), routeId: pick === 'SAFER' ? 'lit' : 'fast', minutes,
      destinationLocation: dest ? { lat: dest.lat, lng: dest.lng } : null, route: chosen,
    }));
  };

  /* ---- share the trip: a personal live link per guardian, texted from the user's own phone ---- */
  const sendLink = (contactId: string, phone: string) => run(async () => {
    if (!journey.id) return;
    const link = await api.createJourneyShareLink(journey.id, contactId, 180);
    const first = (state.user.name || '').trim().split(/\s+/)[0] || 'I';
    const r = await composeSms([phone], `${first} (ResQ) is walking to ${journey.destination}. Follow the trip live: ${link.url}`);
    if (r === 'unavailable') toast.show('This phone can’t send SMS');
    else if (r !== 'cancelled') setSent((s) => ({ ...s, [contactId]: true }));
  });

  /* ---- map ---- */
  const markers = useMemo<MapMarker[]>(() => {
    const m: MapMarker[] = [];
    if (here) m.push({ id: 'you', lat: here.lat, lng: here.lng, kind: 'you', label: 'You' });
    const d = active ? journey.destinationLocation : dest;
    if (d) m.push({ id: 'dest', lat: d.lat, lng: d.lng, kind: 'destination', label: (active ? journey.destination : dest?.name) || 'Destination' });
    return m;
  }, [here, dest, active, journey.destinationLocation, journey.destination]);

  const lines = useMemo<MapLine[]>(() => {
    if (active) return journey.routeCoords?.length ? [{ id: 'j', coords: journey.routeCoords, color: colors.bordeaux }] : [];
    if (plan.kind !== 'routes') return [];
    return plan.routes.map((r) => ({ id: r.kind, coords: r.coords, color: r.kind === 'SAFER' ? colors.bordeaux : colors.warn, weight: r.kind === pick ? 6 : 4, opacity: r.kind === pick ? 0.95 : 0.4, dashed: r.kind !== pick }));
  }, [active, journey.routeCoords, plan, pick]);

  const left = journey.checkInDueAt ? (journey.checkInDueAt - now) / 1000 : 0;

  return (
    <Screen variant="ivory" tabbed header={<TopBar />}>
      <View style={{ gap: 4 }}>
        <AppText variant="h1">{active ? 'Journey in progress' : 'Plan a safer journey'}</AppText>
        <AppText variant="body" tone="muted">{active ? 'Check in when you arrive. If you don’t, your circle is alerted.' : 'Search a place or tap the map, then pick a route.'}</AppText>
      </View>

      <LiveMap height={240} markers={markers} lines={lines}
        onPress={active ? undefined : (p) => choose({ name: 'Dropped pin', address: `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`, lat: p.lat, lng: p.lng })} />

      {active ? (
        <>
          <Card edge={colors.safe} style={{ gap: 12 }}>
            <View style={styles.between}>
              <View style={{ flex: 1 }}>
                <AppText variant="label" tone="safe">Heading to</AppText>
                <AppText variant="h2" numberOfLines={1}>{journey.destination}</AppText>
                <AppText variant="small" tone="muted">{journey.routeId === 'fast' ? 'Fastest route' : 'Safer route'}{journey.routeCoords?.length ? '' : ' · no route line (estimate)'}</AppText>
              </View>
              <View style={styles.timer}>
                <AppText variant="caption" tone="muted">Check-in due</AppText>
                <AppText variant="metric" style={{ fontSize: 26, lineHeight: 30, color: left < 60 ? colors.sosDeep : colors.navy }}>{clock(left)}</AppText>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Button label="I’ve arrived" icon="check" variant="secondary" loading={busy} onPress={() => run(async () => { await actions.completeJourney(); setSent({}); toast.show('Glad you’re safe'); })} /></View>
              <View style={{ flex: 1 }}><Button label="+5 min" icon="plus" variant="outline" onPress={() => run(() => actions.extendJourney(5))} /></View>
            </View>
            <Button label="End journey" variant="ghost" onPress={() => run(async () => { await actions.endJourney(); setSent({}); })} />
          </Card>
          <Card style={{ gap: 10 }}>
            <AppText variant="h3">Share this trip</AppText>
            <AppText variant="small" tone="muted">Each guardian gets a private live link, texted from your phone. They can follow you only after you send it.</AppText>
            {contacts.length === 0 ? <AppText variant="small" tone="muted">Add a guardian to share your journey.</AppText> : contacts.map((c) => (
              <View key={c.id} style={styles.row}>
                <IconBadge name="user" tone={sent[c.id] ? 'safe' : 'horizon'} size={34} round />
                <AppText variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>{c.name}</AppText>
                {sent[c.id] ? <Chip label="Link sent" tone="safe" dot /> : (
                  <Pressable onPress={() => sendLink(c.id, c.phone)} accessibilityRole="button" accessibilityLabel={`Text trip link to ${c.name}`} style={styles.send}>
                    <Icon name="message-square" size={15} color={colors.ivory} /><AppText variant="caption" tone="onColor">Text link</AppText>
                  </Pressable>
                )}
              </View>
            ))}
          </Card>
        </>
      ) : (
        <>
          <Card style={{ gap: 12 }}>
            <Input icon="flag" label="Destination" placeholder="Search a place, e.g. Dhanmondi 27" value={query} onChangeText={onQuery} error={error} />
            {searching ? <ActivityIndicator color={colors.navy} /> : null}
            {results.map((p) => (
              <Pressable key={`${p.lat},${p.lng}`} onPress={() => choose(p)} accessibilityRole="button" style={styles.result}>
                <Icon name="map-pin" size={16} color={colors.bordeaux} />
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyStrong" numberOfLines={1}>{p.name}</AppText>
                  <AppText variant="caption" tone="muted" numberOfLines={1}>{p.address}</AppText>
                </View>
              </Pressable>
            ))}
            <View style={styles.row}><Icon name="crosshair" size={16} color={colors.horizonDeep} /><AppText variant="small" tone="muted">{here ? 'Starting from your current location' : 'Waiting for your location…'}</AppText></View>
          </Card>

          {plan.kind === 'loading' ? <View style={styles.row}><ActivityIndicator color={colors.navy} /><AppText variant="small" tone="muted">Finding walking routes…</AppText></View> : null}

          {plan.kind === 'routes' ? (
            <>
              <AppText variant="h2">Route options</AppText>
              {plan.sameRoute ? <Chip label="The fastest route is also the safest one we found" icon="check" tone="safe" /> : null}
              {plan.routes.filter((r) => !(plan.sameRoute && r.kind === 'SAFER')).map((r) => {
                const on = pick === r.kind;
                const safer = r.kind === 'SAFER';
                return (
                  <Pressable key={r.kind} onPress={() => setPick(r.kind)} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${safer ? 'Safer' : 'Fastest'} route, ${routeMinutes(r)} minutes`}>
                    <Card tone={on ? 'horizon' : 'ivory'} edge={safer ? colors.safe : colors.warn} style={on && { borderColor: colors.horizonDeep, borderWidth: 2 }}>
                      <View style={[styles.row, { paddingLeft: 6 }]}>
                        <IconBadge name={safer ? 'sun' : 'zap'} tone={safer ? 'safe' : 'ivory'} />
                        <View style={{ flex: 1 }}>
                          <AppText variant="h3">{safer ? 'Safer route' : 'Fastest route'}</AppText>
                          <AppText variant="small" tone="muted">{scoreLabel(r)}{r.unlitStretches ? ` · ${r.unlitStretches} unlit stretch${r.unlitStretches > 1 ? 'es' : ''}` : ''}</AppText>
                          {r.notes.slice(0, 2).map((n) => <AppText key={n} variant="caption" tone="muted">{n}</AppText>)}
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <AppText variant="metric" style={{ fontSize: 22, lineHeight: 26 }}>{routeMinutes(r)}</AppText>
                          <AppText variant="caption" tone="muted">min · {routeKm(r)} km</AppText>
                        </View>
                      </View>
                    </Card>
                  </Pressable>
                );
              })}
              <AppText variant="caption" tone="muted">{plan.disclaimer}</AppText>
            </>
          ) : null}

          {plan.kind === 'estimate' ? (
            <Card tone="pink" style={{ gap: 4 }}>
              <AppText variant="h3">About {plan.minutes} min walk</AppText>
              <AppText variant="small" tone="muted">{plan.reason}</AppText>
            </Card>
          ) : null}

          <Card style={styles.row}>
            <IconBadge name="users" tone="horizon" />
            <View style={{ flex: 1 }}>
              <AppText variant="h3">Share with my circle</AppText>
              <AppText variant="small" tone="muted">{contacts.length ? 'You can text each guardian a live link after you start' : 'Add a guardian to share trips'}</AppText>
            </View>
            <Toggle value={settings.shareLocationOnJourney} onValueChange={(v) => dispatch({ type: 'setSettings', patch: { shareLocationOnJourney: v } })} label="Share journey with my circle" />
          </Card>

          <Button label="Start journey" icon="navigation" size="lg" loading={busy} disabled={plan.kind === 'loading'} onPress={start} />
          {contacts.length === 0 ? <Button label="Add a guardian first" variant="outline" icon="user-plus" onPress={() => nav.navigate('ContactForm')} /> : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  timer: { alignItems: 'center', backgroundColor: colors.horizonSoft, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.md },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.horizon },
  send: { flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: colors.navy, paddingHorizontal: 12, minHeight: 36, borderRadius: radius.pill },
});
