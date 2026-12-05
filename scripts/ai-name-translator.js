import fs from "node:fs/promises";
import path from "node:path";

const CACHE_FILE = path.resolve("data/ai-localizations.json");
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-4-hydrogen"];

const KNOWN_COUNTRIES_OR_NATIONAL_TEAMS = new Set([
  "afeganistao", "afghanistan", "africa do sul", "south africa", "albania",
  "alemanha", "germany", "deutschland", "andorra", "angola",
  "arabia saudita", "saudi arabia", "argelia", "algeria", "argentina",
  "armenia", "australia", "austria", "osterreich", "azerbaijao", "azerbaijan",
  "bangladesh", "bangladexe", "belgica", "belgium", "bolivia",
  "bosnia e herzegovina", "bosnia", "brasil", "brazil", "bulgaria",
  "burkina faso", "cabo verde", "cape verde", "camaroes", "cameroon",
  "canada", "catar", "qatar", "cazaquistao", "kazakhstan", "chile",
  "china", "chipre", "cyprus", "colombia", "congo",
  "coreia do norte", "north korea", "coreia do sul", "south korea",
  "costa do marfim", "ivory coast", "cote divoire", "costa rica",
  "croacia", "croatia", "cuba", "dinamarca", "denmark", "egito", "egypt",
  "el salvador", "emirados arabes unidos", "united arab emirates", "uae",
  "equador", "ecuador", "escocia", "scotland", "eslovaquia", "slovakia",
  "eslovenia", "slovenia", "espanha", "spain", "estados unidos", "united states", "usa",
  "estonia", "etiopia", "ethiopia", "finlandia", "finland", "franca", "france",
  "pais de gales", "wales", "gales", "georgia", "gana", "ghana",
  "grecia", "greece", "guatemala", "guine", "guinea", "guine equatorial", "equatorial guinea",
  "haiti", "honduras", "hungria", "hungary", "india", "indonesia",
  "inglaterra", "england", "ira", "iran", "iraque", "iraq",
  "irlanda", "ireland", "irlanda do norte", "northern ireland", "islandia", "iceland",
  "israel", "italia", "italy", "jamaica", "japao", "japan", "jordania", "jordan",
  "kuwait", "letonia", "latvia", "libano", "lebanon", "libia", "libya",
  "lituania", "lithuania", "luxemburgo", "luxembourg", "macedonia do norte", "north macedonia",
  "malasia", "malaysia", "mali", "malta", "marrocos", "morocco", "mexico",
  "mocambique", "mozambique", "moldavia", "moldova", "montenegro", "nigeria",
  "noruega", "norway", "nova zelandia", "new zealand", "oma", "oman",
  "paises baixos", "netherlands", "holanda", "holland", "panama", "paraguai", "paraguay",
  "peru", "polonia", "poland", "portugal", "quenia", "kenya",
  "quirguistao", "kyrgyzstan", "rd congo", "dr congo", "republica dominicana", "dominican republic",
  "republica tcheca", "czech republic", "czechia", "romenia", "romania",
  "russia", "servia", "serbia", "siria", "syria", "suecia", "sweden",
  "suica", "switzerland", "suriname", "tailandia", "thailand", "tunisia", "tunisia",
  "turquia", "turkey", "turkiye", "ucrania", "ukraine", "uruguai", "uruguay",
  "uzbequistao", "uzbekistan", "venezuela", "vietna", "vietnam", "singapura", "singapore",
  "zambia", "zimbabue", "zimbabwe"
]);

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeKey(category, value) {
  const cleanVal = String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return `${category}:${cleanVal}`;
}

function isNationalTeamOrCountry(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return false;
  const cleaned = normalizeText(
    raw
      .replace(/\s*\(\s*[fw]\s*\)\s*$/i, "")
      .replace(/\b(?:women'?s?|feminino|femininas?|sub[-\s]?\d{1,2}|u[-\s]?\d{1,2}|selecao(?:\s+(?:de|da|do))?|national\s+team)\b/gi, " ")
  );
  return KNOWN_COUNTRIES_OR_NATIONAL_TEAMS.has(cleaned);
}

function shouldTranslateWithAi(category, value) {
  if (category === "team") {
    return isNationalTeamOrCountry(value);
  }
  return category === "stadium" || category === "competition" || category === "channel";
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
    "Sua tarefa é traduzir ou adaptar para o português do Brasil APENAS o que for necessário para um addon brasileiro:",
    "- Nomes de clubes: NUNCA traduzir nem alterar.",
    "- Seleções, países ou cidades: traduzir para pt-BR OBRIGATORIAMENTE quando o nome não estiver na forma natural/correta em português do Brasil (ex.: 'Singapore (F)' -> 'Singapura (F)', 'Japan (F)' -> 'Japão (F)', 'Germany (F)' -> 'Alemanha (F)', 'Bangladesh (F)' -> 'Bangladesh (F)'). Se já estiver escrito do jeito certo em pt-BR (como falamos e lemos), retorne exatamente o mesmo texto.",
    "- Estádios: mantenha o nome oficial do estádio e adapte apenas cidade/país após a vírgula quando houver forma diferente em pt-BR.",
    "- Competições: use exatamente como a competição é chamada no Brasil. Se já vier em português natural (ex.: 'Campeonato Inglês', 'Copa do Brasil') OU se for um nome próprio internacional que os brasileiros usam no original (ex.: 'Premier League', 'La Liga', 'Bundesliga', 'Serie A', 'Ligue 1', 'Champions League', 'Europa League', 'Libertadores', 'MLS', 'NBA', 'NFL'), NÃO traduza e mantenha exatamente igual. Traduza apenas termos/torneios em outro idioma que no Brasil são falados em português (ex.: 'International Friendlies' -> 'Amistoso Internacional', 'World Cup' -> 'Copa do Mundo', 'Caribbean Cup' -> 'Copa do Caribe').",
    "- Canais de transmissão: quando o nome vier todo em maiúsculas ou sem a grafia oficial brasileira, retorne o nome do canal com a grafia oficial/natural em português (não deixe tudo em caixa alta, exceto siglas oficiais como SBT, TNT, DAZN, ESPN, PPV). Se for transmissão no YouTube ou canal do YouTube, formate exatamente como 'YouTube (Nome do canal)' sem espaços extras dentro dos parênteses.",
    "- Preserve sufixos de categoria como '(F)', 'Sub-17', 'Sub-20', 'Sub-23'.",
    "- Não adicione explicações. Responda SOMENTE um array JSON de strings na mesma ordem dos itens recebidos.",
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

    if (!shouldTranslateWithAi(category, value)) {
      resultMap.set(key, value);
      continue;
    }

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
