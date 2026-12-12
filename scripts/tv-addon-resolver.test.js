import test from "node:test";
import assert from "node:assert/strict";
import {
  loadTvAddonMappings,
  loadTvAddonPriority,
  normalizeLookupKey,
  normalizeManifestChannelName,
  normalizeTargetChannelList,
  isUnavailableMappingValue,
  resolveEventStreams,
  buildRemoteStreamsMapForEvents,
  sanitizeChannelDisplayText
} from "./tv-addon-resolver.js";

test("carrega os seis addons de TV configurados sem consultar manifests remotos", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map((addon) => addon.id), [
    "ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"
  ]);
  assert.ok(addons.every((addon) => addon.enabled));
  assert.deepEqual(loadTvAddonPriority(), ["ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"]);
  assert.deepEqual(addons.find((addon) => addon.id === "ntctv").channelMap.get("youtube"), []);
  assert.deepEqual(addons.find((addon) => addon.id === "guirepotv").channelMap.get("ge tv"), []);
});

test("trata null, textos de indisponibilidade e arrays vazios como ausência de canal", () => {
  assert.equal(isUnavailableMappingValue(null), true);
  assert.equal(isUnavailableMappingValue("Canal Não Disponível"), true);
  assert.equal(isUnavailableMappingValue([]), true);
  assert.deepEqual(normalizeTargetChannelList(null), []);
  assert.deepEqual(normalizeTargetChannelList("Canal Não Disponível"), []);
  assert.deepEqual(normalizeTargetChannelList(["ESPN HD", null, "Canal Não Disponível", "ESPN HD"]), ["ESPN HD"]);
});

test("normaliza aliases sem perder números de canais e remove glifos proibidos", () => {
  assert.equal(normalizeLookupKey("CAZÉTV"), "cazetv");
  assert.equal(normalizeManifestChannelName("ESPN 6"), "espn 6");
  assert.equal(normalizeManifestChannelName("Globo SP FHD"), "globo sp");
  assert.notEqual(normalizeManifestChannelName("Globo SP FHD"), normalizeManifestChannelName("Globo RJ FHD"));
  assert.equal(sanitizeChannelDisplayText("ESPN △ FHD ▽"), "ESPN FHD");
});

test("cruza canais somente com mapeamentos habilitados e respeita prioridade de addons", () => {
  const mappings = [
    { id: "ntctv", name: "NTC TV", enabled: true, channelMap: new Map([["espn", ["ESPN △ FHD", "ESPN HD"]], ["youtube", []]]) },
    { id: "bswebtv", name: "BswebTV", enabled: true, channelMap: new Map([["espn", ["ESPN 1", "ESPN 2"]]]) },
    { id: "disabled", name: "Desativado", enabled: false, channelMap: new Map([["espn", ["ESPN Premium"]]]) }
  ];
  mappings.pendingChannelKeys = ["pendente"];

  const result = resolveEventStreams({
    channels: ["ESPN", "Pendente", "Canal sem mapeamento", "ESPN"]
  }, { mappings, priority: ["bswebtv", "ntctv"] });

  assert.equal(result.hasStreams, false);
  assert.deepEqual(result.streams, []);
  assert.deepEqual(result.tabs, []);
  assert.deepEqual(result.availableChannelsByAddon.map((item) => item.addonId), [
    "bswebtv", "bswebtv", "ntctv", "ntctv"
  ]);
  assert.deepEqual(result.availableChannelsByAddon.map((item) => item.channelName), [
    "ESPN 1", "ESPN 2", "ESPN FHD", "ESPN HD"
  ]);
  assert.deepEqual(result.availableChannelsByAddon[0], {
    addonId: "bswebtv", addonName: "BswebTV", sourceChannel: "ESPN", channelName: "ESPN 1"
  });
  assert.deepEqual(result.unmatchedChannels, ["Canal Sem Mapeamento"]);
});

test("canais pendentes não são anunciados como não correspondidos", () => {
  const mappings = [{
    id: "ntctv", name: "NTC TV", enabled: true,
    channelMap: new Map([["disney plus", []]])
  }];
  mappings.pendingChannelKeys = ["disney plus"];
  const result = resolveEventStreams({ channels: ["DISNEY+"] }, { mappings });
  assert.deepEqual(result.availableChannelsByAddon, []);
  assert.deepEqual(result.unmatchedChannels, []);
});

test("canal pendente só é liberado quando o GuiRepo TV possui mapeamento explícito", () => {
  const mappings = [{
    id: "guirepotv", name: "GuiRepo TV", enabled: true,
    channelMap: new Map([["disney plus", ["Disney+ 2"]]])
  }];
  mappings.pendingChannelKeys = ["disney plus"];

  const result = resolveEventStreams({ channels: ["DISNEY+"] }, { mappings, priority: ["guirepotv"] });
  assert.equal(result.availableChannelsByAddon.length, 1);
  assert.equal(result.availableChannelsByAddon[0].channelName, "Disney+ 2");
  assert.deepEqual(result.unmatchedChannels, []);
});

test("canais indisponíveis e addons desabilitados não são anunciados como correspondências", () => {
  const mappings = [
    { id: "ntctv", name: "NTC TV", enabled: true, channelMap: new Map([["youtube", []]]) },
    { id: "disabled", name: "Desativado", enabled: false, channelMap: new Map([["espn", ["ESPN HD"]]]) }
  ];
  mappings.pendingChannelKeys = [];

  const result = resolveEventStreams({ channels: ["YOUTUBE", "ESPN"] }, { mappings, priority: [] });
  assert.deepEqual(result.availableChannelsByAddon, []);
  assert.deepEqual(result.unmatchedChannels, ["YouTube", "ESPN"]);
});

test("a construção do mapa remoto permanece vazia e não chama fetch", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("fetch não deveria ser chamado");
  };
  try {
    const map = await buildRemoteStreamsMapForEvents([{ channels: ["ESPN"] }]);
    assert.ok(map instanceof Map);
    assert.equal(map.size, 0);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("preserva a diferença entre aliases Paramount Plus e Paramount+ quando a configuração diverge", () => {
  const addon = loadTvAddonMappings().find((item) => item.id === "guirepotv");
  const unavailable = resolveEventStreams({ channels: ["PARAMOUNT PLUS"] }, {
    mappings: [addon],
    priority: ["guirepotv"]
  });
  const available = resolveEventStreams({ channels: ["PARAMOUNT+"] }, {
    mappings: [addon],
    priority: ["guirepotv"]
  });

  assert.deepEqual(unavailable.availableChannelsByAddon, []);
  assert.deepEqual(available.availableChannelsByAddon.map((item) => item.channelName), ["Paramount+"]);
});
