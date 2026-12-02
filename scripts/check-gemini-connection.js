const API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY não está configurada nos GitHub Actions Secrets.");

  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
      "Api-Revision": "2026-05-20"
    },
    body: JSON.stringify({
      model: MODEL,
      input: "Pesquise na web qual é o nome oficial do campeonato brasileiro de futebol da primeira divisão em 2026. Responda em português, em uma frase curta, e use fontes verificáveis.",
      tools: [{ type: "google_search" }]
    }),
    signal: AbortSignal.timeout(60000)
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error?.message || `HTTP ${response.status}`;
    throw new Error(`Gemini API recusou a solicitação: ${message}`);
  }

  const outputSteps = (body.steps || []).filter((step) => step.type === "model_output");
  const textBlocks = outputSteps.flatMap((step) => step.content || [])
    .filter((block) => block.type === "text");
  const answer = textBlocks.map((block) => block.text || "").join("\n").trim();
  const citations = textBlocks.flatMap((block) => block.annotations || [])
    .filter((annotation) => annotation.type === "url_citation" && annotation.url);

  if (!answer) throw new Error("Gemini respondeu, mas não retornou texto utilizável.");
  if (!citations.length) throw new Error("Gemini respondeu sem citações de pesquisa; grounding não foi confirmado.");

  const domains = [...new Set(citations.map((citation) => {
    try { return new URL(citation.url).hostname; } catch { return "URL inválida"; }
  }))];

  console.log(JSON.stringify({
    success: true,
    model: MODEL,
    grounded: true,
    citations: citations.length,
    sourceDomains: domains,
    answer
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
