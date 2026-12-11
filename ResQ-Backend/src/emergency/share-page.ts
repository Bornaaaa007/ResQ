/** Minimal live-location page for a trusted contact. No account, no tracking, no third-party assets. */
export const SHARE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>ResQ live location</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#0f2a3d;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{max-width:420px;padding:28px;text-align:center}h1{font-size:20px}.box{background:#173a54;border-radius:16px;padding:18px;margin:18px 0}
a{color:#7fd6ff}small{opacity:.7}</style></head><body><main>
<h1>ResQ live location</h1><div class="box" id="s">Loading…</div>
<small>Shared by a ResQ user with you. Location is an estimate and the link expires automatically.</small></main>
<script>
var token=location.pathname.split('/').pop();
function show(t){document.getElementById('s').innerHTML=t}
function load(){fetch('/api/v1/share/'+encodeURIComponent(token),{cache:'no-store'}).then(function(r){
 if(!r.ok){show('This link is not valid or has expired.');return null}return r.json()}).then(function(j){
 if(!j)return;var d=j.data;if(!d.location){show('Waiting for the first location update…');return}
 var l=d.location,t=new Date(l.recordedAt).toLocaleTimeString();
 show('<p>Last known position ('+(d.context==='SOS'?'emergency':'journey')+')</p><p><b>'+l.lat.toFixed(5)+', '+l.lng.toFixed(5)+'</b></p>'+
 (l.accuracyM?'<p>Accuracy about '+Math.round(l.accuracyM)+' m</p>':'')+'<p>Updated '+t+'</p>'+
 '<p><a rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat='+l.lat+'&mlon='+l.lng+'#map=17/'+l.lat+'/'+l.lng+'">Open map</a></p>')
 }).catch(function(){show('Could not load. Retrying…')})}
load();setInterval(load,10000);
</script></body></html>`;
