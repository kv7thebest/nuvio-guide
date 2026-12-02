const pageUrl = "https://www.futebolnatv.com.br/aovivo/flamengo-x-chapecoense-sc-696cf3411d13a.html";
const baseHeaders = {
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
  "accept-language": "pt-BR,pt;q=0.9",
  "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
};
const response = await fetch(pageUrl, { headers: baseHeaders });
if (!response.ok) throw new Error("Page HTTP " + response.status);
const html = await response.text();
const detailsPath = html.match(/id="fntv-match"[^>]*data-details="([^"]+)"/)?.[1];
console.log("DETAILS_PATH", detailsPath);
if (detailsPath) {
  const endpoint = new URL(detailsPath, pageUrl);
  const variants = [
    ["basic", baseHeaders],
    ["referer", { ...baseHeaders, referer: pageUrl }],
    ["turbo", { ...baseHeaders, referer: pageUrl, "x-turbo-request-id": "nuvio-guide-debug" }],
    ["xhr", { ...baseHeaders, referer: pageUrl, "x-requested-with": "XMLHttpRequest", "x-turbo-request-id": "nuvio-guide-debug" }]
  ];
  for (const [name, headers] of variants) {
    const result = await fetch(endpoint, { headers, signal: AbortSignal.timeout(15000) });
    const body = await result.text();
    console.log("DETAILS_RESULT", name, result.status, body.slice(0, 7000));
  }
}
const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["'][^>]*>/gi)].map((m) => new URL(m[1], pageUrl).href);
for (const url of scripts) {
  if (!url.includes("/static/dist/app.js")) continue;
  const result = await fetch(url, { headers: baseHeaders });
  const js = await result.text();
  const index = js.indexOf("function oo(");
  console.log("DETAILS_JS_FUNCTION", index >= 0 ? js.slice(index, index + 3500) : "FUNCTION_NOT_FOUND");
}
