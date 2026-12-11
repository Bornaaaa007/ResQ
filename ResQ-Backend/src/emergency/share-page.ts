/**
 * Live-location page for a trusted contact. No account, no cookies, no tracking.
 * Map: Leaflet 1.9.4 (pinned with Subresource Integrity) + OpenStreetMap tiles, both free.
 * "I'm on my way" acknowledges the alert (sequence diagram steps 4-5); the user's app then shows "Help is on the way".
 */
export const SHARE_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://unpkg.com",
  "style-src 'unsafe-inline' https://unpkg.com",
  "img-src data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const SHARE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>ResQ live location</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">
<style>
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#13273F;color:#fff}
main{max-width:520px;margin:0 auto;padding:18px 16px 28px}h1{font-size:20px;margin:6px 0 2px}.sub{opacity:.75;font-size:14px;margin:0 0 12px}
.badge{display:inline-block;background:#C8102E;color:#fff;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:700;letter-spacing:.04em}
.badge.j{background:#2F7D5B}#map{height:46vh;min-height:260px;border-radius:16px;background:#1d3a57;margin:12px 0}
.box{background:#1b3654;border-radius:14px;padding:14px;margin:10px 0;font-size:15px;line-height:1.45}
button,a.btn{display:block;width:100%;border:0;border-radius:12px;padding:15px;font-size:16px;font-weight:700;margin:8px 0;text-align:center;text-decoration:none;cursor:pointer}
.go{background:#F2B8C6;color:#13273F}.call{background:#C8102E;color:#fff}.ghost{background:transparent;color:#cfe3ff;border:1px solid #39597c}
.pick{display:flex;flex-wrap:wrap;gap:8px}.pick button{width:auto;flex:1 1 40%;background:#264a6e;color:#fff;font-weight:600;padding:12px}
.ok{background:#2F7D5B}small{opacity:.65;display:block;margin-top:14px;font-size:12px}
</style></head><body><main>
<span class="badge" id="badge">ResQ</span>
<h1 id="title">Live location</h1><p class="sub" id="sub">Loading…</p>
<div id="map"></div>
<div class="box" id="info">Waiting for the first location update…</div>
<div id="ack"></div>
<a class="btn call" href="tel:999">Call 999 (police, fire, ambulance)</a>
<a class="btn ghost" id="osm" href="#" rel="noopener noreferrer" target="_blank">Open in a maps app</a>
<small>Shared with you by a ResQ user. The position is an estimate, it updates every 10 seconds and this link expires automatically.</small>
</main>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>
<script>
var token=location.pathname.split('/').pop(), api='/api/v1/share/'+encodeURIComponent(token);
var map=null, dot=null, ring=null, line=null, first=true, acked=false, stop=false;
function $(i){return document.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function ensureMap(){ if(map||!window.L) return; map=L.map('map',{zoomControl:true,attributionControl:true});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map); }
function ago(t){var s=Math.max(0,Math.round((Date.now()-new Date(t).getTime())/1000));return s<60?s+' s ago':Math.round(s/60)+' min ago'}
function ended(d){stop=true;$('badge').textContent='ENDED';$('badge').className='badge j';$('title').textContent='The alert has ended';
  $('sub').textContent=d.status==='RESOLVED'?'They marked themselves safe.':d.status==='FALSE_ALARM'?'It was a false alarm.':'The alert was cancelled.';
  $('info').textContent='Live location is no longer shared.';$('ack').innerHTML='';$('map').style.display='none';$('osm').style.display='none'}
var THANKS='<div class="box ok">Thank you. They can see that you are on your way.</div>';
function renderAck(d){ var el=$('ack'); if(!d.canAcknowledge){el.innerHTML='';return}
  if(acked||d.acknowledged){el.innerHTML=THANKS;return}
  if(el.getAttribute('data-shown')) return; el.setAttribute('data-shown','1');
  if(d.circle&&d.circle.length){ el.innerHTML='<div class="box">Who are you? Tap your name to tell them you are on your way.<div class="pick" id="pk"></div></div>';
    d.circle.forEach(function(c){var b=document.createElement('button');b.textContent=c.name;b.onclick=function(){sendAck(c.contactId)};$('pk').appendChild(b)});
    var o=document.createElement('button');o.textContent='Someone else';o.onclick=function(){sendAck(null)};$('pk').appendChild(o);
  } else { el.innerHTML='<button class="go" id="gobtn">I\\'m on my way</button>'; $('gobtn').onclick=function(){sendAck(null)} } }
function sendAck(cid){ fetch(api+'/ack',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cid?{contactId:cid}:{})})
  .then(function(r){ if(r.ok){acked=true;$('ack').innerHTML=THANKS} else {$('ack').innerHTML='<div class="box">The alert has ended or this link expired.</div>'} })
  .catch(function(){$('ack').insertAdjacentHTML('beforeend','<div class="box">No connection. Please try again.</div>')}) }
function load(){ if(stop) return; fetch(api,{cache:'no-store'}).then(function(r){ if(!r.ok){ stop=true; $('title').textContent='Link not valid';
    $('sub').textContent='This link is not valid or has expired.';$('info').style.display='none';$('map').style.display='none';$('osm').style.display='none';$('ack').innerHTML='';return null} return r.json()})
  .then(function(j){ if(!j) return; var d=j.data; if(d.ended){ended(d);return}
    var who=d.sharerName?esc(d.sharerName):'Your contact';
    if(d.context==='SOS'){$('badge').textContent='SOS';$('title').innerHTML=who+' needs help';$('sub').textContent=d.open?'Emergency alert in progress.':'Waiting for the alert to start.'}
    else {$('badge').textContent='JOURNEY';$('badge').className='badge j';$('title').innerHTML=who+' is sharing a journey';$('sub').textContent='Follow along until they arrive.'}
    renderAck(d);
    if(!d.location){$('info').textContent='Waiting for the first location update…';return}
    var l=d.location; ensureMap(); $('osm').href='https://www.openstreetmap.org/?mlat='+l.lat+'&mlon='+l.lng+'#map=17/'+l.lat+'/'+l.lng;
    $('info').innerHTML='Last position <b>'+ago(l.recordedAt)+'</b>'+(l.accuracyM?' · accurate to about '+Math.round(l.accuracyM)+' m':'')+
      '<br><span style="opacity:.75">'+Number(l.lat).toFixed(5)+', '+Number(l.lng).toFixed(5)+'</span>';
    if(map){ var p=[l.lat,l.lng];
      if(!dot){ dot=L.circleMarker(p,{radius:9,color:'#fff',weight:3,fillColor:'#C8102E',fillOpacity:1}).addTo(map) } else dot.setLatLng(p);
      if(l.accuracyM){ if(!ring) ring=L.circle(p,{radius:l.accuracyM,color:'#C8102E',weight:1,fillOpacity:.12}).addTo(map); else {ring.setLatLng(p);ring.setRadius(l.accuracyM)} }
      if(d.trail&&d.trail.length>1){ if(!line) line=L.polyline(d.trail,{color:'#F2B8C6',weight:4}).addTo(map); else line.setLatLngs(d.trail) }
      if(first){map.setView(p,16);first=false} }
  }).catch(function(){$('info').textContent='Could not load. Retrying…'}) }
load(); setInterval(load,10000);
</script></body></html>`;
