import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { loadTvAddonMappings, loadProviderSourceLimits, resolveEventStreams, normalizeManifestChannelName, getChannelQualityRank, resolveRemoteChannelStreams, buildRemoteStreamsMapForEvents, normalizeLookupKey, writeResolvedStreamsFiles, formatStreamDisplayTitle, loadTvAddonPriority, sortResolvedStreams, sanitizeStreamDisplayText } from "./tv-addon-resolver.js";

test("carrega config/tv-addon-mappings.json com o NTC TV e trata canais indisponíveis", () => {
  const addons = loadTvAddonMappings();
  assert.ok(Array.isArray(addons));
  const ntc = addons.find((a) => a.id === "ntctv");
  assert.ok(ntc, "Deve encontrar o addon ntctv");
  assert.equal(ntc.name, "NTC TV");
  assert.equal(ntc.enabled, true);
  assert.deepEqual(ntc.channelMap.get("sportynet"), [
    "SportyNet 01",
    "SportyNet 02",
    "SportyNet 03",
    "SportyNet 04",
    "SportyNet 05"
  ]);
  assert.deepEqual(ntc.channelMap.get("youtube"), []);
  assert.deepEqual(ntc.channelMap.get("espn"), ["ESPN FHD", "ESPN HD", "ESPN SD"]);
  assert.deepEqual(ntc.channelMap.get("espn 2"), ["ESPN 2 FHD", "ESPN 2 HD", "ESPN 2 SD"]);
  assert.ok(ntc.channelMap.get("sbt").includes("BR: SBT SP FHD"));
  assert.ok(ntc.channelMap.get("sportv").includes("Sportv 1 SD"));
  assert.deepEqual(ntc.channelMap.get("disney plus"), []);
  assert.deepEqual(ntc.channelMap.get("hbo max"), [], "HBO MAX deve ser tratado como indisponível");
  assert.deepEqual(ntc.channelMap.get("apple tv"), [], "APPLE TV deve ser tratado como indisponível");
  assert.deepEqual(ntc.channelMap.get("ge tv"), ["GE TV FHD", "GE TV HD", "GE TV SD"]);
  assert.deepEqual(ntc.channelMap.get("cazetv"), ["Cazé TV 01", "Cazé TV 02", "Cazé TV 03", "Cazé TV 04", "Cazé TV 05"]);
  assert.deepEqual(ntc.channelMap.get("cazetv"), ["Cazé TV 01", "Cazé TV 02", "Cazé TV 03", "Cazé TV 04", "Cazé TV 05"]);
});


test("resolve variantes GE TV explicitamente configuradas preservando a identidade do canal", async () => {
  const addon = {
    id: "ntctv",
    name: "NTC TV",
    manifestUrl: "https://ntcstudios.com.br/ntctv/manifest.json"
  };
  const entries = ["FHD", "HD", "SD"].map((quality) => ({
    id: `ge-tv-${quality.toLowerCase()}`,
    type: "channel",
    name: `GE TV ${quality}`,
    streams: [{ url: `https://stream.test/ge-tv-${quality.toLowerCase()}.m3u8` }]
  }));
  const resolved = await resolveRemoteChannelStreams(addon, "GE TV FHD", entries, { preserveRegion: true });
  assert.deepEqual(resolved.map((stream) => [stream.channelVariantName, stream.qualityRank]), [
    ["GE TV FHD", 4],
    ["GE TV HD", 3],
    ["GE TV SD", 2]
  ]);
});

test("resolve as cinco variantes confirmadas de CazéTV no NTC TV", async () => {
  const addon = {
    id: "ntctv",
    name: "NTC TV",
    manifestUrl: "https://ntcstudios.com.br/ntctv/manifest.json"
  };
  const variants = [1, 2, 3, 4, 5].map((number) => ({
    id: `caze-tv-${String(number).padStart(2, "0")}`,
    type: "channel",
    name: `Cazé TV ${String(number).padStart(2, "0")}`,
    streams: [{ url: `https://stream.test/caze-tv-${String(number).padStart(2, "0")}.m3u8` }]
  }));
  const configured = loadTvAddonMappings().find((entry) => entry.id === "ntctv").channelMap.get("cazetv");
  assert.deepEqual(configured, variants.map((entry) => entry.name));
  const resolved = await Promise.all(variants.map((entry) =>
    resolveRemoteChannelStreams(addon, entry.name, [entry], { preserveRegion: true })
  ));
  assert.deepEqual(resolved.flat().map((stream) => [stream.channelVariantName, stream.url]), variants.map((entry) => [
    entry.name, entry.streams[0].url
  ]));
});

test("reflete a lista oficial NTC TV, incluindo ESPN 5/6, nulls e variantes sem duplicatas", () => {
  const ntc = loadTvAddonMappings().find((addon) => addon.id === "ntctv");
  assert.deepEqual(ntc.channelMap.get("espn 5"), ["ESPN 5 FHD", "ESPN 5 HD", "ESPN 5 SD"]);
  assert.deepEqual(ntc.channelMap.get("espn 6"), ["ESPN 6 FHD", "ESPN 6 HD", "ESPN 6 SD"]);
  assert.deepEqual(ntc.channelMap.get("sportv 2"), ["BR: SporTV 2 UHD", "Sportv HD", "Sportv SD"]);
  assert.deepEqual(ntc.channelMap.get("record"), ["BR: Record SP UHD", "RECORD SÃO PAULO FHD", "RECORD SÃO PAULO HD"]);
  assert.deepEqual(ntc.channelMap.get("premiere"), ["PREMIERE CLUBES FHD", "PREMIERE CLUBES HD", "PREMIERE CLUBES SD"]);
  assert.deepEqual(ntc.channelMap.get("nsports"), ["Nsports FHD"]);
  assert.deepEqual(ntc.channelMap.get("sportv"), ["BR: SporTV UHD", "Sportv 1 FHD", "Sportv 1 HD", "Sportv 1 SD"]);
  assert.deepEqual(ntc.channelMap.get("sportynet"), ["SportyNet 01", "SportyNet 02", "SportyNet 03", "SportyNet 04", "SportyNet 05"]);
  for (const key of ["cultura pa", "esporte interativo", "paulistao play", "conmebol tv", "disney plus", "sportv plus", "sportynet plus", "youtube"]) {
    assert.deepEqual(ntc.channelMap.get(key), [], `Canal indisponível deve permanecer null: ${key}`);
  }
  assert.deepEqual(ntc.channelMap.get("hbo max"), []);
  assert.deepEqual(ntc.channelMap.get("ge tv"), ["GE TV FHD", "GE TV HD", "GE TV SD"]);
  for (const targets of ntc.channelMap.values()) {
    assert.equal(new Set(targets).size, targets.length, "Não deve haver variantes duplicadas na mesma entrada");
  }
});

test("cruza os canais da partida com o NTC TV e monta abas Todos e por addon", () => {
  const ntc = loadTvAddonMappings().find((addon) => addon.id === "ntctv");
  const result = resolveEventStreams({
    id: "match-1",
    title: "Time A x Time B",
    channels: [
      { name: "SPORTYNET" },
      { name: "YOUTUBE (ESPN BRASIL)" }
    ]
  }, { mappings: [ntc] });

  assert.equal(result.hasStreams, true);
  assert.equal(result.playButtonLabel, "Reproduzir");
  assert.equal(result.streams.length, 5);
  assert.deepEqual(
    result.streams.map((s) => s.channelName),
    ["SportyNet 01", "SportyNet 02", "SportyNet 03", "SportyNet 04", "SportyNet 05"]
  );
  assert.deepEqual(result.unmatchedChannels, ["YouTube (ESPN Brasil)"]);
  assert.deepEqual(
    result.tabs.map((t) => [t.id, t.label, t.count]),
    [
      ["all", "Todos", 5],
      ["ntctv", "NTC TV", 5]
    ]
  );
});

test("retorna Reprodução indisponível quando nenhum addon mapeado oferece os canais da partida", () => {
  const ntc = loadTvAddonMappings().find((addon) => addon.id === "ntctv");
  const result = resolveEventStreams({
    id: "match-2",
    title: "Time C x Time D",
    channels: [{ name: "DISNEY+" }, { name: "HBO MAX" }]
  }, { mappings: [ntc] });

  assert.equal(result.hasStreams, false);
  assert.equal(result.playButtonLabel, "Reprodução indisponível");
  assert.equal(result.streams.length, 0);
  assert.deepEqual(result.tabs, [{ id: "all", label: "Todos", count: 0, streams: [] }]);
  assert.deepEqual(result.unmatchedChannels, ["Disney+", "HBO Max"]);
});

test("agrega múltiplos addons habilitados mantendo abas individuais separadas", () => {
  const customMappings = [
    {
      id: "ntctv",
      name: "NTC TV",
      manifestUrl: "https://ntcstudios.com.br/ntctv/manifest.json",
      enabled: true,
      channelMap: new Map([["premiere", ["PREMIERE CLUBES FHD"]]])
    },
    {
      id: "tvvio",
      name: "TVvio",
      manifestUrl: "https://tvvio.megaembed-frost.workers.dev/manifest.json?v=2.1.0&probe=1",
      enabled: true,
      channelMap: new Map([["premiere", ["Premiere 1 FHD"]]])
    }
  ];

  const result = resolveEventStreams(
    {
      id: "match-3",
      title: "Time E x Time F",
      channels: [{ name: "PREMIERE" }]
    },
    { mappings: customMappings }
  );

  assert.equal(result.hasStreams, true);
  assert.equal(result.streams.length, 2);
  assert.deepEqual(
    result.tabs.map((t) => [t.id, t.label, t.count]),
    [
      ["all", "Todos", 2],
      ["ntctv", "NTC TV", 1],
      ["tvvio", "TVvio", 1]
    ]
  );
});


test("normaliza prefixos BR, afiliadas, regiões e tags de qualidade sem perder o canal", () => {
  for (const value of ["GLOBO SP FHD", "Globo SP HD", "Globo TV RPC HD", "Globo RPC", "TV Globo SP UHD"]) {
    assert.equal(normalizeManifestChannelName(value), "globo", value);
  }
  for (const value of ["BR: SBT SP FHD", "BR: SBT SP HD", "BR: SBT HD", "BR: SBT SD"]) {
    assert.equal(normalizeManifestChannelName(value), "sbt", value);
  }
  assert.equal(normalizeManifestChannelName("ESPN 5 FHD"), "espn 5");
  assert.equal(normalizeManifestChannelName("ESPN 6 HD"), "espn 6");
  assert.notEqual(normalizeManifestChannelName("ESPN 5 HD"), normalizeManifestChannelName("ESPN 6 HD"));
});

test("classifica a prioridade de qualidade em 4K/UHD, FHD, HD, SD e sem tag", () => {
  assert.deepEqual(
    ["ESPN", "ESPN SD", "ESPN HD", "ESPN FHD", "ESPN UHD", "ESPN 4K"].map(getChannelQualityRank),
    [1, 2, 3, 4, 5, 6]
  );
});

test("retorna todas as qualidades reproduzíveis em ordem e remove URLs duplicadas", async () => {
  const addon = { id: "quality", manifestUrl: "https://example.test/manifest.json" };
  const entries = [
    { id: "hd", type: "channel", name: "SBT HD", streams: [{ url: "https://stream.test/hd.m3u8" }] },
    { id: "sd", type: "channel", name: "SBT SD", streams: [{ url: "https://stream.test/sd.m3u8" }] },
    { id: "fhd", type: "channel", name: "SBT FHD", streams: [{ url: "https://stream.test/fhd.m3u8" }] },
    { id: "uhd", type: "channel", name: "SBT UHD", streams: [{ url: "https://stream.test/uhd.m3u8" }] },
    { id: "duplicate", type: "channel", name: "SBT HD backup", streams: [{ url: "https://stream.test/hd.m3u8" }] },
    { id: "other", type: "channel", name: "Record SP FHD", streams: [{ url: "https://stream.test/record.m3u8" }] }
  ];
  const resolved = await resolveRemoteChannelStreams(addon, "SBT", entries);
  assert.deepEqual(resolved.map((stream) => [stream.channelVariantName, stream.qualityRank, stream.url]), [
    ["SBT UHD", 5, "https://stream.test/uhd.m3u8"],
    ["SBT FHD", 4, "https://stream.test/fhd.m3u8"],
    ["SBT HD", 3, "https://stream.test/hd.m3u8"],
    ["SBT SD", 2, "https://stream.test/sd.m3u8"]
  ]);
});

test("mapeamento explícito preserva a praça e não aceita afiliada de outro estado", async () => {
  const addon = { id: "ntctv", manifestUrl: "https://example.test/manifest.json" };
  const entries = [
    { id: "sbt-rj", type: "channel", name: "BR: SBT RJ FHD", streams: [{ url: "https://stream.test/sbt-rj.m3u8" }] },
    { id: "sbt-sp-hd", type: "channel", name: "BR: SBT SP HD", streams: [{ url: "https://stream.test/sbt-sp-hd.m3u8" }] },
    { id: "sbt-sp-fhd", type: "channel", name: "BR: SBT SP FHD", streams: [{ url: "https://stream.test/sbt-sp-fhd.m3u8" }] }
  ];
  const resolved = await resolveRemoteChannelStreams(addon, "BR: SBT SP FHD", entries, { preserveRegion: true });
  assert.deepEqual(resolved.map((stream) => stream.channelVariantName), [
    "BR: SBT SP FHD", "BR: SBT SP HD"
  ]);
  assert.ok(resolved.every((stream) => !stream.url.includes("sbt-rj")));
});

test("descoberta automática continua ignorando tokens regionais quando não há mapeamento", async () => {
  const addon = { id: "discover", manifestUrl: "https://example.test/manifest.json" };
  const entries = [
    { id: "sbt-rj", type: "channel", name: "BR: SBT RJ FHD", streams: [{ url: "https://stream.test/sbt-rj.m3u8" }] }
  ];
  const resolved = await resolveRemoteChannelStreams(addon, "SBT", entries);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].url, "https://stream.test/sbt-rj.m3u8");
});

test("rejeita falsos positivos entre canais numerados ou nomes apenas parcialmente semelhantes", async () => {
  const addon = { id: "strict", manifestUrl: "https://example.test/manifest.json" };
  const entries = [
    { id: "espn6", type: "channel", name: "ESPN 6 HD", streams: [{ url: "https://stream.test/6.m3u8" }] },
    { id: "sport", type: "channel", name: "Futebol HD", streams: [{ url: "https://stream.test/sport.m3u8" }] }
  ];
  assert.deepEqual(await resolveRemoteChannelStreams(addon, "ESPN 5", entries), []);
  assert.deepEqual(await resolveRemoteChannelStreams(addon, "Premiere", entries), []);
});

test("não cria stream reproduzível sintético quando o índice remoto confirma ausência do canal", () => {
  const addon = {
    id: "missing", name: "Addon sem canal", enabled: true,
    channelMap: new Map([[normalizeLookupKey("ESPN"), ["ESPN"]]])
  };
  const result = resolveEventStreams(
    { id: "match", title: "A x B", channels: ["ESPN"] },
    { mappings: [addon], remoteStreamsByAddon: new Map() }
  );
  assert.equal(result.hasStreams, false);
  assert.equal(result.streams.length, 0);
  assert.equal(result.tabs.length, 1);
});

