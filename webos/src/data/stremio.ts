// Cliente del protocolo de complementos de Stremio
// (https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md).
//
// Un complemento es una dirección web con un manifest.json que dice qué
// ofrece (catálogos, fichas, enlaces, subtítulos) y para qué tipos de
// contenido. Cada recurso se pide como /{recurso}/{tipo}/{id}[/{extra}].json.
// La app no trae complementos: el usuario agrega los que quiera por URL.

export interface ManifestCatalog {
  type: string;
  id: string;
  name?: string;
  extra?: { name: string; isRequired?: boolean; options?: string[] }[];
  /** Formato viejo de los extras. */
  extraSupported?: string[];
  extraRequired?: string[];
}

export interface ManifestResource {
  name: string;
  types?: string[];
  idPrefixes?: string[];
}

export interface Manifest {
  id: string;
  version?: string;
  name: string;
  description?: string;
  logo?: string;
  types: string[];
  catalogs?: ManifestCatalog[];
  resources: (string | ManifestResource)[];
  idPrefixes?: string[];
  behaviorHints?: { configurable?: boolean; configurationRequired?: boolean; adult?: boolean };
}

export interface InstalledAddon {
  /** Dirección base (sin /manifest.json). */
  base: string;
  manifest: Manifest;
}

export interface MetaPreview {
  id: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  genres?: string[];
}

export interface Video {
  id: string;
  title?: string;
  name?: string;
  season?: number;
  episode?: number;
  number?: number;
  released?: string;
  thumbnail?: string;
  overview?: string;
  description?: string;
}

export interface Meta extends MetaPreview {
  logo?: string;
  runtime?: string;
  cast?: string[];
  director?: string[];
  videos?: Video[];
  trailers?: { source: string; type?: string }[];
}

export interface Stream {
  url?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  externalUrl?: string;
  name?: string;
  title?: string;
  description?: string;
  /** "tracker:udp://…" o "dht:…" para armar el magnet. */
  sources?: string[];
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    filename?: string;
    videoSize?: number;
    proxyHeaders?: { request?: Record<string, string> };
  };
}

export interface AddonStream extends Stream {
  /** Nombre del complemento que lo devolvió. */
  addonName: string;
}

const TIMEOUT_MS = 15000;

/** Normaliza lo que pega el usuario: stremio://…, con o sin /manifest.json. */
export function addonBase(input: string): string {
  let u = input.trim();
  if (/^stremio:\/\//i.test(u)) u = "https://" + u.slice("stremio://".length);
  u = u.replace(/\/manifest\.json(\?.*)?$/i, "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(u)) throw new Error("La dirección tiene que empezar con https:// (o stremio://).");
  return u;
}

async function getJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error("El complemento no respondió a tiempo.");
    throw e;
  } finally {
    clearTimeout(t);
  }
}

export async function fetchManifest(input: string): Promise<InstalledAddon> {
  const base = addonBase(input);
  let m: Manifest;
  try {
    m = await getJson<Manifest>(`${base}/manifest.json`);
  } catch (e) {
    throw new Error(`No se pudo leer el complemento: ${(e as Error).message}`);
  }
  if (!m || typeof m !== "object" || !m.id || !Array.isArray(m.resources)) {
    throw new Error("Esa dirección no es un complemento de Stremio (falta el manifest).");
  }
  if (m.behaviorHints?.configurationRequired) {
    throw new Error("Este complemento hay que configurarlo primero en su página; después pegá la dirección que te da.");
  }
  return { base, manifest: { ...m, name: m.name || m.id, types: m.types ?? [] } };
}

/** ¿El complemento ofrece este recurso para este tipo e id? */
export function supports(a: InstalledAddon, resource: string, type: string, id?: string): boolean {
  const m = a.manifest;
  for (const r of m.resources) {
    if (typeof r === "string") {
      if (r !== resource) continue;
      if (!m.types.includes(type)) continue;
      const prefixes = m.idPrefixes;
      if (id && prefixes && prefixes.length && !prefixes.some((p) => id.startsWith(p))) continue;
      return true;
    }
    if (r.name !== resource) continue;
    if (!(r.types ?? m.types).includes(type)) continue;
    const prefixes = r.idPrefixes ?? m.idPrefixes;
    if (id && prefixes && prefixes.length && !prefixes.some((p) => id.startsWith(p))) continue;
    return true;
  }
  return false;
}

function catalogExtras(c: ManifestCatalog): { name: string; isRequired?: boolean }[] {
  if (c.extra) return c.extra;
  const req = new Set(c.extraRequired ?? []);
  return (c.extraSupported ?? []).map((name) => ({ name, isRequired: req.has(name) }));
}

/** Catálogos que se pueden mostrar como fila (sin extras obligatorios). */
export function browsableCatalogs(a: InstalledAddon): ManifestCatalog[] {
  return (a.manifest.catalogs ?? []).filter((c) => !catalogExtras(c).some((e) => e.isRequired && e.name !== "skip"));
}

