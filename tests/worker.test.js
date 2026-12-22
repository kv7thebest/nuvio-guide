import test from "node:test";
import assert from "node:assert/strict";
import { normalizeChannelName, getChannelNamesFromMeta, getChannelEntriesFromMeta } from "../worker/utils/normalize-channel.js";
import { inspectStreams, validateAndDedupeStreams } from "../worker/utils/validate-stream.js";
import { fetchProviderStreams, buildProviderStreamUrl } from "../worker/providers/provider-adapter.js";
import { handleStreamRequest } from "../worker/router.js";


test("partida com quatro canais preserva cada canal e os quatro provedores sem exceder 46 subrequests", async () => {
  const channelNames = ["ESPN", "TV GAZETA", "DISNEY+", "SPORTV"];
  const providerIds = ["fenix-tv", "froststream", "ntc-tv", "bsweb-tv"];
  const links = channelNames.map((name) => ({
    category: "addon-channel",
    name: name + " (Fenix TV)",
    ids: ["tv:fenix:" + name.toLowerCase().replace(/[^a-z0-9]+/g, "")],
    providerMappings: Object.fromEntries(providerIds.slice(1).map((providerId) => [
      providerId,
      [{ id: "channel:" + providerId + ":" + name.toLowerCase().replace(/[^a-z0-9]+/g, ""), streamType: "tv" }]
    ]))
  }));
  const meta = { id: "nuvio-guide-four-channel-regression", links };
  const displayNames = { "fenix-tv": "Fenix TV", froststream: "FrostStream", "ntc-tv": "NTC TV", "bsweb-tv": "Bsweb TV" };
  const config = { providers: providerIds.map((id) => ({
    id, name: displayNames[id], enabled: true, baseUrlEnv: id.toUpperCase().replace(/-/g, "_") + "_BASE",
    streamType: "tv", timeoutMs: 1000, cacheTtlSeconds: 15
  })) };
  const env = Object.fromEntries(config.providers.map((provider) => [provider.baseUrlEnv, "https://" + provider.id + ".example"]));
  const requested = [];
  const response = await handleStreamRequest(
    new Request("https://worker.example/stream/channel/nuvio-guide-four-channel-regression.json"),
    { ...env, ASSETS: { fetch: async () => Response.json({ meta }) } },
    {
      config, cache: null,
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        requested.push(parsed.pathname);
        return Response.json({ streams: [{ url: "https://cdn.example/shared.m3u8", name: "HD", title: "HD" }] });
      }
    }
  );
  const payload = await response.json();
  assert.equal(payload.streams.length, 16);
  assert.equal(requested.length, 16);
  const expectedIds = ["espn", "tvgazeta", "disney", "sportv"];
  for (const providerId of providerIds) {
    for (const suffix of expectedIds) {
      assert.ok(requested.some((pathname) => pathname.includes(providerId === "fenix-tv"
        ? "tv:fenix:" + suffix
        : "channel:" + providerId + ":" + suffix)), providerId + ":" + suffix);
    }
  }
  assert.ok(payload.streams.every((stream) => !Object.hasOwn(stream, "_nuvioGuideIdentity")));
  for (const providerId of providerIds) {
    assert.equal(requested.filter((pathname) => pathname.startsWith("/stream/tv/") && pathname.includes(providerId === "fenix-tv" ? "tv:fenix:" : "channel:" + providerId + ":")).length, 4, providerId);
  }
  const snapshot = JSON.parse(response.headers.get("x-nuvio-guide-observability"));
  assert.ok(snapshot.subrequests.used <= 46);
});

test("Fenix consulta os 13 IDs Disney e contabiliza streams brutos versus aceitos", async () => {
  const provider = {
    id: "fenix-tv", name: "Fenix TV", enabled: true, baseUrlEnv: "FENIX_ADDON_BASE_URL",
    timeoutMs: 1000, channelMap: {}
  };
  const ids = Array.from({ length: 13 }, (_, index) =>
    "tv:fenix:disneyplus" + String(index + 1).padStart(2, "0"));
  const metrics = { matchedChannelIds: [], error: null };
  const requested = [];
  const streams = await fetchProviderStreams(provider, [{
    name: "Disney+", providerName: "Fenix TV", ids
  }], { FENIX_ADDON_BASE_URL: "https://fenix.example" }, {
    metrics,
    fetchImpl: async (url) => {
      requested.push(new URL(url).pathname);
      return Response.json({ streams: [{ url: "https://cdn.example/" + requested.length + ".m3u8" }] });
    }
  });
  assert.equal(requested.length, 13);
  assert.equal(streams.length, 13);
  assert.equal(metrics.streamResponseDiagnostics.rawStreamCount, 13);
  assert.equal(metrics.streamResponseDiagnostics.acceptedStreamCount, 13);
  assert.deepEqual(requested, ids.map((id) => "/stream/tv/" + id + ".json"));
});

test("validação expõe contagem bruta e motivo de rejeição", () => {
  const inspected = inspectStreams([{ url: "javascript:alert(1)" }], "Fenix TV");
  assert.equal(inspected.rawStreamCount, 1);
  assert.equal(inspected.acceptedStreamCount, 0);
  assert.equal(inspected.rejected.unsupportedProtocol, 1);
});

test("cache agregado não guarda resultado quando qualquer provider escalado falha", async () => {
  const stored = [];
  const cache = {
    match: async () => null,
    put: async (_key, response) => { stored.push(await response.clone().json()); }
  };
  const meta = { id: "nuvio-guide-cache-incomplete-all-providers", links: [{ category: "channel", name: "ESPN" }] };
  const config = { providers: [
    { id: "fenix-tv", enabled: true, baseUrlEnv: "FENIX_BASE", cacheTtlSeconds: 30 },
    { id: "froststream", enabled: true, baseUrlEnv: "FROST_BASE", cacheTtlSeconds: 30 }
  ] };
  await handleStreamRequest(
    new Request("https://worker.example/stream/channel/nuvio-guide-cache-incomplete-all-providers.json"),
    { ASSETS: { fetch: async () => Response.json({ meta }) } },
    {
      config, cache,
      providerFetcher: async (provider, _entries, _env, { metrics }) => {
        if (provider.id === "froststream") {
          metrics.error = "catalog_http_403";
          return [];
        }
        return [{ url: "https://cdn.example/espn.m3u8" }];
      }
    }
  );
  assert.equal(stored.length, 0);
});

test("normaliza acentos, caixa e espaços preservando + e !", () => {
  assert.equal(normalizeChannelName("  cazétv  "), "CAZETV");
  assert.equal(normalizeChannelName("RedeTV!"), "REDETV!");
  assert.equal(normalizeChannelName("SPORTV+"), "SPORTV+");
});

test("identidade de stream é vinculada ao pedido, mesmo com URLs iguais no mesmo provider", async () => {
  const provider = {
    id: "fenix-tv", name: "Fenix TV", enabled: true, baseUrlEnv: "FENIX_BASE",
    channelMap: { ESPN: ["same-id-a"], DISNEY: ["same-id-b"] }, cacheTtlSeconds: 0
  };
  const result = await fetchProviderStreams(provider, [
    { eventId: "nuvio-guide-identity-test", name: "ESPN" },
    { eventId: "nuvio-guide-identity-test", name: "DISNEY" }
  ], {
    FENIX_BASE: "https://fenix.example"
  }, {
    fetchImpl: async () => Response.json({ streams: [{ url: "https://cdn.example/shared.m3u8", name: "HD", title: "HD" }] })
  });
  assert.equal(result.length, 2);
  assert.deepEqual(new Set(result.map((stream) => stream._nuvioGuideIdentity)), new Set([
    "nuvio-guide-identity-test|fenix-tv|ESPN", "nuvio-guide-identity-test|fenix-tv|DISNEY"
  ]));
});

test("normalização de catálogo distingue SPORTV de SPORTV+ e mantém REDETV!", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTC_BASE",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { SPORTV: ["SPORTV"] }
  };
  const requested = [];
  const result = await fetchProviderStreams(provider, [{ name: "SPORTV" }], {
    NTC_BASE: "https://ntc.example"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) return Response.json({ catalogs: [{ type: "tv", id: "live" }] });
      if (path === "/catalog/tv/live.json") return Response.json({ metas: [
        { id: "tv:sportv-plus", name: "SPORTV+" },
        { id: "tv:redetv", name: "REDETV!" }
      ] });
      if (path.includes("/skip=")) return Response.json({ metas: [] });
      if (path.startsWith("/stream/")) {
        requested.push(path);
        return Response.json({ streams: [{ url: "https://cdn.example/" + encodeURIComponent(path) + ".m3u8" }] });
      }
      throw new Error("Unexpected endpoint " + path);
    }
  });
  assert.deepEqual(requested, []);
  assert.equal(result.length, 0);
});

test("extrai nomes e IDs addon-channel dos metadados da partida", () => {
  const meta = { links: [
    { category: "channel", name: "ESPN" },
    { category: "addon-channel", name: "BandSports (Fenix TV)", ids: ["tv:fenix:bandsports"] },
    { category: "website", name: "site" }
  ] };
  assert.deepEqual(getChannelNamesFromMeta(meta), ["ESPN", "BandSports"]);
  assert.deepEqual(getChannelEntriesFromMeta(meta), [
    { name: "ESPN", providerName: null, ids: [] },
    { name: "BandSports", providerName: "Fenix TV", ids: ["tv:fenix:bandsports"] }
  ]);
});

