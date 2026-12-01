import test from "node:test";
import assert from "node:assert/strict";
import { matchEventChannels, normalizeChannelName } from "./match-channels.js";

test("normalizes accents, case, spacing and quality suffixes", () => {
  assert.equal(normalizeChannelName("  CAZÉTV  "), "cazetv");
  assert.equal(normalizeChannelName("ESPN FHD"), "espn");
  assert.equal(normalizeChannelName("SporTV 2 HD"), "sportv 2");
});

test("applies only explicit aliases", () => {
  assert.equal(normalizeChannelName("PREMIERE"), "premiere clubes");
  assert.equal(normalizeChannelName("Premiere Clubes FHD"), "premiere clubes");
  assert.equal(normalizeChannelName("Disney Plus"), "disney+");
  assert.equal(normalizeChannelName("N Sports"), "nsports");
});

test("keeps distinct provider IDs and addon origins for the same channel", () => {
  const result = matchEventChannels(
    [{ name: "ESPN" }],
    [
      { addonId: "provider-a", addonName: "Addon A", channelId: "a:espn", channelName: "ESPN FHD" },
      { addonId: "provider-b", addonName: "Addon B", channelId: "b:espn", channelName: "ESPN HD" },
    ],
  );

  assert.equal(result[0].matches.length, 2);
  assert.deepEqual(result[0].matches.map((item) => item.channelId), ["a:espn", "b:espn"]);
});

test("does not confuse ESPN with ESPN 2", () => {
  const result = matchEventChannels(
    [{ name: "ESPN" }],
    [{ addonId: "a", addonName: "Addon", channelId: "a:espn2", channelName: "ESPN 2 FHD" }],
  );
  assert.equal(result[0].matches.length, 0);
});

test("does not turn a generic sports brand into every numbered channel", () => {
  const result = matchEventChannels(
    [{ name: "Premiere" }],
    [
      { addonId: "a", addonName: "Addon", channelId: "a:pc", channelName: "Premiere Clubes FHD" },
      { addonId: "a", addonName: "Addon", channelId: "a:p2", channelName: "Premiere 2" },
    ],
  );
  assert.deepEqual(result[0].matches.map((item) => item.channelId), ["a:pc"]);
});
