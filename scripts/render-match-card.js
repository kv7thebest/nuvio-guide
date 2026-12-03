import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const WIDTH = 1280;
const HEIGHT = 720;
const BACKGROUND = "assets/match-card-background.webp";
const LOGO_BOX = { width: 300, height: 300, top: 210 };
const LOGO_X = { home: 150, away: 830 };
const FONT = "Montserrat";

async function downloadImage(url) {
  if (!url) return null;
  try {
    if (!/^https?:\/\//i.test(url)) {
      const localPath = path.resolve(url);
      const root = path.resolve("assets/team-logos") + path.sep;
      if (!localPath.startsWith(root)) throw new Error("Caminho local de escudo não permitido");
      return await sharp(await fs.readFile(localPath)).rotate().png().toBuffer();
    }
    const response = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; NuvioGuide/0.1)" },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    return await sharp(bytes).rotate().png().toBuffer();
  } catch (error) {
    console.warn(`Logo indisponível (${url}): ${error.message}`);
    return null;
  }
}

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);
}

function localDateKey(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function localTime(date) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(date).replace(":", "h");
}

function fitFontSize(text, maxWidth, initial, minimum = 24) {
  return Math.max(minimum, Math.min(initial, Math.floor(maxWidth / Math.max(1, text.length * 0.59))));
}

function textSvg(event, now = new Date()) {
  const live = event.status === "live";
  const competition = (event.competition?.name || "COMPETIÇÃO").toLocaleUpperCase("pt-BR");
  const stage = (event.competition?.stage || event.competition?.round || "").toLocaleUpperCase("pt-BR");
  const startDate = new Date(event.startTime);
  const time = localTime(startDate);
  const isTomorrow = localDateKey(startDate) === localDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const secondLine = [stage, live ? "" : time].filter(Boolean).join(" - ");
  const awaitingStart = event.status === "scheduled" &&
    event.statusSource === "espn" && startDate.getTime() <= now.getTime();
  const statusSvg = event.status === "postponed"
    ? '<text x="1208" y="65" text-anchor="end" fill="#ff1010" font-family="Montserrat" font-size="27" font-weight="700">PARTIDA ADIADA!</text>'
    : event.status === "suspended"
      ? '<text x="1208" y="65" text-anchor="end" fill="#ffd400" font-family="Montserrat" font-size="27" font-weight="700">PARTIDA SUSPENSA!</text>'
      : live
        ? '<text x="1208" y="65" text-anchor="end" font-family="Montserrat" font-size="27" font-weight="700"><tspan fill="#ff1010">AO VIVO</tspan><tspan dx="14" fill="#ffffff">AGORA!</tspan></text>'
        : `<text x="1208" y="65" text-anchor="end" fill="#ffffff" font-family="Montserrat" font-size="27" font-weight="700">${awaitingStart ? "AGUARDANDO INÍCIO" : isTomorrow ? "COMEÇARÁ AMANHÃ" : "COMEÇARÁ EM BREVE..."}</text>`;
  const firstSize = fitFontSize(competition, 1120, 34, 24);
  const secondSize = fitFontSize(secondLine, 1120, 34, 24);
  return Buffer.from(`<svg width="${WIDTH}" height="${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
    ${statusSvg}
    <text x="640" y="603" text-anchor="middle" fill="#ffffff" font-family="Montserrat" font-size="${firstSize}" font-weight="700">${escapeXml(competition)}</text>
    ${secondLine ? `<text x="640" y="649" text-anchor="middle" fill="#ffffff" font-family="Montserrat" font-size="${secondSize}" font-weight="700">${escapeXml(secondLine)}</text>` : ""}
  </svg>`);
}

export async function renderMatchCard(event, now = new Date(), outputPath) {
  await fs.access(BACKGROUND);
  const [homeLogo, awayLogo] = await Promise.all([
    downloadImage(event.homeTeam?.logo),
    downloadImage(event.awayTeam?.logo)
  ]);
  const overlays = [];
  for (const [logo, side] of [[homeLogo, "home"], [awayLogo, "away"]]) {
    if (!logo) continue;
    const fitted = await sharp(logo).resize(LOGO_BOX.width, LOGO_BOX.height, {
      fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 }
    }).png().toBuffer();
    overlays.push({ input: fitted, left: LOGO_X[side], top: LOGO_BOX.top });
  }
  overlays.push({ input: textSvg(event, now), left: 0, top: 0 });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await sharp(BACKGROUND).resize(WIDTH, HEIGHT).composite(overlays)
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toFile(outputPath);
  return outputPath;
}