test("valida streams HTTP(S), remove duplicatas exatas e preserva variantes do mesmo URL", () => {
  const streams = validateAndDedupeStreams([
    { url: "https://cdn.example/live.m3u8", name: "A", title: "HD" },
    { url: "https://cdn.example/live.m3u8", name: "A", title: "HD" },
    { url: "https://cdn.example/live.m3u8", name: "B", title: "FHD" },
    { url: "javascript:alert(1)" },
    { url: "https://user:pass@cdn.example/live.m3u8" },
    { url: "http://cdn.example/other.m3u8", title: "B" }
  ]);
  assert.equal(streams.length, 3);
  assert.deepEqual(streams.map((item) => [item.url, item.name, item.title]), [
    ["https://cdn.example/live.m3u8", "A", "HD"],
    ["https://cdn.example/live.m3u8", "B", "FHD"],
    ["http://cdn.example/other.m3u8", "Provider", "B"]
  ]);
});

test("monta endpoint Fenix preservando prefixo e removendo manifest.json final", () => {
  const url = buildProviderStreamUrl(
    "https://provider.example/base-prefix/manifest.json/",
    "tv:fenix:bandsports"
  );
  assert.equal(
    url.href,
    "https://provider.example/base-prefix/stream/tv/tv:fenix:bandsports.json"
  );
  assert.equal(buildProviderStreamUrl("http://provider.example", "tv:fenix:espn"), null);
});

test("usa IDs exatos dos links addon-channel e aceita base URL com prefixo", async () => {
  const provider = {
    id: "fenix-tv", name: "Fenix TV", enabled: true, baseUrlEnv: "FENIX_ADDON_BASE_URL",
    timeoutMs: 1000, channelMap: {}
  };
  const requested = [];
  const streams = await fetchProviderStreams(provider, [{
    name: "BandSports",
    providerName: "Fenix TV",
    ids: ["tv:fenix:bandsports"]
  }], {
    FENIX_ADDON_BASE_URL: "https://provider.example/base-prefix/"
  }, {
    fetchImpl: async (url) => {
      requested.push(String(url));
      return Response.json({ streams: [{ url: "https://cdn.example/bandsports.m3u8" }] });
    }
  });

  assert.deepEqual(requested, [
    "https://provider.example/base-prefix/stream/tv/tv:fenix:bandsports.json"
  ]);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, "https://cdn.example/bandsports.m3u8");
  assert.equal(streams[0].name, "Fenix TV");
});


test("usa snapshots pré-resolvidos de variantes sem consultar manifest ou catálogo no clique", async () => {
  const provider = {
    id: "froststream", name: "FrostStream", enabled: true,
    baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", streamType: "channel",
    resolveChannelIdsFromCatalog: true, channelMap: { ESPN: ["ESPN FHD"] }
  };
  const requested = [];
  const metrics = {};
  const streams = await fetchProviderStreams(provider, [{
    name: "ESPN",
    providerMappings: {
      froststream: [
        { id: "espn-fhd-id", streamType: "channel" },
        { id: "espn-hd-id", streamType: "channel" },
        { id: "espn-sd-id", streamType: "channel" }
      ]
    }
  }], { FROSTSTREAM_ADDON_BASE_URL: "https://frost.example" }, {
    metrics,
    fetchImpl: async (url) => {
      requested.push(new URL(url).pathname);
      return Response.json({ streams: [{ url: "https://cdn.example/" + encodeURIComponent(new URL(url).pathname) + ".m3u8" }] });
    }
  });

  assert.equal(streams.length, 3);
  assert.equal(metrics.channelSnapshotHits, 1);
  assert.equal(requested.length, 3);
  assert.ok(requested.every((pathname) => pathname.startsWith("/stream/channel/")));
  assert.ok(!requested.some((pathname) => pathname.includes("/manifest.json") || pathname.includes("/catalog/")));
});

test("adaptador retorna vazio quando provedor falha ou excede timeout", async () => {
  const provider = {
    id: "mock", name: "Mock", enabled: true, baseUrlEnv: "MOCK_BASE",
    timeoutMs: 15, channelMap: { ESPN: ["channel-1"] }
  };
  const failing = await fetchProviderStreams(provider, ["ESPN"], { MOCK_BASE: "https://provider.example" }, {
    fetchImpl: async () => { throw new Error("offline"); }
  });
  assert.deepEqual(failing, []);

  const expired = await fetchProviderStreams(provider, ["ESPN"], { MOCK_BASE: "https://provider.example" }, {
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })
  });
  assert.deepEqual(expired, []);
});

test("uma falha de provedor não impede os streams de outro provedor", async () => {
  const meta = { links: [{ category: "channel", name: "ESPN" }] };
  const env = { ASSETS: { fetch: async () => Response.json({ meta }) } };
  const config = { providers: [
    { id: "bad", name: "Bad", enabled: true, baseUrlEnv: "BAD", channelMap: { ESPN: ["x"] } },
    { id: "good", name: "Good", enabled: true, baseUrlEnv: "GOOD", channelMap: { ESPN: ["y"] } }
  ] };
  env.BAD = "https://bad.example";
  env.GOOD = "https://good.example";
  const response = await handleStreamRequest(new Request("https://worker.example/stream/channel/nuvio-guide-match-1.json"), env, {
    config,
    cache: null,
    fetchImpl: async (url) => {
      if (String(url).startsWith("https://bad.example")) throw new Error("offline");
      return Response.json({ streams: [{ url: "https://cdn.example/match.m3u8", name: "Good" }] });
    }
  });
  assert.deepEqual(await response.json(), {
    streams: [{ url: "https://cdn.example/match.m3u8", name: "Good", title: "Good" }]
  });
});

test("Worker resolve IDs dos links da partida e retorna streams Nuvio válidos", async () => {
  const meta = { id: "nuvio-guide-match-2", links: [
    { name: "BandSports (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:bandsports"] }
  ] };
  const env = {
    FENIX_ADDON_BASE_URL: "https://fenix.example/private-prefix",
    ASSETS: { fetch: async () => Response.json({ meta }) }
  };
  const config = { providers: [{
    id: "fenix-tv", name: "Fenix TV", enabled: true,
    baseUrlEnv: "FENIX_ADDON_BASE_URL", timeoutMs: 1000,
    cacheTtlSeconds: 15, channelMap: {}
  }] };
  const calls = [];
  const response = await handleStreamRequest(
    new Request("https://nuvio-guide.kv7thebest.workers.dev/stream/channel/nuvio-guide-match-2.json"),
    env,
    {
      config,
      mappings: { version: 1, mappings: { BANDSPORTS: ["tv:fenix:bandsports"] } },
      cache: null,
      fetchImpl: async (url) => {
        calls.push(String(url));
        return Response.json({ streams: [{ url: "https://cdn.example/live.m3u8", title: "Ao vivo" }] });
      }
    }
  );
  assert.deepEqual(calls, [
    "https://fenix.example/private-prefix/stream/tv/tv:fenix:bandsports.json"
  ]);
  assert.deepEqual(await response.json(), {
    streams: [{
      url: "https://cdn.example/live.m3u8",
      title: "Ao vivo",
      name: "Fenix TV"
    }]
  });
});

test("validador preserva behaviorHints com headers de reprodução e informa filtros", async () => {
  const { inspectStreams } = await import("../worker/utils/validate-stream.js");
  const inspected = inspectStreams([
    {
      url: "https://cdn.example/live.m3u8",
      title: "Live",
      behaviorHints: { proxyHeaders: { request: { Referer: "https://origin.example/" } } }
    },
    { title: "Sem URL" },
    { url: "file:///tmp/live.m3u8" },
    { url: "https://cdn.example/live.m3u8" }
  ], "Fenix TV");
  assert.equal(inspected.streams.length, 2);
  assert.deepEqual(inspected.streams[0].behaviorHints, {
    proxyHeaders: { request: { Referer: "https://origin.example/" } }
  });
  assert.deepEqual(inspected.rejected, {
    invalidObject: 0, missingUrl: 1, invalidUrl: 0,
    unsupportedProtocol: 1, credentials: 0, duplicate: 0
  });
});

test("usa streamType tv e aceita IDs de meta mesmo sem channelMap", async () => {
  const provider = {
    id: "fenix-tv", name: "Fenix TV", enabled: true,
    baseUrlEnv: "FENIX_ADDON_BASE_URL", streamType: "tv"
  };
  let calledUrl = "";
  const result = await fetchProviderStreams(provider, [{
    name: "XSPORTS", providerName: "Fenix TV", ids: ["tv:fenix:xsports"]
  }], { FENIX_ADDON_BASE_URL: "https://provider.example" }, {
    fetchImpl: async (url) => {
      calledUrl = String(url);
      return Response.json({ streams: [{ url: "https://cdn.example/xsports.m3u8" }] });
    }
  });
  assert.equal(calledUrl, "https://provider.example/stream/tv/tv:fenix:xsports.json");
  assert.equal(result.length, 1);
});

