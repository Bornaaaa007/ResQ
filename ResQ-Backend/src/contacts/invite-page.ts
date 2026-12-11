/**
 * Page behind the invite SMS (https://<server>/i/<token>). No account, no cookies, no tracking, no third-party code.
 * Shows only the inviter's first name (if the token is valid), an "Open in ResQ" button (resq://invite/<token>)
 * and the code to paste into the app (Profile > I have an invite code).
 */
export const INVITE_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const INVITE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>ResQ invite</title>
<style>
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#13273F;color:#fff}
main{max-width:520px;margin:0 auto;padding:22px 16px 30px}h1{font-size:22px;margin:10px 0 6px}p{line-height:1.5;margin:8px 0}
.badge{display:inline-block;background:#C8102E;color:#fff;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:700;letter-spacing:.04em}
.box{background:#1b3654;border-radius:14px;padding:14px;margin:12px 0;font-size:15px;line-height:1.45}
a.btn,button{display:block;width:100%;border:0;border-radius:12px;padding:15px;font-size:16px;font-weight:700;margin:10px 0;text-align:center;text-decoration:none;cursor:pointer}
.go{background:#F2B8C6;color:#13273F}.ghost{background:transparent;color:#cfe3ff;border:1px solid #39597c}
code{display:block;word-break:break-all;background:#0d1d30;border-radius:10px;padding:12px;font-size:14px;margin-top:8px;user-select:all}
small{opacity:.65;display:block;margin-top:16px;font-size:12px}
</style></head><body><main>
<span class="badge">ResQ</span>
<h1 id="title">Checking your invite…</h1>
<p id="lead"></p>
<div id="act" style="display:none">
  <a class="btn go" id="open" href="#">Open in ResQ</a>
  <div class="box">Accepting confirms that this phone number is yours and lets you receive their SOS alerts in the ResQ app. Without accepting, you still get their SOS text messages.</div>
  <div class="box"><b>Don’t have ResQ yet?</b> Ask the person who invited you for the Android app, install it, create an account, then come back to this text and tap the link again.<br><br>
  If the button does nothing, open ResQ &gt; Profile &gt; <b>I have an invite code</b> and paste this code:<code id="code"></code>
  <button class="ghost" id="copy">Copy code</button></div>
</div>
<small>This invite works once and expires 72 hours after it was sent. If you did not expect it, ignore this message.</small>
</main><script>
(function(){
  var $=function(i){return document.getElementById(i)};
  var token=location.pathname.split('/').pop()||'';
  if(!/^[A-Za-z0-9_-]{43}$/.test(token)){ $('title').textContent='This invite link is not valid'; return; }
  fetch('/api/v1/invites/'+encodeURIComponent(token),{cache:'no-store'}).then(function(r){ return r.ok?r.json():null }).then(function(j){
    if(!j||!j.data){ $('title').textContent='This invite is not valid any more'; $('lead').textContent='It was already used or has expired. Ask the person to send a new invite from ResQ.'; return; }
    var name=String(j.data.inviterFirstName||'Someone');
    $('title').textContent=name+' wants you in their safety circle';
    $('lead').textContent='If '+name+' ever sends an SOS from ResQ, you will be alerted with their live location.';
    $('open').setAttribute('href','resq://invite/'+token);
    $('code').textContent=token; $('act').style.display='block';
    $('copy').onclick=function(){ if(navigator.clipboard){ navigator.clipboard.writeText(token).then(function(){ $('copy').textContent='Copied' }) } };
  }).catch(function(){ $('title').textContent='Could not check the invite'; $('lead').textContent='Check your internet connection and open the link again.'; });
})();
</script></body></html>`;
