import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
test("manifesto declara catalog, meta e stream para channel", () => {
 const m=JSON.parse(fs.readFileSync("addon/manifest.json","utf8"));
 assert.deepEqual(m.resources,["catalog","meta","stream"]); assert.deepEqual(m.types,["channel"]);
 assert.deepEqual(m.catalogs.map(x=>x.id),["live","today","tomorrow"]);
});
test("mapeamento de canais contém IDs Fenix válidos", () => {
 const c=JSON.parse(fs.readFileSync("config/channel-mappings.json","utf8"));
 for(const [name,ids] of Object.entries(c.mappings)){assert.ok(name.trim());assert.ok(Array.isArray(ids));for(const id of ids)assert.match(id,/^tv:fenix:[a-z0-9!]+$/i);}
});
test("fontes diretas usam URLs HTTP(S), sem inventar streams", () => {
 const c=JSON.parse(fs.readFileSync("config/stream-sources.json","utf8"));
 const s=JSON.parse(fs.readFileSync("config/stream-sources.schema.json","utf8"));
 assert.equal(c.version,1);assert.equal(s.properties.version.const,1);
 for(const [id,items] of Object.entries(c.sources)){assert.match(id,/^tv:fenix:[a-z0-9!]+$/i);assert.ok(Array.isArray(items));for(const x of items)assert.match(x.url,/^https?:\/\//);}
 assert.deepEqual(c.sources,{});
});