test("status HTTP não-success e JSON fora do formato streams resultam em lista vazia", async () => {
  const provider = {
    id: "fenix-tv", name: "Fenix TV", enabled: true,
    baseUrlEnv: "FENIX_ADDON_BASE_URL", streamType: "tv",
    channelMap: { XSPORTS: ["tv:fenix:xsports"] }
  };
  const env = { FENIX_ADDON_BASE_URL: "https://provider.example" };
  const denied = await fetchProviderStreams(provider, ["XSPORTS"], env, {
    fetchImpl: async () => new Response("Forbidden", { status: 403 })
  });
  const unexpectedShape = await fetchProviderStreams(provider, ["XSPORTS"], env, {
    fetchImpl: async () => Response.json({ result: [{ url: "https://cdn.example/live.m3u8" }] })
  });
  assert.deepEqual(denied, []);
  assert.deepEqual(unexpectedShape, []);
});


test("FrostStream resolve somente os canais disponíveis e suas variantes", async () => {
  const config = JSON.parse((await import("node:fs")).readFileSync("config/addon-providers.json", "utf8"));
  const frost = config.providers.find((provider) => provider.id === "froststream");
  assert.ok(frost);
  assert.equal(frost.baseUrlEnv, "FROSTSTREAM_ADDON_BASE_URL");
  assert.equal(frost.enabled, true);
  assert.deepEqual(frost.channelMap.CAZETV.slice(0, 3), ["Caze TV", "Caze TV 2", "Caze TV 3"]);
  assert.deepEqual(frost.channelMap["PARAMOUNT+"].slice(0, 4), ["Paramount+", "Paramount+ 2", "Paramount+ 3", "Paramount+ 4"]);
  assert.deepEqual(frost.channelMap.SPORTYNET.slice(0, 4), ["SportyNet", "SportyNet+ 1", "SportyNet+ 2", "SportyNet+ 3"]);
  for (const available of ["APPLE TV", "ESPN 5", "SPORTV 4", "DISNEY+", "HBO MAX", "PRIME VIDEO"]) {
    assert.ok(Array.isArray(frost.channelMap[available]) && frost.channelMap[available].length > 0, available);
  }
  for (const unavailable of ["DAZN", "SPORTV+", "YOUTUBE"]) {
    assert.equal(Object.hasOwn(frost.channelMap, unavailable), false, unavailable);
  }
});

test("FrostStream descobre IDs reais no catálogo channel e usa rota channel", async () => {
  const provider = { id: "froststream", name: "FrostStream", enabled: true, baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", streamType: "channel", catalogType: "channel", resolveChannelIdsFromCatalog: true, channelMap: { CAZETV: ["Caze TV", "Caze TV 2", "Caze TV 3"] } };
  const calls = [];
  const result = await fetchProviderStreams(provider, [{ name: "CazéTV" }], { FROSTSTREAM_ADDON_BASE_URL: "https://frost.example/user-prefix/manifest.json" }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname; calls.push(path);
      if (path.endsWith("/manifest.json")) return Response.json({ resources: ["catalog", "stream"], types: ["channel", "movie", "series"], catalogs: [{ type: "channel", id: "live-channels" }] });
      if (path.endsWith("/catalog/channel/live-channels.json")) return Response.json({ metas: [{ id: "channel:caze-1", name: "Caze TV" }, { id: "channel:caze-2", name: "Caze TV 2" }, { id: "channel:caze-3", name: "Caze TV 3" }, { id: "channel:unrelated", name: "Outro canal" }] });
      if (path.endsWith("/stream/channel/channel:caze-2.json")) return Response.json({ streams: [{ url: "https://cdn.example/caze2.m3u8", behaviorHints: { proxyHeaders: { request: { Referer: "https://origin.example/" } } } }] });
      return Response.json({ streams: [] });
    }
  });
  assert.ok(calls.includes("/user-prefix/manifest.json"));
  assert.ok(calls.includes("/user-prefix/catalog/channel/live-channels.json"));
  assert.ok(calls.includes("/user-prefix/stream/channel/channel:caze-2.json"));
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].behaviorHints, { proxyHeaders: { request: { Referer: "https://origin.example/" } } });
});

test("FrostStream descobre catálogo tv e usa tv como tipo da rota de stream", async () => {
  const provider = {
    id: "froststream", name: "FrostStream", enabled: true,
    baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", streamType: "channel",
    catalogTypes: ["channel", "tv"], resolveChannelIdsFromCatalog: true,
    channelMap: { BAND: ["Band"] }
  };
  const calls = [];
  const result = await fetchProviderStreams(provider, [{ name: "BAND" }], {
    FROSTSTREAM_ADDON_BASE_URL: "https://frost.example/account/"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path.endsWith("/manifest.json")) {
        return Response.json({
          resources: ["catalog", "stream"],
          types: ["movie", "series", "tv"],
          catalogs: [{ type: "tv", id: "live" }, { type: "movie", id: "popular" }]
        });
      }
      if (path.endsWith("/catalog/tv/live.json")) {
        return Response.json({ metas: [{ id: "tv:band-hd", name: "Band" }] });
      }
      if (path.endsWith("/stream/tv/tv:band-hd.json")) {
        return Response.json({ streams: [{ url: "https://cdn.example/band.m3u8" }] });
      }
      throw new Error("Unexpected endpoint");
    }
  });
  assert.ok(calls.includes("/account/manifest.json"));
  assert.ok(calls.includes("/account/catalog/tv/live.json"));
  assert.ok(calls.includes("/account/stream/tv/tv:band-hd.json"));
  assert.equal(result.length, 1);
  assert.equal(result[0].url, "https://cdn.example/band.m3u8");
});

test("FrostStream retorna vazio diagnosticável quando não existe catálogo channel correspondente", async () => {
  const provider = { id: "froststream", name: "FrostStream", enabled: true, baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", streamType: "channel", catalogType: "channel", resolveChannelIdsFromCatalog: true, channelMap: { BAND: ["Band"] } };
  const result = await fetchProviderStreams(provider, [{ name: "BAND" }], { FROSTSTREAM_ADDON_BASE_URL: "https://frost.example/user-prefix" }, {
    fetchImpl: async (url) => new URL(url).pathname.endsWith("/manifest.json") ? Response.json({ catalogs: [{ type: "channel", id: "live" }] }) : Response.json({ metas: [{ id: "channel:other", name: "Outro" }] })
  });
  assert.deepEqual(result, []);
});

test("Fenix mantém rota tv e ID explícito sem descoberta de catálogo", async () => {
  const provider = { id: "fenix-tv", name: "Fenix TV", enabled: true, baseUrlEnv: "FENIX_ADDON_BASE_URL", streamType: "tv", channelMap: { BAND: ["tv:fenix:band"] } };
  let calledUrl = "";
  const result = await fetchProviderStreams(provider, ["BAND"], { FENIX_ADDON_BASE_URL: "https://fenix.example/prefix" }, {
    fetchImpl: async (url) => { calledUrl = String(url); return Response.json({ streams: [{ url: "https://cdn.example/fenix.m3u8" }] }); }
  });
  assert.equal(calledUrl, "https://fenix.example/prefix/stream/tv/tv:fenix:band.json");
  assert.equal(result.length, 1);
});


test("validador preserva proxyHeaders no nível superior", () => {
  const streams = validateAndDedupeStreams([
    { url: "https://cdn.example/top-level.m3u8", proxyHeaders: { request: { Referer: "https://origin.example/" } } }
  ], "FrostStream");
  assert.deepEqual(streams[0].proxyHeaders, { request: { Referer: "https://origin.example/" } });
});


test("NTC TV normaliza name para o addon e preserva o title original", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true,
    baseUrlEnv: "NTCTV_ADDON_BASE_URL", streamType: "tv"
  };
  const result = await fetchProviderStreams(provider, [{
    name: "ESPN FHD", providerName: "NTC TV", ids: ["tv:ntc:espn-fhd"]
  }], { NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv" }, {
    fetchImpl: async () => Response.json({ streams: [{
      url: "https://cdn.example/espn-fhd.m3u8",
      name: "📺 HD",
      title: "ESPN FHD – Ao Vivo"
    }] })
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].name, "NTC TV");
  assert.equal(result[0].title, "ESPN FHD – Ao Vivo");
});

test("Bsweb TV é o quarto provedor e mantém os aliases solicitados", async () => {
  const config = JSON.parse((await import("node:fs")).readFileSync("config/addon-providers.json", "utf8"));
  assert.deepEqual(config.providers.map((provider) => provider.id), [
    "fenix-tv", "froststream", "ntc-tv", "bsweb-tv"
  ]);
  const bsweb = config.providers[3];
  assert.equal(bsweb.name, "Bsweb TV");
  assert.equal(bsweb.enabled, true);
  assert.equal(bsweb.baseUrlEnv, "BSWEBTV_ADDON_BASE_URL");
  assert.equal(bsweb.resolveChannelIdsFromCatalog, true);
  assert.deepEqual(bsweb.channelMap["DISNEY+"], [
    "Disney", "Disney 02", "Disney 03", "Disney 04", "Disney 05", "Disney 06"
  ]);
  assert.deepEqual(bsweb.channelMap["HBO MAX"], [
    "Max", "Max 02", "Max 03", "Max 04", "Max 05", "Max 06"
  ]);
  assert.deepEqual(bsweb.channelMap.PREMIERE, ["Premiere Clubes"]);
  assert.deepEqual(bsweb.channelMap["PREMIERE FC"], ["Premiere Clubes"]);
  assert.deepEqual(bsweb.channelMap.SPORTV, ["SporTV"]);
  assert.deepEqual(bsweb.channelMap["SPORTV 2"], ["SporTV 2"]);
  assert.deepEqual(bsweb.channelMap["SPORTV 3"], ["SporTV 3"]);
});

