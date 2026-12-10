import test from "node:test";
import assert from "node:assert/strict";
import { mergeProviderCatalogResults, normalizeCatalogMetas } from "./collect-provider-catalogs.js";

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

test("preserva catálogo anterior quando coleta parcial falha ou retorna vazio", () => {
  const previous = [
    { catalogId: "one", addonId: "addon-one", channels: [{ channelId: "old-one" }] },
    { catalogId: "two", addonId: "addon-two", channels: [{ channelId: "old-two" }] }
  ];
  const refreshed = [
    { catalogId: "one", addonId: "addon-one", channels: [{ channelId: "new-one" }] },
    { catalogId: "two", addonId: "addon-two", channels: [] }
  ];

  const merged = mergeProviderCatalogResults(previous, refreshed, ["two"]);
  assert.deepEqual(merged, [
    { catalogId: "one", addonId: "addon-one", channels: [{ channelId: "new-one" }] },
    previous[1]
  ]);
});

test("substitui catálogo antigo somente após coleta válida não vazia", () => {
  const previous = [{ catalogId: "one", channels: [{ channelId: "old" }] }];
  const refreshed = [{ catalogId: "one", channels: [{ channelId: "new" }] }];
  assert.deepEqual(mergeProviderCatalogResults(previous, refreshed), refreshed);
  assert.deepEqual(mergeProviderCatalogResults(previous, []), previous);
});
