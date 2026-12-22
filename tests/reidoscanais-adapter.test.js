import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateEpgProgress, createReiDosCanaisIndex, refreshReiDosCanaisCatalog,
  toReiDosCanaisMetadata, validateApiUrl
} from "../scripts/integrations/reidoscanais-adapter.js";
import { eventMeta } from "../scripts/build-addon-catalogs.js";
import { getChannelIds } from "../scripts/channel-mappings.js";
import { getStreamsForEvent } from "../scripts/stream-mappings.js";

const allowedHosts = ["api.example.com"];
const lookupPublic = async () => [{ address: "93.184.216.34", family: 4 }];
const previous = [{ id: "old-1", name: "ESPN", logo: "https://img.example/espn.png",
  epg: { current: { title: "Programa preservado", start_time: 100, end_time: 200 } } }];
const response = (payload, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => typeof payload === "string" ? payload : JSON.stringify(payload)
});
const fetchOk = (payload) => async (_url, options) => {
  assert.equal(options.redirect, "manual");
  return response(payload);
};
const valid = { success: true, data: [{ id: "espn-new", name: "ESPN", logo: "https://img.example/new.png",
  epg: { current: { title: "Jornal", start_time: 100, end_time: 200 }, next: { title: "Filme" } },
  embeds: [{ provider: "Servidor A", quality: "FHD", embed_url: "https://player.example/embed" }] }] };

test("payload válido importa EPG e mantém URL de embed apenas nos metadados", async () => {
  const result = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, fetchImpl: fetchOk(valid), lookupImpl: lookupPublic });
  assert.equal(result.updated, true);
  assert.equal(result.records[0].id, "espn-new");
  assert.equal(result.records[0].epg.next.title, "Filme");
  assert.equal(result.records[0].embeds[0].embed_url, "https://player.example/embed");
});
test("lista vazia, success false e registros inválidos preservam catálogo anterior", async () => {
  for (const payload of [{ success: true, data: [] }, { success: false, data: valid.data },
    { success: true, data: [{ id: null, name: "Inválido" }] }]) {
    const result = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
      allowedHosts, previousRecords: previous, fetchImpl: fetchOk(payload), lookupImpl: lookupPublic });
    assert.equal(result.updated, false);
    assert.equal(result.records[0].id, "old-1");
  }
});
test("canais esportivos sem EPG são preservados e embed_url fica somente nos metadados", async () => {
  const result = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, lookupImpl: lookupPublic, fetchImpl: fetchOk({ success: true, data: [
      { id: "cazetv", name: "Cazé TV", embeds: [{ provider: "rdcanais.pro", quality: "FHD",
        embed_url: "https://rdcanais.pro/player/cazetv" }] },
      { id: "cazetv2", name: "Cazé TV 2" },
      { id: "cazetv3", name: "Cazé TV 3" }
    ] }) });
  assert.equal(result.updated, true);
  assert.deepEqual(result.records.map((record) => record.id), ["cazetv", "cazetv2", "cazetv3"]);
  assert.equal(result.records.every((record) => !record.epg || Object.keys(record.epg).length === 0), true);
  assert.equal(result.records[0].embeds[0].embed_url, "https://rdcanais.pro/player/cazetv");
  const metadata = toReiDosCanaisMetadata(result.records[0]);
  assert.equal(metadata.embedInfo[0].embed_url, "https://rdcanais.pro/player/cazetv");
  assert.deepEqual(getStreamsForEvent({ channels: [{ name: "Cazé TV" }] }, {}), []);
});

