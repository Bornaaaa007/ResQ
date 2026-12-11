import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView as RNWebView, WebViewMessageEvent } from 'react-native-webview';

// react-native-webview 14 class typings don't line up with React 19 JSX types; the runtime component is fine.
const WebView = RNWebView as unknown as React.ComponentType<Record<string, unknown> & { ref?: React.Ref<RNWebView> }>;
import { colors, radius } from '../theme';
import { env } from '../config/env';
import { AppText } from './AppText';

/**
 * Real map: Leaflet 1.9.4 (SRI pinned) + OpenStreetMap tiles inside a WebView. Free, no API key, no billing account.
 * Props are pushed into the page as JSON; taps come back through postMessage.
 */
export type MapMarker = { id: string; lat: number; lng: number; kind: 'you' | 'police' | 'hospital' | 'safe' | 'incident' | 'destination' | 'helper'; label?: string };
export type MapLine = { id: string; coords: [number, number][]; color: string; weight?: number; dashed?: boolean; opacity?: number };
type Props = {
  height?: number;
  markers?: MapMarker[];
  lines?: MapLine[];
  /** accuracy / privacy circle in metres */
  circle?: { lat: number; lng: number; radiusM: number; color?: string } | null;
  /** fit the view to everything shown (default) or keep a fixed centre */
  center?: { lat: number; lng: number; zoom?: number } | null;
  onPress?: (p: { lat: number; lng: number }) => void;
  onMarkerPress?: (id: string) => void;
  children?: React.ReactNode;
};

const COLORS: Record<MapMarker['kind'], string> = {
  you: colors.horizonDeep, police: colors.navy, hospital: colors.sos, safe: colors.safe, incident: colors.bordeaux, destination: colors.bordeaux, helper: colors.safe,
};

const html = (tileUrl: string, attribution: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">
<style>html,body,#m{margin:0;height:100%;background:#e8e2d8}.leaflet-control-attribution{font-size:9px}
.lbl{background:#13273F;color:#fff;border:0;border-radius:8px;padding:2px 6px;font:600 11px system-ui}.lbl:before{display:none}</style></head><body><div id="m"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>
<script>
var post=function(o){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify(o))};
if(!window.L){post({type:'error'})}else{
var map=L.map('m',{zoomControl:false,attributionControl:true}).setView([23.7465,90.3760],14);
L.tileLayer(${JSON.stringify(tileUrl)},{maxZoom:19,attribution:${JSON.stringify(attribution)}}).addTo(map);
var layer=L.layerGroup().addTo(map), fitted='';
map.on('click',function(e){post({type:'press',lat:e.latlng.lat,lng:e.latlng.lng})});
window.__update=function(s){ layer.clearLayers(); var pts=[];
 (s.lines||[]).forEach(function(l){ if(l.coords.length<2) return; L.polyline(l.coords,{color:l.color,weight:l.weight||5,opacity:l.opacity||0.9,dashArray:l.dashed?'8 8':null}).addTo(layer); pts=pts.concat(l.coords) });
 if(s.circle){ L.circle([s.circle.lat,s.circle.lng],{radius:s.circle.radiusM,color:s.circle.color,weight:1,fillOpacity:.15}).addTo(layer) }
 (s.markers||[]).forEach(function(m){ var you=m.kind==='you';
   var mk=L.circleMarker([m.lat,m.lng],{radius:you?9:8,color:'#fff',weight:3,fillColor:m.color,fillOpacity:1}).addTo(layer);
   if(m.label) mk.bindTooltip(m.label,{permanent:you||m.kind==='destination',direction:'top',offset:[0,-8],className:'lbl'});
   mk.on('click',function(){post({type:'marker',id:m.id})}); pts.push([m.lat,m.lng]) });
 if(s.center){ map.setView([s.center.lat,s.center.lng],s.center.zoom||16) }
 else if(pts.length){ var key=JSON.stringify(pts.length>1?[pts[0],pts[pts.length-1],pts.length]:pts[0]);
   if(key!==fitted){ fitted=key; if(pts.length===1) map.setView(pts[0],16); else map.fitBounds(L.latLngBounds(pts),{padding:[28,28],maxZoom:17}) } }
};
post({type:'ready'});}
</script></body></html>`;

export function LiveMap({ height = 220, markers = [], lines = [], circle = null, center = null, onPress, onMarkerPress, children }: Props) {
  const ref = useRef<RNWebView>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const source = useMemo(() => ({ html: html(env.mapTileUrl, env.mapAttribution), baseUrl: 'https://resq.app/' }), []);
  const state = useMemo(() => JSON.stringify({
    markers: markers.map((m) => ({ ...m, color: COLORS[m.kind] })), lines: lines.map((l) => ({ ...l })), circle: circle ? { ...circle, color: circle.color ?? colors.bordeaux } : null, center,
  }), [markers, lines, circle, center]);

  useEffect(() => { if (ready) ref.current?.injectJavaScript(`window.__update&&window.__update(${state});true;`); }, [ready, state]);

  const onMessage = (e: WebViewMessageEvent) => {
    try {
      const m = JSON.parse(e.nativeEvent.data);
      if (m.type === 'ready') setReady(true);
      else if (m.type === 'error') setFailed(true);
      else if (m.type === 'press') onPress?.({ lat: m.lat, lng: m.lng });
      else if (m.type === 'marker') onMarkerPress?.(m.id);
    } catch { /* ignore */ }
  };

  return (
    <View style={[styles.wrap, { height }]}>
      <WebView ref={ref} source={source} originWhitelist={['*']} onMessage={onMessage} javaScriptEnabled domStorageEnabled
        applicationNameForUserAgent="ResQ/1.0" setSupportMultipleWindows={false} onError={() => setFailed(true)} style={styles.web}
        nestedScrollEnabled scrollEnabled={false} overScrollMode="never" />
      {!ready && !failed ? <View style={styles.over}><ActivityIndicator color={colors.navy} /></View> : null}
      {failed ? <View style={styles.over}><AppText variant="small" tone="muted" center>Map unavailable offline. Your location is still sent.</AppText></View> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#e8e2d8' },
  web: { flex: 1, backgroundColor: 'transparent' },
  over: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 16 },
});
