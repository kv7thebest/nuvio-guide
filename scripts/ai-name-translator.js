import fs from "node:fs/promises";
import path from "node:path";

const CACHE_FILE = path.resolve("data/ai-localizations.json");
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-4-hydrogen"];

function normalizeKey(category, value) {
  const cleanVal = String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return `${category}:${cleanVal}`;
}

async function loadCache() {
  try {
    const raw = await fs.readFile(CACHE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    return {};
  }
}

async function saveCache(cache) {
  await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  await fs.writeFile(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`);
}

function getGeminiApiKey() {
  return String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

async function requestGeminiBatch(items, apiKey) {
  const prompt = [
    "Você é um assistente de localização esportiva para português do Brasil (pt-BR).",
    "Sua única tarefa é traduzir ou adaptar para o português do Brasil apenas os nomes que tenham forma consagrada diferente em pt-BR (países/seleções, clubes, cidades, estádios ou competições).",
    "Regras estritas:",
    "1. Se o nome já for usado exatamente assim no português do Brasil (ex.: Arsenal, Liverpool, River Plate, Bangladesh), retorne exatamente o mesmo texto.",
    "2. Preserve sufixos de categoria como '(F)', 'Sub-17', 'Sub-20', 'Sub-23'.",
    "3. Em estádios com cidade/país após vírgula (ex.: 'Stadium X, London'), mantenha o estádio e adapte apenas a cidade/país se houver forma diferente em pt-BR.",
    "4. Não adicione explicações. Responda SOMENTE um array JSON de strings na mesma ordem dos itens recebidos.",
    "",
    "Itens:",
    JSON.stringify(items.map((item) => ({ category: item.category, value: item.value })))
  ].join("\n");

  for (const model of GEMINI_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json"
          }
        }),
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) continue;
      const data = await response.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length === items.length) {
        return parsed.map((v, idx) => {
          const out = String(v ?? "").trim().replace(/\s+/g, " ");
          return out || items[idx].value;
        });
      }
    } catch {
      // tenta próximo modelo ou cai no fallback original
    }
  }

  return null;
}

/**
 * Traduz apenas nomes inéditos para PT-BR usando Gemini (com cache em data/ai-localizations.json).
 * Não altera escudos, bandeiras nem layout de cards.
 * @param {Array<{ category: "team" | "stadium" | "competition", value: string }>} entries
 * @returns {Promise>} chave `${category}:${value.toLowerCase()}` -> nome final
 */
export async function translateNamesWithCache(entries) {
  const cache = await loadCache();
  const resultMap = new Map();
  const missing = [];
  const seenMissingKeys = new Set();

  for (const entry of entries ?? []) {
    const category = entry?.category;
    const value = String(entry?.value ?? "").trim().replace(/\s+/g, " ");
    if (!category || !value) continue;

    const key = normalizeKey(category, value);
    if (resultMap.has(key)) continue;

    if (typeof cache[key] === "string" && cache[key].trim()) {
      resultMap.set(key, cache[key].trim());
      continue;
    }

    resultMap.set(key, value);
    if (!seenMissingKeys.has(key)) {
      seenMissingKeys.add(key);
      missing.push({ key, category, value });
    }
  }

  const apiKey = getGeminiApiKey();
  if (missing.length > 0 && apiKey) {
    const CHUNK_SIZE = 25;
    let cacheUpdated = false;

    for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
      const chunk = missing.slice(i, i + CHUNK_SIZE);
      const translatedChunk = await requestGeminiBatch(chunk, apiKey);
      if (!translatedChunk) continue;

      for (let j = 0; j < chunk.length; j += 1) {
        const item = chunk[j];
        const finalName = translatedChunk[j] || item.value;
        cache[item.key] = finalName;
        resultMap.set(item.key, finalName);
        cacheUpdated = true;
      }
    }

    if (cacheUpdated) {
      await saveCache(cache);
    }
  }

  return resultMap;
}
