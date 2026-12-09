import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRemoteStreamsMapForEvents,
  fetchAddonRemoteChannels,
  isPendingChannelName,
  resolveRemoteChannelStreams,
  resolveEventStreams
} from "../scripts/tv-addon-resolver.js";
import { buildAddonStreamsPayload } from "../scripts/build-addon-catalogs.js";
import { mergeRetainedStreams } from "../scripts/retained-channel-endpoints.js";

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

test("GuiRepo TV extracts the actual provider for every source shape and keeps all streams", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const rawStreams = [
    {
      name: "GuiRepo TV",
      providerName: "BRFlix TV",
      title: "Band SP UHD\nAo Vivo • HLS",
      url: "https://brflix.online/api/stream-proxy?url=https%3A%2F%2Fcdn.example%2Fbrflix.m3u8"
    },
    {
      name: "GuiRepo TV",
      provider: "RedeCanais TV + TV a Cabo",
      title: "Band SP FHD\nAo Vivo • HLS",
      url: "https://guirepo-tv-addon.guirepo.workers.dev/live.m3u8?label=RedeCanais+TV+%2B+TV+a+Cabo+-+Band+SP"
    },
    {
      name: "TV a Cabo",
      title: "Band SP HD\nAo Vivo • HLS",
      url: "https://cdn.example/tvacabo.m3u8"
    },
    {
      name: "GuiRepo TV",
      sourceName: "Rei dos Embeds",
      title: "Band SP SD\nAo Vivo • HLS",
      url: "https://guirepo-tv-addon.guirepo.workers.dev/live.m3u8?id=grtv%3Ach%3Aband&p=reid&label=Rei+dos+Embeds+-+Band+SP"
    },
    {
      name: "GuiRepo TV",
      providerLabel: "BRFlix TV",
      title: "Band SP - Sinal 1",
      url: "https://cdn.example/band-signal-1.m3u8",
      externalUrl: "https://player.example/open/band"
    },
    {
      name: "BRFlix TV",
      title: "Band SP - Sinal 2",
      url: "https://cdn.example/band-signal-2.m3u8",
      externalUrl: "https://player.example/open/band"
    },
    {
      name: "TV a Cabo",
      title: "Band SP - OP2",
      externalUrl: "https://cdn.example/channel/band-op2"
    }
  ];
  const providers = ["BRFlix TV", "RedeCanais TV + TV a Cabo", "TV a Cabo", "Rei dos Embeds", "BRFlix TV", "BRFlix TV", "TV a Cabo"];
  globalThis.fetch = async (url) => {
    const value = String(url);
    requests.push(value);
    if (value.endsWith("/manifest.json")) {
      return jsonResponse({ catalogs: [{ type: "channel", id: "grtv-canais" }] });
    }
    if (value.includes("/catalog/channel/grtv-canais.json")) {
      return jsonResponse({ metas: [{ id: "grtv:ch:band-sp", type: "channel", name: "Band SP" }] });
    }
    if (value.includes("/stream/channel/grtv%3Ach%3Aband-sp.json")) {
      return jsonResponse({ streams: rawStreams });
    }
    throw new Error("Unexpected request: " + value);
  };

  try {
    const addon = {
      id: "guirepotv",
      name: "GuiRepo TV",
      manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true,
      channelMap: new Map([["band", ["Band SP"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    const streams = await resolveRemoteChannelStreams(addon, "Band SP", entries, { alwaysRefresh: true });
    assert.equal(streams.length, 7);
    assert.deepEqual(streams.map((stream) => stream.providerName), providers);

    const resolved = resolveEventStreams(
      { id: "match-1", title: "Time A x Time B", channels: ["BAND"] },
      {
        mappings: [addon],
        remoteStreamsByAddon: new Map([["guirepotv::band", streams]])
      }
    );
    assert.equal(resolved.streams.length, 7);
    assert.deepEqual(
      resolved.streams.map((stream) => stream.title),
      providers.map((provider, index) =>
        ["Band SP", ["UHD", "FHD", "HD", "SD", "", "", ""][index], "GuiRepo TV", "(" + provider + ")"]
          .filter(Boolean).join(" - ")
      )
    );

    // Assert the exact serialized shape consumed by Nuvio, after the resolver
    // and build-addon-catalogs formatter/serializer have both run.
    const payload = buildAddonStreamsPayload(
      { id: "match-1", title: "Time A x Time B", channels: ["BAND"] },
      [addon],
      new Map([["guirepotv::band", streams]])
    );
    assert.equal(payload.hasStreams, true);
    assert.equal(payload.streams.length, 7);
    for (const stream of payload.streams) {
      assert.doesNotMatch(stream.title, /\(\s*Direto\s*\)/i);
      assert.match(stream.title, /\([^()]+\)$/);
    }
    assert.deepEqual(payload.streams.map((stream) => stream.title), resolved.streams.map((stream) => stream.title));
    assert.ok(requests.some((url) => url.includes("/stream/channel/grtv%3Ach%3Aband-sp.json")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("GuiRepo TNT catalog labels resolve like Space and preserve every distinct signal", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const rawStreams = [
    { name: "BRFlix TV", title: "TNT UHD - Sinal 1", url: "https://cdn.example/tnt-1.m3u8", externalUrl: "https://player.example/tnt" },
    { name: "BRFlix TV", title: "TNT UHD - Sinal 2", url: "https://cdn.example/tnt-2.m3u8", externalUrl: "https://player.example/tnt" },
    { name: "Rei dos Embeds", title: "TNT HD - OP2", url: "https://cdn.example/tnt-op2.m3u8" }
  ];
  globalThis.fetch = async (url) => {
    const value = String(url);
    requests.push(value);
    if (value.endsWith("/manifest.json")) return jsonResponse({ catalogs: [{ type: "channel", id: "grtv-canais" }] });
    if (value.includes("/catalog/channel/grtv-canais.json")) {
      return jsonResponse({ metas: [
        { id: "grtv:ch:tnt", type: "channel", name: "TNT - UHD - GuiRepo TV - (Direto)" },
        { id: "grtv:ch:space", type: "channel", name: "Space" }
      ] });
    }
    if (value.includes("/stream/channel/grtv%3Ach%3Atnt.json")) return jsonResponse({ streams: rawStreams });
    if (value.includes("/stream/channel/grtv%3Ach%3Aspace.json")) return jsonResponse({ streams: [
      { name: "TV a Cabo", title: "Space FHD", url: "https://cdn.example/space.m3u8" }
    ] });
    throw new Error("Unexpected request: " + value);
  };
  try {
    const addon = {
      id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true, channelMap: new Map([["tnt", ["TNT"]], ["space", ["Space"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    const tnt = await resolveRemoteChannelStreams(addon, "TNT", entries, { alwaysRefresh: true });
    const space = await resolveRemoteChannelStreams(addon, "Space", entries, { alwaysRefresh: true });
    assert.equal(tnt.length, 3);
    assert.equal(space.length, 1);
    assert.deepEqual(tnt.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "Rei dos Embeds"]);
    const payload = buildAddonStreamsPayload(
      { id: "tnt-match", title: "Time A x Time B", channels: ["TNT"] },
      [addon],
      new Map([["guirepotv::tnt", tnt]])
    );
    assert.equal(payload.streams.length, 3);
    assert.ok(payload.streams.every((stream) => stream.name === "GuiRepo TV"));
    assert.ok(payload.streams.every((stream) => /\([^()]+\)$/.test(stream.title)));
    assert.ok(payload.streams.every((stream) => !/\(Direto\)$/i.test(stream.title)));
    assert.ok(payload.streams.every((stream) => stream.title.startsWith("TNT - ")));
    assert.equal(new Set(payload.streams.map((stream) => stream.url)).size, 3);
    assert.ok(requests.some((url) => url.includes("/stream/channel/grtv%3Ach%3Atnt.json")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GuiRepo catalog pagination continues beyond 50 pages until all metas are collected", async () => {
  const originalFetch = globalThis.fetch;
  const requestedSkips = [];
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.endsWith("/manifest.json")) return jsonResponse({ catalogs: [{ type: "channel", id: "grtv-canais" }] });
    if (value.includes("/catalog/channel/grtv-canais.json")) {
      const parsed = new URL(value);
      const skip = Number(parsed.searchParams.get("skip") ?? 0);
      requestedSkips.push(skip);
      return jsonResponse({
        metas: skip < 51
          ? [{ id: `grtv:ch:channel-${skip}`, type: "channel", name: `Canal ${skip}` }]
          : []
      });
    }
    throw new Error("Unexpected request: " + value);
  };
  try {
    const addon = {
      id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true, channelMap: new Map()
    };
    const entries = await fetchAddonRemoteChannels(addon);
    assert.equal(entries.length, 51);
    assert.ok(requestedSkips.includes(50));
    assert.ok(requestedSkips.includes(51));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GuiRepo manifest, catalog and stream requests use Stremio Web headers and optional relay", async () => {
  const originalFetch = globalThis.fetch;
  const originalRelay = process.env.GUIREPO_RELAY_URL;
  const calls = [];
  process.env.GUIREPO_RELAY_URL = "https://my-guirepo-relay.example";
  globalThis.fetch = async (url, options) => {
    const value = String(url);
    calls.push({ url: value, headers: options.headers });
    if (value.endsWith("/manifest.json")) {
      return jsonResponse({ catalogs: [{ type: "channel", id: "channels" }] });
    }
    if (value.endsWith("/catalog/channel/channels.json")) {
      return jsonResponse({ metas: [{ id: "grtv:ch:tnt", type: "channel", name: "TNT" }] });
    }
    if (value.endsWith("/stream/channel/grtv%3Ach%3Atnt.json")) {
      return jsonResponse({ streams: [{ name: "TV a Cabo", title: "TNT FHD OP2", url: "https://cdn.example/tnt.m3u8" }] });
    }
    throw new Error("Unexpected request: " + value);
  };
  try {
    const addon = {
      id: "guirepotv", name: "GuiRepo TV",
      manifestUrl: "https://guirepo-tv-addon.guirepo.workers.dev/manifest.json",
      enabled: true, channelMap: new Map([["tnt", ["TNT"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    const streams = await resolveRemoteChannelStreams(addon, "TNT", entries, { alwaysRefresh: true });
    assert.equal(streams.length, 1);
    assert.deepEqual(calls.map((call) => call.url), [
      "https://my-guirepo-relay.example/manifest.json",
      "https://my-guirepo-relay.example/catalog/channel/channels.json",
      "https://my-guirepo-relay.example/catalog/channel/channels.json?skip=1",
      "https://my-guirepo-relay.example/stream/channel/grtv%3Ach%3Atnt.json"
    ]);
    for (const call of calls) {
      assert.match(call.headers["user-agent"], /Android 14/);
      assert.equal(call.headers.accept, "application/json");
      assert.equal(call.headers["accept-language"], "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7");
      assert.equal(call.headers.origin, "https://web.stremio.com");
      assert.equal(call.headers.referer, "https://web.stremio.com/");
      assert.doesNotMatch(call.headers["user-agent"], /NuvioGuide/);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalRelay === undefined) delete process.env.GUIREPO_RELAY_URL;
    else process.env.GUIREPO_RELAY_URL = originalRelay;
  }
});

test("GuiRepo stream endpoint retries transient timeouts with a longer budget and keeps the returned source list", async () => {
  const originalFetch = globalThis.fetch;
  let streamAttempts = 0;
  const requestedSignals = [
    { name: "HLS (Proxy)", title: "TNT FHD · TV a Cabo · TNT (OP2)", url: "https://proxy.example/hls?tnt=2", behaviorHints: { notWebReady: true, proxyHeaders: { request: { Referer: "https://provider.example/" } } } },
    { name: "HLS (Proxy)", title: "RedeCanais TV + TV a Cabo · TNT", url: "https://proxy.example/hls?tnt=rede", behaviorHints: { notWebReady: true } }
  ];
  globalThis.fetch = async (url, options) => {
    const value = String(url);
    if (value.endsWith("/manifest.json")) return jsonResponse({ catalogs: [{ type: "channel", id: "channels" }] });
    if (value.includes("/catalog/channel/channels.json")) return jsonResponse({ metas: [{ id: "grtv:ch:tnt", type: "channel", name: "TNT" }] });
    if (value.includes("/stream/channel/grtv%3Ach%3Atnt.json")) {
      streamAttempts += 1;
      assert.ok(options.signal instanceof AbortSignal);
      // Simulate the first upstream request timing out at the network layer.
      if (streamAttempts === 1) throw new Error("simulated upstream timeout");
      return jsonResponse({ streams: requestedSignals });
    }
    throw new Error("Unexpected request: " + value);
  };
  try {
    const addon = {
      id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true, channelMap: new Map([["tnt", ["TNT"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    const streams = await resolveRemoteChannelStreams(addon, "TNT", entries, { alwaysRefresh: true, timeoutMs: 1 });
    assert.equal(streamAttempts, 2, "GuiRepo stream endpoint must retry a transient network failure");
    assert.equal(streams.length, 2);
    assert.deepEqual(streams.map((stream) => stream.providerName), ["TV a Cabo", "RedeCanais TV + TV a Cabo"]);
    assert.ok(streams.every((stream) => stream.behaviorHints?.notWebReady));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GuiRepo HLS Proxy sources, proxy hints and same-URL signals survive the final payload for every mapped channel", async () => {
  const originalFetch = globalThis.fetch;
  const catalog = [
    { id: "grtv:ch:space", type: "channel", name: "SPACE" },
    { id: "grtv:ch:tnt", type: "channel", name: "TNT" }
  ];
  const sourceSets = {
    space: [
      {
        name: "HLS (Proxy)",
        title: "SPACE FHD · TV a Cabo · SPACE (OP1)",
        url: "https://proxy.guirepo.example/hls?channel=space",
        behaviorHints: { proxyHeaders: { request: { Referer: "https://guirepo.example/" } }, notWebReady: true }
      },
      {
        name: "HLS (Proxy)",
        title: "SPACE FHD · TV a Cabo · SPACE (OP2)",
        url: "https://proxy.guirepo.example/hls?channel=space",
        externalUrl: "https://player.guirepo.example/space/op2",
        behaviorHints: { proxyHeaders: { request: { Referer: "https://guirepo.example/op2" } }, notWebReady: true }
      },
      {
        name: "HLS (Proxy)",
        title: "RedeCanais TV + TV a Cabo · SPACE",
        url: "https://proxy.guirepo.example/hls?channel=space&provider=rede",
        sources: ["hls", "proxy"],
        infoHash: "space-redecanais-hash",
        fileIdx: 0
      }
    ],
    tnt: [
      {
        name: "HLS (Proxy)",
        title: "TNT FHD · TV a Cabo · TNT (OP2)",
        url: "https://proxy.guirepo.example/hls?channel=tnt",
        behaviorHints: { proxyHeaders: { request: { Referer: "https://guirepo.example/tnt" } } }
      },
      {
        name: "HLS (Proxy)",
        title: "RedeCanais TV + TV a Cabo · TNT",
        url: "https://proxy.guirepo.example/hls?channel=tnt&provider=rede",
        sources: ["hls", "proxy"],
        infoHash: "tnt-redecanais-hash",
        fileIdx: 0
      }
    ]
  };
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.endsWith("/manifest.json")) return jsonResponse({ catalogs: [{ type: "channel", id: "grtv-canais" }] });
    if (value.includes("/catalog/channel/grtv-canais.json")) return jsonResponse({ metas: catalog });
    if (value.includes("/stream/channel/grtv%3Ach%3Aspace.json")) return jsonResponse({ streams: sourceSets.space });
    if (value.includes("/stream/channel/grtv%3Ach%3Atnt.json")) return jsonResponse({ streams: sourceSets.tnt });
    throw new Error("Unexpected request: " + value);
  };
  try {
    const addon = {
      id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true, channelMap: new Map([["space", ["SPACE"]], ["tnt", ["TNT"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    for (const channel of ["SPACE", "TNT"]) {
      const key = channel.toLowerCase();
      const resolved = await resolveRemoteChannelStreams(addon, channel, entries, { alwaysRefresh: true });
      assert.equal(resolved.length, sourceSets[key].length, channel + " must keep every GuiRepo HLS proxy signal");
      const payload = buildAddonStreamsPayload(
        { id: channel.toLowerCase() + "-event", title: "Time A x Time B", channels: [channel] },
        [addon],
        new Map([["guirepotv::" + key, resolved]])
      );
      assert.equal(payload.streams.length, sourceSets[key].length);
      assert.ok(payload.streams.every((stream) => stream.name === "GuiRepo TV"));
      assert.ok(payload.streams.every((stream) => /\([^()]+\)$/.test(stream.title)));
      assert.ok(payload.streams.every((stream) => !/\(Direto\)$/i.test(stream.title)));
      assert.ok(payload.streams.some((stream) => stream.title.endsWith("(TV a Cabo)")));
      assert.ok(payload.streams.some((stream) => stream.title.endsWith("(RedeCanais TV + TV a Cabo)")));
      assert.ok(payload.streams.some((stream) => stream.behaviorHints?.proxyHeaders));
      assert.ok(payload.streams.some((stream) => Array.isArray(stream.sources)));
      assert.ok(payload.streams.some((stream) => stream.infoHash));
      assert.equal(new Set(payload.streams.map((stream) => stream.guiRepoSourceLabel)).size, sourceSets[key].length);
      assert.ok(payload.streams.every((stream) => stream.guiRepoSourceLabel));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pending Disney+ variants cannot be auto-discovered or returned by any addon", async () => {
  const originalFetch = globalThis.fetch;
  const addon = {
    id: "bswebtv",
    name: "BswebTV",
    manifestUrl: "https://provider.example/manifest.json",
    enabled: true,
    channelMap: new Map()
  };
  const mappings = [addon];
  mappings.pendingChannelKeys = ["disney plus", "disney", "disney 02"];
  assert.equal(isPendingChannelName("DISNEY+", mappings), true);
  assert.equal(isPendingChannelName("Disney 02", mappings), true);

  globalThis.fetch = async (url) => {
    assert.ok(String(url).endsWith("/manifest.json"));
    return jsonResponse({ catalogs: [] });
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents(
      [{ id: "match-disney", channels: ["DISNEY+"] }],
      { mappings }
    );
    assert.equal(remote.size, 0);

    const resolved = resolveEventStreams(
      { id: "match-disney", title: "Time A x Time B", channels: ["DISNEY+"] },
      {
        mappings,
        remoteStreamsByAddon: new Map([["bswebtv::disney plus", [{
          name: "BswebTV",
          title: "Disney+ - BswebTV - (Direto)",
          url: "https://cdn.example/disney.m3u8"
        }]]])
      }
    );
    assert.equal(resolved.streams.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("successful GuiRepo refresh replaces obsolete provider labels without retaining Direto entries", () => {
  const previous = [
    {
      name: "GuiRepo TV",
      title: "TNT - UHD - GuiRepo TV - (Direto)",
      url: "https://old.example/old.m3u8",
      behaviorHints: { bingeGroup: "guirepotv:TNT - UHD - GuiRepo TV - (Direto)" }
    }
  ];
  const refreshed = [
    {
      name: "GuiRepo TV",
      title: "TNT - UHD - GuiRepo TV - (BRFlix TV)",
      url: "https://new.example/brflix.m3u8",
      behaviorHints: { bingeGroup: "guirepotv:TNT" }
    },
    {
      name: "GuiRepo TV",
      title: "TNT - HD - GuiRepo TV - (Rei dos Embeds)",
      url: "https://new.example/reid.m3u8",
      behaviorHints: { bingeGroup: "guirepotv:TNT" }
    }
  ];
  const merged = mergeRetainedStreams(previous, refreshed);
  assert.deepEqual(merged.map((stream) => stream.title), refreshed.map((stream) => stream.title));
});

test("provider suffix change remains isolated to GuiRepo TV", () => {
  const ntc = {
    id: "ntctv",
    name: "NTC TV",
    enabled: true,
    channelMap: new Map([["espn", ["ESPN FHD"]]])
  };
  const resolved = resolveEventStreams(
    { id: "match-2", title: "Time A x Time B", channels: ["ESPN"] },
    {
      mappings: [ntc],
      remoteStreamsByAddon: new Map([["ntctv::espn", [{
        url: "https://cdn.example/espn.m3u8",
        name: "BRFlix TV",
        title: "ESPN FHD"
      }]]])
    }
  );
  assert.equal(resolved.streams[0].title, "ESPN - FHD - NTC TV");
});


test("GuiRepo accepts nested stream arrays and provider-specific playback URL/title aliases", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.endsWith("/manifest.json")) return jsonResponse({ catalogs: [{ type: "channel", id: "channels" }] });
    if (value.includes("/catalog/channel/channels.json")) {
      return jsonResponse({ metas: [{ id: "grtv:ch:tnt", type: "channel", name: "TNT" }] });
    }
    if (value.includes("/stream/channel/grtv%3Ach%3Atnt.json")) {
      return jsonResponse({ data: { streams: [
        {
          streamUrl: "https://proxy.example/tnt-op2.m3u8",
          provider_title: "TV a Cabo",
          title: "TNT FHD · OP2",
          behaviorHints: { proxyHeaders: { request: { Referer: "https://provider.example/" } } }
        },
        {
          playbackUrl: "https://proxy.example/tnt-rede.m3u8",
          sourceLabel: "RedeCanais TV + TV a Cabo",
          title: "TNT HD",
          behaviorHints: { notWebReady: true }
        }
      ] } });
    }
    throw new Error("Unexpected request: " + value);
  };
  try {
    const addon = {
      id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.example/manifest.json",
      enabled: true, channelMap: new Map([["tnt", ["TNT"]]])
    };
    const entries = await fetchAddonRemoteChannels(addon);
    const streams = await resolveRemoteChannelStreams(addon, "TNT", entries, { alwaysRefresh: true });
    assert.equal(streams.length, 2);
    assert.deepEqual(streams.map((stream) => stream.url), [
      "https://proxy.example/tnt-op2.m3u8",
      "https://proxy.example/tnt-rede.m3u8"
    ]);
    assert.deepEqual(streams.map((stream) => stream.providerName), [
      "TV a Cabo",
      "RedeCanais TV + TV a Cabo"
    ]);
    assert.ok(streams.every((stream) => stream.behaviorHints));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
