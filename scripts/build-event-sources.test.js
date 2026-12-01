import test from "node:test";
import assert from "node:assert/strict";
import { matchEventChannels } from "./match-channels.js";

test("associa cada canal do evento a todas as ocorrências nos catálogos", () => {
  const matches = matchEventChannels(
    [{ name: "ESPN" }, { name: "Premiere" }, { name: "Disney+" }],
    [
      { addonId: "a", addonName: "Addon A", channelId: "a:espn", channelName: "ESPN FHD" },
      { addonId: "b", addonName: "Addon B", channelId: "b:espn", channelName: "ESPN HD" },
      { addonId: "a", addonName: "Addon A", channelId: "a:premiere", channelName: "Premiere Clubes" },
      { addonId: "a", addonName: "Addon A", channelId: "a:espn2", channelName: "ESPN 2" }
    ]
  );

  assert.deepEqual(matches.map((item) => item.matches.map((match) => match.channelId)), [
    ["a:espn", "b:espn"],
    ["a:premiere"],
    []
  ]);
});