test("descobre catálogos de tipos diferentes em múltiplos manifests", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  const payloads = new Map([
    ["https://one.test/manifest.json", { catalogs: [{ type: "channel", id: "sports" }, { type: "tv", id: "regional" }] }],
    ["https://one.test/catalog/channel/sports.json", {
      metas: [{ id: "espn", type: "channel", name: "ESPN FHD", streams: [{ url: "https://one.test/espn.m3u8" }] }]
    }],
    ["https://one.test/catalog/tv/regional.json", {
      metas: [{ id: "sbt", type: "tv", name: "BR: SBT SP HD", streams: [{ url: "https://one.test/sbt.m3u8" }] }]
    }],
    ["https://two.test/manifest.json", { catalogs: [{ type: "channel", id: "sports" }] }],
    ["https://two.test/catalog/channel/sports.json", {
      metas: [{ id: "espn", type: "channel", name: "ESPN UHD", streams: [{ url: "https://two.test/espn.m3u8" }] }]
    }],
    ["https://one.test/stream/channel/espn.json", { streams: [{ url: "https://one.test/espn.m3u8" }] }],
    ["https://one.test/stream/tv/sbt.json", { streams: [{ url: "https://one.test/sbt.m3u8" }] }],
    ["https://two.test/stream/channel/espn.json", { streams: [{ url: "https://two.test/espn.m3u8" }] }]
  ]);
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    const payload = payloads.get(String(url));
    return {
      ok: Boolean(payload), status: payload ? 200 : 404,
      text: async () => payload ? JSON.stringify(payload) : ""
    };
  };

  try {
    const mappings = [
      {
        id: "one", name: "One", manifestUrl: "https://one.test/manifest.json", enabled: true,
        channelMap: new Map([[normalizeLookupKey("ESPN"), ["ESPN"]], [normalizeLookupKey("SBT"), ["BR: SBT SP HD"]]])
      },
      {
        id: "two", name: "Two", manifestUrl: "https://two.test/manifest.json", enabled: true,
        channelMap: new Map([[normalizeLookupKey("ESPN"), ["ESPN"]]])
      }
    ];
    const map = await buildRemoteStreamsMapForEvents(
      [{ id: "match", channels: ["ESPN", "SBT"] }],
      { mappings, timeoutMs: 100 }
    );
    assert.equal(map.get("one::espn")[0].url, "https://one.test/espn.m3u8");
    assert.equal(map.get("one::sbt")[0].url, "https://one.test/sbt.m3u8");
    assert.equal(map.get("two::espn")[0].url, "https://two.test/espn.m3u8");
    assert.ok(requested.includes("https://one.test/catalog/channel/sports.json"));
    assert.ok(requested.includes("https://one.test/catalog/tv/regional.json"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("normaliza tags de qualidade/codec em qualquer posição sem apagar números de canal", () => {
  assert.equal(normalizeManifestChannelName("BR: ESPN 5 H.265 FHD"), "espn 5");
  assert.equal(normalizeManifestChannelName("SporTV 2 UHD H265"), "sportv 2");
  assert.equal(normalizeManifestChannelName("Premiere Clubes HD"), "premiere");
  assert.equal(normalizeManifestChannelName("ESPN 6 HD"), "espn 6");
});

test("aceita SporTV sem número como SporTV 1, mas mantém feeds numerados distintos", async () => {
  const addon = { id: "sportv", manifestUrl: "https://example.test/manifest.json" };
  const entries = [
    { id: "s1", type: "channel", name: "SporTV 1 FHD", streams: [{ url: "https://stream.test/s1.m3u8" }] },
    { id: "s2", type: "channel", name: "SporTV 2 FHD", streams: [{ url: "https://stream.test/s2.m3u8" }] },
    { id: "s3", type: "channel", name: "SporTV 3 FHD", streams: [{ url: "https://stream.test/s3.m3u8" }] }
  ];
  assert.deepEqual((await resolveRemoteChannelStreams(addon, "SporTV", entries)).map((s) => s.url), ["https://stream.test/s1.m3u8"]);
  assert.deepEqual((await resolveRemoteChannelStreams(addon, "SporTV 2", entries)).map((s) => s.url), ["https://stream.test/s2.m3u8"]);
  assert.deepEqual((await resolveRemoteChannelStreams(addon, "SporTV 3", entries)).map((s) => s.url), ["https://stream.test/s3.m3u8"]);
});

test("descobre canal não mapeado por igualdade estrita e respeita mapeamento explicitamente vazio", async () => {
  const originalFetch = globalThis.fetch;
  const payloads = new Map([
    ["https://discover.test/manifest.json", { catalogs: [{ type: "channel", id: "sports" }] }],
    ["https://discover.test/catalog/channel/sports.json", { metas: [
      { id: "band", type: "channel", name: "Band FHD", streams: [{ url: "https://discover.test/band.m3u8" }] },
      { id: "espn6", type: "channel", name: "ESPN 6 HD", streams: [{ url: "https://discover.test/espn6.m3u8" }] }
    ] }],
    ["https://discover.test/stream/channel/band.json", {
      streams: [{ url: "https://discover.test/band.m3u8" }]
    }]
  ]);
  globalThis.fetch = async (url) => {
    const data = payloads.get(String(url));
    return { ok: Boolean(data), status: data ? 200 : 404, text: async () => data ? JSON.stringify(data) : "" };
  };
  try {
    const addon = { id: "discover", name: "Discover", manifestUrl: "https://discover.test/manifest.json", enabled: true,
      channelMap: new Map([["espn 5", []]]) };
    const result = await buildRemoteStreamsMapForEvents([{ id: "match", channels: ["Band", "ESPN 5"] }],
      { mappings: [addon], timeoutMs: 100 });
    assert.equal(result.get("discover::band")[0].url, "https://discover.test/band.m3u8");
    assert.equal(result.has("discover::espn 5"), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("não duplica o mesmo stream quando aliases de SporTV apontam para o mesmo feed", () => {
  const addon = { id: "sportv", name: "SporTV", enabled: true,
    channelMap: new Map([["sportv", ["SporTV", "SporTV 1 FHD"]]]) };
  const remote = new Map([
    ["sportv::sportv", [{ url: "https://stream.test/sportv1.m3u8" }]],
    ["sportv::sportv 1", [{ url: "https://stream.test/sportv1.m3u8" }]]
  ]);
  const result = resolveEventStreams({ id: "m1", title: "A x B", channels: ["SporTV"] },
    { mappings: [addon], remoteStreamsByAddon: remote });
  assert.equal(result.streams.length, 1);
  assert.equal(result.tabs[1].count, 1);
});

test("resolveEventStreams consome canal descoberto e não ultrapassa mapeamento null", () => {
  const addon = { id: "discovery", name: "Discovery", enabled: true,
    channelMap: new Map([["espn 5", []]]) };
  const remote = new Map([["discovery::band", [{
    url: "https://stream.test/band.m3u8"
  }]]]);
  const result = resolveEventStreams({ id: "m2", title: "A x B", channels: ["Band", "ESPN 5"] },
    { mappings: [addon], remoteStreamsByAddon: remote });
  assert.equal(result.hasStreams, true);
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, "https://stream.test/band.m3u8");
  assert.deepEqual(result.unmatchedChannels, ["ESPN 5"]);
});

test("não transforma descoberta sem índice remoto em stream sintético", () => {
  const addon = { id: "discovery", name: "Discovery", enabled: true, channelMap: new Map() };
  const result = resolveEventStreams({ id: "m3", title: "A x B", channels: ["Band"] },
    { mappings: [addon] });
  assert.equal(result.hasStreams, false);
  assert.equal(result.streams.length, 0);
});

test("faz fallback de qualidade quando UHD não tem stream e HD tem endpoint reproduzível", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    if (String(url).endsWith("/stream/channel/uhd.json")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [] }) };
    }
    if (String(url).endsWith("/stream/channel/hd.json")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        streams: [{ url: "https://player.test/hd.m3u8", externalUrl: "https://player.test/hd" }]
      }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const addon = { id: "quality", manifestUrl: "https://quality.test/manifest.json" };
    const result = await resolveRemoteChannelStreams(addon, "SBT", [
      { id: "hd", type: "channel", name: "SBT HD", streams: null },
      { id: "uhd", type: "channel", name: "SBT UHD", streams: null }
    ], { timeoutMs: 100 });
    assert.deepEqual(result.map((stream) => [stream.channelVariantName, stream.qualityRank, stream.externalUrl]), [
      ["SBT HD", 3, "https://player.test/hd"]
    ]);
    assert.ok(requested.indexOf("https://quality.test/stream/channel/uhd.json") <
      requested.indexOf("https://quality.test/stream/channel/hd.json"));
  } finally { globalThis.fetch = originalFetch; }
});


test("integra entradas conhecidas do NTC TV, endpoints de stream e gravação dos payloads", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  const payloads = new Map([
    ["https://ntc-fixture.test/manifest.json", {
      catalogs: [{ type: "channel", id: "ntctv-live" }]
    }],
    ["https://ntc-fixture.test/catalog/channel/ntctv-live.json", {
      metas: [
        { id: "globo-fhd", type: "channel", name: "GLOBO SP FHD" },
        { id: "globo-hd", type: "channel", name: "Globo SP HD" },
        { id: "band-4k", type: "channel", name: "BR: Band SP 4K" },
        { id: "band-fhd", type: "channel", name: "BR: Band SP FHD" },
        { id: "band-sports-uhd", type: "channel", name: "BR: Band Sports UHD" },
        { id: "cultura", type: "channel", name: "TV CULTURA" },
        { id: "record-uhd", type: "channel", name: "BR: Record SP UHD" }
      ]
    }],
    ["https://ntc-fixture.test/stream/channel/globo-fhd.json", {
      streams: [{ url: "https://play.test/globo.m3u8" }]
    }],
    ["https://ntc-fixture.test/stream/channel/globo-hd.json", {
      streams: [{ ytId: "globo-hd-id" }]
    }],
    ["https://ntc-fixture.test/stream/channel/band-4k.json", { streams: [] }],
    ["https://ntc-fixture.test/stream/channel/band-fhd.json", {
      streams: [{ url: "https://play.test/band.m3u8", externalUrl: "https://play.test/band" }]
    }],
    ["https://ntc-fixture.test/stream/channel/band-sports-uhd.json", null],
    ["https://ntc-fixture.test/stream/channel/cultura.json", {
      streams: [{ url: "https://play.test/cultura.m3u8" }]
    }],
    ["https://ntc-fixture.test/stream/channel/record-uhd.json", {
      streams: [{ ytId: "record-uhd-youtube-id" }]
    }]
  ]);

  globalThis.fetch = async (url) => {
    const key = String(url);
    requested.push(key);
    const hasPayload = payloads.has(key);
    const payload = payloads.get(key);
    return {
      ok: hasPayload && payload !== null,
      status: hasPayload && payload !== null ? 200 : 404,
      text: async () => payload === null || !hasPayload ? "" : JSON.stringify(payload)
    };
  };

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-ntc-e2e-"));
  try {
    const mappings = loadTvAddonMappings().map((addon) => ({
      ...addon,
      manifestUrl: addon.id === "ntctv" ? "https://ntc-fixture.test/manifest.json" : addon.manifestUrl
    })).filter((addon) => addon.id === "ntctv");

    const events = [
      {
        id: "match-real-fixture",
        title: "Fixture com canais disponíveis",
        channels: ["GLOBO", "BAND", "BAND SPORTS", "TV CULTURA", "RECORD", "SPORTYNET", "TNT"]
      },
      {
        id: "match-no-playable-fixture",
        title: "Fixture sem streams reproduzíveis",
        channels: ["SPORTYNET", "TNT", "BAND SPORTS"]
      }
    ];

    const remoteStreamsByAddon = await buildRemoteStreamsMapForEvents(events, {
      mappings,
      timeoutMs: 100
    });

    assert.equal(remoteStreamsByAddon.get("ntctv::globo")[0].url, "https://play.test/globo.m3u8");
    assert.equal(remoteStreamsByAddon.get("ntctv::band")[0].externalUrl, "https://play.test/band");
    assert.equal(remoteStreamsByAddon.get("ntctv::tv cultura")[0].url, "https://play.test/cultura.m3u8");
    assert.equal(remoteStreamsByAddon.get("ntctv::record")[0].ytId, "record-uhd-youtube-id");
    assert.equal(remoteStreamsByAddon.has("ntctv::band sports"), false);
    for (let n = 1; n <= 5; n += 1) {
      assert.equal(remoteStreamsByAddon.has(`ntctv::sportynet 0${n}`), false);
    }
    assert.equal(remoteStreamsByAddon.has("ntctv::tnt 4k"), false);

    assert.ok(requested.includes("https://ntc-fixture.test/stream/channel/band-4k.json"));
    assert.ok(requested.includes("https://ntc-fixture.test/stream/channel/band-sports-uhd.json"));
    assert.ok(requested.includes("https://ntc-fixture.test/stream/channel/globo-hd.json"),
      "todas as qualidades devem ser consultadas quando existem variantes reproduzíveis");

    const resolved = events.map((event) => ({
      ...event,
      ...resolveEventStreams(event, { mappings, remoteStreamsByAddon })
    }));
    assert.equal(resolved[0].hasStreams, true);
    assert.deepEqual(
      resolved[0].streams.filter((stream) => stream.sourceChannel === "Globo").map((stream) => stream.title),
      ["Globo SP - FHD - NTC TV", "Globo SP - HD - NTC TV"]
    );
    assert.deepEqual(resolved[0].tabs.map((tab) => [tab.id, tab.count]), [
      ["all", 5], ["ntctv", 5]
    ]);
    assert.equal(resolved[1].hasStreams, false);
    assert.equal(resolved[1].streams.length, 0);
    assert.deepEqual(resolved[1].tabs.map((tab) => [tab.id, tab.count]), [["all", 0]]);

    const output = writeResolvedStreamsFiles(events, tempRoot, {
      mappings,
      remoteStreamsByAddon,
      type: "tv"
    });
    assert.equal(output.writtenCount, 1);
    const outputFile = path.join(tempRoot, "stream", "tv", "match-real-fixture.json");
    assert.equal(fs.existsSync(outputFile), true);
    const written = JSON.parse(fs.readFileSync(outputFile, "utf8"));
    assert.equal(written.streams.length, 5);
    assert.ok(written.streams.some((stream) => stream.url === "https://play.test/globo.m3u8"));
    assert.ok(written.streams.some((stream) => stream.externalUrl === "https://play.test/band"));
    assert.ok(written.streams.some((stream) => stream.url === "https://play.test/cultura.m3u8"));
    assert.ok(written.streams.some((stream) => stream.ytId === "record-uhd-youtube-id"));
    assert.equal(fs.existsSync(path.join(tempRoot, "stream", "tv", "match-no-playable-fixture.json")), false);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test("percorre páginas seguintes do catálogo remoto e consulta o endpoint da meta encontrada", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    const key = String(url);
    requested.push(key);
    if (key === "https://pages.test/manifest.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        catalogs: [{ type: "channel", id: "ntctv-live" }]
      }) };
    }
    if (key === "https://pages.test/catalog/channel/ntctv-live.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        metas: [
          { id: "first-1", type: "channel", name: "Canal Alfa" },
          { id: "first-2", type: "channel", name: "Canal Beta" }
        ]
      }) };
    }
    if (key === "https://pages.test/catalog/channel/ntctv-live.json?skip=2") {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        metas: [{ id: "sbt-hd", type: "channel", name: "BR: SBT SP HD" }]
      }) };
    }
    if (key === "https://pages.test/catalog/channel/ntctv-live.json?skip=3") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    }
    if (key === "https://pages.test/stream/channel/sbt-hd.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        streams: [{ url: "https://play.test/sbt.m3u8" }]
      }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };

  try {
    const addon = {
      id: "ntctv",
      name: "NTC TV",
      manifestUrl: "https://pages.test/manifest.json",
      enabled: true,
      channelMap: new Map([[normalizeLookupKey("SBT"), ["BR: SBT SP HD"]]])
    };
    const result = await buildRemoteStreamsMapForEvents(
      [{ id: "match-paginated", channels: ["SBT"] }],
      { mappings: [addon], timeoutMs: 100 }
    );
    assert.deepEqual(result.get("ntctv::sbt").map((stream) => [stream.channelVariantName, stream.url]), [
      ["BR: SBT SP HD", "https://play.test/sbt.m3u8"]
    ]);
    assert.ok(requested.includes("https://pages.test/catalog/channel/ntctv-live.json?skip=2"));
    assert.ok(requested.includes("https://pages.test/stream/channel/sbt-hd.json"));
    assert.ok(requested.includes("https://pages.test/catalog/channel/ntctv-live.json?skip=3"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("encerra paginação quando o addon ignora skip e repete a primeira página", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    if (String(url) === "https://repeat.test/manifest.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        catalogs: [{ type: "channel", id: "live" }]
      }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({
      metas: [{ id: "same", type: "channel", name: "Canal Repetido" }]
    }) };
  };
  try {
    const addon = {
      id: "repeat", name: "Repeat", manifestUrl: "https://repeat.test/manifest.json",
      enabled: true, channelMap: new Map([[normalizeLookupKey("Canal Repetido"), ["Canal Repetido"]]])
    };
    const result = await buildRemoteStreamsMapForEvents(
      [{ id: "match-repeat", channels: ["Canal Repetido"] }],
      { mappings: [addon], timeoutMs: 100 }
    );
    assert.equal(result.size, 0);
    assert.equal(requested.filter((url) => url.includes("/catalog/")).length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("carrega prioridade explícita dos seis addons começando pelo NTC TV", () => {
  assert.deepEqual(loadTvAddonPriority(), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
});

test("normaliza título de stream com canal, praça, qualidade e addon", () => {
  assert.equal(formatStreamDisplayTitle("BR: SBT SP FHD • NTC TV", "NTC TV"), "SBT SP FHD - NTC TV");
  assert.equal(formatStreamDisplayTitle("BRA: SBT SP HD | NTC TV", "NTC TV"), "SBT SP HD - NTC TV");
  assert.equal(formatStreamDisplayTitle("PT: SBT HD - NTC TV", "NTC TV"), "SBT HD - NTC TV");
  assert.equal(formatStreamDisplayTitle("BR: SBT SD", "NTC TV"), "SBT SD - NTC TV");
  assert.equal(formatStreamDisplayTitle("BR: TNT UHD", "NTC TV"), "TNT UHD - NTC TV");
  assert.equal(formatStreamDisplayTitle("BR: ESPN 5 FHD", "NTC TV"), "ESPN 5 FHD - NTC TV");
  assert.equal(formatStreamDisplayTitle("sportv 2 HD • NTC TV • NTC TV", "NTC TV"), "sportv 2 HD - NTC TV");
  assert.equal(formatStreamDisplayTitle("△ Globo △ SP △ FHD", "△ Addon △"), "Globo SP FHD - Addon");
  assert.equal(sanitizeStreamDisplayText("△ Canal △ - △ Provedor △"), "Canal - Provedor");
  assert.equal(formatStreamDisplayTitle("Band △ 4K", "TVPlay △"), "Band 4K - TVPlay");
});

test("ordena canais alfabeticamente dentro do addon e qualidade dentro de cada canal/praça", () => {
  const addons = [{ id: "other", name: "Outro" }, { id: "ntctv", name: "NTC TV" }];
  const streams = [
    { addonId: "other", addonName: "Outro", channelName: "SBT FHD", qualityRank: 4 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT SD", qualityRank: 2 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "SBT SP HD", qualityRank: 3 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT 4K", qualityRank: 6 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "SBT SD", qualityRank: 2 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "SBT SP FHD", qualityRank: 4 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT UHD", qualityRank: 5 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "SBT HD", qualityRank: 3 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT FHD", qualityRank: 4 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT HD", qualityRank: 3 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT", qualityRank: 1 }
  ];
  const sorted = sortResolvedStreams(streams, addons, ["ntctv"]);
  assert.deepEqual(sorted.map((stream) => formatStreamDisplayTitle(stream.channelName, stream.addonName)), [
    "SBT HD - NTC TV",
    "SBT SD - NTC TV",
    "SBT SP FHD - NTC TV",
    "SBT SP HD - NTC TV",
    "TNT 4K - NTC TV",
    "TNT UHD - NTC TV",
    "TNT FHD - NTC TV",
    "TNT HD - NTC TV",
    "TNT SD - NTC TV",
    "TNT - NTC TV",
    "SBT FHD - Outro"
  ]);
});

test("aplica automaticamente prioridade de novos addons pela ordem de cadastro", () => {
  const addons = [
    { id: "ntctv", name: "NTC TV" },
    { id: "addon-novo-1", name: "Addon Novo 1" },
    { id: "addon-novo-2", name: "Addon Novo 2" }
  ];
  const streams = [
    { addonId: "addon-novo-2", addonName: "Addon Novo 2", channelName: "Band 4K", qualityRank: 6 },
    { addonId: "addon-novo-1", addonName: "Addon Novo 1", channelName: "Globo SD", qualityRank: 2 },
    { addonId: "ntctv", addonName: "NTC TV", channelName: "TNT HD", qualityRank: 3 }
  ];
  const sorted = sortResolvedStreams(streams, addons, ["ntctv"]);
  assert.deepEqual(sorted.map((stream) => stream.addonId), [
    "ntctv",
    "addon-novo-1",
    "addon-novo-2"
  ]);
});

test("mantém UHD separado de 4K na classificação e no título de exibição", () => {
  assert.equal(getChannelQualityRank("TNT 4K"), 6);
  assert.equal(getChannelQualityRank("TNT UHD"), 5);
  assert.equal(getChannelQualityRank("TNT FHD"), 4);
  assert.equal(getChannelQualityRank("TNT HD"), 3);
  assert.equal(getChannelQualityRank("TNT SD"), 2);
  assert.equal(getChannelQualityRank("TNT"), 1);
  assert.equal(formatStreamDisplayTitle("TNT UHD", "NTC TV"), "TNT UHD - NTC TV");
});

test("mantém CazéTV padronizado em PT-BR e reconhece os aliases sem inventar disponibilidade", async () => {
  const { normalizeChannelName } = await import("./pt-br-localizations.js");
  assert.equal(normalizeChannelName("CAZÉTV"), "CazéTV");
  assert.equal(normalizeChannelName("CAZETV"), "CazéTV");
  const ntc = loadTvAddonMappings().find((addon) => addon.id === "ntctv");
  assert.deepEqual(ntc.channelMap.get("cazetv"), ["Cazé TV 01", "Cazé TV 02", "Cazé TV 03", "Cazé TV 04", "Cazé TV 05"]);
});


test("registra BswebTV depois do NTC TV e carrega sua prioridade", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map((addon) => addon.id), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
  const bswebtv = addons.find((addon) => addon.id === "bswebtv");
  assert.equal(bswebtv.name, "BswebTV");
  assert.equal(bswebtv.manifestUrl, "https://938d58123f80-bswebtv.baby-beamup.club/manifest.json");
  assert.equal(bswebtv.enabled, true);
  assert.deepEqual(loadTvAddonPriority(), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
});

test("carrega as 99 referências oficiais do BswebTV e reconhece indisponibilidades", () => {
  const bswebtv = loadTvAddonMappings().find((addon) => addon.id === "bswebtv");
  const rawConfig = JSON.parse(fs.readFileSync(new URL("../config/tv-addon-mappings.json", import.meta.url), "utf8"));
  assert.equal(Object.keys(rawConfig.addons.find((addon) => addon.id === "bswebtv").channels).length, 99);
  assert.deepEqual(bswebtv.channelMap.get("apple tv"), ["Apple TV 01", "Apple TV 02"]);
  assert.deepEqual(bswebtv.channelMap.get("premiere"), ["Premiere Clubes"]);
  assert.deepEqual(bswebtv.channelMap.get("premiere fc"), ["Premiere Clubes"]);
  for (let number = 2; number <= 8; number += 1) {
    assert.deepEqual(bswebtv.channelMap.get("premiere " + number), ["Premiere " + number]);
  }
  assert.deepEqual(bswebtv.channelMap.get("hbo max"), ["Max", "Max 02", "Max 03", "Max 05", "Max 06"]);
  assert.deepEqual(bswebtv.channelMap.get("disney plus"), ["Disney", "Disney 02", "Disney 03", "Disney 04", "Disney 05", "Disney 06"]);
  assert.deepEqual(bswebtv.channelMap.get("prime video"), ["Amazon Prime", "Amazon Prime 02", "Amazon Prime 03", "Amazon Prime 04", "Amazon Prime 05"]);
  assert.deepEqual(bswebtv.channelMap.get("espn 6"), ["ESPN 6"]);
  assert.deepEqual(bswebtv.channelMap.get("band"), ["Band SP"]);
  assert.deepEqual(bswebtv.channelMap.get("tnt"), ["BR: TNT 4K"]);
  for (const key of ["band play", "bet365", "canal do benja", "sportv 4", "sportv plus", "sportynet", "tv5 monde", "youtube"]) {
    assert.deepEqual(bswebtv.channelMap.get(key), [], key + " deve permanecer indisponível");
  }
});

test("resolve variantes BswebTV de Apple TV, Premiere, Max, Disney e Amazon Prime", async () => {
  const bswebtv = loadTvAddonMappings().find((addon) => addon.id === "bswebtv");
  const groups = [
    ["APPLE TV", ["Apple TV 01", "Apple TV 02"]],
    ["PREMIERE", ["Premiere Clubes"]],
    ["PREMIERE 2", ["Premiere 2"]],
    ["PREMIERE 3", ["Premiere 3"]],
    ["PREMIERE 4", ["Premiere 4"]],
    ["PREMIERE 5", ["Premiere 5"]],
    ["PREMIERE 6", ["Premiere 6"]],
    ["PREMIERE 7", ["Premiere 7"]],
    ["PREMIERE 8", ["Premiere 8"]],
    ["PREMIERE FC", ["Premiere Clubes"]],
    ["HBO MAX", ["Max", "Max 02", "Max 03", "Max 05", "Max 06"]],
    ["DISNEY+", ["Disney", "Disney 02", "Disney 03", "Disney 04", "Disney 05", "Disney 06"]],
    ["PRIME VIDEO", ["Amazon Prime", "Amazon Prime 02", "Amazon Prime 03", "Amazon Prime 04", "Amazon Prime 05"]]
  ];
  for (const [channel, names] of groups) {
    const entries = names.map((name, index) => ({
      id: channel.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + index,
      type: "channel",
      name,
      streams: [{ url: "https://stream.test/" + encodeURIComponent(name) + ".m3u8" }]
    }));
    const configured = bswebtv.channelMap.get(normalizeLookupKey(channel));
    assert.deepEqual(configured, names, channel + " deve manter todas as variantes cadastradas");
    const resolved = await Promise.all(entries.map((entry) =>
      resolveRemoteChannelStreams(bswebtv, entry.name, [entry], { preserveRegion: true })
    ));
    assert.deepEqual(resolved.flat().map((stream) => stream.channelVariantName), names, channel + " deve resolver todas as variantes");
  }
  assert.deepEqual(bswebtv.channelMap.get("band play"), []);
});

test("mantém os canais do NTC TV em ordem alfabética e inclui APPLE TV indisponível", () => {
  const config = JSON.parse(fs.readFileSync(new URL("../config/tv-addon-mappings.json", import.meta.url), "utf8"));
  const ntc = config.addons.find((addon) => addon.id === "ntctv");
  const names = Object.keys(ntc.channels);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, "pt-BR")));
  assert.equal(ntc.channels["APPLE TV"], "Canal Não Disponível");
});


test("registra Tvvio em terceiro lugar com manifesto e prioridade NTC TV → BswebTV → Tvvio", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map((addon) => addon.id), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
  const tvvio = addons.find((addon) => addon.id === "tvvio");
  assert.equal(tvvio.name, "Tvvio");
  assert.equal(tvvio.manifestUrl, "https://tvvio.megaembed-frost.workers.dev/manifest.json?v=2.1.0&probe=1");
  assert.equal(tvvio.enabled, true);
  assert.deepEqual(loadTvAddonPriority(), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
});

test("carrega os 99 canais oficiais do Tvvio com variantes e indisponibilidades explícitas", () => {
  const raw = JSON.parse(fs.readFileSync(new URL("../config/tv-addon-mappings.json", import.meta.url), "utf8"));
  const config = raw.addons.find((addon) => addon.id === "tvvio");
  const tvvio = loadTvAddonMappings().find((addon) => addon.id === "tvvio");
  assert.equal(Object.keys(config.channels).length, 99);
  assert.deepEqual(Object.keys(config.channels), [...Object.keys(config.channels)].sort((a, b) => a.localeCompare(b, "pt-BR")));
  const expected = {
    "apple tv": ["Apple TV 01", "Apple TV 02", "Apple TV 03", "Apple TV 04", "Apple TV 05"],
    "cazetv": ["CazéTV", "CazéTV 2", "CazéTV 3", "CazéTV 4", "CazéTV 5"],
    "disney plus": ["Disney+", "Disney+ 02", "Disney+ 03", "Disney+ 04", "Disney+ 05", "Disney+ 06", "Disney+ 07", "Disney+ 08", "Disney+ 09"],
    "paramount plus": ["Paramount+", "Paramount+ 02", "Paramount+ 03", "Paramount+ 04", "Paramount+ 05", "Paramount+ 06", "Paramount+ 07"],
    "hbo max": ["Max", "Max 02", "Max 03", "Max 05", "Max 06"],
    "prime video": ["Amazon Prime", "Amazon Prime 02", "Amazon Prime 03", "Amazon Prime 04", "Amazon Prime 05"],
    "sportynet": ["SportyNet", "SportyNet +1", "SportyNet +2", "SportyNet +3"],
    "premiere": ["Premiere Clubes"],
    "premiere 2": ["Premiere 2"], "premiere 3": ["Premiere 3"], "premiere 4": ["Premiere 4"],
    "premiere 5": ["Premiere 5"], "premiere 6": ["Premiere 6"], "premiere 7": ["Premiere 7"],
    "premiere 8": ["Premiere 8"], "premiere fc": ["Premiere Clubes"],
    "band": ["Band SP"], "dazn": ["DAZN"], "espn": ["ESPN"], "espn 2": ["ESPN 2"],
    "espn 3": ["ESPN 3"], "espn 4": ["ESPN 4"], "espn 5": ["ESPN 5"], "espn 6": ["ESPN 6"],
    "ge tv": ["GE TV"], "nsports": ["N Sports"], "record": ["Record São Paulo"],
    "record news": ["Record News"], "redetv": ["RedeTV!"], "sbt": ["SBT São Paulo"],
    "space": ["Space"], "sportv": ["SporTV"], "sportv 2": ["SporTV 2"],
    "sportv 3": ["SporTV 3"], "tnt": ["TNT"], "tv cultura": ["TV Cultura"], "xsports": ["Xsports"]
  };
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(tvvio.channelMap.get(key), value, key);
  for (const key of ["band play", "bet365", "canal do benja", "cbf com br", "conmebol tv",
    "cultura pa", "directvgo com", "esporte interativo", "estadio com", "facebook",
    "facebook ppv", "fanatiz", "fifa plus", "flatv plus", "fsports tv", "futebol na tv",
    "futebolpaulista com br", "ge", "globo play", "globo play plus", "kwai", "live",
    "olympics com", "onefootball", "paulistao play", "paramount network", "pluto tv",
    "ppv", "ppv onefootball", "ppv twitch", "ppv youtube", "r7 com", "rai internacional",
    "rede familia", "rede furacao", "rede vida", "redeon app", "rtp internacional",
    "sportv 4", "sportv plus", "sportynet plus", "tbc", "tiktok live", "tv a critica",
    "tv assembleia", "tv brasil", "tv ceara", "tv diario", "tv distrital",
    "tv do ze youtube", "tv gazeta", "tv itnet", "tv mar", "tv meio", "tv5 monde",
    "tve", "tve bahia", "twitch", "twitter", "uefa tv", "youtube", "zapping tv"]) {
    assert.deepEqual(tvvio.channelMap.get(key), [], key + " deve permanecer indisponível");
  }
  assert.deepEqual(tvvio.channelMap.get("band"), ["Band SP"]);
  assert.deepEqual(tvvio.channelMap.get("cazetv"), expected.cazetv);
  assert.deepEqual(tvvio.channelMap.get("tnt"), ["TNT"]);
});

test("resolve variantes reproduzíveis do Tvvio sem misturar canais numerados", async () => {
  const tvvio = loadTvAddonMappings().find((addon) => addon.id === "tvvio");
  const groups = [
    ["APPLE TV", ["Apple TV 01", "Apple TV 02", "Apple TV 03", "Apple TV 04", "Apple TV 05"]],
    ["CAZÉTV", ["CazéTV", "CazéTV 2", "CazéTV 3", "CazéTV 4", "CazéTV 5"]],
    ["DISNEY+", ["Disney+", "Disney+ 02", "Disney+ 03", "Disney+ 04", "Disney+ 05", "Disney+ 06", "Disney+ 07", "Disney+ 08", "Disney+ 09"]],
    ["PARAMOUNT+", ["Paramount+", "Paramount+ 02", "Paramount+ 03", "Paramount+ 04", "Paramount+ 05", "Paramount+ 06", "Paramount+ 07"]],
    ["HBO MAX", ["Max", "Max 02", "Max 03", "Max 05", "Max 06"]],
    ["PRIME VIDEO", ["Amazon Prime", "Amazon Prime 02", "Amazon Prime 03", "Amazon Prime 04", "Amazon Prime 05"]],
    ["SPORTYNET", ["SportyNet", "SportyNet +1", "SportyNet +2", "SportyNet +3"]],
    ["PREMIERE", ["Premiere Clubes"]],
    ["PREMIERE 2", ["Premiere 2"]], ["PREMIERE 3", ["Premiere 3"]],
    ["PREMIERE 4", ["Premiere 4"]], ["PREMIERE 5", ["Premiere 5"]],
    ["PREMIERE 6", ["Premiere 6"]], ["PREMIERE 7", ["Premiere 7"]],
    ["PREMIERE 8", ["Premiere 8"]], ["PREMIERE FC", ["Premiere Clubes"]],
    ["TNT", ["TNT"]], ["REDETV!", ["RedeTV!"]], ["NSPORTS", ["N Sports"]]
  ];
  for (const [source, names] of groups) {
    assert.deepEqual(tvvio.channelMap.get(normalizeLookupKey(source)), names, source);
    const entries = names.map((name, index) => ({
      id: source.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + index,
      type: "channel", name, streams: [{ url: "https://stream.test/" + encodeURIComponent(name) + ".m3u8" }]
    }));
    const resolved = await Promise.all(names.map((name) =>
      resolveRemoteChannelStreams(tvvio, name, entries, { preserveRegion: true })
    ));
    assert.deepEqual(resolved.flat().map((stream) => stream.channelVariantName), names, source);
  }
  assert.deepEqual(tvvio.channelMap.get("band play"), []);
});


test("Tvvio preserva 1, 2 ou 3 streams reais e descarta card de doação/LivePix e externalUrl isolado", async () => {
  const tvvio = loadTvAddonMappings().find((addon) => addon.id === "tvvio");
  const originalFetch = globalThis.fetch;
  const cases = [
    [{ name: "Stream", url: "https://play.test/tnt-1.m3u8" }],
    [
      { name: "TNT (direto)", url: "https://play.test/tnt-1.m3u8" },
      { title: "Servidor 2", url: "https://play.test/tnt-2.m3u8" }
    ],
    [
      { name: "Stream", url: "https://play.test/tnt-1.m3u8" },
      { name: "TNT (direto)", url: "https://play.test/tnt-2.m3u8" },
      { title: "Servidor 3", description: "Transmissão ao vivo", url: "https://play.test/tnt-3.m3u8" }
    ]
  ];

  try {
    for (const realStreams of cases) {
      const promoCards = [
        { name: "AJUDE O PROJETO!", description: "Gostou do addon? Dê seu apoio pelo LivePix!", externalUrl: "https://livepix.gg/tvvio" },
        { title: "Sugestões ou críticas?", description: "Mande para nós!", externalUrl: "https://tvvio.example/contato" },
        { name: "Apoie o projeto", externalUrl: "https://tvvio.example/apoio" }
      ];
      const requested = [];
      globalThis.fetch = async (url) => {
        requested.push(String(url));
        if (String(url) === "https://tvvio.test/stream/channel/tnt.json") {
          return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [...realStreams, ...promoCards] }) };
        }
        return { ok: false, status: 404, text: async () => "" };
      };
      const addon = { ...tvvio, manifestUrl: "https://tvvio.test/manifest.json" };
      const entry = { id: "tnt", type: "channel", name: "TNT (direto)", streams: [] };
      const resolved = await resolveRemoteChannelStreams(addon, "TNT", [entry], { alwaysRefresh: true, timeoutMs: 100 });
      assert.equal(resolved.length, realStreams.length, "todas as streams reproduzíveis devem ser mantidas");
      assert.deepEqual(resolved.map((stream) => stream.url), realStreams.map((stream) => stream.url));
      assert.ok(resolved.every((stream) => stream.channelVariantName === "TNT (direto)"));
      assert.ok(requested.includes("https://tvvio.test/stream/channel/tnt.json"));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Tvvio remove cards promocionais de catálogo sem descartar canais reais", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://tvvio-catalog.test/manifest.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "live" }] }) };
    }
    if (value === "https://tvvio-catalog.test/catalog/channel/live.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [
        { id: "tnt", type: "channel", name: "TNT" },
        { id: "support", type: "channel", name: "AJUDE O PROJETO!", description: "LivePix", externalUrl: "https://livepix.gg/tvvio" }
      ] }) };
    }
    if (value === "https://tvvio-catalog.test/catalog/channel/live.json?skip=2") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const addon = {
      id: "tvvio", name: "Tvvio", manifestUrl: "https://tvvio-catalog.test/manifest.json",
      enabled: true, channelMap: new Map([[normalizeLookupKey("TNT"), ["TNT"]]])
    };
    const entries = await (await import("./tv-addon-resolver.js")).fetchAddonRemoteChannels(addon, { timeoutMs: 100 });
    assert.deepEqual(entries.map((entry) => entry.name), ["TNT"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("registra Meu Futebol em quarto lugar com manifesto e prioridade NTC TV → BswebTV → Tvvio → Meu Futebol", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map((addon) => addon.id), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
  const meuFutebol = addons.find((addon) => addon.id === "meufutebol");
  assert.equal(meuFutebol.name, "Meu Futebol");
  assert.equal(meuFutebol.manifestUrl, "https://meufutebol.oneplayhd.com/manifest.json");
  assert.equal(meuFutebol.enabled, true);
  assert.deepEqual(loadTvAddonPriority(), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
});

test("carrega exatamente os 99 mapeamentos do Meu Futebol, incluindo indisponibilidades explícitas", () => {
  const raw = JSON.parse(fs.readFileSync(new URL("../config/tv-addon-mappings.json", import.meta.url), "utf8"));
  const config = raw.addons.find((addon) => addon.id === "meufutebol");
  const meuFutebol = loadTvAddonMappings().find((addon) => addon.id === "meufutebol");
  const expected = {
    "APPLE TV": [
      "APPLE TV+ 1",
      "APPLE TV+ 2",
      "APPLE TV+ 3",
      "APPLE TV+ 4",
      "APPLE TV+ 5",
      "APPLE TV+ 6"
    ],
    "BAND": "Canal Não Disponível",
    "BAND PLAY": "Canal Não Disponível",
    "BET365": "Canal Não Disponível",
    "CANAL DO BENJA": "Canal Não Disponível",
    "CAZÉTV": [
      "CAZÉ TV",
      "CAZÉ TV 2",
      "CAZÉ TV 3",
      "CAZÉ TV 4",
      "CAZÉ TV 5",
      "CAZÉ TV 6"
    ],
    "CBF.COM.BR": "Canal Não Disponível",
    "CONMEBOL TV": "Canal Não Disponível",
    "CULTURA (PA)": "Canal Não Disponível",
    "DAZN": "DAZN",
    "DIRECTVGO.COM": "Canal Não Disponível",
    "DISNEY+": [
      "DISNEY+",
      "DISNEY+ 2",
      "DISNEY+ 3",
      "DISNEY+ 4",
      "DISNEY+ 5",
      "DISNEY+ 6",
      "DISNEY+ 7",
      "DISNEY+ 8",
      "DISNEY+ 9"
    ],
    "ESPN": "ESPN",
    "ESPN 2": "ESPN 2",
    "ESPN 3": "ESPN 3",
    "ESPN 4": "ESPN 4",
    "ESPN 5": "ESPN 5",
    "ESPN 6": "ESPN 6",
    "ESPORTE INTERATIVO": "Canal Não Disponível",
    "ESTÁDIO.COM": "Canal Não Disponível",
    "FACEBOOK": "Canal Não Disponível",
    "FACEBOOK PPV": "Canal Não Disponível",
    "FANATIZ": "Canal Não Disponível",
    "FIFA+": "Canal Não Disponível",
    "FLATV+": "Canal Não Disponível",
    "FSPORTS.TV": "Canal Não Disponível",
    "FUTEBOL NA TV": "Canal Não Disponível",
    "FUTEBOLPAULISTA.COM.BR": "Canal Não Disponível",
    "GE": "Canal Não Disponível",
    "GE TV": "GE TV",
    "GLOBO PLAY": "Canal Não Disponível",
    "GLOBO PLAY +": "Canal Não Disponível",
    "HBO MAX": [
      "MAX",
      "MAX 2",
      "MAX 3",
      "MAX 5",
      "MAX 6"
    ],
    "KWAI": "Canal Não Disponível",
    "LIVE": "Canal Não Disponível",
    "NSPORTS": "N SPORTS",
    "OLYMPICS.COM": "Canal Não Disponível",
    "ONEFOOTBALL": "Canal Não Disponível",
    "PARAMOUNT NETWORK": "Canal Não Disponível",
    "PARAMOUNT+": [
      "PARAMOUNT+",
      "PARAMOUNT+ 2",
      "PARAMOUNT+ 3",
      "PARAMOUNT+ 4",
      "PARAMOUNT+ 5",
      "PARAMOUNT+ 6",
      "PARAMOUNT+ 7"
    ],
    "PAULISTÃO PLAY": "Canal Não Disponível",
    "PLUTO.TV": "Canal Não Disponível",
    "PPV": "Canal Não Disponível",
    "PPV ONEFOOTBALL": "Canal Não Disponível",
    "PPV TWITCH": "Canal Não Disponível",
    "PPV YOUTUBE": "Canal Não Disponível",
    "PREMIERE": "PREMIERE CLUBES",
    "PREMIERE 2": "PREMIERE 2",
    "PREMIERE 3": "PREMIERE 3",
    "PREMIERE 4": "PREMIERE 4",
    "PREMIERE 5": "PREMIERE 5",
    "PREMIERE 6": "PREMIERE 6",
    "PREMIERE 7": "PREMIERE 7",
    "PREMIERE 8": "PREMIERE 8",
    "PREMIERE FC": "PREMIERE CLUBES",
    "PRIME VIDEO": [
      "PRIME VIDEO",
      "PRIME VIDEO 2",
      "PRIME VIDEO 3",
      "PRIME VIDEO 4",
      "PRIME VIDEO 5"
    ],
    "R7.COM": "Canal Não Disponível",
    "RAI INTERNACIONAL": "Canal Não Disponível",
    "RECORD": "Record São Paulo",
    "RECORD NEWS": "Record News",
    "REDE FAMÍLIA": "Canal Não Disponível",
    "REDE FURACÃO": "Canal Não Disponível",
    "REDE VIDA": "Canal Não Disponível",
    "REDEON APP": "Canal Não Disponível",
    "REDETV!": "Canal Não Disponível",
    "RTP INTERNACIONAL": "Canal Não Disponível",
    "SBT": "Canal Não Disponível",
    "SPACE": "Canal Não Disponível",
    "SPORTV": "SPORTV",
    "SPORTV 2": "SPORTV 2",
    "SPORTV 3": "SPORTV 3",
    "SPORTV 4": "Canal Não Disponível",
    "SPORTV+": "Canal Não Disponível",
    "SPORTYNET": [
      "SPORTYNET",
      "SPORTYNET 2",
      "SPORTYNET 3"
    ],
    "SPORTYNET+": "Canal Não Disponível",
    "TBC": "Canal Não Disponível",
    "TIKTOK LIVE": "Canal Não Disponível",
    "TNT": "TNT",
    "TV A CRÍTICA": "Canal Não Disponível",
    "TV ASSEMBLEIA": "Canal Não Disponível",
    "TV BRASIL": "Canal Não Disponível",
    "TV CEARÁ": "Canal Não Disponível",
    "TV CULTURA": "TV Cultura",
    "TV DIÁRIO": "Canal Não Disponível",
    "TV DISTRITAL": "Canal Não Disponível",
    "TV DO ZÉ - YOUTUBE": "Canal Não Disponível",
    "TV GAZETA": "Canal Não Disponível",
    "TV ITNET": "Canal Não Disponível",
    "TV MAR": "Canal Não Disponível",
    "TV MEIO": "Canal Não Disponível",
    "TV5 MONDE": "Canal Não Disponível",
    "TVE": "Canal Não Disponível",
    "TVE BAHIA": "Canal Não Disponível",
    "TWITCH": "Canal Não Disponível",
    "TWITTER": "Canal Não Disponível",
    "UEFA.TV": "Canal Não Disponível",
    "XSPORTS": "XSPORTS",
    "YOUTUBE": "Canal Não Disponível",
    "ZAPPING TV": "Canal Não Disponível"
  };
  assert.equal(Object.keys(config.channels).length, 99);
  assert.deepEqual(config.channels, expected);
  assert.deepEqual(Object.keys(config.channels), [...Object.keys(config.channels)].sort((a, b) => a.localeCompare(b, "pt-BR")));
  for (const [source, target] of Object.entries(expected)) {
    const expectedTargets = target === "Canal Não Disponível" ? [] : Array.isArray(target) ? target : [target];
    assert.deepEqual(meuFutebol.channelMap.get(normalizeLookupKey(source)), expectedTargets, source);
  }
});

test("resolve todas as variantes reproduzíveis configuradas no Meu Futebol sem misturar canais numerados", async () => {
  const meuFutebol = loadTvAddonMappings().find((addon) => addon.id === "meufutebol");
  const config = JSON.parse(fs.readFileSync(new URL("../config/tv-addon-mappings.json", import.meta.url), "utf8"));
  const channels = config.addons.find((addon) => addon.id === "meufutebol").channels;
  const groups = Object.entries(channels)
    .filter(([, value]) => value !== "Canal Não Disponível")
    .map(([source, value]) => [source, Array.isArray(value) ? value : [value]]);
  for (const [source, names] of groups) {
    const entries = names.map((name, index) => ({
      id: source.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + index,
      type: "channel",
      name,
      streams: [{ url: "https://stream.test/meufutebol/" + encodeURIComponent(name) + ".m3u8" }]
    }));
    const configured = meuFutebol.channelMap.get(normalizeLookupKey(source));
    assert.deepEqual(configured, names, source + " deve manter todas as variantes");
    for (const name of names) {
      const resolved = await resolveRemoteChannelStreams(meuFutebol, name, entries, { preserveRegion: true });
      assert.ok(resolved.length > 0, source + " → " + name + " deve ser resolvido");
      assert.ok(resolved.every((stream) => stream.channelVariantName === name), source + " não deve misturar variantes");
      assert.ok(resolved.every((stream) => stream.url?.startsWith("https://stream.test/meufutebol/")));
    }
  }
  for (const [source, value] of Object.entries(channels)) {
    if (value === "Canal Não Disponível") {
      assert.deepEqual(meuFutebol.channelMap.get(normalizeLookupKey(source)), [], source + " deve permanecer indisponível");
    }
  }
});

test("Meu Futebol mantém canais mapeados no índice quando o manifesto está temporariamente sem links e os resolve após atualização", async () => {
  const originalFetch = globalThis.fetch;
  const addon = {
    id: "meufutebol", name: "Meu Futebol", manifestUrl: "https://meufutebol.test/manifest.json",
    enabled: true, channelMap: new Map([[normalizeLookupKey("TNT"), ["TNT"]]])
  };
  const event = { id: "match-retained-meufutebol", channels: [{ name: "TNT" }] };
  let linkAvailable = false;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://meufutebol.test/manifest.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "live" }] }) };
    }
    if (value === "https://meufutebol.test/catalog/channel/live.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: linkAvailable ? [
        { id: "tnt", type: "channel", name: "TNT" }
      ] : [] }) };
    }
    if (value === "https://meufutebol.test/stream/channel/tnt.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [{ url: "https://play.test/meufutebol/tnt.m3u8" }] }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const offlineIndex = await buildRemoteStreamsMapForEvents([event], { mappings: [addon], timeoutMs: 100 });
    assert.equal(offlineIndex.has("meufutebol::tnt"), true, "o canal precisa permanecer indexado mesmo sem link");
    assert.deepEqual(offlineIndex.get("meufutebol::tnt"), [], "não inventa stream enquanto o manifesto não oferece link");
    linkAvailable = true;
    const refreshedIndex = await buildRemoteStreamsMapForEvents([event], { mappings: [addon], timeoutMs: 100 });
    assert.equal(refreshedIndex.has("meufutebol::tnt"), true);
    assert.equal(refreshedIndex.get("meufutebol::tnt").length, 1);
    assert.equal(refreshedIndex.get("meufutebol::tnt")[0].url, "https://play.test/meufutebol/tnt.m3u8");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("registra TVPlay em quinto lugar e GuiRepo TV em sexto com prioridade completa", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map((addon) => addon.id), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
  const tvplay = addons.find((addon) => addon.id === "tvplay");
  assert.equal(tvplay.name, "TVPlay");
  assert.equal(tvplay.enabled, true);
  assert.equal(tvplay.manifestUrl, "https://tvplay.megaembed-frost.workers.dev/manifest.json?v=2.0.3&probe=1");
  assert.deepEqual(loadTvAddonPriority(), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
});

test("carrega os 99 mapeamentos exatos do TVPlay e preserva as variantes", () => {
  const raw = JSON.parse(fs.readFileSync(new URL("../config/tv-addon-mappings.json", import.meta.url), "utf8"));
  const config = raw.addons.find((addon) => addon.id === "tvplay");
  const tvplay = loadTvAddonMappings().find((addon) => addon.id === "tvplay");
  const expected = {
  "APPLE TV": "Canal Não Disponível",
  "BAND": [
    "Band SP",
    "Band SP²"
  ],
  "BAND PLAY": "Canal Não Disponível",
  "BET365": "Canal Não Disponível",
  "CANAL DO BENJA": "Canal Não Disponível",
  "CAZÉTV": [
    "CAZE TV 01",
    "CAZE TV 02",
    "CAZE TV 03",
    "CAZE TV 04",
    "CAZE TV 01 ²",
    "CAZE TV 02 ²",
    "CAZE TV 03 ²",
    "CAZE TV 04 ²"
  ],
  "CBF.COM.BR": "Canal Não Disponível",
  "CONMEBOL TV": "Canal Não Disponível",
  "CULTURA (PA)": "Canal Não Disponível",
  "DAZN": "Canal Não Disponível",
  "DIRECTVGO.COM": "Canal Não Disponível",
  "DISNEY+": "Canal Não Disponível",
  "ESPN": [
    "ESPN 1",
    "ESPN 1 ²"
  ],
  "ESPN 2": [
    "ESPN 2",
    "ESPN 2 ²"
  ],
  "ESPN 3": [
    "ESPN 3",
    "ESPN 3 ²"
  ],
  "ESPN 4": [
    "ESPN 4",
    "ESPN 4 ²"
  ],
  "ESPN 5": [
    "ESPN 5",
    "ESPN 5 ²"
  ],
  "ESPN 6": [
    "ESPN 6",
    "ESPN 6 ²"
  ],
  "ESPORTE INTERATIVO": "Canal Não Disponível",
  "ESTÁDIO.COM": "Canal Não Disponível",
  "FACEBOOK": "Canal Não Disponível",
  "FACEBOOK PPV": "Canal Não Disponível",
  "FANATIZ": "Canal Não Disponível",
  "FIFA+": "Canal Não Disponível",
  "FLATV+": "Canal Não Disponível",
  "FSPORTS.TV": "Canal Não Disponível",
  "FUTEBOL NA TV": "Canal Não Disponível",
  "FUTEBOLPAULISTA.COM.BR": "Canal Não Disponível",
  "GE": "Canal Não Disponível",
  "GE TV": "Canal Não Disponível",
  "GLOBO PLAY": "Canal Não Disponível",
  "GLOBO PLAY +": "Canal Não Disponível",
  "HBO MAX": "Canal Não Disponível",
  "KWAI": "Canal Não Disponível",
  "LIVE": "Canal Não Disponível",
  "NSPORTS": "Canal Não Disponível",
  "OLYMPICS.COM": "Canal Não Disponível",
  "ONEFOOTBALL": "Canal Não Disponível",
  "PAULISTÃO PLAY": "Canal Não Disponível",
  "PARAMOUNT NETWORK": "Canal Não Disponível",
  "PARAMOUNT+": "Canal Não Disponível",
  "PLUTO.TV": "Canal Não Disponível",
  "PPV": "Canal Não Disponível",
  "PPV ONEFOOTBALL": "Canal Não Disponível",
  "PPV TWITCH": "Canal Não Disponível",
  "PPV YOUTUBE": "Canal Não Disponível",
  "PREMIERE": [
    "PREMIERE 1 CLUBES",
    "PREMIERE 1 CLUBES ²"
  ],
  "PREMIERE 2": [
    "PREMIERE 2",
    "PRIMIERE 2 ²"
  ],
  "PREMIERE 3": [
    "PREMIERE 3",
    "PRIMIERE 3 ²"
  ],
  "PREMIERE 4": [
    "PREMIERE 4",
    "PRIMIERE 4 ²"
  ],
  "PREMIERE 5": [
    "PREMIERE 5",
    "PRIMIERE 5 ²"
  ],
  "PREMIERE 6": [
    "PREMIERE 6",
    "PRIMIERE 6 ²"
  ],
  "PREMIERE 7": [
    "PREMIERE 7",
    "PRIMIERE 7 ²"
  ],
  "PREMIERE 8": "Canal Não Disponível",
  "PREMIERE FC": [
    "PREMIERE 1 CLUBES",
    "PREMIERE 1 CLUBES ²"
  ],
  "PRIME VIDEO": "Canal Não Disponível",
  "R7.COM": "Canal Não Disponível",
  "RAI INTERNACIONAL": "Canal Não Disponível",
  "RECORD": [
    "RECORD SP CAPITAL",
    "RECORD SP CAPITAL ²"
  ],
  "RECORD NEWS": "Record News",
  "REDE FAMÍLIA": "Rede Família",
  "REDE FURACÃO": "Canal Não Disponível",
  "REDE VIDA": "REDE VIDA",
  "REDEON APP": "Canal Não Disponível",
  "REDETV!": "RedeTV!",
  "RTP INTERNACIONAL": "Canal Não Disponível",
  "SBT": "SBT SP CAPITAL",
  "SPACE": "Space",
  "SPORTV": [
    "SporTV 1",
    "SporTV 1 ²"
  ],
  "SPORTV 2": [
    "SporTV 2",
    "SporTV 2 ²"
  ],
  "SPORTV 3": [
    "SporTV 3",
    "SporTV 3 ²"
  ],
  "SPORTV 4": "Canal Não Disponível",
  "SPORTV+": "Canal Não Disponível",
  "SPORTYNET": [
    "SportyNet Live",
    "SportyNet 1",
    "SportyNet 2",
    "SportyNet 3",
    "SportyNet 4"
  ],
  "SPORTYNET+": "Canal Não Disponível",
  "TBC": "Canal Não Disponível",
  "TIKTOK LIVE": "Canal Não Disponível",
  "TNT": "TNT",
  "TV A CRÍTICA": "TV A CRITICA",
  "TV ASSEMBLEIA": "Canal Não Disponível",
  "TV BRASIL": "TV Brasil",
  "TV CEARÁ": "Canal Não Disponível",
  "TV CULTURA": "Cultura",
  "TV DIÁRIO": "TV DIÁRIO",
  "TV DISTRITAL": "Canal Não Disponível",
  "TV DO ZÉ - YOUTUBE": "Canal Não Disponível",
  "TV GAZETA": "TV Gazeta",
  "TV ITNET": "Canal Não Disponível",
  "TV MAR": "Canal Não Disponível",
  "TV MEIO": "Canal Não Disponível",
  "TV5 MONDE": "Canal Não Disponível",
  "TVE": "Canal Não Disponível",
  "TVE BAHIA": "Canal Não Disponível",
  "TWITCH": "Canal Não Disponível",
  "TWITTER": "Canal Não Disponível",
  "UEFA.TV": "Canal Não Disponível",
  "XSPORTS": [
    "XSPORTS",
    "XSPORTS ²"
  ],
  "YOUTUBE": "Canal Não Disponível",
  "ZAPPING TV": "Canal Não Disponível"
};
  assert.equal(Object.keys(config.channels).length, 99);
  assert.deepEqual(config.channels, expected);
  for (const [source, target] of Object.entries(expected)) {
    const names = target === "Canal Não Disponível" ? [] : Array.isArray(target) ? target : [target];
    assert.deepEqual(tvplay.channelMap.get(normalizeLookupKey(source)), names, source);
  }
});

test("TVPlay resolve sufixos direto, compatibilidade e relay e captura todas as streams ativas", async () => {
  const tvplay = loadTvAddonMappings().find((addon) => addon.id === "tvplay");
  const originalFetch = globalThis.fetch;
  let streams = [
    { name: "Servidor 1 (direto)", url: "https://play.test/tnt-1.m3u8" },
    { name: "Servidor 2 (compatibilidade)", url: "https://play.test/tnt-2.m3u8" },
    { name: "Servidor 3 (relay)", url: "https://play.test/tnt-3.m3u8" }
  ];
  globalThis.fetch = async (url) => String(url) === "https://tvplay.test/stream/channel/tnt.json"
    ? { ok: true, status: 200, text: async () => JSON.stringify({ streams }) }
    : { ok: false, status: 404, text: async () => "" };
  try {
    const addon = { ...tvplay, manifestUrl: "https://tvplay.test/manifest.json" };
    const entry = { id: "tnt", type: "channel", name: "TNT (direto)", streams: [] };
    let resolved = await resolveRemoteChannelStreams(addon, "TNT", [entry], { alwaysRefresh: true, timeoutMs: 100 });
    assert.deepEqual(resolved.map((s) => s.url), streams.map((s) => s.url));
    streams = [
      { name: "Servidor 2 (compatibilidade)", url: "https://play.test/tnt-2.m3u8" },
      { name: "Servidor 4 (direto)", url: "https://play.test/tnt-4.m3u8" }
    ];
    resolved = await resolveRemoteChannelStreams(addon, "TNT", [entry], { alwaysRefresh: true, timeoutMs: 100 });
    assert.deepEqual(resolved.map((s) => s.url), streams.map((s) => s.url));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("TVPlay remove cards promocionais, LivePix e externalUrl sem URL reproduzível sem afetar streams reais", async () => {
  const tvplay = loadTvAddonMappings().find((addon) => addon.id === "tvplay");
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    const value = String(url);
    requested.push(value);
    if (value === "https://tvplay.test/manifest.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "live" }] }) };
    }
    if (value === "https://tvplay.test/catalog/channel/live.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [
        { id: "tnt", type: "channel", name: "TNT" },
        { id: "help", type: "channel", name: "AJUDE O PROJETO!", description: "Gostou do addon? Dê seu apoio pelo LivePix!", externalUrl: "https://livepix.gg/tvplay" },
        { id: "contact", type: "channel", name: "Sugestões ou críticas?", description: "Mande para nós!", externalUrl: "https://tvplay.test/contact" },
        { id: "external", type: "channel", name: "External only", externalUrl: "https://tvplay.test/external" }
      ] }) };
    }
    if (value === "https://tvplay.test/catalog/channel/live.json?skip=4") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    }
    if (value === "https://tvplay.test/stream/channel/tnt.json") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
        { name: "TNT (direto)", url: "https://play.test/tnt.m3u8" },
        { name: "AJUDE O PROJETO!", externalUrl: "https://livepix.gg/tvplay" }
      ] }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const addon = { ...tvplay, manifestUrl: "https://tvplay.test/manifest.json" };
    const entries = await (await import("./tv-addon-resolver.js")).fetchAddonRemoteChannels(addon, { timeoutMs: 100 });
    assert.deepEqual(entries.map((entry) => entry.name), ["TNT"]);
    const resolved = await resolveRemoteChannelStreams(addon, "TNT", entries, { alwaysRefresh: true, timeoutMs: 100 });
    assert.deepEqual(resolved.map((s) => s.url), ["https://play.test/tnt.m3u8"]);
    assert.ok(requested.includes("https://tvplay.test/stream/channel/tnt.json"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("preserva todas as opções de reprodução dos seis addons na partida e filtra promoções globalmente", async () => {
  const addonDefinitions = [
    ["ntctv", "NTC TV"],
    ["bswebtv", "BswebTV"],
    ["tvvio", "Tvvio"],
    ["meufutebol", "Meu Futebol"],
    ["tvplay", "TVPlay"]
  ];
  const mappings = addonDefinitions.map(([id, name]) => ({
    id,
    name,
    enabled: true,
    manifestUrl: `https://${id}.test/manifest.json`,
    channelMap: new Map([["band", ["Band SP"]]])
  }));
  const directUrl = (id) => `https://streams.test/${id}/band-direto.m3u8`;
  const relayUrl = (id) => `https://streams.test/${id}/band-compatibilidade.m3u8`;
  const fetchImpl = async (input) => {
    const url = String(input);
    const addon = mappings.find((item) => url.startsWith(item.manifestUrl.replace("/manifest.json", "")));
    if (!addon) return { ok: false, status: 404, text: async () => "" };
    const base = addon.manifestUrl.replace("/manifest.json", "");
    if (url === addon.manifestUrl) {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        catalogs: [{ type: "channel", id: "live" }]
      }) };
    }
    if (url === `${base}/catalog/channel/live.json`) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [
        { id: "band", type: "channel", name: "Band SP" },
        { id: "livepix", type: "channel", name: "AJUDE O PROJETO!", description: "Apoie pelo LivePix", externalUrl: "https://livepix.test/donate" },
        { id: "external", type: "channel", name: "External only", externalUrl: "https://example.test/redirect" }
      ] }) };
    }
    if (url === `${base}/catalog/channel/live.json?skip=3`) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    }
    if (url === `${base}/stream/channel/band.json`) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
        { name: "🔴 MAX - AO VIVO (Conexão direta)", url: directUrl(addon.id) },
        { name: "📺 HD (Compatibilidade)", url: relayUrl(addon.id) },
        { name: "LivePix - Ajude o projeto", externalUrl: "https://livepix.test/donate" },
        { name: "External only", externalUrl: "https://example.test/redirect" }
      ] }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const remoteStreamsByAddon = await buildRemoteStreamsMapForEvents(
      [{ id: "match-multiple-streams", channels: [{ name: "Band" }] }],
      { mappings, timeoutMs: 100 }
    );
    const event = {
      id: "match-multiple-streams",
      title: "Time A x Time B",
      channels: [{ name: "Band" }]
    };
    const result = resolveEventStreams(event, {
      mappings,
      remoteStreamsByAddon,
      addonPriority: addonDefinitions.map(([id]) => id)
    });

    assert.equal(result.streams.length, 10, "duas opções reproduzíveis por addon devem chegar à partida");
    assert.deepEqual(result.streams.map((stream) => stream.addonId), addonDefinitions.flatMap(([id]) => [id, id]));
    for (const [id, name] of addonDefinitions) {
      const options = result.streams.filter((stream) => stream.addonId === id);
      assert.deepEqual(options.map((stream) => stream.url), [directUrl(id), relayUrl(id)], id);
      assert.deepEqual(options.map((stream) => stream.name), [name, name], `a linha superior deve conter somente o nome oficial para ${id}`);
      assert.deepEqual(options.map((stream) => stream.title), [
        `Band SP - ${name} - (Direto)`,
        `Band SP - HD - ${name} - (Compatibilidade)`
      ], `o título deve seguir exatamente Canal - Qualidade - Addon - (Modo) para ${id}`);
      assert.ok(options.every((stream) => !/📺|🔴|Ao Vivo|MAX - AO VIVO|Conexão direta|Reprodução pelo relay/i.test(stream.title)));
      assert.equal(new Set(options.map((stream) => stream.id)).size, 2, "cada opção precisa de identidade própria");
    }
    assert.ok(result.streams.every((stream) => !/livepix|ajude o projeto|external only/i.test(stream.name)));
    assert.equal(result.tabs[0].count, 10);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("normaliza globalmente Ao Vivo para Direto em todos os addons, variações do manifesto e addons futuros", () => {
  const addonDefinitions = [["ntctv", "NTC TV"], ["bswebtv", "BswebTV"], ["tvvio", "Tvvio"], ["meufutebol", "Meu Futebol"], ["tvplay", "TVPlay"], ["future-addon", "Future Addon"]];
  const liveVariants = ["Ao Vivo", "AO VIVO", "🔴 Ao Vivo", "(Ao Vivo)", "🔴 (AO VIVO)"];
  const mappings = addonDefinitions.map(([id, name]) => ({ id, name, enabled: true, manifestUrl: "https://" + id + ".test/manifest.json", channelMap: new Map([["espn 4", ["ESPN 4 FHD"]]]) }));
  const remoteStreamsByAddon = new Map();
  for (const [id] of addonDefinitions) {
    remoteStreamsByAddon.set(id + "::espn 4", [
      ...liveVariants.map((variant, index) => ({ url: "https://streams.test/" + id + "/live-" + index + ".m3u8", name: variant, channelVariantName: "ESPN 4 FHD" })),
      { url: "https://streams.test/" + id + "/compatibilidade.m3u8", name: "(Compatibilidade)", channelVariantName: "ESPN 4 FHD" },
      { url: "https://streams.test/" + id + "/relay.m3u8", name: "(Relay)", channelVariantName: "ESPN 4 FHD" }
    ]);
  }
  const result = resolveEventStreams({ id: "mode-normalization", title: "Time A x Time B", channels: ["ESPN 4"] }, { mappings, remoteStreamsByAddon });
  assert.equal(result.streams.length, addonDefinitions.length * (liveVariants.length + 2));
  for (const [id, name] of addonDefinitions) {
    const options = result.streams.filter((stream) => stream.addonId === id);
    assert.equal(options.length, liveVariants.length + 2, id);
    assert.ok(options.every((stream) => stream.name === name), id + ": name deve ser apenas o addon oficial");
    const liveOptions = options.filter((stream) => /live-/.test(stream.url));
    assert.equal(liveOptions.length, liveVariants.length, id);
    assert.ok(liveOptions.every((stream) => stream.title === "ESPN 4 - FHD - " + name + " - (Direto)"), id + ": Ao Vivo deve virar Direto");
    assert.equal(options.find((stream) => stream.url.endsWith("/compatibilidade.m3u8")).title, "ESPN 4 - FHD - " + name + " - (Compatibilidade)");
    assert.equal(options.find((stream) => stream.url.endsWith("/relay.m3u8")).title, "ESPN 4 - FHD - " + name + " - (Relay)");
  }
});