test("Bsweb TV normaliza name para o addon e preserva o title original", async () => {
  const provider = {
    id: "bsweb-tv", name: "Bsweb TV", enabled: true,
    baseUrlEnv: "BSWEBTV_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true,
    catalogTypes: ["tv"], channelMap: { ESPN: ["ESPN"] }
  };
  const result = await fetchProviderStreams(provider, [{ name: "ESPN" }], {
    BSWEBTV_ADDON_BASE_URL: "https://938d58123f80-bswebtv.baby-beamup.club"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "tv", id: "live" }]
      });
      if (path.endsWith("/catalog/tv/live.json")) return Response.json({
        metas: [{ id: "bsweb:espn", name: "ESPN" }]
      });
      if (path.endsWith("/stream/tv/bsweb:espn.json")) return Response.json({
        streams: [{ url: "https://cdn.example/bsweb-espn.m3u8", name: "📺 HD", title: "ESPN FHD – Ao Vivo" }]
      });
      throw new Error("Unexpected Bsweb TV endpoint: " + path);
    }
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].name, "Bsweb TV");
  assert.equal(result[0].title, "ESPN FHD – Ao Vivo");
});

test("Bsweb TV pagina catálogo com skip e usa extra search somente quando declarado", { concurrency: false }, async () => {
  const provider = {
    id: "bsweb-tv", name: "Bsweb TV", enabled: true,
    baseUrlEnv: "BSWEBTV_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true,
    catalogTypes: ["tv"], channelMap: { ESPN: ["ESPN"], "SPORTV": ["SporTV"] }
  };
  const streamRequests = [];
  const catalogRequests = [];
  const result = await fetchProviderStreams(provider, [{ name: "ESPN" }, { name: "SPORTV" }], {
    BSWEBTV_ADDON_BASE_URL: "https://bsweb.example"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "tv", id: "live", extra: [{ name: "search", isRequired: false }] }]
      });
      if (path === "/catalog/tv/live.json") return Response.json({
        metas: Array.from({ length: 200 }, (_, index) => ({
          id: "bsweb:generic:" + index, name: "Canal genérico " + index
        }))
      });
      if (path === "/catalog/tv/live/skip=200.json") return Response.json({
        metas: [{ id: "bsweb:espn", name: "ESPN" }]
      });
      if (path.startsWith("/catalog/tv/live/search=")) {
        catalogRequests.push(path);
        return Response.json({ metas: [{ id: "bsweb:sportv", name: "SporTV" }] });
      }
      if (path.startsWith("/stream/")) {
        streamRequests.push(path);
        return Response.json({ streams: [{ url: "https://cdn.example/" + encodeURIComponent(path) + ".m3u8" }] });
      }
      throw new Error("Unexpected Bsweb TV endpoint: " + path);
    }
  });
  assert.deepEqual(streamRequests, [
    "/stream/tv/bsweb:espn.json",
    "/stream/tv/bsweb:sportv.json"
  ]);
  assert.equal(catalogRequests.length, 1);
  assert.match(catalogRequests[0], /search=SporTV\.json$/);
  assert.equal(result.length, 2);
});

test("NTC TV está em terceiro, usa Secret exclusivo e contém somente canais disponíveis", async () => {
  const config = JSON.parse((await import("node:fs")).readFileSync("config/addon-providers.json", "utf8"));
  assert.deepEqual(config.providers.map((provider) => provider.id), ["fenix-tv", "froststream", "ntc-tv", "bsweb-tv"]);
  const ntc = config.providers[2];
  assert.equal(ntc.baseUrlEnv, "NTCTV_ADDON_BASE_URL");
  assert.equal(ntc.enabled, true);
  assert.equal(ntc.resolveChannelIdsFromCatalog, true);
  assert.deepEqual(ntc.catalogTypes, ["channel", "tv"]);
  assert.deepEqual(ntc.channelMap.BAND, ["BR: Band FHD", "BR: Band HD", "BR: Band SP FHD", "BR: Band SP HD"]);
  assert.deepEqual(ntc.channelMap["PREMIERE FC"], ntc.channelMap.PREMIERE);
  assert.deepEqual(ntc.channelMap["SPORTV 4"], ["Sportv 4 FHD", "Sportv 4 HD", "SporTV 4"]);
  const unavailable = [
    "APPLE TV", "BAND PLAY", "BET365", "CANAL DO BENJA", "CBF.COM.BR", "CONMEBOL TV",
    "CULTURA (PA)", "DAZN", "DIRECTVGO.COM", "ESPORTE INTERATIVO", "ESTÁDIO.COM",
    "FACEBOOK", "FACEBOOK PPV", "FANATIZ", "FIFA+", "FLATV+", "FSPORTS.TV",
    "FUTEBOL NA TV", "FUTEBOLPAULISTA.COM.BR", "GE", "GLOBO PLAY", "GLOBO PLAY +",
    "KWAI", "LIVE", "OLYMPICS.COM", "ONEFOOTBALL", "PAULISTÃO PLAY", "PARAMOUNT NETWORK",
    "PLUTO.TV", "PPV", "PPV ONEFOOTBALL", "PPV TWITCH", "PPV YOUTUBE", "R7.COM",
    "RAI INTERNACIONAL", "REDE FURACÃO", "REDEON APP", "RTP INTERNACIONAL", "SPACE",
    "SPORTV+", "SPORTYNET+", "TBC", "TIKTOK LIVE", "TNT", "TV A CRÍTICA",
    "TV ASSEMBLEIA", "TV BRASIL", "TV CEARÁ", "TV DIÁRIO", "TV DISTRITAL",
    "TV DO ZÉ - YOUTUBE", "TV ITNET", "TV MAR", "TV MEIO", "TVE", "TVE BAHIA",
    "TWITCH", "TWITTER", "UEFA.TV", "YOUTUBE", "ZAPPING TV"
  ];
  for (const name of unavailable) assert.equal(Object.hasOwn(ntc.channelMap, normalizeChannelName(name)), false, name);
});


test("NTC TV aceita variantes exatas de grafia sem misturar canais numerados", async () => {
  const config = JSON.parse((await import("node:fs")).readFileSync("config/addon-providers.json", "utf8"));
  const ntc = config.providers.find((provider) => provider.id === "ntc-tv");
  const normalize = (value) => normalizeChannelName(value);
  const has = (key, value) => ntc.channelMap[key].some((candidate) => normalize(candidate) === normalize(value));

  for (const value of ["Cazé TV 1", "CazeTV 01", "CazeTV 1", "Cazé TV 01"]) {
    assert.equal(has("CAZETV", value), true, value);
  }
  for (const value of ["SporTV 1", "Sportv 1 FHD", "Sportv 1 HD"]) {
    assert.equal(has("SPORTV", value), true, value);
  }
  for (const value of ["SporTV 2", "Sportv 2 FHD", "Sportv 2 HD"]) {
    assert.equal(has("SPORTV 2", value), true, value);
  }
  for (const value of ["XSports FHD", "X-Sports FHD", "X Sports FHD"]) {
    assert.equal(has("XSPORTS", value), true, value);
  }

  assert.equal(has("SPORTV", "Sportv 2"), false);
  assert.equal(has("SPORTV 2", "Sportv 1"), false);
  assert.equal(has("ESPN", "ESPN 2 FHD"), false);
  assert.equal(has("ESPN 2", "ESPN FHD"), false);
});

test("NTC TV descobre nomes reais em channel e tv, preserva /ntctv e remove manifest.json", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["channel", "tv"],
    channelMap: { BAND: ["BR: Band FHD", "BR: Band HD"] }
  };
  const calls = [];
  const result = await fetchProviderStreams(provider, [{ name: "BAND" }], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv/manifest.json"
  }, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      calls.push(parsed.pathname);
      if (parsed.pathname === "/ntctv/manifest.json") return Response.json({
        resources: ["catalog", "stream"], types: ["channel", "tv"],
        catalogs: [{ type: "channel", id: "live-channel" }, { type: "tv", id: "live-tv" }]
      });
      if (parsed.pathname === "/ntctv/catalog/channel/live-channel.json") return Response.json({
        metas: [{ id: "ntc:band-fhd", name: "BR: Band FHD" }]
      });
      if (parsed.pathname === "/ntctv/catalog/tv/live-tv.json") return Response.json({
        metas: [{ id: "ntc:band-hd", title: "BR: Band HD" }]
      });
      if (parsed.pathname === "/ntctv/stream/channel/ntc:band-fhd.json") return Response.json({
        streams: [{ url: "https://cdn.example/ntc-band-fhd.m3u8", behaviorHints: { notWebReady: true } }]
      });
      if (parsed.pathname === "/ntctv/stream/tv/ntc:band-hd.json") return Response.json({
        streams: [{ url: "https://cdn.example/ntc-band-hd.m3u8" }]
      });
      throw new Error("Unexpected NTC TV endpoint: " + parsed.pathname);
    }
  });
  assert.ok(calls.includes("/ntctv/manifest.json"));
  assert.ok(calls.includes("/ntctv/catalog/channel/live-channel.json"));
  assert.ok(calls.includes("/ntctv/catalog/tv/live-tv.json"));
  assert.ok(calls.includes("/ntctv/stream/channel/ntc:band-fhd.json"));
  assert.ok(calls.includes("/ntctv/stream/tv/ntc:band-hd.json"));
  assert.equal(result.length, 2);
  assert.deepEqual(result[0].behaviorHints, { notWebReady: true });
});

