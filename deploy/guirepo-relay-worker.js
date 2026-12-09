const UPSTREAM = "https://guirepo-tv-addon.guirepo.workers.dev";

function countStreams(payload) {
  if (Array.isArray(payload)) return payload.length;
  const candidates = [
    payload?.streams,
    payload?.data?.streams,
    payload?.result?.streams,
    payload?.result?.data?.streams
  ];
  const streams = candidates.find(Array.isArray);
  return streams ? streams.length : null;
}

function providerLabels(payload) {
  const streams = Array.isArray(payload) ? payload : [
    payload?.streams,
    payload?.data?.streams,
    payload?.result?.streams,
    payload?.result?.data?.streams
  ].find(Array.isArray);
  if (!Array.isArray(streams)) return [];
  const labels = [];
  for (const stream of streams) {
    for (const value of [
      stream?.providerName, stream?.provider, stream?.sourceName,
      stream?.providerLabel, stream?.sourceLabel, stream?.name,
      stream?.title, stream?.description
    ]) {
      if (typeof value === "string" && value.trim()) labels.push(value.trim());
    }
  }
  return [...new Set(labels)].slice(0, 40);
}

function diagnosticHeaders(upstreamStatus, streamCount) {
  const headers = new Headers();
  headers.set("Cache-Control", "no-store");
  headers.set("X-GuiRepo-Relay-Diagnostic", "v1");
  headers.set("X-GuiRepo-Upstream-Status", String(upstreamStatus));
  headers.set("X-GuiRepo-Upstream-Streams", streamCount === null ? "unknown" : String(streamCount));
  // The relay forwards the upstream body unchanged, so this is the exact
  // stream count in the body returned to the caller.
  headers.set("X-GuiRepo-Returned-Streams", streamCount === null ? "unknown" : String(streamCount));
  return headers;
}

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

    let response;
    try {
      response = await fetch(new Request(target, {
        method: "GET",
        headers,
        redirect: "follow"
      }));
    } catch (error) {
      console.log("[guirepo-relay] upstream_fetch_error", JSON.stringify({
        path: incoming.pathname,
        status: 0,
        error: String(error?.message ?? error).slice(0, 240)
      }));
      const responseHeaders = diagnosticHeaders(0, null);
      return new Response("GuiRepo upstream request failed", {
        status: 502,
        headers: responseHeaders
      });
    }

    let upstreamStreamCount = null;
    let upstreamProviders = [];
    if (/^\/stream\//.test(incoming.pathname)) {
      try {
        const payload = await response.clone().json();
        upstreamStreamCount = countStreams(payload);
        upstreamProviders = providerLabels(payload);
      } catch {
        // Keep the upstream response body untouched even when it is not JSON.
      }
    }

    console.log("[guirepo-relay] upstream_response", JSON.stringify({
      path: incoming.pathname,
      status: response.status,
      contentType: response.headers.get("content-type"),
      upstreamStreams: upstreamStreamCount,
      returnedStreams: upstreamStreamCount,
      providers: upstreamProviders
    }));

    const responseHeaders = new Headers(response.headers);
    for (const [key, value] of diagnosticHeaders(response.status, upstreamStreamCount)) {
      responseHeaders.set(key, value);
    }

    // Forward the original upstream body byte-for-byte; diagnostics inspect a clone.
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders
    });
  }
};