test("deduplica somente URLs realmente idênticas dentro do mesmo canal", async () => {
  const addon = {
    id: "ntctv",
    name: "NTC TV",
    manifestUrl: "https://ntctv.test/manifest.json"
  };
  const resolved = await resolveRemoteChannelStreams(addon, "Band", [
    { id: "band-a", type: "channel", name: "Band", streams: [
      { name: "Servidor A", url: "https://streams.test/band-a.m3u8" },
      { name: "Servidor A repetido", url: "https://streams.test/band-a.m3u8" },
      { name: "Servidor B", url: "https://streams.test/band-b.m3u8" }
    ] }
  ]);
  assert.deepEqual(resolved.map((stream) => stream.url), [
    "https://streams.test/band-a.m3u8",
    "https://streams.test/band-b.m3u8"
  ]);
  assert.deepEqual(resolved.map((stream) => stream.name), ["Servidor A", "Servidor B"]);
});


// GuiRepo TV: channel mappings are fixed by identity, while catalog entries and
// stream endpoint results remain dynamically discovered on every scheduled refresh.
test("carrega os dez mapeamentos do GuiRepo TV e mantém Rede Família indisponível", () => {
  const addon = loadTvAddonMappings().find((entry) => entry.id === "guirepotv");
  assert.ok(addon);
  assert.equal(addon.name, "GuiRepo TV");
  assert.equal(addon.manifestUrl, "https://guirepo-tv-addon.guirepo.workers.dev/manifest.json");
  assert.deepEqual(addon.channelMap.get("band"), ["Band SP"]);
  assert.deepEqual(addon.channelMap.get("record news"), ["Record News"]);
  assert.deepEqual(addon.channelMap.get("rede familia"), []);
  assert.deepEqual(addon.channelMap.get("rede vida"), ["Rede Vida"]);
  assert.deepEqual(addon.channelMap.get("redetv"), ["RedeTV"]);
  assert.deepEqual(addon.channelMap.get("sbt"), ["SBT SP", "SBT"]);
  assert.deepEqual(addon.channelMap.get("space"), ["Space"]);
  assert.deepEqual(addon.channelMap.get("tnt"), ["TNT"]);
  assert.deepEqual(addon.channelMap.get("tv brasil"), ["TV Brasil"]);
  assert.deepEqual(addon.channelMap.get("xsports"), ["XSports"]);
  for (let number = 1; number <= 6; number += 1) {
    const channel = number === 1 ? "ESPN" : `ESPN ${number}`;
    assert.deepEqual(addon.channelMap.get(normalizeLookupKey(channel)), [channel]);
  }
});