/** Catálogos que aceptan búsqueda. */
export function searchableCatalogs(a: InstalledAddon): ManifestCatalog[] {
  return (a.manifest.catalogs ?? []).filter((c) => catalogExtras(c).some((e) => e.name === "search"));
}

function extraPath(extra: Record<string, string>): string {
  const parts = Object.entries(extra).filter(([, v]) => v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  return parts.length ? `/${parts.join("&")}` : "";
}

export async function fetchCatalog(a: InstalledAddon, c: ManifestCatalog, extra: Record<string, string> = {}): Promise<MetaPreview[]> {
  const r = await getJson<{ metas?: MetaPreview[] }>(
    `${a.base}/catalog/${encodeURIComponent(c.type)}/${encodeURIComponent(c.id)}${extraPath(extra)}.json`,
  );
  return (r.metas ?? []).filter((m) => m && m.id && m.name);
}

/** Ficha completa: la pide al primer complemento que la ofrezca para ese id. */
export async function fetchMeta(addons: InstalledAddon[], type: string, id: string): Promise<Meta | null> {
  for (const a of addons) {
    if (!supports(a, "meta", type, id)) continue;
    try {
      const r = await getJson<{ meta?: Meta }>(`${a.base}/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`);
      if (r.meta) return r.meta;
    } catch { /* siguiente complemento */ }
  }
  return null;
}

/** Enlaces de todos los complementos que los ofrezcan (en paralelo; los que fallan se ignoran). */
export async function fetchStreams(addons: InstalledAddon[], type: string, id: string): Promise<AddonStream[]> {
  const jobs = addons.filter((a) => supports(a, "stream", type, id)).map(async (a) => {
    try {
      const r = await getJson<{ streams?: Stream[] }>(`${a.base}/stream/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`);
      return (r.streams ?? []).map((s) => ({ ...s, addonName: a.manifest.name }));
    } catch {
      return [];
    }
  });
  return (await Promise.all(jobs)).flat();
}

// ===================== Enlaces: idioma, calidad, orden =====================

const LAT = /latino|\blat\b|latam|🇲🇽|🇦🇷|🇨🇴|🇨🇱|🇵🇪|\bes-?419\b|\bspanish la\b|\bmx\b/i;
const CAST = /castellano|🇪🇸|\bes-es\b|\bspain\b|\bcast\b/i;
const SPANISH = /espa[ñn]ol|spanish|\bspa\b|\besp\b|🇪🇸|🇲🇽|🇦🇷|latino|castellano|\blat\b/i;
const MULTI = /\bmulti\b|\bdual\b|🌐/i;

/** Texto de un enlace para mostrar y analizar (nombre + título del complemento). */
export function streamText(s: Stream): string {
  return [s.name, s.title, s.description, s.behaviorHints?.filename].filter(Boolean).join("\n");
}

export function streamQuality(s: Stream): string | undefined {
  const t = streamText(s);
  if (/\b(2160p|4k|uhd)\b/i.test(t)) return "4K";
  if (/\b1080p\b/i.test(t)) return "1080p";
  if (/\b720p\b/i.test(t)) return "720p";
  if (/\b(480p|sd)\b/i.test(t)) return "SD";
  return undefined;
}

export function streamLang(s: Stream): "lat" | "cast" | "es" | "multi" | undefined {
  const t = streamText(s);
  if (LAT.test(t)) return "lat";
  if (CAST.test(t)) return "cast";
  if (SPANISH.test(t)) return "es";
  if (MULTI.test(t)) return "multi";
  return undefined;
}

/** Tamaño en GB si el complemento lo dice ("💾 4.2 GB"). */
export function streamSizeGb(s: Stream): number | undefined {
  if (s.behaviorHints?.videoSize) return s.behaviorHints.videoSize / 1e9;
  const m = /(\d+(?:[.,]\d+)?)\s*(GB|MB)\b/i.exec(streamText(s));
  if (!m) return undefined;
  const n = Number(m[1].replace(",", "."));
  return m[2].toUpperCase() === "MB" ? n / 1000 : n;
}

/** ¿Se puede reproducir? (enlace directo, o torrent con un servicio vinculado). */
export function streamKind(s: Stream): "direct" | "torrent" | "external" | "unsupported" {
  if (s.url && /^https?:\/\//i.test(s.url)) return "direct";
  if (s.infoHash && /^[a-f0-9]{40}$/i.test(s.infoHash)) return "torrent";
  if (s.externalUrl || s.ytId) return "external";
  return "unsupported";
}

/** Hasta qué calidad conviene: con "1080p" los 4K quedan después (por WiFi se traban). */
export type MaxQuality = "1080p" | "4k";
const QUALITY_RANK: Record<MaxQuality, Record<string, number>> = {
  "4k": { "4K": 4, "1080p": 3, "720p": 2, SD: 1 },
  "1080p": { "1080p": 4, "720p": 3, "4K": 2, SD: 1 },
};

/** "2h 15min", "135 min", "135" → minutos. */
export function runtimeMinutes(r: string | undefined): number | undefined {
  if (!r) return undefined;
  const h = /(\d+)\s*h/i.exec(r)?.[1];
  const m = /(\d+)\s*m/i.exec(r)?.[1];
  if (h || m) return Number(h ?? 0) * 60 + Number(m ?? 0) || undefined;
  const n = Number(r.trim());
  return n > 0 ? n : undefined;
}

/**
 * ¿Archivo demasiado pesado para reproducir fluido? (REMUX, o más de ~25 Mbps
 * de promedio). Esos son los que se congelan por WiFi aunque el servicio
 * los tenga listos.
 */
export function streamHeavy(s: Stream, runtimeMin?: number, episode = false): boolean {
  if (/\bremux\b/i.test(streamText(s))) return true;
  const gb = streamSizeGb(s);
  if (!gb) return false;
  const mins = runtimeMin ?? (episode ? 45 : 120);
  return (gb * 8000) / (mins * 60) > 25;
}

/**
 * Orden de la lista de enlaces: primero el idioma (con español preferido,
 * latino antes que castellano), después los que no son demasiado pesados,
 * después lo que ya está listo en el servicio, después la calidad (hasta
 * 1080p por defecto). Los que no se pueden reproducir, al final.
 */
export function sortStreams<T extends Stream>(
  list: T[], prefer: string, ready: (s: T) => boolean,
  opts: { maxQuality?: MaxQuality; heavy?: (s: T) => boolean } = {},
): T[] {
  const rank = QUALITY_RANK[opts.maxQuality ?? "1080p"];
  const heavy = opts.heavy ?? (() => false);
  const langScore = (s: T) => {
    const l = streamLang(s);
    if (prefer === "es") return l === "lat" ? 4 : l === "es" ? 3 : l === "multi" ? 2 : l === "cast" ? 1 : 0;
    return 0;
  };
  const playable = (s: T) => (streamKind(s) === "direct" || streamKind(s) === "torrent" ? 1 : 0);
  return list
    .map((s, i) => ({ s, i, h: heavy(s) ? 1 : 0 }))
    .sort((a, b) =>
      playable(b.s) - playable(a.s)
      || langScore(b.s) - langScore(a.s)
      || a.h - b.h
      || Number(ready(b.s)) - Number(ready(a.s))
      || (rank[streamQuality(b.s) ?? ""] ?? 0) - (rank[streamQuality(a.s) ?? ""] ?? 0)
      || a.i - b.i)
    .map((x) => x.s);
}

/** Magnet a partir del hash y los trackers que manda el complemento. */
export function magnetOf(s: Stream): string {
  const tr = (s.sources ?? [])
    .filter((x) => x.startsWith("tracker:"))
    .map((x) => `&tr=${encodeURIComponent(x.slice("tracker:".length))}`)
    .join("");
  return `magnet:?xt=urn:btih:${s.infoHash!.toLowerCase()}${tr}`;
}

/** "tt0241527:1:2" → serie tt0241527, temporada 1, episodio 2. */
export function videoLabel(v: Video): string {
  const se = v.season !== undefined && (v.episode ?? v.number) !== undefined
    ? `T${v.season} · E${v.episode ?? v.number}` : "";
  const t = v.title || v.name || "";
  return [se, t].filter(Boolean).join(" — ") || v.id;
}

// ===================== Filtros de catálogo (género, año) =====================

/** Opciones de un "extra" del catálogo (ej. los géneros), o [] si no las da. */
export function extraOptions(c: ManifestCatalog, name: string): string[] {
  return (c.extra ?? []).find((e) => e.name === name)?.options ?? [];
}

const YEAR_OPT = /^(19|20)\d\d$/;

/** ¿Las opciones son años? (Cinemeta usa el extra "genre" con años en su catálogo "Nuevos"). */
export function isYearList(opts: string[]): boolean {
  return opts.length > 0 && opts.filter((o) => YEAR_OPT.test(o)).length >= opts.length * 0.8;
}

/** Catálogo que se filtra por año (extra "genre" obligatorio con años), si hay. */
export function yearCatalog(a: InstalledAddon, type: string): ManifestCatalog | undefined {
  return (a.manifest.catalogs ?? []).find((c) => c.type === type
    && (c.extra ?? []).some((e) => e.name === "genre" && isYearList(e.options ?? [])));
}

/** ¿El catálogo acepta pedir más resultados (skip)? */
export function supportsSkip(c: ManifestCatalog): boolean {
  return (c.extra ?? []).some((e) => e.name === "skip") || (c.extraSupported ?? []).includes("skip");
}
