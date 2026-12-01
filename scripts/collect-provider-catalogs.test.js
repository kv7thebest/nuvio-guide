import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCatalogMetas } from "./collect-provider-catalogs.js";

test("converte metadados em canais preservando IDs e nomes originais", () => {
  const result = normalizeCatalogMetas([
    { id: "provider:espn-hd", name: "ESPN HD" },
    { id: "provider:espn-fhd", title: "ESPN FHD" },
    { name: "Sem ID" },
    { id: "sem-nome" }
  ], { id: "addon.example", name: "Addon Exemplo" });

  assert.deepEqual(result, [
    { addonId: "addon.example", addonName: "Addon Exemplo", channelId: "provider:espn-hd", channelName: "ESPN HD" },
    { addonId: "addon.example", addonName: "Addon Exemplo", channelId: "provider:espn-fhd", channelName: "ESPN FHD" }
  ]);
});

test("não elimina canais com nomes iguais e IDs diferentes", () => {
  const result = normalizeCatalogMetas([
    { id: "one", name: "NSports FHD" },
    { id: "two", name: "NSports FHD" }
  ], { id: "addon.example", name: "Addon Exemplo" });

  assert.equal(result.length, 2);
  assert.deepEqual(result.map((item) => item.channelId), ["one", "two"]);
});
