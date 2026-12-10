import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";
const TIMEOUT_MS = 8000;
const REQUEST_ATTEMPTS = 2;

async function getJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": USER_AGENT, accept: "application/json", "cache-control": "no-cache, no-store, max-age=0", pragma: "no-cache" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!response.ok) {
        const error = new Error("HTTP " + response.status + " em " + url);
        if (response.status < 500 && response.status !== 429) throw error;
        lastError = error;
      } else {
        return await response.json();
      }
    } catch (error) {
      lastError = error;
      if (/^HTTP 4(?!29)/.test(error.message)) throw error;
    }
    if (attempt < REQUEST_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw lastError ?? new Error("Falha ao consultar " + url);
}

function catalogUrl(manifestUrl, catalogId, skip) {
  const base = new URL(".", manifestUrl);
  const suffix = skip > 0 ? "catalog/tv/" + encodeURIComponent(catalogId) + "/skip=" + skip + ".json" : "catalog/tv/" + encodeURIComponent(catalogId) + ".json";
  return new URL(suffix, base).href;
}

export function normalizeCatalogMetas(metas, manifest) {
  return (Array.isArray(metas) ? metas : [])
    .filter((meta) => meta && typeof meta.id === "string" && typeof (meta.name ?? meta.title) === "string")
    .map((meta) => ({ addonId: manifest.id, addonName: manifest.name, channelId: meta.id, channelName: meta.name ?? meta.title }));
}

export async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}

export async function collectProvider(provider) {
  const manifest = await getJson(provider.manifestUrl);
  if (!manifest.id || !manifest.name) throw new Error("Manifesto inválido: " + provider.manifestUrl);
  if (!Array.isArray(manifest.resources) || !manifest.resources.includes("catalog")) throw new Error("Addon " + manifest.name + " não declara o recurso catalog");
  if (!Array.isArray(manifest.types) || !manifest.types.includes("tv")) throw new Error("Addon " + manifest.name + " não declara o tipo tv");
  const catalog = (manifest.catalogs ?? []).find((item) => item.type === "tv" && item.id === provider.catalogId);
  if (!catalog) throw new Error("Catálogo tv/" + provider.catalogId + " não encontrado no manifesto de " + manifest.name);

  const channels = [];
  const seenPageSignatures = new Set();
  const pageSize = Number.isInteger(provider.pageSize) && provider.pageSize > 0 ? provider.pageSize : null;
  let skip = 0;
  while (true) {
    const result = await getJson(catalogUrl(provider.manifestUrl, provider.catalogId, skip));
    const metas = Array.isArray(result.metas) ? result.metas : [];
    if (!metas.length) break;
    const signature = metas.map((meta) => meta?.id ?? "").join("|");
    if (seenPageSignatures.has(signature)) throw new Error("Paginação repetiu uma página em " + manifest.name + ", offset " + skip);
    seenPageSignatures.add(signature);
    channels.push(...normalizeCatalogMetas(metas, manifest));
    if (!pageSize || metas.length < pageSize) break;
    skip += pageSize;
  }
  return {
    addonId: manifest.id, addonName: manifest.name, manifestVersion: manifest.version ?? null,
    catalogId: provider.catalogId, collectedAt: new Date().toISOString(), total: channels.length, channels
  };
}

export function mergeProviderCatalogResults(previousProviders, refreshedProviders, failedCatalogIds = []) {
  const merged = new Map();
  for (const provider of Array.isArray(previousProviders) ? previousProviders : []) if (provider?.catalogId) merged.set(String(provider.catalogId), provider);
  const failed = new Set(failedCatalogIds.map(String));
  for (const provider of Array.isArray(refreshedProviders) ? refreshedProviders : []) {
    const key = String(provider?.catalogId ?? "");
    if (!key || failed.has(key) || !Array.isArray(provider.channels) || provider.channels.length === 0) continue;
    merged.set(key, provider);
  }
  return [...merged.values()];
}

async function main() {
  const configPath = path.resolve("config/providers.json");
  const config = JSON.parse(await fs.readFile(configPath, "utf8"));
  if (!Array.isArray(config.providers) || !config.providers.length) throw new Error("config/providers.json não contém provedores");

  const collected = await mapWithConcurrency(config.providers, 3, async (provider) => {
    try { const result = await collectProvider(provider); if (result.channels.length === 0) throw new Error("Catálogo retornou zero canais; preservando a última coleta válida"); return { result, failure: null }; }
    catch (error) { return { result: null, failure: { manifestUrl: provider.manifestUrl, catalogId: provider.catalogId, error: error.message } }; }
  });
  const results = [];
  const failures = [];
  for (const item of collected) {
    if (item.result) {
      results.push(item.result);
      console.log("OK " + item.result.addonName + ": " + item.result.total + " canais em " + item.result.catalogId);
    } else {
      failures.push(item.failure);
      console.error("FALHA " + item.failure.catalogId + ": " + item.failure.error);
    }
  }

  const output = path.resolve("data/provider-catalogs.json");
  let previousProviders = [];
  try {
    const previous = JSON.parse(await fs.readFile(output, "utf8"));
    previousProviders = Array.isArray(previous.providers) ? previous.providers : [];
  } catch (error) { if (error?.code !== "ENOENT") throw error; }

  if (!results.length && !previousProviders.length) throw new Error("Nenhum catálogo de provedor foi coletado");
  const providers = mergeProviderCatalogResults(previousProviders, results, failures.map((failure) => failure.catalogId));
  if (!providers.length) throw new Error("Nenhum catálogo válido disponível para publicação");
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify({ schemaVersion: "1.0", generatedAt: new Date().toISOString(), providers, failures }, null, 2) + "\n");
  console.log("\nArquivo gerado: " + output);
  if (failures.length) console.warn("AVISO: " + failures.length + " catálogo(s) falharam; mantendo a última coleta válida desses provedores.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
