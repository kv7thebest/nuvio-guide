import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import {
  loadTvAddonMappings,
  resolveEventStreams,
  buildRemoteStreamsMapForEvents
} from "../scripts/tv-addon-resolver.js";

test("a resolução de partidas usa somente os mapeamentos locais e não faz fetch", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw new Error("resolução de metadados não pode fazer requisições");
  };

  try {
    const result = resolveEventStreams({ channels: ["ESPN", "SBT", "YOUTUBE"] }, {
      mappings: loadTvAddonMappings()
    });
    assert.equal(result.hasStreams, false);
    assert.deepEqual(result.streams, []);
    assert.deepEqual(result.tabs, []);
    assert.ok(result.availableChannelsByAddon.some((item) => item.addonId === "ntctv" && item.sourceChannel === "ESPN"));
    assert.deepEqual(requests, []);
    assert.equal((await buildRemoteStreamsMapForEvents([])).size, 0);
    assert.deepEqual(requests, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("metadados não carregam campos de reprodução ou links externos", () => {
  const mappings = [{
    id: "ntctv", name: "NTC TV", enabled: true,
    channelMap: new Map([["espn", ["ESPN HD"]]])
  }];
  mappings.pendingChannelKeys = [];
  const result = resolveEventStreams({ channels: ["ESPN"] }, { mappings });

  assert.deepEqual(result.availableChannelsByAddon, [{
    addonId: "ntctv", addonName: "NTC TV", sourceChannel: "ESPN", channelName: "ESPN HD"
  }]);
  for (const field of ["url", "ytId", "externalUrl", "proxy", "proxyHeaders", "bingeGroup"]) {
    assert.equal(Object.hasOwn(result, field), false);
  }
});

test("node scripts/build-addon-catalogs.js gera apenas manifesto, catálogo e meta", () => {
  const output = execFileSync(process.execPath, ["scripts/build-addon-catalogs.js"], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 120000
  });
  const summary = JSON.parse(output);
  const manifest = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  const catalog = JSON.parse(fs.readFileSync("addon/catalog/channel/events.json", "utf8"));

  assert.deepEqual(manifest.resources, ["catalog", "meta"]);
  assert.deepEqual(manifest.types, ["channel"]);
  assert.deepEqual(manifest.idPrefixes, ["nuvio-guide-"]);
  assert.deepEqual(manifest.catalogs.map((item) => item.id), ["live", "today", "tomorrow"]);
  assert.equal(fs.existsSync("addon/stream"), false);
  assert.ok(catalog.metas.length > 0);
  assert.ok(Array.isArray(summary.manifestCatalogs));
  assert.equal(summary.metaCount >= catalog.metas.length, true);
  assert.equal(typeof summary.channelMatchCount, "number");
  assert.equal(Object.hasOwn(summary, "streamCount"), false);
  console.log("Metadata-only build summary:", summary);
  assert.doesNotMatch(JSON.stringify(catalog), /[\u25B2-\u25C1]/);

  for (const meta of catalog.metas) {
    for (const field of ["streams", "tabs", "url", "ytId", "externalUrl", "proxy", "proxyHeaders", "bingeGroup"]) {
      assert.equal(Object.hasOwn(meta, field), false);
    }
  }
});
