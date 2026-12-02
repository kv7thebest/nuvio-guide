const pageUrl = "https://www.futebolnatv.com.br/aovivo/flamengo-x-chapecoense-sc-696cf3411d13a.html";
const headers = { "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/0.1)", "accept-language": "pt-BR,pt;q=0.9" };
const response = await fetch(pageUrl, { headers });
if (!response.ok) throw new Error(`Page HTTP ${response.status}`);
const html = await response.text();
const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["'][^>]*>/gi)].map((m) => new URL(m[1], pageUrl).href);
console.log("PAGE_BYTES", Buffer.byteLength(html), "SCRIPTS", JSON.stringify(scripts));
const panelIndex = html.indexOf('id="tabpanel-resumo"');
console.log("RESUMO_PANEL_HTML", panelIndex >= 0 ? html.slice(panelIndex, panelIndex + 9000) : "PANEL_NOT_FOUND");
const matchIndex = html.indexOf('id="fntv-match"');
console.log("MATCH_CONTAINER", matchIndex >= 0 ? html.slice(matchIndex, matchIndex + 1800) : "MATCH_NOT_FOUND");
const detailsPath = html.match(/id="fntv-match"[^>]*data-details="([^"]+)"/)?.[1];
if (detailsPath) {
  const endpoint = new URL(detailsPath, pageUrl);
  const variants = [
    { name: "basic", headers },
    { name: "referer", headers: { ...headers, referer: pageUrl, accept: "text/html, */*" } },
    { name: "turbo", headers: { ...headers, referer: pageUrl, accept: "text/html, */*", "x-turbo-request-id": crypto.randomUUID() } },
    { name: "xhr", headers: { ...headers, referer: pageUrl, accept: "text/html, */*", "x-requested-with": "XMLHttpRequest", "x-turbo-request-id": crypto.randomUUID() } }
  ];
  for (const variant of variants) {
    const detailsResponse = await fetch(endpoint, { headers: variant.headers, signal: AbortSignal.timeout(15000) });
    const detailsHtml = await detailsResponse.text();
    console.log("DETAILS_ENDPOINT", variant.name, "STATUS", detailsResponse.status, "HTML", detailsHtml.slice(0, 5000));
  }
}
for (const url of scripts) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) continue;
    const js = await res.text();\n    const fnIndex = js.indexOf("function oo(");\n    if (fnIndex >= 0) console.log("DETAILS_JS_FUNCTION", js.slice(fnIndex, fnIndex + 2500));
    const hits = [...js.matchAll(/.{0,180}(?:tabpanel-resumo|tab-resumo|\/api\/|resumo|stadium|venue|informações|informacoes).{0,240}/gi)]
      .slice(0, 100).map((m) => m[0]);
    if (hits.length) console.log("SCRIPT", url, "BYTES", Buffer.byteLength(js), "HITS", JSON.stringify(hits));
  } catch (error) {
    console.log("SCRIPT_ERROR", url, error.message);
  }
}