test("GuiRepo TV descarta outras praças de Band e SBT, mas aceita SBT SP e nacional", async () => {
  const addon = {
    id: "guirepotv",
    name: "GuiRepo TV",
    manifestUrl: "https://guirepo.test/manifest.json"
  };
  const entries = [
    { id: "band-sp", type: "channel", name: "Band SP - Ao Vivo", streams: [{ url: "https://stream.test/band-sp.m3u8" }] },
    { id: "band-rj", type: "channel", name: "Band RJ", streams: [{ url: "https://stream.test/band-rj.m3u8" }] },
    { id: "sbt-sp", type: "channel", name: "SBT SP FHD", streams: [{ url: "https://stream.test/sbt-sp.m3u8" }] },
    { id: "sbt-national", type: "channel", name: "SBT HD", streams: [{ url: "https://stream.test/sbt-national.m3u8" }] },
    { id: "sbt-pi", type: "channel", name: "SBT PI", streams: [{ url: "https://stream.test/sbt-pi.m3u8" }] }
  ];
  const band = await resolveRemoteChannelStreams(addon, "Band SP", entries, { preserveRegion: true });
  const sbtSp = await resolveRemoteChannelStreams(addon, "SBT SP", entries, { preserveRegion: true });
  const sbtNational = await resolveRemoteChannelStreams(addon, "SBT", entries, { preserveRegion: true });
  assert.deepEqual(band.map((stream) => stream.channelVariantName), ["Band SP - Ao Vivo"]);
  assert.deepEqual(sbtSp.map((stream) => stream.channelVariantName), ["SBT SP FHD"]);
  assert.deepEqual(sbtNational.map((stream) => stream.channelVariantName), ["SBT HD"]);
});