test("ordem global é Fenix, FrostStream e NTC TV; variantes com URL igual permanecem distintas", async () => {
  const meta = { id: "nuvio-guide-priority", links: [{ category: "channel", name: "BAND" }] };
  const env = {
    FENIX_ADDON_BASE_URL: "https://fenix.example",
    FROSTSTREAM_ADDON_BASE_URL: "https://frost.example/prefix",
    NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv/manifest.json",
    ASSETS: { fetch: async () => Response.json({ meta }) }
  };
  const config = { providers: [
    { id: "fenix-tv", name: "Fenix TV", enabled: true, baseUrlEnv: "FENIX_ADDON_BASE_URL", streamType: "tv", channelMap: { BAND: ["fenix-band"] } },
    { id: "froststream", name: "FrostStream", enabled: true, baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true, catalogTypes: ["channel", "tv"], channelMap: { BAND: ["Frost Band"] } },
    { id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true, catalogTypes: ["channel", "tv"], channelMap: { BAND: ["NTC Band"] } }
  ] };
  const response = await handleStreamRequest(new Request("https://worker.example/stream/channel/nuvio-guide-priority.json"), env, {
    config, cache: null,
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      const host = parsed.hostname;
      if (parsed.pathname.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "channel", id: "live" }]
      });
      if (parsed.pathname.includes("/catalog/")) {
        const name = host === "frost.example" ? "Frost Band" : "NTC Band";
        return Response.json({ metas: [{ id: host + ":band", name }] });
      }
      if (host === "fenix.example") return Response.json({ streams: [
        { url: "https://cdn.example/shared.m3u8", name: "Fenix wins", behaviorHints: { fromFenix: true } },
        { url: "https://cdn.example/fenix-only.m3u8", name: "Fenix only" }
      ] });
      if (host === "frost.example") return Response.json({ streams: [
        { url: "https://cdn.example/shared.m3u8", name: "Frost duplicate", behaviorHints: { fromFrost: true }, proxyHeaders: { request: { Referer: "https://frost.example/" } } },
        { url: "https://cdn.example/frost-only.m3u8", name: "Frost only" }
      ] });
      if (host === "ntc.example") return Response.json({ streams: [
        { url: "https://cdn.example/shared.m3u8", name: "NTC duplicate", behaviorHints: { fromNtc: true } },
        { url: "https://cdn.example/ntc-only.m3u8", name: "NTC only" }
      ] });
      throw new Error("Unexpected provider URL: " + String(url));
    }
  });
  const payload = await response.json();
  assert.deepEqual(payload.streams.map((stream) => stream.url), [
    "https://cdn.example/shared.m3u8",
    "https://cdn.example/fenix-only.m3u8",
    "https://cdn.example/shared.m3u8",
    "https://cdn.example/frost-only.m3u8",
    "https://cdn.example/shared.m3u8",
    "https://cdn.example/ntc-only.m3u8"
  ]);
  assert.deepEqual(payload.streams.filter((stream) => stream.url === "https://cdn.example/shared.m3u8").map((stream) => stream.name), [
    "Fenix wins", "Frost duplicate", "NTC TV"
  ]);
  assert.deepEqual(payload.streams[0].behaviorHints, { fromFenix: true });
  assert.deepEqual(payload.streams[2].behaviorHints, { fromFrost: true });
  assert.deepEqual(payload.streams[2].proxyHeaders, { request: { Referer: "https://frost.example/" } });
  assert.deepEqual(payload.streams[4].behaviorHints, { fromNtc: true });
});


test("catálogo compara meta.name e meta.title independentemente e usa o campo que corresponde", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { BAND: ["BR: Band FHD"] }
  };
  const calls = [];
  const result = await fetchProviderStreams(provider, [{ name: "BAND" }], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv/manifest.json"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path === "/ntctv/manifest.json") return Response.json({
        catalogs: [{ type: "tv", id: "live" }]
      });
      if (path === "/ntctv/catalog/tv/live.json") return Response.json({
        metas: [{ id: "ntc:band-fhd", name: "Canal ao vivo 01", title: "BR: Band FHD" }]
      });
      if (path === "/ntctv/stream/tv/ntc:band-fhd.json") return Response.json({
        streams: [{ url: "https://cdn.example/band-fhd.m3u8" }]
      });
      throw new Error("Unexpected endpoint: " + path);
    }
  });
  assert.ok(calls.includes("/ntctv/stream/tv/ntc:band-fhd.json"));
  assert.equal(result.length, 1);
  assert.equal(result[0].url, "https://cdn.example/band-fhd.m3u8");
});


test("diagnóstico sem correspondências sempre inclui exemplos mesmo com catálogo vazio", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { BAND: ["BR: Band FHD"] }
  };
  const originalLog = console.log;
  const logs = [];
  console.log = (...args) => logs.push(args.join(" "));
  try {
    await fetchProviderStreams(provider, [{ name: "BAND" }], {
      NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv/manifest.json"
    }, {
      fetchImpl: async (url) => new URL(url).pathname.endsWith("/manifest.json")
        ? Response.json({ catalogs: [{ type: "tv", id: "live" }] })
        : Response.json({ metas: [] })
    });
  } finally {
    console.log = originalLog;
  }
  const event = logs.find((line) => line.includes('"event":"provider_catalog_channels_resolved"'));
  assert.ok(event);
  assert.match(event, /"resolvedChannelCount":0/);
  assert.match(event, /"requestedNameExamples":\["BR: Band FHD"\]/);
  assert.match(event, /"catalogNameExamples":\[\]/);
});

test("diagnóstico NTC lista nomes esportivos sanitizados e tipos reais do manifesto", { concurrency: false }, async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["channel", "tv"],
    channelMap: { BAND: ["BR: Band FHD"] }
  };
  const originalLog = console.log;
  const logs = [];
  console.log = (...args) => logs.push(args.join(" "));
  try {
    await fetchProviderStreams(provider, [{ name: "BAND" }], {
      NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv/manifest.json"
    }, {
      fetchImpl: async (url) => {
        const path = new URL(url).pathname;
        if (path.endsWith("/manifest.json")) return Response.json({
          types: ["movie", "series", "channel"],
          catalogs: [
            { type: "tv", id: "live" },
            { type: "channel", id: "sports" },
            { type: "movie", id: "films" }
          ]
        });
        if (path.includes("/catalog/tv/") && path.includes("/skip=")) return Response.json({ metas: [] });
        if (path.includes("/catalog/tv/")) return Response.json({ metas: [
          ...Array.from({ length: 99 }, (_, index) => ({
            id: `hidden-globo-${index + 1}`,
            name: `Globo afiliada ${index + 1}`
          })),
          ...Array.from({ length: 99 }, (_, index) => ({
            id: `hidden-sbt-${index + 1}`,
            name: `SBT afiliada ${index + 1}`
          })),
          { id: "hidden-id-1", name: "Canal geral", title: "SPORTV 1 FHD" },
          { id: "hidden-id-2", name: "Cazé TV 01", title: "Ao vivo" },
          { id: "hidden-id-3", name: "Disney Channel" },
          { id: "hidden-id-4", title: "HBO Sports" },
          { id: "hidden-id-5", name: "Canal comum" },
          { id: "hidden-id-6", name: "Band FHD https://private.example/x?token=hidden" },
          { id: "hidden-id-8", name: "XSports HD" },
          { id: "hidden-id-9", name: "GE tv FHD" },
          { id: "hidden-id-10", name: "ESPN 2" }
        ] });
        return Response.json({ metas: [] });
      }
    });
  } finally {
    console.log = originalLog;
  }
  const manifestEvent = logs.find((line) => line.includes('"event":"provider_manifest_processed"'));
  const resolvedEvent = logs.find((line) => line.includes('"event":"provider_catalog_channels_resolved"'));
  assert.ok(manifestEvent);
  assert.match(manifestEvent, /"types":\["movie","series","channel"\]/);
  assert.match(manifestEvent, /"catalogTypes":\["tv","channel","movie"\]/);
  assert.match(manifestEvent, /"candidateCatalogTypes":\["channel","tv"\]/);
  assert.ok(resolvedEvent);
  assert.match(resolvedEvent, /"resolvedChannelCount":0/);
  assert.match(resolvedEvent, /"sportNameMatches":\[/);
  assert.match(resolvedEvent, /"title":"SPORTV 1 FHD"/);
  assert.match(resolvedEvent, /"name":"Cazé TV 01"/);
  assert.match(resolvedEvent, /"name":"Disney Channel"/);
  assert.match(resolvedEvent, /"title":"HBO Sports"/);
  assert.match(resolvedEvent, /"name":"ESPN 2"/);
  const resolvedPayload = JSON.parse(resolvedEvent.slice(resolvedEvent.indexOf("{")));
  assert.equal(resolvedPayload.sportNameMatches.length, 200);
  assert.equal(resolvedPayload.sportNameMatches[0].title, "SPORTV 1 FHD");
  assert.equal(resolvedPayload.sportNameMatches[1].name, "Cazé TV 01");
  assert.equal(resolvedPayload.sportNameMatches[2].name, "Disney Channel");
  assert.equal(resolvedPayload.sportNameMatches[3].title, "HBO Sports");
  assert.equal(resolvedPayload.sportNameMatches[4].name, "Band FHD [url]");
  assert.equal(resolvedPayload.sportNameMatches[5].name, "XSports HD");
  assert.equal(resolvedPayload.sportNameMatches[6].name, "GE tv FHD");
  assert.equal(resolvedPayload.sportNameMatches[7].name, "ESPN 2");
  assert.ok(resolvedPayload.sportNameMatches.slice(8).every((item) => /^(Globo|SBT) afiliada /.test(item.name ?? "")));
  assert.doesNotMatch(resolvedEvent, /hidden-id|private\.example|token=hidden/);
});

