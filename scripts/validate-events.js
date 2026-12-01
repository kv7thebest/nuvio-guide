import fs from "node:fs/promises";

const file = new URL("../data/events.json", import.meta.url);
const feed = JSON.parse(await fs.readFile(file, "utf8"));
if (feed.schemaVersion !== "1.0") throw new Error("schemaVersion inválida");
if (feed.timezone !== "America/Sao_Paulo") throw new Error("timezone inválido");
if (!Array.isArray(feed.events)) throw new Error("events precisa ser uma lista");

for (const [index, event] of feed.events.entries()) {
  for (const field of ["id", "sport", "title", "startTime", "status", "competition", "channels"]) {
    if (!(field in event)) throw new Error(`Evento ${index}: campo obrigatório ausente: ${field}`);
  }
  if (!Number.isFinite(Date.parse(event.startTime))) throw new Error(`Evento ${index}: startTime inválido`);
  if (!Array.isArray(event.channels)) throw new Error(`Evento ${index}: channels precisa ser lista`);
}
console.log(`Feed válido: ${feed.events.length} evento(s).`);
