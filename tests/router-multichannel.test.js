import test from "node:test";
import assert from "node:assert/strict";
import { handleStreamRequest } from "../worker/router.js";

function makeMeta() {
  return { id: "nuvio-guide-multi-channel-test", links: [
    { name: "ESPN", category: "channel" },
    { name: "SPORTV", category: "channel" }
  ] };
}
function makeProvider(id) {
  return { id, enabled: true, baseUrlEnv: id.toUpperCase().replace(/-/g, "_") + "_URL",
    cacheTtlSeconds: 15 };
}
async function requestMatch(providers, providerFetcher) {
  const assets = { fetch: async () => new Response(JSON.stringify({ meta: makeMeta() }), {
    status: 200, headers: { "content-type": "application/json" }
  }) };
  const response = await handleStreamRequest(
    new Request("https://worker.example/stream/channel/nuvio-guide-multi-channel-test.json"),
    { ASSETS: assets }, {
      cache: null, config: { version: "test", providers }, mappings: {}, providerFetcher
    }
  );
  assert.equal(response.status, 200);
  return response.json();
}

test("dois canais escalados retornam ambos os streams no mesmo provedor", async () => {
  const provider = makeProvider("fenix-tv");
  const result = await requestMatch([provider], async (current, channels, _env, { budget }) => {
    const streams = [];
    for (const channel of channels) {
      const response = await budget.run("stream:" + current.id + ":" + channel.name,
        current.id, async () => ({ ok: true }), current.id + "|" + channel.name);
      if (!response?.budgetSkipped) streams.push({
        // Deliberately identical URL/name/title: only channel identity keeps
        // the two scheduled channels from being deduplicated into one result.
        url: "https://fenix.example/shared",
        name: "Fenix TV", title: "Transmissão ao vivo",
        _nuvioGuideIdentity: current.id + "|" + channel.name
      });
    }
    return streams;
  });
  assert.equal(result.streams.length, 2);
});

test("dois canais escalados retornam streams de provedores diferentes", async () => {
  const providers = [makeProvider("fenix-tv"), makeProvider("froststream")];
  const result = await requestMatch(providers, async (current, channels, _env, { budget }) => {
    const channel = current.id === "fenix-tv" ? channels[0] : channels[1];
    const response = await budget.run("stream:" + current.id + ":" + channel.name,
      current.id, async () => ({ ok: true }), current.id + "|" + channel.name);
    return response?.budgetSkipped ? [] : [{
      url: "https://" + current.id + ".example/" + channel.name.toLowerCase(),
      name: current.id, title: channel.name,
      _nuvioGuideIdentity: current.id + "|" + channel.name
    }];
  });
  assert.deepEqual(result.streams.map((stream) => stream.title).sort(), ["ESPN", "SPORTV"]);
});

test("descoberta de catálogo preserva orçamento para consultar o segundo canal", async () => {
  const provider = makeProvider("fenix-tv");
  let catalogRequests = 0;
  const result = await requestMatch([provider], async (current, channels, _env, { budget }) => {
    for (let index = 0; index < 60; index += 1) {
      const response = await budget.run("catalog:" + index, current.id,
        async () => ({ ok: true }), current.id + "|catalog");
      if (response?.budgetSkipped) break;
      catalogRequests += 1;
    }
    const streams = [];
    for (const channel of channels) {
      const response = await budget.run("stream:" + current.id + ":" + channel.name,
        current.id, async () => ({ ok: true }), current.id + "|" + channel.name);
      if (!response?.budgetSkipped) streams.push({
        url: "https://fenix.example/" + channel.name.toLowerCase(),
        name: "Fenix TV", title: channel.name,
        _nuvioGuideIdentity: current.id + "|" + channel.name
      });
    }
    return streams;
  });
  assert.ok(catalogRequests > 0);
  assert.deepEqual(result.streams.map((stream) => stream.title).sort(), ["ESPN", "SPORTV"]);
});

test("integra canais reais com snapshot parcial e resolve o segundo por aliases do catálogo", async () => {
  const provider = {
    id: "froststream",
    name: "FrostStream",
    enabled: true,
    baseUrlEnv: "FROSTSTREAM_ADDON_BASE_URL",
    streamType: "channel",
    catalogTypes: ["channel", "tv"],
    resolveChannelIdsFromCatalog: true,
    timeoutMs: 2500,
    cacheTtlSeconds: 15,
    channelMap: {
      "DISNEY+": [
        "Disney+ 01", "Disney+ 02", "Disney+ 03", "Disney+ 04",
        "Disney+ 05", "Disney", "Disney 02", "Disney 03", "Disney 04",
        "Disney 05", "Disney 06"
      ]
    }
  };
  const meta = {
    id: "nuvio-guide-2026-12-22-1545-braga-x-academico-viseu-campeonato-portugues",
    links: [
      {
        name: "ESPN 4 (Fenix TV)",
        category: "addon-channel",
        ids: ["tv:fenix:espn4"],
        providerMappings: {
          froststream: [{ id: "rdc:espn4", streamType: "tv" }]
        }
      },
      {
        name: "Disney+ (Fenix TV)",
        category: "addon-channel",
        ids: ["tv:fenix:disneyplus01", "tv:fenix:disneyplus02"],
      }
    ]
  };
  const assets = {
    fetch: async () => new Response(JSON.stringify({ meta }), {
      status: 200, headers: { "content-type": "application/json" }
    })
  };
  const requested = [];
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    requested.push(path);
    if (path.endsWith("/manifest.json")) {
      return Response.json({
        resources: ["catalog", "meta", "stream"],
        types: ["channel"],
        catalogs: [{ type: "channel", id: "live" }]
      });
    }
    if (path.endsWith("/catalog/channel/live.json")) {
      return Response.json({ metas: [
        { id: "rdc:disneyplus01", name: "Disney+ 01" },
        { id: "rdc:unrelated", name: "Outro canal" }
      ] });
    }
    if (path.endsWith("/stream/tv/rdc:espn4.json")) {
      return Response.json({ streams: [{
        url: "https://cdn.example/espn4.m3u8", name: "FrostStream", title: "ESPN 4"
      }] });
    }
    if (path.endsWith("/stream/channel/rdc:disneyplus01.json")) {
      return Response.json({ streams: [{
        url: "https://cdn.example/disneyplus01.m3u8", name: "FrostStream", title: "Disney+ 01"
      }] });
    }
    return new Response("Not found", { status: 404 });
  };
  const response = await handleStreamRequest(
    new Request("https://worker.example/stream/channel/" + meta.id + ".json"),
    { ASSETS: assets, FROSTSTREAM_ADDON_BASE_URL: "https://frost.example" },
    { cache: null, config: { version: "test", providers: [provider] }, mappings: {}, fetchImpl }
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.streams.map((stream) => stream.title).sort(), ["Disney+ 01", "ESPN 4"]);
  assert.ok(requested.includes("/catalog/channel/live.json"), "canal sem snapshot precisa consultar catálogo");
  assert.ok(requested.includes("/stream/tv/rdc:espn4.json"), "canal com snapshot precisa manter consulta direta");
  assert.ok(requested.includes("/stream/channel/rdc:disneyplus01.json"), "alias do segundo canal precisa ser resolvido e consultado");
});
