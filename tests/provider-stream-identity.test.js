import test from "node:test";
import assert from "node:assert/strict";
import { loadTvAddonMappings, resolveEventStreams } from "../scripts/tv-addon-resolver.js";
import { mergeRetainedChannelEvents } from "../scripts/retained-channel-endpoints.js";

test("os canais mantêm identidade por addon sem agregação de reprodução", () => {
  const mappings = [
    { id: "ntctv", name: "NTC TV", enabled: true, channelMap: new Map([["espn", ["ESPN FHD"]]]) },
    { id: "bswebtv", name: "BswebTV", enabled: true, channelMap: new Map([["espn", ["ESPN HD"]]]) }
  ];
  mappings.pendingChannelKeys = [];
  const resolved = resolveEventStreams({ id: "match-1", channels: ["ESPN"] }, {
    mappings,
    priority: ["ntctv", "bswebtv"]
  });

  assert.deepEqual(resolved.availableChannelsByAddon.map(({ addonId, channelName }) => [addonId, channelName]), [
    ["ntctv", "ESPN FHD"],
    ["bswebtv", "ESPN HD"]
  ]);
  assert.equal(resolved.hasStreams, false);
  assert.deepEqual(resolved.streams, []);
  assert.deepEqual(resolved.tabs, []);
});

test("a identidade dos canais oficiais vem do arquivo de mapeamentos local", () => {
  const addons = loadTvAddonMappings();
  assert.deepEqual(addons.map((addon) => addon.id), [
    "ntctv", "bswebtv", "tvvio", "meufutebol", "tvplay", "guirepotv"
  ]);
});

test("eventos retidos preservam canais e removem dados de reprodução", () => {
  const events = mergeRetainedChannelEvents([], [{
    id: "match-1",
    title: "Barcelona x Manchester City",
    channels: [{ id: "espn", name: "ESPN", url: "https://cdn.example/espn.m3u8" }],
    streams: [{ url: "https://cdn.example/espn.m3u8" }]
  }]);

  assert.deepEqual(events, [{
    id: "match-1",
    title: "Barcelona x Manchester City",
    channels: [{ id: "espn", name: "ESPN" }]
  }]);
});