test("diagnóstico de catálogo sem correspondências mostra nomes truncados sem dados de URL/Secret", { concurrency: false }, async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { BAND: ["BR: Band FHD"] }
  };
  const originalLog = console.log;
  const logs = [];
  console.log = (...args) => logs.push(args.join(" "));
  try {
    await fetchProviderStreams(provider, [{ name: "BAND" }], {
      NTCTV_ADDON_BASE_URL: "https://ntc.example/private-ntctv/secret-token-segment/manifest.json"
    }, {
      fetchImpl: async (url) => new URL(url).pathname.endsWith("/manifest.json")
        ? Response.json({ catalogs: [{ type: "tv", id: "live" }] })
        : Response.json({ metas: [
            { id: "internal:1", name: "Canal 01", title: "BAND HD EXTRA LONG NAME " + "X".repeat(120) },
            { id: "internal:2", name: "Canal 02", title: "SPORTS PREMIUM" },
            { id: "internal:3", name: "Canal 03", title: "https://private.example/live?access_token=hidden-value" }
          ] })
    });
  } finally {
    console.log = originalLog;
  }
  const event = logs.find((line) => line.includes('"event":"provider_catalog_channels_resolved"'));
  assert.ok(event);
  assert.match(event, /"requestedNameExamples":\["BR: Band FHD"\]/);
  assert.match(event, /"catalogNameExamples"/);
  assert.match(event, /"name":"Canal 01"/);
  assert.match(event, /\[url\]/);
  assert.doesNotMatch(event, /ntc\.example|private-ntctv|secret-token-segment|private\.example|hidden-value|internal:1/);
});


test("NTC TV completa aliases não resolvidos com fallback esportivo no catálogo tv", { concurrency: false }, async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["channel", "tv"],
    channelMap: {
      SPORTV: ["SporTV 1"], CAZETV: ["Cazé TV 1"], XSPORTS: ["XSports"],
      ESPN: ["ESPN"], PREMIERE: ["Premiere"]
    }
  };
  const streamRequests = [];
  const result = await fetchProviderStreams(provider, [
    { name: "SPORTV" }, { name: "CAZETV" }, { name: "XSPORTS" },
    { name: "ESPN" }, { name: "PREMIERE" }, { name: "F1" }
  ], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv/manifest.json"
  }, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "channel", id: "channels" }, { type: "tv", id: "live" }]
      });
      if (parsed.pathname.includes("/catalog/channel/")) return Response.json({
        metas: [{ id: "channel:sportv", name: "SporTV 1 SD" }]
      });
      if (parsed.pathname.includes("/catalog/tv/")) return Response.json({ metas: [
        { id: "tv:sportv", name: "SporTV 1 FHD" },
        { id: "tv:caze", name: "Cazé TV 01" },
        { id: "tv:xsports", title: "X SPORTS HD" },
        { id: "tv:espn", name: "ESPN 2 FHD" },
        { id: "tv:premiere", name: "PREMIERE CLUBES FHD" },
        { id: "tv:f1", name: "F1 Live" },
        { id: "tv:globo", name: "Globo afiliada HD" },
        { id: "tv:sbt", name: "SBT afiliada HD" }
      ] });
      const match = parsed.pathname.match(/\/stream\/([^/]+)\/([^/]+)\.json$/);
      if (match) {
        streamRequests.push({ type: match[1], id: decodeURIComponent(match[2]) });
        return Response.json({ streams: [{ url: `https://cdn.example/${encodeURIComponent(match[2])}.m3u8` }] });
      }
      throw new Error("Unexpected NTC endpoint: " + parsed.pathname);
    }
  });
  assert.deepEqual(streamRequests.map((item) => item.id), [
    "channel:sportv", "tv:sportv", "tv:caze", "tv:xsports", "tv:espn", "tv:premiere", "tv:f1"
  ]);
  assert.deepEqual(streamRequests.map((item) => item.type), [
    "channel", "tv", "tv", "tv", "tv", "tv", "tv"
  ]);
  assert.equal(result.length, 7);
});

test("FrostStream resolve variantes de qualidade sem usar o fallback específico do NTC TV", async () => {
  const provider = {
    id: "froststream", name: "FrostStream", enabled: true, baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { SPORTV: ["SporTV 1"] }
  };
  const streamRequests = [];
  const result = await fetchProviderStreams(provider, [{ name: "SPORTV" }], {
    FROSTSTREAM_ADDON_BASE_URL: "https://frost.example"
  }, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "tv", id: "live" }]
      });
      if (parsed.pathname.includes("/catalog/")) return Response.json({
        metas: [{ id: "tv:sportv", name: "SporTV 1 FHD" }]
      });
      if (parsed.pathname.includes("/stream/")) {
        streamRequests.push(parsed.pathname);
        return Response.json({ streams: [{ url: "https://cdn.example/should-not-play.m3u8" }] });
      }
      throw new Error("Unexpected FrostStream endpoint: " + parsed.pathname);
    }
  });
  assert.deepEqual(streamRequests, ["/stream/tv/tv:sportv.json"]);
  assert.equal(result.length, 1);
  assert.equal(result[0].url, "https://cdn.example/should-not-play.m3u8");
});


test("fallback NTC inclui afiliadas Globo/SBT somente quando a partida pede TV aberta", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { "TV ABERTA": ["TV Aberta"] }
  };
  const requested = [];
  await fetchProviderStreams(provider, [{ name: "TV ABERTA" }], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example/ntctv"
  }, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "tv", id: "live" }]
      });
      if (parsed.pathname.includes("/catalog/")) return Response.json({ metas: [
        { id: "tv:globo", name: "Globo afiliada HD" },
        { id: "tv:sbt", name: "SBT afiliada HD" },
        { id: "tv:sportv", name: "SporTV 1 FHD" }
      ] });
      if (parsed.pathname.includes("/stream/")) {
        requested.push(parsed.pathname);
        return Response.json({ streams: [{ url: "https://cdn.example/open-tv.m3u8" }] });
      }
      throw new Error("Unexpected NTC endpoint: " + parsed.pathname);
    }
  });
  assert.deepEqual(requested, [
    "/ntctv/stream/tv/tv:globo.json",
    "/ntctv/stream/tv/tv:sbt.json"
  ]);
});


test("NTC TV pagina catálogo com skip e usa extra search apenas para canais ainda não resolvidos", { concurrency: false }, async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"],
    channelMap: { SPORTV: ["SporTV 1"], CAZETV: ["Cazé TV 1"] }
  };
  const streamRequests = [];
  const requestedCatalogPaths = [];
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args.join(" "));
  try {
    await fetchProviderStreams(provider, [{ name: "SPORTV" }, { name: "CAZETV" }], {
      NTCTV_ADDON_BASE_URL: "https://ntc.example/addon"
    }, {
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith("/manifest.json")) return Response.json({
          catalogs: [{ type: "tv", id: "live", extra: [{ name: "search", isRequired: false }] }]
        });
        if (parsed.pathname === "/addon/catalog/tv/live.json") return Response.json({
          metas: Array.from({ length: 200 }, (_, index) => ({
            id: "tv:page-one:" + index, name: "Canal genérico " + index
          }))
        });
        if (parsed.pathname === "/addon/catalog/tv/live/skip=200.json") return Response.json({
          metas: [{ id: "tv:sportv:page2", name: "SporTV 1" }]
        });
        if (parsed.pathname.startsWith("/addon/catalog/tv/live/search=")) {
          requestedCatalogPaths.push(parsed.pathname);
          return Response.json({ metas: [{ id: "tv:caze:search", name: "Cazé TV 1" }] });
        }
        if (parsed.pathname.includes("/stream/")) {
          streamRequests.push(parsed.pathname);
          return Response.json({ streams: [{ url: "https://cdn.example/live.m3u8" }] });
        }
        throw new Error("Unexpected NTC endpoint: " + parsed.pathname);
      }
    });
  } finally {
    console.log = originalLog;
  }
  assert.deepEqual(streamRequests, [
    "/addon/stream/tv/tv:sportv:page2.json",
    "/addon/stream/tv/tv:caze:search.json"
  ]);
  assert.equal(requestedCatalogPaths.length, 1);
  assert.match(requestedCatalogPaths[0], /search=Caz%C3%A9%20TV%201\.json$/);
  const event = logs.find((line) => line.includes('"event":"provider_catalog_channels_resolved"'));
  assert.ok(event);
  assert.match(event, /"totalCatalogItemsLoaded":202/);
  assert.match(event, /"pagesFetched":2/);
  assert.match(event, /"catalogSupportsSkip":true/);
  assert.match(event, /"catalogSupportsSearch":true/);
  assert.match(event, /"resolvedChannelCount":2/);
  assert.doesNotMatch(event, /ntc\.example|\/addon\//);
});


