import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { eventMeta } from "../scripts/build-addon-catalogs.js";
import { getChannelIds } from "../scripts/channel-mappings.js";
import { getStreamsForEvent } from "../scripts/stream-mappings.js";

test("metadados preservam canais e IDs configurados", () => {
  const meta = eventMeta({
    id: "metadata-only", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-15T20:00:00-03:00", status: "scheduled",
    competition: { name: "Campeonato" }, channels: [{ name: "ESPN" }, { name: "TNT" }]
  }, new Date("2026-12-15T12:00:00-03:00"));

  assert.deepEqual(meta.links.map(({ name, category, ids }) => ({ name, category, ids })), [
    { name: "ESPN (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:espn"] },
    { name: "TNT (Fenix TV)", category: "addon-channel", ids: ["tv:fenix:tnt"] }
  ]);
  for (const link of meta.links) {
    if (link.providerMappings) {
      assert.ok(Object.keys(link.providerMappings).every((id) => ["froststream", "ntc-tv", "bsweb-tv"].includes(id)));
      assert.ok(Object.values(link.providerMappings).every((items) =>
        Array.isArray(items) && items.every((item) => typeof item.id === "string" && item.streamType === "tv")
      ));
    }
  }
  assert.match(meta.description, /📺 ESPN e TNT/);
  for (const field of ["streams", "tabs", "availableChannelsByAddon", "unmatchedChannels"]) {
    assert.equal(Object.hasOwn(meta, field), false);
  }
});

test("geração de metadados mantém os quatro canais escalados da mesma partida", () => {
  const meta = eventMeta({
    id: "four-channel-metadata-regression",
    title: "Flamengo x Palmeiras",
    sport: "football",
    startTime: "2026-12-20T20:00:00-03:00",
    status: "scheduled",
    competition: { name: "Campeonato Brasileiro" },
    channels: [{ name: "ESPN" }, { name: "TV GAZETA" }, { name: "DISNEY+" }, { name: "SPORTV" }]
  }, new Date("2026-12-20T12:00:00-03:00"));
  assert.deepEqual(meta.links.map((link) => link.name.replace(/ \(Fenix TV\)$/, "").toLocaleUpperCase("pt-BR")), [
    "ESPN", "TV GAZETA", "DISNEY+", "SPORTV"
  ]);
  assert.equal(meta.links.length, 4);
});

test("normalização encontra mapeamentos sem inventar IDs para canais indisponíveis", () => {
  assert.deepEqual(getChannelIds("disney+"), [
    "tv:fenix:disneyplus01", "tv:fenix:disneyplus02", "tv:fenix:disneyplus03",
    "tv:fenix:disneyplus04", "tv:fenix:disneyplus05", "tv:fenix:disneyplus06",
    "tv:fenix:disneyplus07", "tv:fenix:disneyplus08", "tv:fenix:disneyplus09",
    "tv:fenix:disneyplus10", "tv:fenix:disneyplus11", "tv:fenix:disneyplus12",
    "tv:fenix:disneyplus13"
  ]);
  assert.deepEqual(getChannelIds("ESPN 4"), ["tv:fenix:espn4"]);
  assert.deepEqual(getChannelIds("SPORTV"), ["tv:fenix:sportv"]);
  assert.deepEqual(getChannelIds("SPORTV+"), []);
  assert.deepEqual(getChannelIds("SPORTYNET+"), []);
  assert.deepEqual(getChannelIds("REDETV!"), ["tv:fenix:redetv", "tv:fenix:redetv!"]);
  assert.deepEqual(getChannelIds("PARAMOUNT+"), ["tv:fenix:paramount", "tv:fenix:paramountplus1", "tv:fenix:paramountplus2", "tv:fenix:paramountplus3", "tv:fenix:paramountplus03", "tv:fenix:paramountplus4", "tv:fenix:paramountplus05"]);
  assert.deepEqual(getChannelIds("CANAL GOAT"), []);
  assert.deepEqual(getChannelIds("YOUTUBE (UOL ESPORTE)"), []);
  assert.deepEqual(getChannelIds("REDE FURACÃO"), []);
});

test("build gera manifesto padrão sem recurso stream e não cria diretório de streams", () => {
  execFileSync(process.execPath, ["scripts/build-addon-catalogs.js"], {
    cwd: process.cwd(), encoding: "utf8", timeout: 120000
  });
  const manifest = JSON.parse(fs.readFileSync("addon/manifest.json", "utf8"));
  const catalog = JSON.parse(fs.readFileSync("addon/catalog/channel/events.json", "utf8"));
  assert.deepEqual(manifest.resources, ["catalog", "meta", "stream"]);
  assert.equal(fs.existsSync("addon/stream/channel"), true);
  assert.ok(catalog.metas.length > 0);
  const allMetaIds = fs.readdirSync("addon/meta/channel").filter(file => file.endsWith(".json"));
  const allStreamIds = new Set(fs.readdirSync("addon/stream/channel").filter(file => file.endsWith(".json")));
  for (const file of allMetaIds) assert.ok(allStreamIds.has(file), `missing stream file for meta ${file}`);
  for (const meta of catalog.metas) {
    const streamPath = `addon/stream/channel/${meta.id}.json`;
    assert.equal(fs.existsSync(streamPath), true, streamPath);
    const response = JSON.parse(fs.readFileSync(streamPath, "utf8"));
    assert.ok(Array.isArray(response.streams));
    for (const stream of response.streams) assert.match(stream.url, /^https?:\/\//);
    assert.ok((meta.links || []).every(link => ["channel", "addon-channel"].includes(link.category)));
    assert.ok((meta.links || []).every(link => !link.ids || (link.category === "addon-channel" && link.name.endsWith("(Fenix TV)") && link.ids.every(id => /^tv:fenix:[a-z0-9!]+$/i.test(id)))));
    assert.doesNotMatch(meta.description || "", /Fenix TV|FENIXTV|📡/i);
  }
});

test("fontes são mapeadas por ID e streams sem URL válida ou duplicados são descartados", () => {
  const result = getStreamsForEvent({ channels: [{name:"ESPN"},{name:"TNT"}] }, {
    "tv:fenix:espn":[{name:"ESPN",title:"ESPN HD",url:"https://cdn.example/espn.m3u8"},{url:"javascript:bad"}],
    "tv:fenix:tnt":[{name:"TNT",title:"TNT HD",url:"https://cdn.example/tnt.m3u8"},{url:"https://cdn.example/espn.m3u8"}]
  });
  assert.deepEqual(result, [
    {name:"ESPN",title:"ESPN HD",url:"https://cdn.example/espn.m3u8"},
    {name:"TNT",title:"TNT HD",url:"https://cdn.example/tnt.m3u8"}
  ]);
});
test("sem fontes configuradas, o recurso stream retorna lista vazia", () => {
  assert.deepEqual(getStreamsForEvent({channels:[{name:"ESPN"}]}, {}), []);
});
