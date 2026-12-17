import test from "node:test";
import assert from "node:assert/strict";
import { normalizeChannelName, getChannelNamesFromMeta, getChannelEntriesFromMeta } from "../worker/utils/normalize-channel.js";
import { validateAndDedupeStreams } from "../worker/utils/validate-stream.js";
import { fetchProviderStreams, buildProviderStreamUrl } from "../worker/providers/provider-adapter.js";
import { handleStreamRequest } from "../worker/router.js";

test("normaliza acentos, caixa e espaços preservando + e !", () => {
  assert.equal(normalizeChannelName("  cazétv  "), "CAZETV");
  assert.equal(normalizeChannelName("RedeTV!"), "REDETV!");
  assert.equal(normalizeChannelName("SPORTV+"), "SPORTV+");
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

test("valida streams HTTP(S) e deduplica URLs", () => {
  const streams = validateAndDedupeStreams([
    { url: "https://cdn.example/live.m3u8", name: "A" },
    { url: "https://cdn.example/live.m3u8", name: "duplicado" },
    { url: "javascript:alert(1)" },
    { url: "https://user:pass@cdn.example/live.m3u8" },
    { url: "http://cdn.example/other.m3u8", title: "B" }
  ]);
  assert.equal(streams.length, 2);
  assert.deepEqual(streams.map((item) => item.url), [
    "https://cdn.example/live.m3u8", "http://cdn.example/other.m3u8"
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
  assert.equal(inspected.streams.length, 1);
  assert.deepEqual(inspected.streams[0].behaviorHints, {
    proxyHeaders: { request: { Referer: "https://origin.example/" } }
  });
  assert.deepEqual(inspected.rejected, {
    invalidObject: 0, missingUrl: 1, invalidUrl: 0,
    unsupportedProtocol: 1, credentials: 0, duplicate: 1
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
  assert.deepEqual(frost.channelMap.CAZETV, ["Caze TV", "Caze TV 2", "Caze TV 3"]);
  assert.deepEqual(frost.channelMap["PARAMOUNT+"], ["Paramount+", "Paramount+ 2", "Paramount+ 3", "Paramount+ 4"]);
  assert.deepEqual(frost.channelMap.SPORTYNET, ["SportyNet", "SportyNet+ 1", "SportyNet+ 2", "SportyNet+ 3"]);
  for (const unavailable of ["APPLE TV", "DAZN", "ESPN 5", "SPORTV 4", "SPORTV+", "YOUTUBE"]) {
    assert.equal(Object.hasOwn(frost.channelMap, unavailable), false, unavailable);
  }
});

test("FrostStream usa Secret com prefixo de usuário, remove manifest e agrega com Fenix sem duplicar", async () => {
  const meta = { links: [
    { category: "channel", name: "CazéTV" },
    { category: "channel", name: "BandSports" }
  ] };
  const env = {
    FENIX_ADDON_BASE_URL: "https://fenix.example/fenix-user",
    FROSTSTREAM_ADDON_BASE_URL: "https://frost.example/usr_private/manifest.json"
  };
  env.ASSETS = { fetch: async () => Response.json({ meta }) };
  const config = { providers: [
    {
      id: "fenix-tv", name: "Fenix TV", enabled: true,
      baseUrlEnv: "FENIX_ADDON_BASE_URL", streamType: "tv",
      channelMap: { CAZETV: ["tv:fenix:cazetv"], BANDSPORTS: ["tv:fenix:bandsports"] }
    },
    {
      id: "froststream", name: "FrostStream", enabled: true,
      baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL", streamType: "tv",
      channelMap: { CAZETV: ["Caze TV", "Caze TV 2", "Caze TV 3"], BANDSPORTS: ["Band Sports"] }
    }
  ] };
  const requested = [];
  const response = await handleStreamRequest(
    new Request("https://nuvio-guide.example/stream/channel/nuvio-guide-frost-test.json"),
    env,
    {
      config, cache: null,
      fetchImpl: async (url) => {
        requested.push(String(url));
        if (String(url).includes("frost.example")) {
          const id = decodeURIComponent(new URL(url).pathname.split("/").pop().replace(/\.json$/, ""));
          if (id === "Caze TV 2") return Response.json({ streams: [{
            url: "https://cdn.example/shared.m3u8",
            title: "Caze alternate",
            behaviorHints: { proxyHeaders: { request: { Referer: "https://origin.example/" } } }
          }] });
          return Response.json({ streams: [{ url: "https://cdn.example/frost-" + encodeURIComponent(id) + ".m3u8" }] });
        }
        return Response.json({ streams: [{ url: "https://cdn.example/shared.m3u8", title: "Fenix copy" }] });
      }
    }
  );
  assert.ok(requested.includes("https://frost.example/usr_private/stream/tv/Caze%20TV%202.json"));
  assert.ok(requested.includes("https://frost.example/usr_private/stream/tv/Band%20Sports.json"));
  const body = await response.json();
  assert.equal(body.streams.filter((stream) => stream.url === "https://cdn.example/shared.m3u8").length, 1);
  const shared = body.streams.find((stream) => stream.url === "https://cdn.example/shared.m3u8");
  assert.deepEqual(shared.behaviorHints, {
    proxyHeaders: { request: { Referer: "https://origin.example/" } }
  });
  assert.ok(body.streams.some((stream) => stream.name === "FrostStream"));
  assert.ok(body.streams.some((stream) => stream.name === "Fenix TV"));
});