test("GuiRepo TV consulta o endpoint atual e preserva todos os streams válidos do canal", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  const addon = {
    id: "guirepotv",
    name: "GuiRepo TV",
    manifestUrl: "https://guirepo.test/manifest.json"
  };
  const entries = [
    { id: "record-news", type: "channel", name: "Record News HD", streams: [{ url: "https://stale.test/ignored.m3u8" }] }
  ];
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    const payload = String(url) === "https://guirepo.test/stream/channel/record-news.json"
      ? { streams: [
          { name: "Fonte principal", title: "Record News HD - Ao Vivo", url: "https://fresh.test/main.m3u8" },
          { name: "Fonte reserva", title: "Record News HD", url: "https://fresh.test/backup.m3u8" },
          { name: "Link externo sem mídia", externalUrl: "https://fresh.test/contact" }
        ] }
      : null;
    return {
      ok: Boolean(payload),
      status: payload ? 200 : 404,
      text: async () => payload ? JSON.stringify(payload) : ""
    };
  };
  try {
    const resolved = await resolveRemoteChannelStreams(addon, "Record News", entries, {
      preserveRegion: true,
      alwaysRefresh: true,
      timeoutMs: 100
    });
    assert.ok(requested.includes("https://guirepo.test/stream/channel/record-news.json"));
    assert.deepEqual(resolved.map((stream) => stream.url), [
      "https://fresh.test/main.m3u8",
      "https://fresh.test/backup.m3u8"
    ]);
    assert.ok(resolved.every((stream) => stream.url.startsWith("https://fresh.test/")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("GuiRepo TV expande HBO MAX em sete canais individuais com grafia oficial", () => {
  const guirepo = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  assert.deepEqual(guirepo.channelMap.get("hbo max"), [
    "Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"
  ]);
});

test("normaliza max7 sem misturar identidades numeradas do GuiRepo TV", () => {
  assert.equal(normalizeManifestChannelName("max7"), "max 7");
  assert.equal(normalizeManifestChannelName("Max 7"), "max 7");
  for (let number = 2; number <= 7; number += 1) {
    assert.notEqual(normalizeManifestChannelName("Max"), normalizeManifestChannelName(`Max ${number}`));
    for (let other = 2; other <= 7; other += 1) {
      if (number !== other) assert.notEqual(normalizeManifestChannelName(`Max ${number}`), normalizeManifestChannelName(`Max ${other}`));
    }
  }
});

test("GuiRepo TV mantém somente o Max solicitado e ordena provedores BRFlix, Rei e EmbedTV", async () => {
  const originalFetch = globalThis.fetch;
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const entries = [
    { id: "max", type: "channel", name: "Max" },
    { id: "max2", type: "channel", name: "Max 2" },
    { id: "max7", type: "channel", name: "max7" }
  ];
  const payloads = new Map([
    ["https://guirepo.test/stream/channel/max.json", { streams: [
      { providerName: "EmbedTV", url: "https://embed.test/max.m3u8" },
      { providerName: "Rei dos Embeds", url: "https://rei.test/max.m3u8" },
      { providerName: "BRFlix TV", name: "Sinal 1", url: "https://brflix.test/max-1.m3u8" },
      { providerName: "BRFlix TV", name: "Sinal 2", url: "https://brflix.test/max-2.m3u8" }
    ] }],
    ["https://guirepo.test/stream/channel/max2.json", { streams: [
      { providerName: "Rei dos Embeds", url: "https://rei.test/max2.m3u8" }
    ] }],
    ["https://guirepo.test/stream/channel/max7.json", { streams: [
      { providerName: "Rei dos Embeds", url: "https://rei.test/max7.m3u8" }
    ] }]
  ]);
  globalThis.fetch = async (url) => {
    const payload = payloads.get(String(url));
    return { ok: Boolean(payload), status: payload ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" };
  };
  try {
    const base = await resolveRemoteChannelStreams(addon, "Max", entries, { alwaysRefresh: true, timeoutMs: 100 });
    assert.deepEqual(base.map((stream) => stream.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV"]);
    assert.ok(base.every((stream) => !/max[2-7]/i.test(stream.url)));
    const second = await resolveRemoteChannelStreams(addon, "Max 2", entries, { alwaysRefresh: true, timeoutMs: 100 });
    assert.deepEqual(second.map((stream) => stream.url), ["https://rei.test/max2.m3u8"]);
    const seventh = await resolveRemoteChannelStreams(addon, "Max 7", entries, { alwaysRefresh: true, timeoutMs: 100 });
    assert.deepEqual(seventh.map((stream) => stream.url), ["https://rei.test/max7.m3u8"]);
  } finally { globalThis.fetch = originalFetch; }
});


test("GuiRepo TV limita configuravelmente à primeira fonte BRFlix e Rei em cada canal Max", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  assert.deepEqual(rules[0], {
    addonId: "guirepotv",
    channels: ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"],
    providers: { "BRFlix TV": 1, "Rei dos Embeds": 1 }
  });
  assert.deepEqual(rules[1], {
    addonId: "guirepotv",
    channels: ["ESPN", "ESPN 2", "ESPN 3", "ESPN 4", "ESPN 5", "ESPN 6"],
    providers: { "Rei dos Embeds": 1 }
  });

  const channels = ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"];
  const entries = channels.map((name, index) => ({
    id: `max-${index + 1}`,
    type: "channel",
    name,
    streams: []
  }));
  const payloads = new Map(entries.map((entry, index) => {
    const key = entry.id;
    return [`https://guirepo.test/stream/channel/${key}.json`, { streams: [
      { providerName: "BRFlix TV", name: "Sinal 1", url: `https://brflix.test/${key}-1.m3u8` },
      { providerName: "BRFlix TV", name: "Sinal 2", url: `https://brflix.test/${key}-2.m3u8` },
      { providerName: "BRFlix TV", name: "Sinal 3", url: `https://brflix.test/${key}-3.m3u8` },
      { providerName: "Rei dos Embeds", name: "Fonte 1", url: `https://rei.test/${key}-1.m3u8` },
      { providerName: "Rei dos Embeds", name: "Fonte 2", url: `https://rei.test/${key}-2.m3u8` },
      { providerName: "Rei dos Embeds", name: "Fonte 3", url: `https://rei.test/${key}-3.m3u8` },
      { providerName: "EmbedTV", name: "Embed 1", url: `https://embed.test/${key}-1.m3u8` },
      { providerName: "EmbedTV", name: "Embed 2", url: `https://embed.test/${key}-2.m3u8` }
    ] }];
  }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const payload = payloads.get(String(url));
    return { ok: Boolean(payload), status: payload ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" };
  };
  try {
    for (let index = 0; index < channels.length; index += 1) {
      const channel = channels[index];
      const id = entries[index].id;
      const resolved = await resolveRemoteChannelStreams(addon, channel, entries, {
        alwaysRefresh: true,
        timeoutMs: 100,
        providerSourceLimits: rules
      });
      assert.deepEqual(resolved.map((stream) => stream.url), [
        `https://brflix.test/${id}-1.m3u8`,
        `https://rei.test/${id}-1.m3u8`,
        `https://embed.test/${id}-1.m3u8`,
        `https://embed.test/${id}-2.m3u8`
      ], channel + ": limita apenas BRFlix TV e Rei dos Embeds à primeira fonte");
      assert.deepEqual(resolved.map((stream) => stream.providerName), [
        "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"
      ], channel + ": preserva a ordem dos provedores e todos os streams EmbedTV");
    }

    const nonTargetEntries = [{
      id: "record-news",
      type: "channel",
      name: "Record News",
      streams: [
        { providerName: "BRFlix TV", url: "https://brflix.test/record-1.m3u8" },
        { providerName: "BRFlix TV", url: "https://brflix.test/record-2.m3u8" },
        { providerName: "Rei dos Embeds", url: "https://rei.test/record-1.m3u8" },
        { providerName: "Rei dos Embeds", url: "https://rei.test/record-2.m3u8" }
      ]
    }];
    const unaffected = await resolveRemoteChannelStreams(addon, "Record News", nonTargetEntries, {
      providerSourceLimits: rules
    });
    assert.equal(unaffected.length, 4, "canais fora da regra continuam preservando todas as fontes");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("GuiRepo TV ESPN 1 a 6 mantém as quatro qualidades BRFlix, limita Rei a uma e preserva EmbedTV", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const channels = ["ESPN", "ESPN 2", "ESPN 3", "ESPN 4", "ESPN 5", "ESPN 6"];
  const entries = channels.map((channel, index) => ({
    id: `espn-${index + 1}`,
    type: "channel",
    name: channel,
    streams: []
  }));
  const payloads = new Map(entries.map((entry) => [`https://guirepo.test/stream/channel/${entry.id}.json`, {
    streams: [
      { providerName: "EmbedTV", name: "Embed FHD", url: `https://embed.test/${entry.id}-1.m3u8` },
      { providerName: "Rei dos Embeds", name: "Fonte 1", url: `https://rei.test/${entry.id}-1.m3u8` },
      { providerName: "BRFlix TV", name: "Opção HD", title: "ESPN HD", url: `https://brflix.test/${entry.id}-hd.m3u8` },
      { providerName: "BRFlix TV", name: "Opção SD", title: "ESPN SD", url: `https://brflix.test/${entry.id}-sd.m3u8` },
      { providerName: "BRFlix TV", name: "Opção 4K", title: "ESPN 4K", url: `https://brflix.test/${entry.id}-4k.m3u8` },
      { providerName: "Rei dos Embeds", name: "Fonte 2", url: `https://rei.test/${entry.id}-2.m3u8` },
      { providerName: "BRFlix TV", name: "Opção FHD", title: "ESPN FHD", url: `https://brflix.test/${entry.id}-fhd.m3u8` },
      { providerName: "EmbedTV", name: "Embed 2", url: `https://embed.test/${entry.id}-2.m3u8` }
    ]
  }]));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const payload = payloads.get(String(url));
    return { ok: Boolean(payload), status: payload ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" };
  };

  try {
    for (let index = 0; index < channels.length; index += 1) {
      const channel = channels[index];
      const id = entries[index].id;
      const resolved = await resolveRemoteChannelStreams(addon, channel, entries, {
        alwaysRefresh: true,
        timeoutMs: 100,
        providerSourceLimits: rules
      });
      assert.deepEqual(resolved.map((stream) => stream.url), [
        `https://brflix.test/${id}-4k.m3u8`,
        `https://brflix.test/${id}-fhd.m3u8`,
        `https://brflix.test/${id}-hd.m3u8`,
        `https://brflix.test/${id}-sd.m3u8`,
        `https://rei.test/${id}-1.m3u8`,
        `https://embed.test/${id}-1.m3u8`,
        `https://embed.test/${id}-2.m3u8`
      ], channel + ": mantém apenas a primeira Rei e não mistura canais numerados");
      assert.deepEqual(resolved.map((stream) => stream.providerName), [
        "BRFlix TV", "BRFlix TV", "BRFlix TV", "BRFlix TV",
        "Rei dos Embeds", "EmbedTV", "EmbedTV"
      ], channel + ": ordem BRFlix → Rei → EmbedTV e todas as fontes válidas");
      assert.deepEqual(resolved.slice(0, 4).map((stream) => stream.qualityRank), [6, 4, 3, 2]);
    }

    const ordinaryChannel = [{
      id: "record-news",
      type: "channel",
      name: "Record News",
      streams: [
        { providerName: "BRFlix TV", url: "https://brflix.test/record-1.m3u8" },
        { providerName: "BRFlix TV", url: "https://brflix.test/record-2.m3u8" },
        { providerName: "Rei dos Embeds", url: "https://rei.test/record-1.m3u8" },
        { providerName: "Rei dos Embeds", url: "https://rei.test/record-2.m3u8" }
      ]
    }];
    const unaffected = await resolveRemoteChannelStreams(addon, "Record News", ordinaryChannel, {
      providerSourceLimits: rules
    });
    assert.equal(unaffected.length, 4, "canais fora das regras ESPN/Max mantêm todas as fontes");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("GuiRepo TV mapeia PREMIERE, PREMIERE FC, PREMIERES e os oito canais individuais", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("premiere fc"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("premieres"), ["Premiere 2", "Premiere 3", "Premiere 4", "Premiere 5", "Premiere 6", "Premiere 7", "Premiere 8"]);
  for (let number = 1; number <= 8; number += 1) {
    assert.deepEqual(gui.channelMap.get(`premiere ${number}`), [`Premiere ${number}`]);
    assert.equal(normalizeManifestChannelName(`premiere${number}`), `premiere ${number}`);
  }
});

test("GuiRepo TV Premiere 1 a 8 preserva qualidades BRFlix, limita Rei a uma e mantém EmbedTV isolado", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const premiereRule = rules.find((rule) => rule.addonId === "guirepotv" && rule.channels.includes("Premiere 1"));
  assert.deepEqual(premiereRule, { addonId: "guirepotv", channels: ["Premiere 1", "Premiere 2", "Premiere 3", "Premiere 4", "Premiere 5", "Premiere 6", "Premiere 7", "Premiere 8"], providers: { "Rei dos Embeds": 1 } });
  const channels = Array.from({ length: 8 }, (_, index) => `Premiere ${index + 1}`);
  const entries = channels.map((name, index) => ({ id: `premiere-${index + 1}`, type: "channel", name, streams: [] }));
  const payloads = new Map(entries.map((entry) => [`https://guirepo.test/stream/channel/${entry.id}.json`, { streams: [
    { providerName: "EmbedTV", name: "Embed FHD", title: `${entry.name} FHD`, url: `https://embed.test/${entry.id}-1.m3u8` },
    { providerName: "Rei dos Embeds", name: "Fonte 1", url: `https://rei.test/${entry.id}-1.m3u8` },
    { providerName: "BRFlix TV", name: "Opção HD", title: `${entry.name} HD`, url: `https://brflix.test/${entry.id}-hd.m3u8` },
    { providerName: "BRFlix TV", name: "Opção SD", title: `${entry.name} SD`, url: `https://brflix.test/${entry.id}-sd.m3u8` },
    { providerName: "BRFlix TV", name: "Opção 4K", title: `${entry.name} 4K`, url: `https://brflix.test/${entry.id}-4k.m3u8` },
    { providerName: "Rei dos Embeds", name: "Fonte 2 incorreta", url: `https://rei.test/${entry.id}-2.m3u8` },
    { providerName: "BRFlix TV", name: "Opção FHD", title: `${entry.name} FHD`, url: `https://brflix.test/${entry.id}-fhd.m3u8` },
    { providerName: "EmbedTV", name: "Embed 2", url: `https://embed.test/${entry.id}-2.m3u8` }
  ] }]));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { const payload = payloads.get(String(url)); return { ok: Boolean(payload), status: payload ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" }; };
  try {
    for (let index = 0; index < channels.length; index += 1) {
      const channel = channels[index], id = entries[index].id;
      const resolved = await resolveRemoteChannelStreams(addon, channel, entries, { alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules });
      assert.deepEqual(resolved.map((stream) => stream.url), [
        `https://brflix.test/${id}-4k.m3u8`, `https://brflix.test/${id}-fhd.m3u8`,
        `https://brflix.test/${id}-hd.m3u8`, `https://brflix.test/${id}-sd.m3u8`,
        `https://rei.test/${id}-1.m3u8`, `https://embed.test/${id}-1.m3u8`, `https://embed.test/${id}-2.m3u8`
      ], channel + ": ordem, limites e identidade isolada");
      assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV","BRFlix TV","BRFlix TV","BRFlix TV","Rei dos Embeds","EmbedTV","EmbedTV"]);
      assert.deepEqual(resolved.slice(0, 4).map((stream) => stream.qualityRank), [6,4,3,2]);
      assert.ok(resolved.every((stream) => stream.url.includes(id)));
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém isoladas as regras existentes de HBO MAX e ESPN e não limita canais comuns", () => {
  const rules = loadProviderSourceLimits();
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Max"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("ESPN"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Premiere 1"))?.providers, { "Rei dos Embeds": 1 });
  assert.equal(rules.some((rule) => rule.channels.includes("Record News")), false);
});


test("GuiRepo TV mapeia SPORTV e canais 2/3 individualmente, sem incluir SporTV 4", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.equal(gui.channelMap.has("sportv 4"), false);
  assert.equal(normalizeManifestChannelName("sportv2"), "sportv 2");
  assert.equal(normalizeManifestChannelName("SPORTV3"), "sportv 3");
  assert.equal(normalizeManifestChannelName("SporTV 2"), "sportv 2");
  assert.notEqual(normalizeManifestChannelName("SporTV"), normalizeManifestChannelName("SporTV 2"));
  assert.notEqual(normalizeManifestChannelName("SporTV 2"), normalizeManifestChannelName("SporTV 3"));
});

test("GuiRepo TV SporTV 1 a 3 preserva quatro qualidades BRFlix e, das 4 fontes Rei dos Embeds, mantém somente a primeira", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  assert.deepEqual(rules.find((rule) => rule.channels.includes("SporTV")), {
    addonId: "guirepotv",
    channels: ["SporTV", "SporTV 2", "SporTV 3"],
    providers: { "Rei dos Embeds": 1 }
  });
  const channels = ["SporTV", "SporTV 2", "SporTV 3"];
  const entries = channels.map((name, index) => ({ id: `sportv-${index + 1}`, type: "channel", name, streams: [] }));
  const payloads = new Map(entries.map((entry) => [`https://guirepo.test/stream/channel/${entry.id}.json`, { streams: [
    { providerName: "EmbedTV", name: "Embed FHD", url: `https://embed.test/${entry.id}-1.m3u8` },
    { providerName: "Rei dos Embeds", name: "Fonte 1 (mantida)", url: `https://rei.test/${entry.id}-1.m3u8` },
    { providerName: "BRFlix TV", name: "Opção HD", title: `${entry.name} HD`, url: `https://brflix.test/${entry.id}-hd.m3u8` },
    { providerName: "BRFlix TV", name: "Opção SD", title: `${entry.name} SD`, url: `https://brflix.test/${entry.id}-sd.m3u8` },
    { providerName: "BRFlix TV", name: "Opção 4K", title: `${entry.name} 4K`, url: `https://brflix.test/${entry.id}-4k.m3u8` },
    { providerName: "Rei dos Embeds", name: "Fonte 2 (descartada)", url: `https://rei.test/${entry.id}-2.m3u8` },
    { providerName: "Rei dos Embeds", name: "Fonte 3 (descartada)", url: `https://rei.test/${entry.id}-3.m3u8` },
    { providerName: "Rei dos Embeds", name: "Fonte 4 (descartada)", url: `https://rei.test/${entry.id}-4.m3u8` },
    { providerName: "BRFlix TV", name: "Opção FHD", title: `${entry.name} FHD`, url: `https://brflix.test/${entry.id}-fhd.m3u8` },
    { providerName: "EmbedTV", name: "Embed 2", url: `https://embed.test/${entry.id}-2.m3u8` }
  ] }]));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const payload = payloads.get(String(url));
    return { ok: Boolean(payload), status: payload ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" };
  };
  try {
    for (let index = 0; index < channels.length; index += 1) {
      const channel = channels[index], id = entries[index].id;
      const resolved = await resolveRemoteChannelStreams(addon, channel, entries, {
        alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules
      });
      const reiSources = payloads.get(`https://guirepo.test/stream/channel/${id}.json`).streams
        .filter((stream) => stream.providerName === "Rei dos Embeds");
      assert.equal(reiSources.length, 4, channel + ": fixture representa as quatro fontes entregues por Rei dos Embeds");
      assert.deepEqual(resolved.map((stream) => stream.url), [
        `https://brflix.test/${id}-4k.m3u8`, `https://brflix.test/${id}-fhd.m3u8`,
        `https://brflix.test/${id}-hd.m3u8`, `https://brflix.test/${id}-sd.m3u8`,
        `https://rei.test/${id}-1.m3u8`, `https://embed.test/${id}-1.m3u8`,
        `https://embed.test/${id}-2.m3u8`
      ], channel + ": das 4 fontes Rei dos Embeds, mantém somente a primeira; preserva BRFlix e EmbedTV");
      assert.deepEqual(resolved.map((stream) => stream.providerName), [
        "BRFlix TV", "BRFlix TV", "BRFlix TV", "BRFlix TV",
        "Rei dos Embeds", "EmbedTV", "EmbedTV"
      ]);
      assert.deepEqual(resolved.slice(0, 4).map((stream) => stream.qualityRank), [6, 4, 3, 2]);
      assert.ok(resolved.every((stream) => stream.url.includes(id)), "não mistura feeds entre canais");
    }
    const compactEntries = [
      { id: "sportv-compact-2", type: "channel", name: "sportv2", streams: [{ url: "https://stream.test/compact2.m3u8" }] },
      { id: "sportv-compact-3", type: "channel", name: "sportv3", streams: [{ url: "https://stream.test/compact3.m3u8" }] }
    ];
    assert.deepEqual((await resolveRemoteChannelStreams(addon, "SporTV 2", compactEntries)).map((s) => s.url), ["https://stream.test/compact2.m3u8"]);
    assert.deepEqual((await resolveRemoteChannelStreams(addon, "SporTV 3", compactEntries)).map((s) => s.url), ["https://stream.test/compact3.m3u8"]);
    assert.deepEqual(await resolveRemoteChannelStreams(addon, "SporTV", compactEntries), []);
    const noFour = loadTvAddonMappings().find((item) => item.id === "guirepotv");
    assert.equal(noFour.channelMap.has("sportv 4"), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém regras de HBO MAX, ESPN e PREMIERE isoladas da nova regra SPORTV", () => {
  const rules = loadProviderSourceLimits();
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Max"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("ESPN"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Premiere 1"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("SporTV"))?.providers, { "Rei dos Embeds": 1 });
  assert.equal(rules.some((rule) => rule.channels.includes("SporTV 4")), false);
  assert.equal(rules.some((rule) => rule.channels.includes("Record News")), false);
});


test("GuiRepo TV bloqueia todas as variantes de CazéTV sem afetar outros addons", async () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  const bsweb = mappings.find((addon) => addon.id === "bswebtv");
  const tvvio = mappings.find((addon) => addon.id === "tvvio");
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);

  const variants = ["CAZÉTV", "CAZETV", "CazéTV", "CazeTV", "CazéTV 1", "CazéTV 2", "CazéTV 3", "CazéTV2", "Cazé TV", "Cazé TV 1", "Caze TV 02"];
  const guiEntries = variants.map((name, index) => ({
    id: `gui-caze-${index}`, type: "channel", name,
    streams: [{ url: `https://guirepo.test/caze-${index}.m3u8` }]
  }));
  for (const variant of variants) {
    assert.deepEqual(
      await resolveRemoteChannelStreams(gui, variant, guiEntries),
      [],
      `GuiRepo TV não pode resolver ${variant} nem por match automático`
    );
  }

  const otherAddonEntries = [
    { id: "bsweb-caze", type: "channel", name: "CazéTV", streams: [{ url: "https://bsweb.test/cazetv.m3u8" }] },
    { id: "tvvio-caze-2", type: "channel", name: "CazéTV 2", streams: [{ url: "https://tvvio.test/cazetv2.m3u8" }] }
  ];
  assert.deepEqual(
    (await resolveRemoteChannelStreams(bsweb, "CAZÉTV", otherAddonEntries)).map((stream) => stream.url),
    ["https://bsweb.test/cazetv.m3u8"]
  );
  assert.deepEqual(
    (await resolveRemoteChannelStreams(tvvio, "CazéTV 2", otherAddonEntries)).map((stream) => stream.url),
    ["https://tvvio.test/cazetv2.m3u8"]
  );

  const eventResult = resolveEventStreams(
    { id: "caze-match", title: "Time A x Time B", channels: [{ name: "CAZÉTV" }] },
    {
      mappings: [gui, bsweb],
      remoteStreamsByAddon: new Map([
        ["guirepotv::cazetv", [{ url: "https://guirepo.test/should-never-appear.m3u8" }]],
        ["bswebtv::cazetv", [{ url: "https://bsweb.test/cazetv.m3u8", channelVariantName: "CazéTV" }]]
      ])
    }
  );
  assert.deepEqual(eventResult.streams.map((stream) => stream.addonId), ["bswebtv"]);
  assert.equal(eventResult.streams.some((stream) => stream.addonId === "guirepotv"), false);
});

test("bloqueio CazéTV do GuiRepo TV não altera os mapeamentos validados de HBO MAX, ESPN, PREMIERE e SPORTV", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Max"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("ESPN"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Premiere 1"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("SporTV"))?.providers, { "Rei dos Embeds": 1 });
});


test("GuiRepo TV mapeia APPLE TV e APPLE TV+ exclusivamente para Apple TV 2", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("apple tv plus"), ["Apple TV 2"]);
  assert.equal(normalizeManifestChannelName("Apple TV 2"), "apple 2");
  assert.equal(normalizeManifestChannelName("appletv2"), "apple 2");
});

test("GuiRepo TV Apple TV 2 limita BRFlix e Rei à primeira fonte e preserva EmbedTV", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const appleRule = rules.find((rule) => rule.addonId === "guirepotv" && rule.channels.includes("Apple TV 2"));
  assert.deepEqual(appleRule, {
    addonId: "guirepotv",
    channels: ["Apple TV 2"],
    providers: { "BRFlix TV": 1, "Rei dos Embeds": 1 }
  });

  const entry = { id: "apple-tv-2", type: "channel", name: "Apple TV 2", streams: [] };
  const streams = [
    ...Array.from({ length: 6 }, (_, index) => ({
      providerName: "BRFlix TV", name: `BRFlix opção ${index + 1}`,
      url: `https://brflix.test/apple-tv-2-${index + 1}.m3u8`
    })),
    ...Array.from({ length: 6 }, (_, index) => ({
      providerName: "Rei dos Embeds", name: `Rei opção ${index + 1}`,
      url: `https://rei.test/apple-tv-2-${index + 1}.m3u8`
    })),
    { providerName: "EmbedTV", name: "EmbedTV fonte 1", url: "https://embed.test/apple-tv-2-1.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV fonte 2", url: "https://embed.test/apple-tv-2-2.m3u8" }
  ];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const ok = String(url) === "https://guirepo.test/stream/channel/apple-tv-2.json";
    return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify({ streams }) : "" };
  };

  try {
    const resolved = await resolveRemoteChannelStreams(addon, "Apple TV 2", [entry], {
      alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules
    });
    assert.deepEqual(resolved.map((stream) => stream.url), [
      "https://brflix.test/apple-tv-2-1.m3u8",
      "https://rei.test/apple-tv-2-1.m3u8",
      "https://embed.test/apple-tv-2-1.m3u8",
      "https://embed.test/apple-tv-2-2.m3u8"
    ]);
    assert.deepEqual(resolved.map((stream) => stream.providerName), [
      "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GuiRepo TV bloqueia Apple TV base e Apple TV 3 a 6, sem fallback por nome", async () => {
  const gui = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const pages = ["Apple TV", "Apple TV 2", "Apple TV 3", "Apple TV 4", "Apple TV 5", "Apple TV 6"];
  const entries = pages.map((name, index) => ({
    id: `apple-page-${index}`, type: "channel", name,
    streams: [{ url: `https://guirepo.test/${index}.m3u8` }]
  }));

  for (const forbidden of ["Apple TV", "Apple TV 3", "Apple TV 4", "Apple TV 5", "Apple TV 6"]) {
    assert.deepEqual(
      await resolveRemoteChannelStreams(gui, forbidden, entries),
      [],
      `GuiRepo TV não resolve a página proibida ${forbidden}`
    );
  }
  const allowed = await resolveRemoteChannelStreams(gui, "Apple TV 2", entries);
  assert.deepEqual(allowed.map((stream) => stream.channelVariantName), ["Apple TV 2"]);
  assert.deepEqual(allowed.map((stream) => stream.url), ["https://guirepo.test/1.m3u8"]);

  const mappings = loadTvAddonMappings();
  const mappedGui = mappings.find((addon) => addon.id === "guirepotv");
  const eventResult = resolveEventStreams(
    { id: "apple-match", title: "Time A x Time B", channels: [{ name: "APPLE TV" }] },
    {
      mappings: [mappedGui],
      remoteStreamsByAddon: new Map([
        ["guirepotv::apple 2", [{
          url: "https://guirepo.test/apple-tv-2.m3u8",
          providerName: "EmbedTV",
          channelVariantName: "Apple TV 2"
        }]],
        ["guirepotv::apple", [{ url: "https://guirepo.test/apple-base-leak.m3u8" }]],
        ["guirepotv::apple 3", [{ url: "https://guirepo.test/apple-3-leak.m3u8" }]]
      ])
    }
  );
  assert.deepEqual(eventResult.streams.map((stream) => stream.channelName), ["Apple TV 2"]);
  assert.deepEqual(eventResult.streams.map((stream) => stream.url), ["https://guirepo.test/apple-tv-2.m3u8"]);
});

test("regressão das regras GuiRepo HBO MAX, ESPN, PREMIERE, SPORTV e CAZÉTV permanece preservada", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);

  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Max"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("ESPN"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Premiere 1"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("SporTV"))?.providers, { "Rei dos Embeds": 1 });
  assert.equal(rules.some((rule) => rule.channels.includes("SporTV 4")), false);
});