test("canal sem logo, EPG ou embeds é válido", async () => {
  const result = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, fetchImpl: fetchOk({ success: true, data: [{ id: 1, name: "Canal" }] }),
    lookupImpl: lookupPublic });
  assert.equal(result.records[0].name, "Canal");
});
test("current e next são independentes", () => {
  const current = toReiDosCanaisMetadata({ id: "1", name: "A", epg: { current: { title: "Agora" } } });
  const next = toReiDosCanaisMetadata({ id: "2", name: "B", epg: { next: { title: "Depois" } } });
  assert.equal(current.epg.current.title, "Agora");
  assert.equal(Object.hasOwn(current.epg, "next"), false);
  assert.equal(next.epg.next.title, "Depois");
  assert.equal(Object.hasOwn(next.epg, "current"), false);
});
test("deduplica nomes e preserva ID externo e IDs internos separados", () => {
  const index = createReiDosCanaisIndex([{ id: "external-1", name: "ESPN" },
    { id: "external-2", name: " espn " }]);
  assert.equal(index.size, 1);
  assert.equal(index.get("ESPN").id, "external-1");
});
test("HTTP, timeout e JSON malformado preservam fallback", async () => {
  const http = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, previousRecords: previous, fetchImpl: async () => response({}, 503), lookupImpl: lookupPublic });
  assert.equal(http.records[0].id, "old-1");
  const timeout = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, previousRecords: previous, lookupImpl: lookupPublic,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) =>
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })) });
  assert.equal(timeout.reason, "timeout");
  assert.equal(timeout.records[0].id, "old-1");
  const malformed = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, previousRecords: previous, fetchImpl: fetchOk("{"), lookupImpl: lookupPublic });
  assert.equal(malformed.records[0].id, "old-1");
});
test("rejeita HTTP, host não autorizado e SSRF", async () => {
  await assert.rejects(() => validateApiUrl("http://api.example.com/x", allowedHosts, lookupPublic));
  await assert.rejects(() => validateApiUrl("https://evil.example/x", allowedHosts, lookupPublic));
  await assert.rejects(() => validateApiUrl("https://127.0.0.1/x", ["127.0.0.1"], lookupPublic));
  await assert.rejects(() => validateApiUrl("https://api.example.com/x", allowedHosts,
    async () => [{ address: "10.0.0.2", family: 4 }]));
});
test("rejeita redirecionamento externo sem segui-lo", async () => {
  let calls = 0;
  const result = await refreshReiDosCanaisCatalog({ url: "https://api.example.com/channels",
    allowedHosts, previousRecords: previous, lookupImpl: lookupPublic,
    fetchImpl: async () => { calls += 1; return response("", 302); } });
  assert.equal(result.reason, "redirect_rejected");
  assert.equal(calls, 1);
  assert.equal(result.records[0].id, "old-1");
});
test("normalização preserva + e !", () => {
  const index = createReiDosCanaisIndex([{ id: "1", name: "DISNEY+" }, { id: "2", name: "REDETV!" }]);
  assert.equal(index.has("DISNEY+"), true);
  assert.equal(index.has("REDETV!"), true);
});
test("EPG limita progresso e rejeita horários inválidos", () => {
  const p = { start_time: 100, end_time: 200 };
  assert.equal(calculateEpgProgress(p, 50), 0);
  assert.equal(calculateEpgProgress(p, 150), 50);
  assert.equal(calculateEpgProgress(p, 250), 100);
  assert.equal(calculateEpgProgress({ start_time: 200, end_time: 100 }, 150), null);
  assert.equal(calculateEpgProgress({ start_time: 1, end_time: 1 }, 1), null);
  assert.equal(calculateEpgProgress({}, 1), null);
});
test("enriquecimento não altera IDs internos nem converte embeds em streams", () => {
  const index = createReiDosCanaisIndex([{ id: "external-espn", name: "ESPN",
    epg: { current: { title: "Jornal", start_time: 100, end_time: 200 } },
    embeds: [{ provider: "rdcanais.pro", quality: "HD", embed_url: "https://rdcanais.pro/player/espn" }] }]);
  const meta = eventMeta({ id: "rei-epg-test", title: "Time A x Time B", sport: "football",
    startTime: "2026-12-22T20:00:00-03:00", status: "scheduled",
    competition: { name: "Campeonato" }, channels: [{ name: "ESPN" }] },
    new Date("2026-12-22T12:00:00-03:00"), null, index);
  assert.deepEqual(meta.links[0].ids, getChannelIds("ESPN"));
  assert.equal(meta.links[0].reiDosCanais.externalId, "external-espn");
  assert.equal(meta.links[0].reiDosCanais.epg.current.title, "Jornal");
  assert.equal(meta.links[0].reiDosCanais.embedInfo[0].embed_url, "https://rdcanais.pro/player/espn");
  const streams = getStreamsForEvent({ channels: [{ name: "ESPN" }] }, {});
  assert.deepEqual(streams, []);
  assert.equal(JSON.stringify(streams).includes("embed_url"), false);
  assert.equal(JSON.stringify(streams).includes("rdcanais.pro"), false);
});
