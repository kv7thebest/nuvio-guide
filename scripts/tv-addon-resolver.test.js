import test from "node:test";
import assert from "node:assert/strict";
import { loadTvAddonMappings, resolveEventStreams } from "./tv-addon-resolver.js";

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
  assert.deepEqual(ntc.channelMap.get("disney"), []);
});

test("cruza os canais da partida com o NTC TV e monta abas Todos e por addon", () => {
  const result = resolveEventStreams({
    id: "match-1",
    title: "Time A x Time B",
    channels: [
      { name: "SPORTYNET" },
      { name: "YOUTUBE (ESPN BRASIL)" }
    ]
  });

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
  const result = resolveEventStreams({
    id: "match-2",
    title: "Time C x Time D",
    channels: [{ name: "DISNEY+" }, { name: "CAZÉTV" }]
  });

  assert.equal(result.hasStreams, false);
  assert.equal(result.playButtonLabel, "Reprodução indisponível");
  assert.equal(result.streams.length, 0);
  assert.deepEqual(result.tabs, [{ id: "all", label: "Todos", count: 0, streams: [] }]);
  assert.deepEqual(result.unmatchedChannels, ["Disney+", "CazéTV"]);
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