test("falha ou timeout do quarto provider não remove streams de FrostStream e NTC TV", async () => {
  const meta = { id: "nuvio-guide-provider-isolation", links: [{ category: "channel", name: "BAND" }] };
  const config = { providers: [
    { id: "fenix-tv", enabled: true, baseUrlEnv: "FENIX_ADDON_BASE_URL" },
    { id: "froststream", enabled: true, baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL" },
    { id: "ntc-tv", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL" },
    { id: "bsweb-tv", enabled: true, baseUrlEnv: "BSWEBTV_ADDON_BASE_URL" }
  ] };
  const expected = [
    { url: "https://cdn.example/froststream.m3u8", name: "FrostStream", title: "FrostStream" },
    { url: "https://cdn.example/ntc-tv.m3u8", name: "NTC TV", title: "NTC TV" }
  ];
  for (const failure of [
    Object.assign(new Error("Bsweb offline"), { name: "FetchError" }),
    Object.assign(new Error("Bsweb timed out"), { name: "AbortError" })
  ]) {
    const response = await handleStreamRequest(
      new Request("https://worker.example/stream/channel/nuvio-guide-provider-isolation.json"),
      { ASSETS: { fetch: async () => Response.json({ meta }) } },
      {
        config,
        cache: null,
        providerFetcher: async (provider) => {
          if (provider.id === "bsweb-tv") throw failure;
          if (provider.id === "froststream" || provider.id === "ntc-tv") {
            return [expected.find((stream) => stream.name === (provider.id === "ntc-tv" ? "NTC TV" : "FrostStream"))];
          }
          return [];
        }
      }
    );
    const payload = await response.json();
    assert.deepEqual(payload.streams, expected);
  }
});

test("Secrets dos quatro providers usam nomes exatos e aceitam base URL ou URL de manifesto", async () => {
  const config = JSON.parse((await import("node:fs")).readFileSync("config/addon-providers.json", "utf8"));
  const expected = [
    ["fenix-tv", "FENIX_ADDON_BASE_URL"],
    ["froststream", "FROSTSTREAM_ADDON_BASE_URL"],
    ["ntc-tv", "NTCTV_ADDON_BASE_URL"],
    ["bsweb-tv", "BSWEBTV_ADDON_BASE_URL"]
  ];
  assert.deepEqual(config.providers.map(({ id, baseUrlEnv }) => [id, baseUrlEnv]), expected);
  for (const [index, [id]] of expected.entries()) {
    const base = `https://provider-${index}.example/addon`;
    const fromBase = buildProviderStreamUrl(base, "channel:one", "tv");
    const fromManifest = buildProviderStreamUrl(base + "/manifest.json", "channel:one", "tv");
    assert.equal(fromBase.href, fromManifest.href, id);
    assert.equal(fromManifest.pathname, "/addon/stream/tv/channel:one.json", id);
  }
});


test("cache agregado muda de chave quando a lista de providers habilitados muda", async () => {
  const keys = [];
  const cache = {
    match: async (request) => { keys.push(new URL(request.url).pathname); return null; },
    put: async () => {}
  };
  const meta = { id: "nuvio-guide-cache-provider-set", links: [] };
  const request = new Request("https://worker.example/stream/channel/nuvio-guide-cache-provider-set.json");
  for (const providers of [
    [{ id: "fenix-tv", enabled: true }],
    [{ id: "fenix-tv", enabled: true }, { id: "bsweb-tv", enabled: true }]
  ]) {
    await handleStreamRequest(request, { ASSETS: { fetch: async () => Response.json({ meta }) } }, {
      config: { providers }, cache, providerFetcher: async () => []
    });
  }
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  assert.ok(keys[1].includes("/__worker_cache/v5/stream/channel/"));
});


test("FrostStream encerra paginação após resolver os aliases necessários", async () => {
  const provider = {
    id: "froststream", name: "FrostStream", enabled: true,
    baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true,
    catalogTypes: ["channel", "tv"], streamType: "channel",
    channelMap: { ESPN: ["ESPN", "ESPN 2"] }
  };
  const requested = [];
  const result = await fetchProviderStreams(provider, [{ name: "ESPN" }], {
    FROSTSTREAM_ADDON_BASE_URL: "https://frost.example"
  }, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "tv", id: "live" }]
      });
      if (parsed.pathname === "/catalog/tv/live.json") return Response.json({
        metas: [
          { id: "tv:espn:main", name: "ESPN" },
          ...Array.from({ length: 99 }, (_, i) => ({ id: "tv:filler:" + i, name: "Canal " + i }))
        ]
      });
      if (parsed.pathname === "/catalog/tv/live/skip=100.json") return Response.json({
        metas: [
          { id: "tv:espn:2", name: "ESPN 2 HD" },
          ...Array.from({ length: 99 }, (_, i) => ({ id: "tv:page-two:" + i, name: "Canal da página 2 " + i }))
        ]
      });
      if (parsed.pathname === "/catalog/tv/live/skip=200.json") return Response.json({
        metas: [{ id: "tv:espn:backup", name: "ESPN FHD" }]
      });
      if (parsed.pathname.startsWith("/catalog/tv/live/skip=")) return Response.json({ metas: [] });
      if (parsed.pathname.includes("/stream/")) {
        requested.push(parsed.pathname);
        return Response.json({ streams: [{ url: "https://cdn.example/" + encodeURIComponent(parsed.pathname) + ".m3u8" }] });
      }
      throw new Error("Unexpected FrostStream endpoint: " + parsed.pathname);
    }
  });
  assert.deepEqual(requested, [
    "/stream/tv/tv:espn:main.json",
    "/stream/tv/tv:espn:2.json"
  ]);
  assert.equal(result.length, 2);
});

test("cache muda quando a URL de um provider ou os canais da partida mudam", async () => {
  const keys = [];
  let meta = { id: "nuvio-guide-cache-fingerprint", links: [{ category: "channel", name: "ESPN" }] };
  const cache = { match: async (request) => { keys.push(new URL(request.url).pathname); return null; }, put: async () => {} };
  const request = new Request("https://worker.example/stream/channel/nuvio-guide-cache-fingerprint.json");
  const config = { version: 1, providers: [{ id: "froststream", enabled: true, baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL" }] };
  const env = { ASSETS: { fetch: async () => Response.json({ meta }) }, FROSTSTREAM_ADDON_BASE_URL: "https://one.example" };
  const options = { config, cache, providerFetcher: async () => [] };
  await handleStreamRequest(request, env, options);
  env.FROSTSTREAM_ADDON_BASE_URL = "https://two.example";
  await handleStreamRequest(request, env, options);
  meta = { ...meta, links: [{ category: "channel", name: "SPORTV" }] };
  await handleStreamRequest(request, env, options);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 3);
  assert.ok(keys.every((key) => key.includes("/v5/")));
});

test("FrostStream recebe aliases de canais usados por NTC TV e Bsweb TV", async () => {
  const fs = await import("node:fs/promises");
  const config = JSON.parse(await fs.readFile("config/addon-providers.json", "utf8"));
  const frost = config.providers.find((provider) => provider.id === "froststream");
  for (const channel of ["APPLE TV", "DISNEY+", "ESPN", "ESPN 2", "ESPN 6", "HBO MAX", "PRIME VIDEO", "SPORTV 3", "PREMIERE 8", "XSPORTS"]) {
    assert.ok(Array.isArray(frost.channelMap[channel]) && frost.channelMap[channel].length > 0, channel);
  }
});

test("limita subrequests por provider e mantém HTTP 200 com streams parciais", async () => {
  const ids = Array.from({ length: 15 }, (_, index) => "channel-" + index);
  const meta = { id: "nuvio-guide-budget-test", links: [{ category: "channel", name: "ESPN" }] };
  const env = {
    MOCK_BASE: "https://provider.example",
    ASSETS: { fetch: async () => Response.json({ meta }) }
  };
  const config = { providers: [{
    id: "mock", name: "Mock", enabled: true, baseUrlEnv: "MOCK_BASE",
    channelMap: { ESPN: ids }, cacheTtlSeconds: 0
  }] };
  let streamRequests = 0;
  const response = await handleStreamRequest(
    new Request("https://worker.example/stream/channel/nuvio-guide-budget-test.json"),
    env,
    {
      config, cache: null,
      fetchImpl: async () => {
        streamRequests += 1;
        return Response.json({ streams: [{ url: "https://cdn.example/" + streamRequests + ".m3u8" }] });
      }
    }
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(streamRequests, 15);
  assert.equal(payload.streams.length, 15);
});


test("orçamento global compartilhado permite que todos os providers usem a capacidade disponível", async () => {
  const meta = { id: "nuvio-guide-fair-budget", links: [{ category: "channel", name: "ESPN" }] };
  const calls = { "fenix-tv": 0, "froststream": 0, "ntc-tv": 0, "bsweb-tv": 0 };
  const config = { providers: Object.keys(calls).map((id) => ({
    id, name: id, enabled: true, baseUrlEnv: id.toUpperCase().replace(/-/g, "_") + "_BASE",
    channelMap: { ESPN: Array.from({ length: 30 }, (_, index) => id + ":" + index) },
    cacheTtlSeconds: 0
  })) };
  const env = { ASSETS: { fetch: async () => Response.json({ meta }) } };
  for (const provider of config.providers) env[provider.baseUrlEnv] = "https://provider.example";
  const response = await handleStreamRequest(
    new Request("https://worker.example/stream/channel/nuvio-guide-fair-budget.json"),
    env,
    {
      config, cache: null,
      fetchImpl: async (url) => {
        const path = new URL(url).pathname;
        const id = Object.keys(calls).find((key) => path.includes(key));
        if (id) calls[id] += 1;
        return Response.json({ streams: [{ url: "https://cdn.example/" + (id ?? "unknown") + ".m3u8" }] });
      }
    }
  );
  assert.equal(response.status, 200);
  assert.ok(Object.values(calls).every((count) => count > 0));
  assert.ok(Object.values(calls).reduce((total, count) => total + count, 0) <= 45);
});

test("NTC TV aceita manifesto JSON com BOM e envelope manifest", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"], channelMap: { ESPN: ["ESPN"] }
  };
  const requested = [];
  const result = await fetchProviderStreams(provider, [{ name: "ESPN" }], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) {
        return new Response(String.fromCharCode(0xFEFF) + '{"manifest":{"catalogs":[{"type":"tv","id":"live"}]}}', {
          status: 200, headers: { "content-type": "text/plain" }
        });
      }
      if (path === "/catalog/tv/live.json") return Response.json({ metas: [{ id: "tv:espn", name: "ESPN" }] });
      if (path.includes("/stream/")) {
        requested.push(path);
        return Response.json({ streams: [{ url: "https://cdn.example/espn.m3u8" }] });
      }
      throw new Error("Unexpected NTC endpoint " + path);
    }
  });
  assert.deepEqual(requested, ["/stream/tv/tv:espn.json"]);
  assert.equal(result.length, 1);
});


