import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { normalizeChannelName } from "../../worker/utils/normalize-channel.js";

const DEFAULT_TIMEOUT_MS = 6500;
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;

function isPublicAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0));
  }
  if (version === 6) {
    const host = address.toLowerCase();
    if (host.startsWith("::ffff:") || host === "::" || host === "::1") return false;
    const first = Number.parseInt(host.split(":")[0] || "0", 16);
    return first >= 0x2000 && first <= 0x3fff && !host.startsWith("2001:db8:");
  }
  return false;
}

function parseAllowedHosts(value) {
  const entries = Array.isArray(value) ? value : String(value ?? "").split(",");
  return new Set(entries.map((host) => String(host).trim().toLowerCase().replace(/\.$/, ""))
    .filter((host) => /^[a-z0-9.-]+$/.test(host) && !host.includes("..")));
}

export async function validateApiUrl(value, allowedHosts, lookupImpl = dnsLookup) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError("invalid_api_url"); }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password ||
      (url.port && url.port !== "443") || !parseAllowedHosts(allowedHosts).has(hostname) ||
      hostname === "localhost" || hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new TypeError("api_url_not_allowed");
  }
  if (isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw new TypeError("private_api_address");
  } else {
    const addresses = await lookupImpl(hostname, { all: true, verbatim: true });
    if (!Array.isArray(addresses) || !addresses.length ||
        addresses.some(({ address }) => !isPublicAddress(address))) {
      throw new TypeError("api_host_resolves_to_non_public_address");
    }
  }
  url.hash = "";
  return url;
}

function cleanText(value, limit = 1000) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : null;
}

function normalizeProgram(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = {};
  for (const field of ["title", "description", "formatted_time", "image"]) {
    const text = cleanText(value[field], field === "description" ? 4000 : 1000);
    if (text) result[field] = text;
  }
  for (const field of ["start_time", "end_time"]) {
    const raw = value[field];
    const number = typeof raw === "number" ? raw :
      (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : NaN);
    if (Number.isFinite(number) && number >= 0 && number <= 4102444800) result[field] = number;
  }
  return Object.keys(result).length ? result : null;
}

export function calculateEpgProgress(program, nowSeconds = Date.now() / 1000) {
  if (!program || typeof program !== "object" || Array.isArray(program)) return null;
  const start = Number(program.start_time), end = Number(program.end_time);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start ||
      !Number.isFinite(nowSeconds)) return null;
  return Math.max(0, Math.min(100, Math.round(((nowSeconds - start) / (end - start)) * 10000) / 100));
}

function normalizeRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const id = typeof record.id === "string" || typeof record.id === "number" ? String(record.id).trim() : "";
  const name = cleanText(record.name, 200);
  if (!id || id.length > 256 || !name) return null;
  const epg = {};
  if (record.epg && typeof record.epg === "object" && !Array.isArray(record.epg)) {
    for (const slot of ["current", "next"]) {
      const program = normalizeProgram(record.epg[slot]);
      if (program) epg[slot] = program;
    }
  }
  const embeds = Array.isArray(record.embeds) ? record.embeds.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const provider = cleanText(item.provider ?? item.name, 120);
    const quality = cleanText(item.quality, 80);
    // Preserve the source API's player URL as metadata only; never promote an
    // HTML embed page to a playback stream.
    const embedUrl = cleanText(item.embed_url, 2000);
    return provider || quality || embedUrl
      ? [{ ...(provider ? { provider } : {}), ...(quality ? { quality } : {}),
          ...(embedUrl ? { embed_url: embedUrl } : {}) }]
      : [];
  }) : [];
  const logo = cleanText(record.logo ?? record.image, 2000);
  return { id, name, ...(logo ? { logo } : {}), ...(Object.keys(epg).length ? { epg } : {}),
    ...(embeds.length ? { embeds } : {}) };
}

function mergeRecords(previous, incoming) {
  const byId = new Map();
  for (const raw of Array.isArray(previous) ? previous : []) {
    const record = normalizeRecord(raw);
    if (record) byId.set(record.id, record);
  }
  for (const record of incoming) {
    const old = byId.get(record.id);
    byId.set(record.id, { ...(old ?? {}), ...record,
      epg: { ...(old?.epg ?? {}), ...(record.epg ?? {}) },
      embeds: record.embeds?.length ? record.embeds : (old?.embeds ?? []) });
  }
  const names = new Set();
  return [...byId.values()].filter((record) => {
    const key = normalizeChannelName(record.name);
    if (!key || names.has(key)) return false;
    names.add(key);
    return true;
  });
}

export async function refreshReiDosCanaisCatalog({
  url, allowedHosts, previousRecords = [], fetchImpl = fetch, lookupImpl = dnsLookup,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const fallback = Array.isArray(previousRecords) ? previousRecords.map(normalizeRecord).filter(Boolean) : [];
  if (!url || !allowedHosts) return { records: fallback, updated: false, reason: "not_configured" };
  const controller = new AbortController();
  const timeout = Math.min(8000, Math.max(5000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const safeUrl = await validateApiUrl(url, allowedHosts, lookupImpl);
    const response = await fetchImpl(safeUrl, { method: "GET", headers: { accept: "application/json" },
      redirect: "manual", signal: controller.signal });
    if (response.status >= 300 && response.status < 400)
      return { records: fallback, updated: false, reason: "redirect_rejected" };
    if (!response.ok) return { records: fallback, updated: false, reason: "http_error" };
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > MAX_PAYLOAD_BYTES)
      return { records: fallback, updated: false, reason: "payload_too_large" };
    let payload;
    try { payload = JSON.parse(body); } catch {
      return { records: fallback, updated: false, reason: "invalid_json" };
    }
    if (payload?.success !== true || !Array.isArray(payload.data))
      return { records: fallback, updated: false, reason: "invalid_payload" };
    const incoming = payload.data.map(normalizeRecord).filter(Boolean);
    if (!incoming.length) return { records: fallback, updated: false, reason: "empty_or_invalid_data" };
    return { records: mergeRecords(fallback, incoming), updated: true, reason: null };
  } catch (error) {
    return { records: fallback, updated: false,
      reason: controller.signal.aborted ? "timeout" : (error?.message || "request_failed") };
  } finally {
    clearTimeout(timer);
  }
}

export function createReiDosCanaisIndex(records = []) {
  const index = new Map();
  for (const raw of Array.isArray(records) ? records : []) {
    const record = normalizeRecord(raw);
    if (!record) continue;
    const key = normalizeChannelName(record.name);
    if (key && !index.has(key)) index.set(key, record);
  }
  return index;
}

export function toReiDosCanaisMetadata(raw, nowSeconds = Date.now() / 1000) {
  const record = normalizeRecord(raw);
  if (!record) return null;
  const epg = {};
  for (const slot of ["current", "next"]) {
    const program = record.epg?.[slot];
    if (!program) continue;
    const progress = calculateEpgProgress(program, nowSeconds);
    epg[slot] = { ...program, ...(progress !== null ? { progress } : {}) };
  }
  return { externalId: record.id, name: record.name, ...(record.logo ? { logo: record.logo } : {}),
    ...(Object.keys(epg).length ? { epg } : {}),
    ...(record.embeds?.length ? { embedInfo: record.embeds } : {}) };
}
