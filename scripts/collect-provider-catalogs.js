import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const USER_AGENT = "NuvioGuide/0.1 (+https://github.com/kv7thebest/nuvio-guide)";
const TIMEOUT_MS = 20000;

async function getJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "user-agent": USER_AGENT,
          accept: "application/json",
          "cache-control": "no-cache, no-store, max-age=0",
          pragma: "no-cache"
        },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status} em ${url}`);
        if (response.status < 500 && response.status !== 429) throw error;
        lastError = error;
      } else {
        return await response.json();
      }
    } catch (error) {
      lastError = error;
      if (/^HTTP 4(?!29)/.test(error.message)) throw error;
    }
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError ?? new Error(`Falha ao consultar ${url}`);
}

function catalogUrl(manifestUrl, catalogId, skip) {
  const base = new URL(".", manifestUrl);
  const suffix = skip > 0
    ? `catalog/tv/${encodeURIComponent(catalogId)}/skip=${skip}.json`
    : `catalog/tv/${encodeURIComponent(catalogId)}.json`;
  return new URL(suffix, base).href;
}

export function normalizeCatalogMetas(metas, manifest) {
  return (Array.isArray(metas) ? metas : [])
    .filter((meta) => meta && typeof meta.id === "string" && typeof (meta.name ?? meta.title) === "string")
    .map((meta) => ({
      addonId: manifest.id,
      addonName: manifest.name,
      channelId: meta.id,
      channelName: meta.name ?? meta.title
    }));
}

export async function collectProvider(provider) {
  const manifest = await getJson(provider.manifestUrl);
  if (!manifest.id || !manifest.name) {
    throw new Error(`Manifesto inválido: ${provider.manifestUrl}`);
  }
  if (!Array.isArray(manifest.resources) || !manifest.resources.includes("catalog")) {
    throw new Error(`Addon ${manifest.name} não declara o recurso catalog`);
  }
  if (!Array.isArray(manifest.types) || !manifest.types.includes("tv")) {
    throw new Error(`Addon ${manifest.name} não declara o tipo tv`);
  }
  const catalog = (manifest.catalogs ?? []).find((item) => item.type === "tv" && item.id === provider.catalogId);
  if (!catalog) {
    throw new Error(`Catálogo tv/${provider.catalogId} não encontrado no manifesto de ${manifest.name}`);
  }

  const channels = [];
  const seenPageSignatures = new Set();
  const pageSize = Number.isInteger(provider.pageSize) && provider.pageSize > 0 ? provider.pageSize : null;
  let skip = 0;
  while (true) {
    const url = catalogUrl(provider.manifestUrl, provider.catalogId, skip);
    const result = await getJson(url);
    const metas = Array.isArray(result.metas) ? result.metas : [];
    if (!metas.length) break;

    const signature = metas.map((meta) => meta?.id ?? "").join("|");
    if (seenPageSignatures.has(signature)) {
      throw new Error(`Paginação repetiu uma página em ${manifest.name}, offset ${skip}`);
    }
    seenPageSignatures.add(signature);
    channels.push(...normalizeCatalogMetas(metas, manifest));

    if (!pageSize || metas.length < pageSize) break;
    skip += pageSize;
  }

  return {
    addonId: manifest.id,
    addonName: manifest.name,
    manifestVersion: manifest.version ?? null,
    catalogId: provider.catalogId,
    collectedAt: new Date().toISOString(),
    total: channels.length,
    channels
  };
}

async function main() {
  const configPath = path.resolve("config/providers.json");
  const config = JSON.parse(await fs.readFile(configPath, "utf8"));
  if (!Array.isArray(config.providers) || !config.providers.length) {
    throw new Error("config/providers.json não contém provedores");
  }

  const results = [];
  const failures = [];
  for (const provider of config.providers) {
    try {
      const result = await collectProvider(provider);
      results.push(result);
      console.log(`OK ${result.addonName}: ${result.total} canais em ${result.catalogId}`);
    } catch (error) {
      failures.push({ manifestUrl: provider.manifestUrl, catalogId: provider.catalogId, error: error.message });
      console.error(`FALHA ${provider.catalogId}: ${error.message}`);
    }
  }

  if (!results.length) throw new Error("Nenhum catálogo de provedor foi coletado");
  const output = path.resolve("data/provider-catalogs.json");
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify({
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    providers: results,
    failures
  }, null, 2)}\n`);
  console.log(`\nArquivo gerado: ${output}`);
  if (failures.length) {
    console.warn(`AVISO: ${failures.length} catálogo(s) falharam; seguindo com os provedores disponíveis.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
