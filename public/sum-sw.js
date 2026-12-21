// Never persist a response, replay a write or replace an API/server error.
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !/^\/app(?:\/|$)/.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Summon · Offline</title>
<style>
body{margin:0;min-height:100dvh;display:grid;place-items:center;font:16px/1.6 system-ui;color:#312951;background:#fff8f2}
main{padding:28px;max-width:26rem}strong{color:#6252bd}h1{line-height:1.2}p{color:#574e75}
a{display:block;padding:14px;background:#5946bd;color:white;font-weight:700;text-align:center;border-radius:16px;text-decoration:none}
</style><main><strong>✦ SUMMON</strong><h1>You're offline<br><span lang="zh">网络暂时断开</span></h1>
<p>Reconnect and retry to reopen this page.</p><p lang="zh">恢复连接后重试，回到刚才的页面。</p>
<a href="">Retry · 重试</a></main></html>`, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'" },
  })));
});
