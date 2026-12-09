const UPSTREAM = "https://guirepo-tv-addon.guirepo.workers.dev";

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    if (request.method !== "GET" || !/^\/(manifest\.json|catalog\/|stream\/)/.test(incoming.pathname)) {
      return new Response("Not found", { status: 404 });
    }
    const target = new URL(incoming.pathname + incoming.search, UPSTREAM);
    const headers = new Headers(request.headers);
    headers.set("User-Agent", "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36");
    headers.set("Accept", "application/json");
    headers.set("Accept-Language", "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7");
    headers.set("Origin", "https://web.stremio.com");
    headers.set("Referer", "https://web.stremio.com/");
    headers.delete("Host");
    const response = await fetch(new Request(target, { method: "GET", headers, redirect: "follow" }));
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, headers: responseHeaders });
  }
};
