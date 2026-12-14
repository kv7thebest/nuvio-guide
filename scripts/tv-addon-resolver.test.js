import test from "node:test";
import assert from "node:assert/strict";
import { loadTvAddonMappings, loadTvAddonPriority, normalizeLookupKey, normalizeTargetChannelList, resolveEventStreams } from "./tv-addon-resolver.js";

test("Fenix TV é a única fonte e a prioridade contém somente fenixtv", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map(addon => addon.id), ["fenixtv"]);
  assert.deepEqual(loadTvAddonPriority(), ["fenixtv"]);
  assert.equal(addons[0].name, "Fenix TV");
});
test("normaliza nomes sem remover números nem sinais de mais", () => {
  assert.equal(normalizeLookupKey("CAZÉTV"), "cazetv");
  assert.equal(normalizeLookupKey("DISNEY+ 10"), "disney+ 10");
  assert.deepEqual(normalizeTargetChannelList(["Max", "MAX 01", "Canal Não Disponível", null]), ["Max", "MAX 01"]);
});
test("resolve somente os destinos Fenix mapeados para os canais do evento", () => {
  const result = resolveEventStreams({ channels: ["ESPN", "HBO MAX", "CANAL NÃO MAPEADO"] });
  assert.deepEqual(result.availableChannelsByAddon.map(x => x.channelName), ["ESPN", "Max", ...Array.from({length:20},(_,i)=>"MAX "+String(i+1).padStart(2,"0"))]);
  assert.equal(result.availableChannelsByAddon.every(x => x.addonId === "fenixtv" && x.addonName === "Fenix TV"), true);
  assert.deepEqual(result.unmatchedChannels, ["Canal Não Mapeado"]);
});
test("não anuncia streams ou tabs no build estático", () => {
  const result = resolveEventStreams({ channels: ["ESPN"] });
  assert.equal(result.hasStreams, false);
  assert.deepEqual(result.streams, []);
  assert.deepEqual(result.tabs, []);
});
