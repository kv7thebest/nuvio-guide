import test from "node:test";
import assert from "node:assert/strict";
import { mergeRetainedStreams, sortRetainedStreamsByAddonPriority, normalizeTvAddonPriorityId } from "./retained-channel-endpoints.js";

test("mantém múltiplas opções com rótulos distintos no mesmo bingeGroup", () => {
  const streams = [
    { name: "TVPlay (direto)", title: "Band SP - TVPlay (direto)", url: "https://cdn.test/direct.m3u8", behaviorHints: { bingeGroup: "tvplay:Band SP" } },
    { name: "TVPlay (compatibilidade)", title: "Band SP - TVPlay (compatibilidade)", url: "https://cdn.test/relay.m3u8", behaviorHints: { bingeGroup: "tvplay:Band SP" } }
  ];
  const merged = mergeRetainedStreams([], streams);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((stream) => stream.url), streams.map((stream) => stream.url));
});

test("deduplica a mesma URL no mesmo bingeGroup e conserva uma URL anterior diferente", () => {
  const current = [
    { name: "Servidor atual", url: "https://cdn.test/current.m3u8", behaviorHints: { bingeGroup: "ntctv:Band" } },
    { name: "Servidor atual duplicado", url: "https://cdn.test/current.m3u8", behaviorHints: { bingeGroup: "ntctv:Band" } }
  ];
  const previous = [
    { name: "Servidor antigo", url: "https://cdn.test/old.m3u8", behaviorHints: { bingeGroup: "ntctv:Band" } },
    { name: "Outro contexto", url: "https://cdn.test/current.m3u8", behaviorHints: { bingeGroup: "ntctv:Band 2" } }
  ];
  const merged = mergeRetainedStreams(previous, current);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map((stream) => stream.url), [
    "https://cdn.test/current.m3u8",
    "https://cdn.test/old.m3u8",
    "https://cdn.test/current.m3u8"
  ]);
});


test("ordena streams persistidos por addon, canal alfabético e qualidade sem alterar nomes oficiais", () => {
  const streams = [
    { name: "BswebTV", title: "TNT HD - BswebTV", behaviorHints: { bingeGroup: "bswebtv:TNT" } },
    { name: "NTC TV", title: "TNT HD - NTC TV", behaviorHints: { bingeGroup: "ntctv:TNT" } },
    { name: "NTC TV", title: "SBT HD - NTC TV", behaviorHints: { bingeGroup: "ntctv:SBT" } },
    { name: "NTC TV", title: "TNT 4K - NTC TV", behaviorHints: { bingeGroup: "ntctv:TNT" } },
    { name: "NTC TV", title: "CazéTV FHD - NTC TV", behaviorHints: { bingeGroup: "ntctv:CazéTV" } },
    { name: "NTC TV", title: "TNT UHD - NTC TV", behaviorHints: { bingeGroup: "ntctv:TNT" } },
    { name: "NTC TV", title: "SBT FHD - NTC TV", behaviorHints: { bingeGroup: "ntctv:SBT" } },
    { name: "NTC TV", title: "Band HD - NTC TV", behaviorHints: { bingeGroup: "ntctv:Band" } }
  ];

  const sorted = sortRetainedStreamsByAddonPriority(streams, ["ntctv", "bswebtv"]);
  assert.deepEqual(sorted.map((stream) => stream.title), [
    "Band HD - NTC TV",
    "CazéTV FHD - NTC TV",
    "SBT FHD - NTC TV",
    "SBT HD - NTC TV",
    "TNT 4K - NTC TV",
    "TNT UHD - NTC TV",
    "TNT HD - NTC TV",
    "TNT HD - BswebTV"
  ]);
  assert.equal(sorted[1].title, "CazéTV FHD - NTC TV");
});

test("normaliza IDs comunitários e M3U para a prioridade do addon oficial", () => {
  assert.equal(normalizeTvAddonPriorityId("community.tvvio"), "tvvio");
  assert.equal(normalizeTvAddonPriorityId("m3u.bswebtv.addon"), "bswebtv");

  const streams = [
    { name: "GuiRepo TV", title: "Xsports - GuiRepo", behaviorHints: { bingeGroup: "guirepotv:Xsports" } },
    { name: "Tvvio", title: "XSports (direto)", behaviorHints: { bingeGroup: "community.tvvio:XSports" } },
    { name: "Bsweb TV", title: "Xsports", behaviorHints: { bingeGroup: "m3u.bswebtv.addon:Xsports" } }
  ];
  const sorted = sortRetainedStreamsByAddonPriority(streams, ["bswebtv", "tvvio", "guirepotv"]);
  assert.deepEqual(sorted.map((stream) => stream.name), ["Bsweb TV", "Tvvio", "GuiRepo TV"]);
  assert.deepEqual(sorted.map((stream) => stream.title), ["Xsports", "XSports (direto)", "Xsports - GuiRepo"]);
});

test("normaliza alias NTC Live e ordena variantes de qualidade pelo nome base", () => {
  assert.equal(normalizeTvAddonPriorityId("br.ntctv.live"), "ntctv");

  const streams = [
    { name: "NTC Live", title: "Band SP - HD - NTC Live", behaviorHints: { bingeGroup: "br.ntctv.live:BR: Band SP HD" } },
    { name: "NTC Live", title: "Band SP - UHD - NTC Live", behaviorHints: { bingeGroup: "br.ntctv.live:BR: Band SP UHD" } },
    { name: "NTC Live", title: "Band SP - SD - NTC Live", behaviorHints: { bingeGroup: "br.ntctv.live:BR: Band SP SD" } },
    { name: "NTC Live", title: "Band SP - FHD - NTC Live", behaviorHints: { bingeGroup: "br.ntctv.live:BR: Band SP FHD" } },
    { name: "NTC Live", title: "Band SP - 4K - NTC Live", behaviorHints: { bingeGroup: "br.ntctv.live:BR: Band SP 4K" } },
    { name: "NTC TV", title: "Band SP - HD - NTC TV", behaviorHints: { bingeGroup: "ntctv:BR: Band SP HD" } },
    { name: "BswebTV", title: "Band SP - BswebTV", behaviorHints: { bingeGroup: "bswebtv:Band SP" } }
  ];
  const sorted = sortRetainedStreamsByAddonPriority(streams, ["ntctv", "bswebtv"]);
  assert.deepEqual(sorted.map((stream) => stream.title), [
    "Band SP - 4K - NTC Live",
    "Band SP - UHD - NTC Live",
    "Band SP - FHD - NTC Live",
    "Band SP - HD - NTC Live",
    "Band SP - SD - NTC Live",
    "Band SP - HD - NTC TV",
    "Band SP - BswebTV"
  ]);
});
