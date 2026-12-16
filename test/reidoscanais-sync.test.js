import test from "node:test";
import assert from "node:assert/strict";
import { buildStreamSources } from "../scripts/sync-rei-dos-canais.js";

const mappings = {
  ESPN: ["tv:fenix:espn"],
  "BANDSPORTS": ["tv:fenix:bandsports"]
};

test("matches channel names ignoring case, accents and spaces", () => {
  const { config, report } = buildStreamSources([
    { name: "espn", embeds: [{ provider: "Servidor 1", quality: "HD", embed_url: "https://embed.example/espn" }] },
    { name: "Band Sports", embeds: [{ provider: "Servidor 2", quality: "Full HD", embed_url: "https://embed.example/bandsports" }] }
  ], mappings);

  assert.equal(config.sources["tv:fenix:espn"][0].url, "https://embed.example/espn");
  assert.equal(config.sources["tv:fenix:bandsports"][0].title, "Band Sports • Full HD • Embed");
  assert.equal(report.matched.length, 2);
});

test("keeps multiple distinct embeds and removes duplicate URLs", () => {
  const { config, report } = buildStreamSources([{
    name: "ESPN",
    embeds: [
      { provider: "Servidor 1", quality: "HD", embed_url: "https://embed.example/1" },
      { provider: "Servidor 2", quality: "FHD", embed_url: "https://embed.example/2" },
      { provider: "Espelho", quality: "HD", embed_url: "https://embed.example/1" }
    ]
  }], mappings);

  assert.equal(config.sources["tv:fenix:espn"].length, 2);
  assert.equal(report.sourceCount, 2);
});

test("rejects invalid URLs and does not create IDs for unknown channels", () => {
  const { config, report } = buildStreamSources([
    { name: "ESPN", embeds: [{ provider: "Bad", embed_url: "javascript:alert(1)" }] },
    { name: "Canal desconhecido", embeds: [{ embed_url: "https://embed.example/unknown" }] }
  ], mappings);

  assert.deepEqual(config.sources, {});
  assert.deepEqual(report.unmatched, ["Canal desconhecido"]);
});

test("does not guess when two mapping names collapse to the same key", () => {
  const { config } = buildStreamSources([
    { name: "ESPN", embeds: [{ embed_url: "https://embed.example/espn" }] }
  ], { ESPN: ["tv:fenix:espn"], "E S P N": ["tv:fenix:other"] });

  assert.deepEqual(config.sources, {});
});

test("returns a valid empty config for an empty local input", () => {
  const { config, report } = buildStreamSources([], mappings);
  assert.deepEqual(config, { version: 1, sources: {} });
  assert.equal(report.apiChannels, 0);
});