test("GuiRepo TV mapeia DAZN e Dazn 1-10 individualmente, incluindo nomes compactos sem colisões", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  for (let number = 1; number <= 10; number += 1) {
    const official = number === 1 ? "Dazn" : `Dazn ${number}`;
    const key = number === 1 ? "dazn" : `dazn ${number}`;
    assert.deepEqual(gui.channelMap.get(key), [official]);
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(official)), [official]);
  }
  assert.deepEqual(gui.channelMap.get("dazn 1"), ["Dazn"]);
  assert.equal(normalizeManifestChannelName("Dazn 1"), "dazn");
  assert.equal(normalizeManifestChannelName("dazn1"), "dazn");
  assert.equal(normalizeManifestChannelName("dazn2"), "dazn 2");
  assert.equal(normalizeManifestChannelName("DAZN10"), "dazn 10");
  assert.notEqual(normalizeManifestChannelName("Dazn"), normalizeManifestChannelName("Dazn 10"));
  assert.notEqual(normalizeManifestChannelName("Dazn 2"), normalizeManifestChannelName("Dazn 10"));
});

test("GuiRepo TV limita DAZN a 2 BRFlix e 1 Rei, ordena qualidade após retenção e preserva EmbedTV", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const rule = rules.find((item) => item.addonId === "guirepotv" && item.channels.includes("Dazn"));
  assert.deepEqual(rule, { addonId: "guirepotv", channels: ["Dazn","Dazn 2","Dazn 3","Dazn 4","Dazn 5","Dazn 6","Dazn 7","Dazn 8","Dazn 9","Dazn 10"], providers: { "BRFlix TV": 2, "Rei dos Embeds": 1 } });
  const entries = rule.channels.map((name,i)=>({id:`dazn-${i+1}`,type:"channel",name,streams:[]}));
  const payloads = new Map(entries.map(entry=>[`https://guirepo.test/stream/channel/${entry.id}.json`,{streams:[
    {providerName:"EmbedTV",name:"Embed FHD",title:`${entry.name} FHD`,url:`https://embed.test/${entry.id}-1.m3u8`},
    {providerName:"Rei dos Embeds",name:"Rei primeira",url:`https://rei.test/${entry.id}-1.m3u8`},
    {providerName:"BRFlix TV",name:"BRFlix HD",title:`${entry.name} HD`,url:`https://brflix.test/${entry.id}-hd.m3u8`},
    {providerName:"BRFlix TV",name:"BRFlix 4K",title:`${entry.name} 4K`,url:`https://brflix.test/${entry.id}-4k.m3u8`},
    {providerName:"BRFlix TV",name:"BRFlix FHD descartada",title:`${entry.name} FHD`,url:`https://brflix.test/${entry.id}-fhd.m3u8`},
    ...Array.from({length:9},(_,i)=>({providerName:"Rei dos Embeds",name:`Rei opção ${i+2}`,url:`https://rei.test/${entry.id}-${i+2}.m3u8`})),
    {providerName:"EmbedTV",name:"Embed HD",title:`${entry.name} HD`,url:`https://embed.test/${entry.id}-2.m3u8`}
  ]}]));
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async url=>{const payload=payloads.get(String(url));return {ok:Boolean(payload),status:payload?200:404,text:async()=>payload?JSON.stringify(payload):""};};
  try {
    for(let i=0;i<entries.length;i++){
      const id=entries[i].id, resolved=await resolveRemoteChannelStreams(addon,entries[i].name,entries,{alwaysRefresh:true,timeoutMs:100,providerSourceLimits:rules});
      assert.deepEqual(resolved.map(s=>s.url),[`https://brflix.test/${id}-4k.m3u8`,`https://brflix.test/${id}-hd.m3u8`,`https://rei.test/${id}-1.m3u8`,`https://embed.test/${id}-1.m3u8`,`https://embed.test/${id}-2.m3u8`]);
      assert.deepEqual(resolved.map(s=>s.providerName),["BRFlix TV","BRFlix TV","Rei dos Embeds","EmbedTV","EmbedTV"]);
      assert.deepEqual(resolved.slice(0,2).map(s=>s.qualityRank),[6,3]);
      assert.ok(resolved.every(s=>s.url.includes(id)));
    }
    const single={id:"dazn-single",type:"channel",name:"Dazn 10",streams:[]};
    globalThis.fetch=async url=>{const ok=String(url)==="https://guirepo.test/stream/channel/dazn-single.json";const payload=ok?{streams:[
      {providerName:"BRFlix TV",name:"Única fonte HD",title:"Dazn 10 HD",url:"https://brflix.test/dazn-single-hd.m3u8"},
      {providerName:"Rei dos Embeds",name:"Rei 1",url:"https://rei.test/dazn-single-1.m3u8"},
      {providerName:"Rei dos Embeds",name:"Rei 2",url:"https://rei.test/dazn-single-2.m3u8"},
      {providerName:"EmbedTV",name:"Embed 1",url:"https://embed.test/dazn-single-1.m3u8"}
    ]}:null;return {ok,status:ok?200:404,text:async()=>payload?JSON.stringify(payload):""};};
    const one=await resolveRemoteChannelStreams(addon,"Dazn 10",[single],{alwaysRefresh:true,timeoutMs:100,providerSourceLimits:rules});
    assert.deepEqual(one.map(s=>s.url),["https://brflix.test/dazn-single-hd.m3u8","https://rei.test/dazn-single-1.m3u8","https://embed.test/dazn-single-1.m3u8"]);
  } finally {globalThis.fetch=originalFetch;}
});

test("DAZN do GuiRepo TV não colide com Dazn 10 e preserva regressões anteriores", async () => {
  const addon={id:"guirepotv",name:"GuiRepo TV",manifestUrl:"https://guirepo.test/manifest.json"};
  const entries=[
    {id:"dazn-base",type:"channel",name:"Dazn",streams:[{url:"https://gui.test/base.m3u8"}]},
    {id:"dazn-10",type:"channel",name:"dazn10",streams:[{url:"https://gui.test/ten.m3u8"}]}
  ];
  assert.deepEqual((await resolveRemoteChannelStreams(addon,"Dazn",entries)).map(s=>s.url),["https://gui.test/base.m3u8"]);
  assert.deepEqual((await resolveRemoteChannelStreams(addon,"Dazn 10",entries)).map(s=>s.url),["https://gui.test/ten.m3u8"]);
  const gui=loadTvAddonMappings().find(a=>a.id==="guirepotv"), rules=loadProviderSourceLimits().filter(r=>r.addonId==="guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"),["Max","Max 2","Max 3","Max 4","Max 5","Max 6","Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"),["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"),["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"),["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"),["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"),["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"),[]);
  assert.deepEqual(gui.channelMap.get("caze tv"),[]);
  assert.deepEqual(gui.channelMap.get("apple tv"),["Apple TV 2"]);
  assert.deepEqual(rules.find(r=>r.channels.includes("Max"))?.providers,{"BRFlix TV":1,"Rei dos Embeds":1});
  assert.deepEqual(rules.find(r=>r.channels.includes("ESPN"))?.providers,{"Rei dos Embeds":1});
  assert.deepEqual(rules.find(r=>r.channels.includes("Premiere 1"))?.providers,{"Rei dos Embeds":1});
  assert.deepEqual(rules.find(r=>r.channels.includes("SporTV"))?.providers,{"Rei dos Embeds":1});
  assert.deepEqual(rules.find(r=>r.channels.includes("Apple TV 2"))?.providers,{"BRFlix TV":1,"Rei dos Embeds":1});
});

test("GuiRepo TV mapeia Disney+ a Disney+ 8 individualmente e libera somente seu mapeamento explícito", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  for (const n of [0, 2, 3, 4, 5, 6, 7, 8]) {
    const official = n === 0 ? "Disney+" : "Disney+ " + n;
    const expected = n === 0 ? "Disney+ 2" : official;
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(official)), [expected]);
  }
  for (const alias of ["DISNEY+", "DISNEY PLUS", "Disney+", "DISNEY+2", "DISNEY2", "DISNEY+ 2", "Disney+ 8"]) {
    const key = normalizeLookupKey(alias);
    const alternate = normalizeLookupKey(normalizeManifestChannelName(alias));
    assert.ok((gui.channelMap.get(key) || gui.channelMap.get(alternate))?.length, "alias " + alias);
  }
  assert.deepEqual(mappings.find((a) => a.id === "ntctv").channelMap.get("disney plus"), []);
  assert.equal(normalizeManifestChannelName("disney+2"), "disney 2");
  assert.equal(normalizeManifestChannelName("disney2"), "disney 2");
  assert.notEqual(normalizeManifestChannelName("Disney+"), normalizeManifestChannelName("Disney+ 2"));
});

