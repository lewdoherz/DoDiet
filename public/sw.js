// Network only. Never cache authenticated pages, API responses or diary writes.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.mode !== 'navigate' || req.method !== 'GET' || new URL(req.url).pathname !== '/') return;
  event.respondWith(fetch(req).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>DoDiet</title><main><h1>DoDiet is offline</h1><p>Reconnect to open your private diary.</p><a href="/">Try again</a></main></html>',
    { status:503, headers:{'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"} }
  )));
});