test("fingerprint de cache muda quando a versão do build muda", async () => {
  const keys = [];
  const meta = { id: "nuvio-guide-build-fingerprint", links: [] };
  const cache = { match: async (request) => { keys.push(new URL(request.url).pathname); return null; }, put: async () => {} };
  const request = new Request("https://worker.example/stream/channel/nuvio-guide-build-fingerprint.json");
  const env = { ASSETS: { fetch: async () => Response.json({ meta }) }, BUILD_VERSION: "build-a" };
  const options = { config: { version: 1, providers: [] }, cache, providerFetcher: async () => [] };
  await handleStreamRequest(request, env, options);
  env.BUILD_VERSION = "build-b";
  await handleStreamRequest(request, env, options);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  assert.ok(keys.every((key) => key.includes("/v5/")));
});


test("providers com catálogo resolvem automaticamente canais escalados sem alias pré-configurado", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true, baseUrlEnv: "NTCTV_ADDON_BASE_URL",
    resolveChannelIdsFromCatalog: true, catalogTypes: ["tv"], channelMap: {}
  };
  const requested = [];
  const result = await fetchProviderStreams(provider, [{ name: "Canal Regional 24" }], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) return Response.json({
        catalogs: [{ type: "tv", id: "live" }]
      });
      if (path === "/catalog/tv/live.json") return Response.json({
        metas: [{ id: "tv:regional-24", name: "Canal Regional 24" }]
      });
      if (path.includes("/stream/")) {
        requested.push(path);
        return Response.json({ streams: [{ url: "https://cdn.example/regional-24.m3u8" }] });
      }
      throw new Error("Unexpected endpoint " + path);
    }
  });
  assert.deepEqual(requested, ["/stream/tv/tv:regional-24.json"]);
  assert.equal(result.length, 1);
});



test("Bsweb TV mantém variantes numeradas Disney mesmo com alias Disney+", async () => {
  const provider = {
    id: "bsweb-tv", name: "Bsweb TV", enabled: true,
    baseUrlEnv: "BSWEBTV_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true,
    catalogTypes: ["tv"], channelMap: { "DISNEY+": ["Disney", "Disney 02", "Disney 03", "Disney 04", "Disney 05", "Disney 06"] }
  };
  const requested = [];
  const result = await fetchProviderStreams(provider, [{ name: "DISNEY+" }], {
    BSWEBTV_ADDON_BASE_URL: "https://bsweb.example"
  }, {
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) return Response.json({ catalogs: [{ type: "tv", id: "live" }] });
      if (path === "/catalog/tv/live.json") return Response.json({ metas: [
        { id: "bsweb:disney", name: "Disney" },
        ...[2, 3, 4, 5, 6].map((number) => ({ id: "bsweb:disney" + number, name: "Disney 0" + number }))
      ] });
      if (path.startsWith("/stream/")) {
        requested.push(path);
        return Response.json({ streams: [{ url: "https://cdn.example/" + encodeURIComponent(path) + ".m3u8" }] });
      }
      throw new Error("Unexpected Bsweb endpoint: " + path);
    }
  });
  assert.equal(result.length, 6);
  assert.equal(requested.length, 6);
  assert.ok(requested.some((path) => path.includes("disney6")));
});


test("cache hit preserva observabilidade original por provider", async () => {
  const meta = { id: "nuvio-guide-observability-cache", links: [{ category: "channel", name: "ESPN" }] };
  const config = { providers: [{
    id: "fenix-tv", name: "Fenix TV", enabled: true, baseUrlEnv: "FENIX_BASE",
    channelMap: {}, cacheTtlSeconds: 30
  }] };
  const env = { ASSETS: { fetch: async () => Response.json({ meta }) }, FENIX_BASE: "https://fenix.example" };
  const stored = new Map();
  const cache = {
    match: async (request) => stored.get(request.url)?.clone() ?? null,
    put: async (request, response) => { stored.set(request.url, response.clone()); }
  };
  let providerCalls = 0;
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args.join(" "));
  try {
    const options = {
      config, cache,
      providerFetcher: async (_provider, _entries, _env, { metrics }) => {
        providerCalls += 1;
        metrics.matchedChannelIds = ["fenix:espn"];
        return [{ url: "https://cdn.example/espn.m3u8" }];
      }
    };
    const url = "https://worker.example/stream/channel/nuvio-guide-observability-cache.json";
    await handleStreamRequest(new Request(url), env, options);
    const second = await handleStreamRequest(new Request(url), env, options);
    assert.equal(second.status, 200);
    assert.equal(providerCalls, 1);
    const event = logs.map((line) => {
      const at = line.indexOf("{");
      try { return at >= 0 ? JSON.parse(line.slice(at)) : null; } catch { return null; }
    }).find((item) => item?.event === "channel_provider_observability" && item.cacheHit === true);
    assert.ok(event);
    assert.deepEqual(event.providers["fenix-tv"].matchedChannelIds, ["fenix:espn"]);
    assert.equal(event.providers["fenix-tv"].subrequests.used, 0);
    assert.equal(event.providers["fenix-tv"].error, null);
    assert.ok(event.subrequests.used >= 1);
  } finally {
    console.log = originalLog;
  }
});



test("cache ignora BUILD_VERSION fixa e invalida a geração após cada deploy Cloudflare", async () => {
  const keys = [];
  const meta = { id: "nuvio-guide-cf-version-cache", links: [] };
  const cache = {
    match: async (request) => { keys.push(new URL(request.url).pathname); return null; },
    put: async () => {}
  };
  const request = new Request("https://worker.example/stream/channel/nuvio-guide-cf-version-cache.json");
  const env = {
    ASSETS: { fetch: async () => Response.json({ meta }) },
    BUILD_VERSION: "static-build-value",
    CF_VERSION_METADATA: { id: "cloudflare-deploy-a" }
  };
  const options = { config: { version: 1, providers: [] }, cache, providerFetcher: async () => [] };
  await handleStreamRequest(request, env, options);
  env.CF_VERSION_METADATA.id = "cloudflare-deploy-b";
  await handleStreamRequest(request, env, options);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  assert.ok(keys.every((key) => key.includes("/__worker_cache/v5/")));
});


test("provider sem correspondência registra motivo explícito na métrica", async () => {
  const provider = {
    id: "ntc-tv", name: "NTC TV", enabled: true,
    baseUrlEnv: "NTCTV_ADDON_BASE_URL", resolveChannelIdsFromCatalog: true,
    catalogTypes: ["tv"], channelMap: { ESPN: ["ESPN HD"] }
  };
  const metrics = { matchedChannelIds: [], error: null };
  await fetchProviderStreams(provider, [{ name: "ESPN" }], {
    NTCTV_ADDON_BASE_URL: "https://ntc.example"
  }, {
    metrics,
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/manifest.json")) return Response.json({ catalogs: [{ type: "tv", id: "live" }] });
      if (path === "/catalog/tv/live.json") return Response.json({ metas: [{ id: "tv:globo", name: "Globo" }] });
      if (path === "/catalog/tv/live/skip=1.json") return Response.json({ metas: [] });
      throw new Error("Unexpected NTC endpoint: " + path);
    }
  });
  assert.deepEqual(metrics.matchedChannelIds, []);
  assert.equal(metrics.error, "no_catalog_channel_matches");
});