test("GuiRepo TV Disney+ base usa Disney+ 2, exclui BRFlix, limita Rei a uma e mantém EmbedTV", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const entry = { id: "disney-2", type: "channel", name: "Disney+ 2", streams: [] };
  const streams = [
    { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Disney+ 2 4K", url: "https://brflix.test/disney-2-4k.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix HD", title: "Disney+ 2 HD", url: "https://brflix.test/disney-2-hd.m3u8" },
    ...Array.from({ length: 8 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/disney-2-" + (i + 1) + ".m3u8" })),
    { providerName: "EmbedTV", name: "Embed 1", url: "https://embed.test/disney-2-1.m3u8" },
    { providerName: "EmbedTV", name: "Embed 2", url: "https://embed.test/disney-2-2.m3u8" }
  ];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { const ok = String(url) === "https://guirepo.test/stream/channel/disney-2.json"; return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify({ streams }) : "" }; };
  try {
    const resolved = await resolveRemoteChannelStreams(addon, "Disney+ 2", [entry], { alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Disney+" });
    assert.deepEqual(resolved.map((s) => s.providerName), ["Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.deepEqual(resolved.map((s) => s.url), ["https://rei.test/disney-2-1.m3u8", "https://embed.test/disney-2-1.m3u8", "https://embed.test/disney-2-2.m3u8"]);
    assert.ok(resolved.every((s) => s.logicalChannelName === "Disney+"));
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV Disney+ 2 a 8 retém duas BRFlix por canal, ordena qualidade e limita Rei a uma", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const pages = Array.from({ length: 7 }, (_, i) => "Disney+ " + (i + 2));
  const entries = pages.map((name, i) => ({ id: "disney-" + (i + 2), type: "channel", name, streams: [] }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const match = String(url).match(/\/stream\/channel\/(disney-\d+)\.json$/);
    if (!match) return { ok: false, status: 404, text: async () => "" };
    const id = match[1], page = Number(id.split("-")[1]);
    const streams = [
      { providerName: "BRFlix TV", name: "BRFlix HD", title: "Disney+ " + page + " HD", url: "https://brflix.test/" + id + "-hd.m3u8" },
      { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Disney+ " + page + " 4K", url: "https://brflix.test/" + id + "-4k.m3u8" },
      { providerName: "BRFlix TV", name: "BRFlix FHD descartada", title: "Disney+ " + page + " FHD", url: "https://brflix.test/" + id + "-fhd.m3u8" },
      ...Array.from({ length: 8 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/" + id + "-" + (i + 1) + ".m3u8" })),
      { providerName: "EmbedTV", name: "Embed 1", url: "https://embed.test/" + id + "-1.m3u8" },
      { providerName: "EmbedTV", name: "Embed 2", url: "https://embed.test/" + id + "-2.m3u8" }
    ];
    return { ok: true, status: 200, text: async () => JSON.stringify({ streams }) };
  };
  try {
    for (const entry of entries) {
      const resolved = await resolveRemoteChannelStreams(addon, entry.name, entries, { alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: entry.name });
      assert.deepEqual(resolved.map((s) => s.providerName), ["BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
      assert.deepEqual(resolved.slice(0, 2).map((s) => s.qualityRank), [6, 3]);
      assert.deepEqual(resolved.map((s) => s.url), ["https://brflix.test/" + entry.id + "-4k.m3u8", "https://brflix.test/" + entry.id + "-hd.m3u8", "https://rei.test/" + entry.id + "-1.m3u8", "https://embed.test/" + entry.id + "-1.m3u8", "https://embed.test/" + entry.id + "-2.m3u8"]);
      assert.ok(resolved.every((s) => s.url.includes(entry.id)));
    }
    const oneEntry = { id: "disney-8-single", type: "channel", name: "Disney+ 8", streams: [] };
    globalThis.fetch = async (url) => { const ok = String(url) === "https://guirepo.test/stream/channel/disney-8-single.json"; const payload = ok ? { streams: [
      { providerName: "BRFlix TV", name: "Única BRFlix", title: "Disney+ 8 HD", url: "https://brflix.test/disney-8-single-hd.m3u8" },
      { providerName: "Rei dos Embeds", name: "Rei 1", url: "https://rei.test/disney-8-single-1.m3u8" },
      { providerName: "Rei dos Embeds", name: "Rei 2", url: "https://rei.test/disney-8-single-2.m3u8" },
      { providerName: "EmbedTV", name: "Embed 1", url: "https://embed.test/disney-8-single-1.m3u8" }
    ] } : null; return { ok, status: ok ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" }; };
    const one = await resolveRemoteChannelStreams(addon, "Disney+ 8", [oneEntry], { alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Disney+ 8" });
    assert.deepEqual(one.map((s) => s.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV"]);
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém as regressões de HBO MAX, ESPN, PREMIERE, SPORTV, CAZÉTV, APPLE TV e DAZN", () => {
  const gui = loadTvAddonMappings().find((a) => a.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((r) => r.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(rules.find((r) => r.channels.includes("Dazn"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((r) => r.channels.includes("Max"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((r) => r.channels.includes("ESPN"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((r) => r.channels.includes("Premiere 1"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((r) => r.channels.includes("SporTV"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((r) => r.channels.includes("Apple TV 2"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
});

test("GuiRepo TV bloqueia NSPORTS e variantes equivalentes sem afetar outros addons", async () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  const ntc = mappings.find((addon) => addon.id === "ntctv");
  assert.deepEqual(gui.channelMap.get("nsports"), []);

  const variants = [
    "NSPORTS", "N SPORTS", "Nsports", "N-Sports", "n sports",
    "NSPORTS 1", "N SPORTS 2", "NSports 3 FHD", "N-Sports HD",
    "N SPORTS UHD", "NSPORTS 4K", "N SPORTS SD"
  ];
  const guiEntries = variants.map((name, index) => ({
    id: `gui-nsports-${index}`, type: "channel", name,
    streams: [{ url: `https://guirepo.test/nsports-${index}.m3u8` }]
  }));
  for (const variant of variants) {
    assert.deepEqual(
      await resolveRemoteChannelStreams(gui, variant, guiEntries),
      [],
      `GuiRepo TV não pode resolver ${variant} nem por match automático`
    );
  }

  const ntcEntry = {
    id: "ntc-nsports", type: "channel", name: "Nsports FHD",
    streams: [{ url: "https://ntc.test/nsports-fhd.m3u8" }]
  };
  const ntcResolved = await resolveRemoteChannelStreams(ntc, "Nsports FHD", [ntcEntry]);
  assert.deepEqual(ntcResolved.map((stream) => stream.url), ["https://ntc.test/nsports-fhd.m3u8"]);

  const event = {
    id: "nsports-event", title: "Time A x Time B",
    channels: [{ name: "N SPORTS" }, { name: "NSPORTS 2 HD" }]
  };
  const injectedIndex = new Map([
    ["guirepotv::nsports", [{ url: "https://guirepo.test/must-not-appear.m3u8" }]],
    ["guirepotv::nsports 2 hd", [{ url: "https://guirepo.test/must-not-appear-2.m3u8" }]]
  ]);
  const eventResult = resolveEventStreams(event, { mappings: [gui], remoteStreamsByAddon: injectedIndex });
  assert.equal(eventResult.streams.some((stream) => stream.addonId === "guirepotv"), false);
  assert.equal(eventResult.hasStreams, false);

  const originalFetch = globalThis.fetch;
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  try {
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value === "https://guirepo.test/manifest.json") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
      }
      if (value === "https://guirepo.test/catalog/channel/channels.json") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ metas: guiEntries }) };
      }
      return { ok: false, status: 404, text: async () => "" };
    };
    const builtIndex = await buildRemoteStreamsMapForEvents([event], {
      mappings: [gui], timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits()
    });
    assert.equal([...builtIndex.keys()].some((key) => key.startsWith("guirepotv::nsports")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GuiRepo TV bloqueia GE TV e variantes equivalentes sem afetar outros addons", async () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  const ntc = mappings.find((addon) => addon.id === "ntctv");
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("getv"), []);

  const variants = ["GE TV", "GETV", "ge tv", "Ge Tv", "GE TV 1", "GE TV 2", "GE TV FHD", "GE TV HD", "GE TV SD", "GETV FHD", "GETV HD"];
  const guiEntries = variants.map((name, index) => ({
    id: `gui-ge-tv-${index}`, type: "channel", name,
    streams: [{ url: `https://guirepo.test/ge-tv-${index}.m3u8` }]
  }));
  for (const variant of variants) {
    assert.deepEqual(
      await resolveRemoteChannelStreams(gui, variant, guiEntries),
      [],
      `GuiRepo TV não pode resolver ${variant} nem por match automático`
    );
  }

  const ntcEntry = { id: "ntc-ge-tv", type: "channel", name: "GE TV FHD", streams: [
    { url: "https://ntc.test/ge-tv-fhd.m3u8" }
  ] };
  const ntcResolved = await resolveRemoteChannelStreams(ntc, "GE TV FHD", [ntcEntry]);
  assert.deepEqual(ntcResolved.map((stream) => stream.url), ["https://ntc.test/ge-tv-fhd.m3u8"]);

  const event = { id: "ge-tv-event", title: "Time A x Time B", channels: [{ name: "GETV" }, { name: "GE TV HD" }] };
  const eventResult = resolveEventStreams(event, {
    mappings: [gui],
    remoteStreamsByAddon: new Map([
      ["guirepotv::getv", [{ url: "https://guirepo.test/should-never-appear.m3u8" }]],
      ["guirepotv::ge tv hd", [{ url: "https://guirepo.test/also-never-appear.m3u8" }]]
    ])
  });
  assert.equal(eventResult.streams.some((stream) => stream.addonId === "guirepotv"), false);
  assert.equal(eventResult.hasStreams, false);
});

test("GuiRepo TV separa Disney+ base de Disney+ 2 no índice de eventos e conserva os limites próprios", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const event = { id: "disney-event", title: "Time A x Time B", channels: [{ name: "DISNEY+" }, { name: "DISNEY+ 2" }] };
  const metas = Array.from({ length: 7 }, (_, i) => ({ id: "disney-" + (i + 2), type: "channel", name: "Disney+ " + (i + 2) }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json?skip=7") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    const streamMatch = value.match(/\/stream\/channel\/(disney-\d+)\.json$/);
    if (streamMatch) {
      const id = streamMatch[1], page = Number(id.split("-")[1]);
      const streams = [
        { providerName: "BRFlix TV", name: "BRFlix HD", title: "Disney+ " + page + " HD", url: "https://brflix.test/" + id + "-hd.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Disney+ " + page + " 4K", url: "https://brflix.test/" + id + "-4k.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix FHD descartada", title: "Disney+ " + page + " FHD", url: "https://brflix.test/" + id + "-fhd.m3u8" },
        ...Array.from({ length: 8 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/" + id + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "Embed 1", url: "https://embed.test/" + id + "-1.m3u8" },
        { providerName: "EmbedTV", name: "Embed 2", url: "https://embed.test/" + id + "-2.m3u8" }
      ];
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits() });
    const baseKey = "guirepotv::disney 2::disney";
    const secondKey = "guirepotv::disney 2::disney 2";
    assert.ok(remote.has(baseKey), "Disney+ base precisa de índice separado");
    assert.ok(remote.has(secondKey), "Disney+ 2 precisa de índice separado");
    assert.deepEqual(remote.get(baseKey).map((s) => s.providerName), ["Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.deepEqual(remote.get(secondKey).map((s) => s.providerName), ["BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    const resolved = resolveEventStreams(event, { mappings, remoteStreamsByAddon: remote });
    assert.deepEqual([...new Set(resolved.streams.map((s) => normalizeManifestChannelName(s.channelName)))].sort(), ["disney", "disney 2"]);
    assert.equal(resolved.streams.some((s) => s.providerName === "BRFlix TV" && normalizeManifestChannelName(s.channelName) === "disney"), false);
    assert.equal(resolved.streams.some((s) => s.providerName === "BRFlix TV" && normalizeManifestChannelName(s.channelName) === "disney 2"), true);
  } finally { globalThis.fetch = originalFetch; }
});


test("GuiRepo TV mapeia Paramount+ até Paramount+ 4 individualmente e isola as páginas numeradas", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const expected = ["Paramount+", "Paramount+ 2", "Paramount+ 3", "Paramount+ 4"];
  for (const [index, name] of expected.entries()) {
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(name)), [name]);
    const compact = "PARAMOUNT+" + (index === 0 ? "" : String(index + 1));
    if (index === 0) {
      assert.deepEqual(gui.channelMap.get(normalizeLookupKey("PARAMOUNT+1")), ["Paramount+"]);
      assert.deepEqual(gui.channelMap.get(normalizeLookupKey("PARAMOUNT+ 1")), ["Paramount+"]);
    }
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(compact)), [name]);
  }
  assert.notEqual(normalizeManifestChannelName("Paramount+"), normalizeManifestChannelName("Paramount+ 2"));
  assert.notEqual(normalizeManifestChannelName("Paramount+ 2"), normalizeManifestChannelName("Paramount+ 3"));
  assert.notEqual(normalizeManifestChannelName("Paramount+ 3"), normalizeManifestChannelName("Paramount+ 4"));
});

test("GuiRepo TV bloqueia Paramount+ Extra e variantes Paramount Plus sem afetar outros addons", async () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  const ntc = mappings.find((addon) => addon.id === "ntctv");
  const blocked = ["Paramount+ Extra (Opção 1)", "PARAMOUNT+ EXTRA (OPCAO 1)", "Paramount Plus", "PARAMOUNT PLUS", "Paramount Plus 2", "PARAMOUNT PLUS 2", "Paramount Plus HD"];
  const entries = blocked.map((name, index) => ({ id: "paramount-blocked-" + index, type: "channel", name, streams: [{ url: "https://guirepo.test/blocked-" + index + ".m3u8" }] }));
  for (const name of blocked) assert.deepEqual(await resolveRemoteChannelStreams(gui, name, entries), [], name);
  const event = { id: "paramount-blocked-event", title: "A x B", channels: blocked.map((name) => ({ name })) };
  const injected = new Map(blocked.map((name, index) => ["guirepotv::" + normalizeManifestChannelName(name), [{ url: "https://guirepo.test/injected-" + index + ".m3u8" }]]));
  const result = resolveEventStreams(event, { mappings: [gui], remoteStreamsByAddon: injected });
  assert.equal(result.streams.some((stream) => stream.addonId === "guirepotv"), false);
  const ntcEntry = { id: "ntc-paramount", type: "channel", name: "Paramount+", streams: [{ url: "https://ntc.test/paramount.m3u8" }] };
  assert.deepEqual((await resolveRemoteChannelStreams(ntc, "Paramount+", [ntcEntry])).map((stream) => stream.url), ["https://ntc.test/paramount.m3u8"]);
});

test("GuiRepo TV aplica limites Paramount por provedor após retenção, ordena BRFlix e preserva EmbedTV", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const pages = ["Paramount+", "Paramount+ 2", "Paramount+ 3", "Paramount+ 4"];
  const originalFetch = globalThis.fetch;
  try {
    for (const [index, page] of pages.entries()) {
      const entry = { id: "paramount-" + index, type: "channel", name: page, streams: [] };
      const payload = { streams: [
        { providerName: "BRFlix TV", name: "BRFlix FHD", title: page + " FHD", url: "https://brflix.test/" + index + "-fhd.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix 4K", title: page + " 4K", url: "https://brflix.test/" + index + "-4k.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix HD descartada", title: page + " HD", url: "https://brflix.test/" + index + "-hd.m3u8" },
        ...Array.from({ length: 4 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/" + index + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/" + index + "-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/" + index + "-2.m3u8" }
      ] };
      globalThis.fetch = async (url) => {
        const ok = String(url) === "https://guirepo.test/stream/channel/" + entry.id + ".json";
        return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
      };
      const resolved = await resolveRemoteChannelStreams(addon, page, [entry], { alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: page });
      assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"], page);
      assert.deepEqual(resolved.slice(0, 2).map((stream) => stream.qualityRank), [6, 4], page);
      assert.deepEqual(resolved.map((stream) => stream.url), [
        "https://brflix.test/" + index + "-4k.m3u8", "https://brflix.test/" + index + "-fhd.m3u8",
        "https://rei.test/" + index + "-1.m3u8", "https://embed.test/" + index + "-1.m3u8", "https://embed.test/" + index + "-2.m3u8"
      ], page);
    }
    const oneEntry = { id: "paramount-single", type: "channel", name: "Paramount+ 4", streams: [] };
    globalThis.fetch = async (url) => {
      const ok = String(url) === "https://guirepo.test/stream/channel/paramount-single.json";
      const payload = ok ? { streams: [
        { providerName: "BRFlix TV", name: "Única BRFlix HD", title: "Paramount+ 4 HD", url: "https://brflix.test/single-hd.m3u8" },
        ...Array.from({ length: 4 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/single-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/single-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/single-2.m3u8" }
      ] } : null;
      return { ok, status: ok ? 200 : 404, text: async () => payload ? JSON.stringify(payload) : "" };
    };
    const one = await resolveRemoteChannelStreams(addon, "Paramount+ 4", [oneEntry], { alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Paramount+ 4" });
    assert.deepEqual(one.map((stream) => stream.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.equal(one.filter((stream) => stream.providerName === "BRFlix TV").length, 1);
    assert.equal(one.filter((stream) => stream.providerName === "Rei dos Embeds").length, 1);
    assert.equal(one.filter((stream) => stream.providerName === "EmbedTV").length, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém as regressões dos grupos anteriores ao adicionar Paramount+", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
});


test("GuiRepo TV mantém a ordem dos provedores Paramount+ após a indexação final", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const event = { id: "paramount-index-event", title: "A x B", channels: [{ name: "PARAMOUNT+" }] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [{ id: "paramount-base", type: "channel", name: "Paramount+" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json?skip=1") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    if (value === "https://guirepo.test/stream/channel/paramount-base.json") return {
      ok: true, status: 200, text: async () => JSON.stringify({ streams: [
        { providerName: "BRFlix TV", name: "BRFlix HD", title: "Paramount+ HD", url: "https://brflix.test/base-hd.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Paramount+ 4K", url: "https://brflix.test/base-4k.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix FHD descartada", title: "Paramount+ FHD", url: "https://brflix.test/base-fhd.m3u8" },
        ...Array.from({ length: 4 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/base-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/base-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/base-2.m3u8" }
      ] })
    };
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits() });
    const streams = remote.get("guirepotv::paramount");
    assert.deepEqual(streams.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.deepEqual(streams.map((stream) => stream.url), [
      "https://brflix.test/base-4k.m3u8", "https://brflix.test/base-hd.m3u8",
      "https://rei.test/base-1.m3u8", "https://embed.test/base-1.m3u8", "https://embed.test/base-2.m3u8"
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

 
test("GuiRepo TV mapeia Prime Video até Prime Video 4 com aliases e isolamento estrito", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  const expected = ["Prime Video", "Prime Video 2", "Prime Video 3", "Prime Video 4"];
  for (const [index, channel] of expected.entries()) {
    const number = index === 0 ? "" : String(index + 1);
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(channel)), [channel]);
    for (const alias of ["PRIME VIDEO" + (number ? " " + number : ""), "PRIMEVIDEO" + number, "AMAZON PRIME VIDEO" + (number ? " " + number : "")]) {
      assert.deepEqual(gui.channelMap.get(normalizeLookupKey(alias)), [channel], alias);
    }
  }
  assert.deepEqual(gui.channelMap.get("prime video 1"), ["Prime Video"]);
  assert.deepEqual(gui.channelMap.get("primevideo1"), ["Prime Video"]);
  assert.notEqual(normalizeManifestChannelName("Prime Video"), normalizeManifestChannelName("Prime Video 2"));
  assert.notEqual(normalizeManifestChannelName("Prime Video 2"), normalizeManifestChannelName("Prime Video 3"));
  assert.notEqual(normalizeManifestChannelName("Prime Video 3"), normalizeManifestChannelName("Prime Video 4"));
  const ntc = mappings.find((addon) => addon.id === "ntctv");
  const bsweb = mappings.find((addon) => addon.id === "bswebtv");
  assert.deepEqual(ntc.channelMap.get("prime video"), []);
  assert.deepEqual(bsweb.channelMap.get("prime video"), ["Amazon Prime", "Amazon Prime 02", "Amazon Prime 03", "Amazon Prime 04", "Amazon Prime 05"]);
});

test("GuiRepo TV preserva todas as fontes BRFlix, limita Rei dos Embeds e mantém EmbedTV em Prime Video 1-4", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const pages = ["Prime Video", "Prime Video 2", "Prime Video 3", "Prime Video 4"];
  const originalFetch = globalThis.fetch;
  try {
    for (const [index, page] of pages.entries()) {
      const entry = { id: "prime-" + index, type: "channel", name: page, streams: [] };
      const payload = { streams: [
        { providerName: "BRFlix TV", name: "BRFlix HD", title: page + " HD", url: "https://brflix.test/" + index + "-hd.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix 4K", title: page + " 4K", url: "https://brflix.test/" + index + "-4k.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix FHD", title: page + " FHD", url: "https://brflix.test/" + index + "-fhd.m3u8" },
        ...Array.from({ length: 4 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/" + index + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/" + index + "-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/" + index + "-2.m3u8" }
      ] };
      globalThis.fetch = async (url) => {
        const ok = String(url) === "https://guirepo.test/stream/channel/" + entry.id + ".json";
        return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
      };
      const resolved = await resolveRemoteChannelStreams(addon, page, [entry], {
        alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: page
      });
      assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"], page);
      assert.deepEqual(resolved.slice(0, 3).map((stream) => stream.qualityRank), [6, 4, 3], page);
      assert.deepEqual(resolved.slice(3).map((stream) => stream.url), [
        "https://rei.test/" + index + "-1.m3u8",
        "https://embed.test/" + index + "-1.m3u8",
        "https://embed.test/" + index + "-2.m3u8"
      ], page);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV isola Prime Video base/1 e páginas 2-4 e preserva ordem dos provedores na indexação de eventos", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const channels = ["PRIME VIDEO", "PRIME VIDEO 2", "PRIME VIDEO 3", "PRIME VIDEO 4"];
  const pages = ["Prime Video", "Prime Video 2", "Prime Video 3", "Prime Video 4"];
  const event = { id: "prime-index-event", title: "A x B", channels: channels.map((name) => ({ name })) };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: pages.map((name, i) => ({ id: "prime-" + i, type: "channel", name })) }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json?skip=4") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    const match = value.match(/\/stream\/channel\/(prime-\d+)\.json$/);
    if (match) {
      const id = match[1], pageIndex = Number(id.split("-")[1]), page = pages[pageIndex];
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
        { providerName: "BRFlix TV", name: "BRFlix HD", title: page + " HD", url: "https://brflix.test/" + pageIndex + "-hd.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix 4K", title: page + " 4K", url: "https://brflix.test/" + pageIndex + "-4k.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix FHD", title: page + " FHD", url: "https://brflix.test/" + pageIndex + "-fhd.m3u8" },
        ...Array.from({ length: 4 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/" + pageIndex + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/" + pageIndex + "-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/" + pageIndex + "-2.m3u8" }
      ] }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits() });
    for (const [index, page] of pages.entries()) {
      const key = "guirepotv::" + normalizeManifestChannelName(page) + "::" + normalizeLookupKey(page);
      const streams = remote.get(key);
      assert.ok(streams, "índice individual ausente: " + key);
      assert.deepEqual(streams.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"], page);
      assert.deepEqual(streams.map((stream) => stream.url), [
        "https://brflix.test/" + index + "-4k.m3u8",
        "https://brflix.test/" + index + "-fhd.m3u8",
        "https://brflix.test/" + index + "-hd.m3u8",
        "https://rei.test/" + index + "-1.m3u8",
        "https://embed.test/" + index + "-1.m3u8",
        "https://embed.test/" + index + "-2.m3u8"
      ], page);
    }
    const resolved = resolveEventStreams(event, { mappings, remoteStreamsByAddon: remote });
    assert.equal(resolved.streams.length, 24);
    for (const page of pages) {
      const pageStreams = resolved.streams.filter((stream) => stream.channelName === page);
      assert.deepEqual(pageStreams.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"], page);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém intactas as regressões dos grupos anteriores ao adicionar Prime Video", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  const primeRule = rules.find((rule) => rule.channels.includes("Prime Video"));
  assert.deepEqual(primeRule?.channels, ["Prime Video", "Prime Video 2", "Prime Video 3", "Prime Video 4"]);
  assert.deepEqual(primeRule?.providers, { "Rei dos Embeds": 1 });
});


test("GuiRepo TV mapeia RECORD, Record, Record TV e Record SP exclusivamente para Record SP sem colidir com Record News", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  for (const alias of ["RECORD", "Record", "Record TV", "Record SP"]) {
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(alias)), ["Record SP"], alias);
  }
  assert.deepEqual(gui.channelMap.get("record news"), ["Record News"]);
  assert.notDeepEqual(gui.channelMap.get("record"), gui.channelMap.get("record news"));
  const others = mappings.filter((addon) => addon.id !== "guirepotv");
  assert.ok(others.some((addon) => addon.channelMap.get("record")?.length), "mapeamentos existentes dos demais addons preservados");
});

test("GuiRepo TV seleciona somente a 4ª fonte do Rei dos Embeds em Record SP, mantém BRFlix ordenado e EmbedTV intacto", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const entry = { id: "record-sp", type: "channel", name: "Record SP", streams: [] };
  const rules = loadProviderSourceLimits();
  const payload = { streams: [
    { providerName: "BRFlix TV", name: "BRFlix HD", title: "Record SP HD", url: "https://brflix.test/record-hd.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Record SP 4K", url: "https://brflix.test/record-4k.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix FHD", title: "Record SP FHD", url: "https://brflix.test/record-fhd.m3u8" },
    ...Array.from({ length: 5 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/record-" + (i + 1) + ".m3u8" })),
    { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/record-1.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/record-2.m3u8" }
  ] };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const ok = String(url) === "https://guirepo.test/stream/channel/record-sp.json";
      return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
    };
    const resolved = await resolveRemoteChannelStreams(addon, "Record SP", [entry], {
      alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Record SP"
    });
    assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.ok(resolved.slice(0, 3).every((stream, index, list) => index === 0 || list[index - 1].qualityRank >= stream.qualityRank), "BRFlix deve estar ordenado por qualidade");
    assert.deepEqual(resolved.map((stream) => stream.url), [
      "https://brflix.test/record-4k.m3u8", "https://brflix.test/record-fhd.m3u8", "https://brflix.test/record-hd.m3u8",
      "https://rei.test/record-4.m3u8", "https://embed.test/record-1.m3u8", "https://embed.test/record-2.m3u8"
    ]);
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV não seleciona Rei dos Embeds em Record SP quando há menos de quatro opções", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const rules = loadProviderSourceLimits();
  const originalFetch = globalThis.fetch;
  try {
    for (const count of [1, 2, 3]) {
      const entry = { id: "record-short-" + count, type: "channel", name: "Record SP", streams: [] };
      const payload = { streams: [
        ...Array.from({ length: count }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/short-" + count + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV", url: "https://embed.test/short-" + count + ".m3u8" }
      ] };
      globalThis.fetch = async (url) => {
        const ok = String(url) === "https://guirepo.test/stream/channel/" + entry.id + ".json";
        return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
      };
      const resolved = await resolveRemoteChannelStreams(addon, "Record SP", [entry], {
        alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Record SP"
      });
      assert.deepEqual(resolved.map((stream) => stream.providerName), ["EmbedTV"], "opções Rei: " + count);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV preserva a ordem dos provedores Record SP após indexação de eventos", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const event = { id: "record-index-event", title: "A x B", channels: [{ name: "RECORD" }] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [{ id: "record-sp", type: "channel", name: "Record SP" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json?skip=1") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    if (value === "https://guirepo.test/stream/channel/record-sp.json") return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
      { providerName: "BRFlix TV", name: "BRFlix HD", title: "Record SP HD", url: "https://brflix.test/index-hd.m3u8" },
      { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Record SP 4K", url: "https://brflix.test/index-4k.m3u8" },
      { providerName: "BRFlix TV", name: "BRFlix FHD", title: "Record SP FHD", url: "https://brflix.test/index-fhd.m3u8" },
      ...Array.from({ length: 5 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/index-" + (i + 1) + ".m3u8" })),
      { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/index-1.m3u8" },
      { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/index-2.m3u8" }
    ] }) };
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits() });
    const streams = remote.get("guirepotv::record");
    assert.ok(streams, "índice Record SP ausente");
    assert.deepEqual(streams.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.deepEqual(streams.map((stream) => stream.url), [
      "https://brflix.test/index-4k.m3u8", "https://brflix.test/index-fhd.m3u8", "https://brflix.test/index-hd.m3u8",
      "https://rei.test/index-4.m3u8", "https://embed.test/index-1.m3u8", "https://embed.test/index-2.m3u8"
    ]);
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém regressões dos grupos anteriores ao adicionar Record SP", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Prime Video"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Record SP"))?.providers, { "Rei dos Embeds": { selectIndices: [3] } });
});


test("GuiRepo TV mapeia SportyNet base/1, SportyNet 2 e Sportynet 3 com aliases isolados", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  const aliases = [
    [["SPORTYNET", "SPORTYNET 1", "SPORTYNET1", "SportyNet", "SportyNet 1", "SportyNet1"], "SportyNet"],
    [["SPORTYNET 2", "SPORTYNET2", "SportyNet 2", "SportyNet2"], "SportyNet 2"],
    [["SPORTYNET 3", "SPORTYNET3", "SportyNet 3", "Sportynet 3", "Sportynet3"], "Sportynet 3"]
  ];
  for (const [names, target] of aliases) {
    for (const name of names) {
      assert.deepEqual(gui.channelMap.get(normalizeLookupKey(name)), [target], name);
    }
  }
  assert.notEqual(normalizeManifestChannelName("SportyNet"), normalizeManifestChannelName("SportyNet 2"));
  assert.notEqual(normalizeManifestChannelName("SportyNet 2"), normalizeManifestChannelName("Sportynet 3"));
  assert.notEqual(normalizeManifestChannelName("SportyNet"), normalizeManifestChannelName("Sportynet 3"));
  const ntc = mappings.find((addon) => addon.id === "ntctv");
  assert.deepEqual(ntc.channelMap.get("sportynet"), ["SportyNet 01", "SportyNet 02", "SportyNet 03", "SportyNet 04", "SportyNet 05"]);
});

test("GuiRepo TV limita BRFlix e Rei a uma fonte, preserva EmbedTV e ordena provedores na resolução direta SportyNet", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const pages = ["SportyNet", "SportyNet 2", "Sportynet 3"];
  const rules = loadProviderSourceLimits();
  const sportyRule = rules.find((rule) => rule.addonId === "guirepotv" && rule.channels.includes("Sportynet 3"));
  assert.deepEqual(sportyRule?.channels, pages);
  assert.deepEqual(sportyRule?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  const originalFetch = globalThis.fetch;
  try {
    for (const [index, page] of pages.entries()) {
      const entry = { id: "sportynet-" + index, type: "channel", name: page, streams: [] };
      const payload = { streams: [
        { providerName: "BRFlix TV", name: "BRFlix primeira", title: page + " HD", url: "https://brflix.test/" + index + "-first.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix extra", title: page + " 4K", url: "https://brflix.test/" + index + "-extra.m3u8" },
        ...Array.from({ length: 3 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/" + index + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/" + index + "-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/" + index + "-2.m3u8" }
      ] };
      globalThis.fetch = async (url) => {
        const ok = String(url) === "https://guirepo.test/stream/channel/" + entry.id + ".json";
        return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
      };
      const resolved = await resolveRemoteChannelStreams(addon, page, [entry], {
        alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: page
      });
      assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"], page);
      assert.deepEqual(resolved.map((stream) => stream.url), [
        "https://brflix.test/" + index + "-first.m3u8",
        "https://rei.test/" + index + "-1.m3u8",
        "https://embed.test/" + index + "-1.m3u8",
        "https://embed.test/" + index + "-2.m3u8"
      ], page);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém isolamento, limites e ordem de provedores SportyNet na indexação de eventos", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const pages = ["SportyNet", "SportyNet 2", "Sportynet 3"];
  const aliases = ["SPORTYNET1", "SPORTYNET 2", "SportyNet 3"];
  const event = { id: "sportynet-index-event", title: "A x B", channels: aliases.map((name) => ({ name })) };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: pages.map((name, i) => ({ id: "sportynet-" + i, type: "channel", name })) }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json?skip=3") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    const match = value.match(/\/stream\/channel\/(sportynet-\d+)\.json$/);
    if (match) {
      const index = Number(match[1].split("-")[1]), page = pages[index];
      return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
        { providerName: "BRFlix TV", name: "BRFlix primeira", title: page + " HD", url: "https://brflix.test/event-" + index + "-first.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix extra", title: page + " 4K", url: "https://brflix.test/event-" + index + "-extra.m3u8" },
        ...Array.from({ length: 3 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/event-" + index + "-" + (i + 1) + ".m3u8" })),
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/event-" + index + "-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/event-" + index + "-2.m3u8" }
      ] }) };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits() });
    for (const [index, page] of pages.entries()) {
      const key = "guirepotv::" + normalizeLookupKey(normalizeManifestChannelName(page));
      const streams = remote.get(key);
      assert.ok(streams, "índice individual ausente: " + key);
      assert.deepEqual(streams.map((stream) => stream.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"], page);
      assert.deepEqual(streams.map((stream) => stream.url), [
        "https://brflix.test/event-" + index + "-first.m3u8",
        "https://rei.test/event-" + index + "-1.m3u8",
        "https://embed.test/event-" + index + "-1.m3u8",
        "https://embed.test/event-" + index + "-2.m3u8"
      ], page);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV preserva as regressões dos grupos anteriores ao adicionar SportyNet", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Sportynet 3"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Prime Video"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Record SP"))?.providers, { "Rei dos Embeds": { selectIndices: [3] } });
});


test("GuiRepo TV mapeia TV CULTURA e aliases exclusivamente para TV Cultura sem alterar outros addons", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  for (const alias of ["TV CULTURA", "TV Cultura", "Cultura", "CULTURA", "TVCULTURA"]) {
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(alias)), ["TV Cultura"], alias);
  }
  assert.deepEqual(gui.channelMap.get("record"), ["Record SP"]);
  assert.deepEqual(gui.channelMap.get("sportynet"), ["SportyNet"]);
  const otherMappings = mappings.filter((addon) => addon.id !== "guirepotv");
  assert.deepEqual(otherMappings.find((addon) => addon.id === "bswebtv").channelMap.get("tv cultura"), ["TV Cultura"]);
  assert.deepEqual(otherMappings.find((addon) => addon.id === "tvvio").channelMap.get("tv cultura"), ["TV Cultura"]);
  assert.deepEqual(otherMappings.find((addon) => addon.id === "tvplay").channelMap.get("tv cultura"), ["Cultura"]);
});

test("GuiRepo TV mantém todas as fontes BRFlix ordenadas, limita Rei dos Embeds à primeira opção e preserva EmbedTV em TV Cultura", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const entry = { id: "tv-cultura", type: "channel", name: "TV Cultura", streams: [] };
  const rules = loadProviderSourceLimits();
  const cultureRule = rules.find((rule) => rule.addonId === "guirepotv" && rule.channels.includes("TV Cultura"));
  assert.deepEqual(cultureRule?.providers, { "Rei dos Embeds": 1 });
  const payload = { streams: [
    { providerName: "BRFlix TV", name: "BRFlix HD", title: "TV Cultura HD", url: "https://brflix.test/cultura-hd.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix 4K", title: "TV Cultura 4K", url: "https://brflix.test/cultura-4k.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix FHD", title: "TV Cultura FHD", url: "https://brflix.test/cultura-fhd.m3u8" },
    ...Array.from({ length: 3 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/cultura-" + (i + 1) + ".m3u8" })),
    { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/cultura-1.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/cultura-2.m3u8" }
  ] };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const ok = String(url) === "https://guirepo.test/stream/channel/tv-cultura.json";
      return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
    };
    const resolved = await resolveRemoteChannelStreams(addon, "TV Cultura", [entry], {
      alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "TV Cultura"
    });
    assert.deepEqual(resolved.map((stream) => stream.providerName), [
      "BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"
    ]);
    assert.deepEqual(resolved.map((stream) => stream.url), [
      "https://brflix.test/cultura-4k.m3u8",
      "https://brflix.test/cultura-fhd.m3u8",
      "https://brflix.test/cultura-hd.m3u8",
      "https://rei.test/cultura-1.m3u8",
      "https://embed.test/cultura-1.m3u8",
      "https://embed.test/cultura-2.m3u8"
    ]);
    assert.ok(resolved.slice(0, 3).every((stream, index, list) =>
      index === 0 || list[index - 1].qualityRank >= stream.qualityRank
    ), "todas as fontes BRFlix devem permanecer ordenadas por qualidade");
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV preserva isolamento, limite e ordem dos provedores TV Cultura na indexação de eventos", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const event = { id: "tv-cultura-index-event", title: "A x B", channels: [{ name: "TV CULTURA" }, { name: "Cultura" }] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [{ id: "tv-cultura", type: "channel", name: "TV Cultura" }] }) };
    if (value === "https://guirepo.test/catalog/channel/channels.json?skip=1") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
    if (value === "https://guirepo.test/stream/channel/tv-cultura.json") return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
      { providerName: "BRFlix TV", name: "BRFlix HD", title: "TV Cultura HD", url: "https://brflix.test/index-hd.m3u8" },
      { providerName: "BRFlix TV", name: "BRFlix 4K", title: "TV Cultura 4K", url: "https://brflix.test/index-4k.m3u8" },
      { providerName: "BRFlix TV", name: "BRFlix FHD", title: "TV Cultura FHD", url: "https://brflix.test/index-fhd.m3u8" },
      ...Array.from({ length: 3 }, (_, i) => ({ providerName: "Rei dos Embeds", name: "Rei opção " + (i + 1), url: "https://rei.test/index-" + (i + 1) + ".m3u8" })),
      { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/index-1.m3u8" },
      { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/index-2.m3u8" }
    ] }) };
    return { ok: false, status: 404, text: async () => "" };
  };
  try {
    const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: loadProviderSourceLimits() });
    const streams = remote.get("guirepotv::tv cultura");
    assert.ok(streams, "índice TV Cultura ausente");
    assert.deepEqual(streams.map((stream) => stream.providerName), [
      "BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"
    ]);
    assert.deepEqual(streams.map((stream) => stream.url), [
      "https://brflix.test/index-4k.m3u8",
      "https://brflix.test/index-fhd.m3u8",
      "https://brflix.test/index-hd.m3u8",
      "https://rei.test/index-1.m3u8",
      "https://embed.test/index-1.m3u8",
      "https://embed.test/index-2.m3u8"
    ]);
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV mantém regressões dos grupos anteriores ao adicionar TV Cultura", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Prime Video"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Record SP"))?.providers, { "Rei dos Embeds": { selectIndices: [3] } });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Sportynet 3"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("TV Cultura"))?.providers, { "Rei dos Embeds": 1 });
});


test("GuiRepo TV mapeia TV GAZETA e aliases exclusivamente para Gazeta", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  for (const alias of ["TV GAZETA", "TV Gazeta", "Gazeta", "GAZETA", "TVGAZETA"]) {
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(alias)), ["Gazeta"], alias);
  }
  const otherMappings = mappings.filter((addon) => addon.id !== "guirepotv");
  assert.deepEqual(otherMappings.find((addon) => addon.id === "ntctv").channelMap.get("tv gazeta"), ["GAZETA HD"]);
  assert.deepEqual(otherMappings.find((addon) => addon.id === "bswebtv").channelMap.get("tv gazeta"), []);
  assert.deepEqual(otherMappings.find((addon) => addon.id === "tvvio").channelMap.get("tv gazeta"), []);
  assert.deepEqual(otherMappings.find((addon) => addon.id === "tvplay").channelMap.get("tv gazeta"), ["TV Gazeta"]);
  assert.deepEqual(mappings.pendingChannelKeys.filter((key) => key.includes("gazeta")), []);
});

test("GuiRepo TV limita BRFlix TV e Rei dos Embeds a uma fonte em Gazeta e preserva EmbedTV na resolução direta", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const entry = { id: "gazeta", type: "channel", name: "Gazeta", streams: [] };
  const rules = loadProviderSourceLimits();
  const gazetaRule = rules.find((rule) => rule.addonId === "guirepotv" && rule.channels.includes("Gazeta"));
  assert.deepEqual(gazetaRule?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  const originalFetch = globalThis.fetch;
  const makePayload = (multiple) => ({ streams: [
    { providerName: "BRFlix TV", name: "BRFlix primeira", title: "Gazeta HD", url: "https://brflix.test/gazeta-first.m3u8" },
    ...(multiple ? [{ providerName: "BRFlix TV", name: "BRFlix extra", title: "Gazeta 4K", url: "https://brflix.test/gazeta-extra.m3u8" }] : []),
    { providerName: "Rei dos Embeds", name: "Rei primeira", url: "https://rei.test/gazeta-first.m3u8" },
    ...(multiple ? [{ providerName: "Rei dos Embeds", name: "Rei extra", url: "https://rei.test/gazeta-extra.m3u8" }] : []),
    { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/gazeta-1.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/gazeta-2.m3u8" }
  ] });
  try {
    for (const multiple of [false, true]) {
      const payload = makePayload(multiple);
      globalThis.fetch = async (url) => {
        const ok = String(url) === "https://guirepo.test/stream/channel/gazeta.json";
        return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
      };
      const resolved = await resolveRemoteChannelStreams(addon, "Gazeta", [entry, { ...entry, id: "gazeta-decoy", name: "TV Gazeta" }], {
        alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Gazeta"
      });
      assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
      assert.deepEqual(resolved.map((stream) => stream.url), [
        "https://brflix.test/gazeta-first.m3u8",
        "https://rei.test/gazeta-first.m3u8",
        "https://embed.test/gazeta-1.m3u8",
        "https://embed.test/gazeta-2.m3u8"
      ]);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV isola aliases Gazeta, aplica limites e preserva ordem dos provedores na indexação de eventos", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const rules = loadProviderSourceLimits();
  const originalFetch = globalThis.fetch;
  const makePayload = (multiple) => ({ streams: [
    { providerName: "BRFlix TV", name: "BRFlix primeira", title: "Gazeta HD", url: "https://brflix.test/index-first.m3u8" },
    ...(multiple ? [{ providerName: "BRFlix TV", name: "BRFlix extra", title: "Gazeta 4K", url: "https://brflix.test/index-extra.m3u8" }] : []),
    { providerName: "Rei dos Embeds", name: "Rei primeira", url: "https://rei.test/index-first.m3u8" },
    ...(multiple ? [{ providerName: "Rei dos Embeds", name: "Rei extra", url: "https://rei.test/index-extra.m3u8" }] : []),
    { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/index-1.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/index-2.m3u8" }
  ] });
  try {
    for (const [multiple, aliases] of [
      [false, ["TV GAZETA"]],
      [true, ["TV Gazeta", "Gazeta", "GAZETA", "TVGAZETA"]]
    ]) {
      const event = { id: "gazeta-index-event", title: "A x B", channels: aliases.map((name) => ({ name })) };
      const payload = makePayload(multiple);
      globalThis.fetch = async (url) => {
        const value = String(url);
        if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
        if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [{ id: "gazeta", type: "channel", name: "Gazeta" }, { id: "gazeta-decoy", type: "channel", name: "TV Gazeta" }, { id: "gazeta-other", type: "channel", name: "Gazeta 2" }] }) };
        if (value === "https://guirepo.test/catalog/channel/channels.json?skip=3") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
        if (value === "https://guirepo.test/stream/channel/gazeta.json") return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
        return { ok: false, status: 404, text: async () => "" };
      };
      const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: rules });
      const streams = remote.get("guirepotv::gazeta");
      assert.ok(streams, "índice Gazeta ausente");
      assert.deepEqual(streams.map((stream) => stream.providerName), ["BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
      assert.deepEqual(streams.map((stream) => stream.url), [
        "https://brflix.test/index-first.m3u8",
        "https://rei.test/index-first.m3u8",
        "https://embed.test/index-1.m3u8",
        "https://embed.test/index-2.m3u8"
      ]);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV preserva regressões dos grupos anteriores ao adicionar Gazeta", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Prime Video"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Record SP"))?.providers, { "Rei dos Embeds": { selectIndices: [3] } });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Sportynet 3"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("TV Cultura"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Gazeta"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
});


test("GuiRepo TV mapeia BANDSPORTS e aliases exclusivamente para a página Band Sports", () => {
  const mappings = loadTvAddonMappings();
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  for (const alias of ["BANDSPORTS", "Band Sports", "BandSports", "BAND SPORTS", "BANDSPORTS1"]) {
    assert.deepEqual(gui.channelMap.get(normalizeLookupKey(alias)), ["Band Sports"], alias);
  }
  const others = mappings.filter((addon) => addon.id !== "guirepotv");
  for (const addon of others) assert.equal(addon.channelMap.has("bandsports"), false, addon.id);
  const rule = loadProviderSourceLimits().find((item) => item.addonId === "guirepotv" && item.channels.includes("Band Sports"));
  assert.deepEqual(rule?.providers, { "Rei dos Embeds": 1 });
});

test("GuiRepo TV isola Band Sports na resolução direta, mantém BRFlix por qualidade, limita Rei e preserva EmbedTV", async () => {
  const addon = { id: "guirepotv", name: "GuiRepo TV", manifestUrl: "https://guirepo.test/manifest.json" };
  const entry = { id: "band-sports", type: "channel", name: "Band Sports", streams: [] };
  const decoy = { id: "band-sports-1", type: "channel", name: "Band Sports 1", streams: [] };
  const rules = loadProviderSourceLimits();
  const payload = { streams: [
    { providerName: "BRFlix TV", name: "BRFlix HD", title: "Band Sports HD", quality: "HD", url: "https://brflix.test/bandsports-hd.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Band Sports 4K", quality: "4K", url: "https://brflix.test/bandsports-4k.m3u8" },
    { providerName: "BRFlix TV", name: "BRFlix FHD", title: "Band Sports FHD", quality: "FHD", url: "https://brflix.test/bandsports-fhd.m3u8" },
    { providerName: "Rei dos Embeds", name: "Rei primeira", url: "https://rei.test/bandsports-1.m3u8" },
    { providerName: "Rei dos Embeds", name: "Rei extra", url: "https://rei.test/bandsports-2.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/bandsports-1.m3u8" },
    { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/bandsports-2.m3u8" }
  ] };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const ok = String(url) === "https://guirepo.test/stream/channel/band-sports.json";
      return { ok, status: ok ? 200 : 404, text: async () => ok ? JSON.stringify(payload) : "" };
    };
    const resolved = await resolveRemoteChannelStreams(addon, "Band Sports", [entry, decoy], {
      alwaysRefresh: true, timeoutMs: 100, providerSourceLimits: rules, providerSourceLimitChannel: "Band Sports"
    });
    assert.deepEqual(resolved.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
    assert.deepEqual(resolved.map((stream) => stream.url), [
      "https://brflix.test/bandsports-4k.m3u8", "https://brflix.test/bandsports-fhd.m3u8",
      "https://brflix.test/bandsports-hd.m3u8", "https://rei.test/bandsports-1.m3u8",
      "https://embed.test/bandsports-1.m3u8", "https://embed.test/bandsports-2.m3u8"
    ]);
    assert.ok(resolved.slice(0, 3).every((stream, i, list) => i === 0 || list[i - 1].qualityRank >= stream.qualityRank));
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV isola aliases Band Sports e mantém limites e ordem na indexação de eventos", async () => {
  const mappings = loadTvAddonMappings();
  for (const addon of mappings) if (addon.id !== "guirepotv") addon.enabled = false;
  const gui = mappings.find((addon) => addon.id === "guirepotv");
  gui.manifestUrl = "https://guirepo.test/manifest.json";
  const rules = loadProviderSourceLimits();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value === "https://guirepo.test/manifest.json") return { ok: true, status: 200, text: async () => JSON.stringify({ catalogs: [{ type: "channel", id: "channels" }] }) };
      if (value === "https://guirepo.test/catalog/channel/channels.json") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [
        { id: "band-sports", type: "channel", name: "Band Sports" },
        { id: "band-sports-1", type: "channel", name: "Band Sports 1" },
        { id: "bandsports-extra", type: "channel", name: "BandSports Extra" }
      ] }) };
      if (value === "https://guirepo.test/catalog/channel/channels.json?skip=3") return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [] }) };
      if (value === "https://guirepo.test/stream/channel/band-sports.json") return { ok: true, status: 200, text: async () => JSON.stringify({ streams: [
        { providerName: "BRFlix TV", name: "BRFlix HD", title: "Band Sports HD", quality: "HD", url: "https://brflix.test/index-hd.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix 4K", title: "Band Sports 4K", quality: "4K", url: "https://brflix.test/index-4k.m3u8" },
        { providerName: "BRFlix TV", name: "BRFlix FHD", title: "Band Sports FHD", quality: "FHD", url: "https://brflix.test/index-fhd.m3u8" },
        { providerName: "Rei dos Embeds", name: "Rei primeira", url: "https://rei.test/index-1.m3u8" },
        { providerName: "Rei dos Embeds", name: "Rei extra", url: "https://rei.test/index-2.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 1", url: "https://embed.test/index-1.m3u8" },
        { providerName: "EmbedTV", name: "EmbedTV 2", url: "https://embed.test/index-2.m3u8" }
      ] }) };
      return { ok: false, status: 404, text: async () => "" };
    };
    for (const alias of ["BANDSPORTS", "Band Sports", "BandSports", "BAND SPORTS", "BANDSPORTS1"]) {
      const event = { id: "bandsports-event-" + normalizeLookupKey(alias), title: "A x B", channels: [{ name: alias }] };
      const remote = await buildRemoteStreamsMapForEvents([event], { mappings, timeoutMs: 100, providerSourceLimits: rules });
      const streams = remote.get("guirepotv::band sports");
      assert.ok(streams, "índice Band Sports ausente para " + alias);
      assert.deepEqual(streams.map((stream) => stream.providerName), ["BRFlix TV", "BRFlix TV", "BRFlix TV", "Rei dos Embeds", "EmbedTV", "EmbedTV"]);
      assert.deepEqual(streams.map((stream) => stream.url), [
        "https://brflix.test/index-4k.m3u8", "https://brflix.test/index-fhd.m3u8",
        "https://brflix.test/index-hd.m3u8", "https://rei.test/index-1.m3u8",
        "https://embed.test/index-1.m3u8", "https://embed.test/index-2.m3u8"
      ]);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("GuiRepo TV preserva regressões dos grupos anteriores ao adicionar Band Sports", () => {
  const gui = loadTvAddonMappings().find((addon) => addon.id === "guirepotv");
  const rules = loadProviderSourceLimits().filter((rule) => rule.addonId === "guirepotv");
  assert.deepEqual(gui.channelMap.get("hbo max"), ["Max", "Max 2", "Max 3", "Max 4", "Max 5", "Max 6", "Max 7"]);
  assert.deepEqual(gui.channelMap.get("espn"), ["ESPN"]);
  assert.deepEqual(gui.channelMap.get("premiere"), ["Premiere 1"]);
  assert.deepEqual(gui.channelMap.get("sportv"), ["SporTV"]);
  assert.deepEqual(gui.channelMap.get("sportv 2"), ["SporTV 2"]);
  assert.deepEqual(gui.channelMap.get("sportv 3"), ["SporTV 3"]);
  assert.deepEqual(gui.channelMap.get("cazetv"), []);
  assert.deepEqual(gui.channelMap.get("caze tv"), []);
  assert.deepEqual(gui.channelMap.get("apple tv"), ["Apple TV 2"]);
  assert.deepEqual(gui.channelMap.get("dazn"), ["Dazn"]);
  assert.deepEqual(gui.channelMap.get("disney plus"), ["Disney+ 2"]);
  assert.deepEqual(gui.channelMap.get("ge tv"), []);
  assert.deepEqual(gui.channelMap.get("nsports"), []);
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Paramount+"))?.providers, { "BRFlix TV": 2, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Prime Video"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Record SP"))?.providers, { "Rei dos Embeds": { selectIndices: [3] } });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Sportynet 3"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("TV Cultura"))?.providers, { "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Gazeta"))?.providers, { "BRFlix TV": 1, "Rei dos Embeds": 1 });
  assert.deepEqual(rules.find((rule) => rule.channels.includes("Band Sports"))?.providers, { "Rei dos Embeds": 1 });
});

test("sortResolvedStreams aplica prioridade oficial a IDs comunitários e M3U", () => {
  const streams = [
    { addonId: "guirepotv", addonName: "GuiRepo TV", channelName: "Xsports", title: "Xsports - GuiRepo", qualityRank: 4 },
    { addonId: "community.tvvio", addonName: "Tvvio", channelName: "Xsports", title: "XSports (direto)", qualityRank: 3 },
    { addonId: "m3u.bswebtv.addon", addonName: "Bsweb TV", channelName: "Xsports", title: "Xsports", qualityRank: 2 }
  ];
  const sorted = sortResolvedStreams(streams, [], ["bswebtv", "tvvio", "guirepotv"]);
  assert.deepEqual(sorted.map((stream) => stream.addonId), [
    "m3u.bswebtv.addon", "community.tvvio", "guirepotv"
  ]);
});
