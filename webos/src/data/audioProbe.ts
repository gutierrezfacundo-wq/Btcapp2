// Lee del principio del archivo (MKV o MP4) los datos de cada pista de audio:
// idioma completo y nombre. El pipeline de la TV solo informa "spa", y así no
// hay forma de distinguir el doblaje latino del de España.
//
// Se hace ANTES de reproducir y en una sola conexión corta: muchos paneles
// permiten una conexión por usuario y una segunda en paralelo cortaría el video.

export interface ProbedAudio { lang?: string; name?: string }

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 2500;
const CACHE_KEY = "iptv.audioProbe.v1";
const CACHE_MAX = 300;

type Cache = Record<string, { a: ProbedAudio[] | null; t: number }>;
let cache: Cache | null = null;
const inflight = new Map<string, { p: Promise<ProbedAudio[] | null>; abort: () => void }>();

function loadCache(): Cache {
  if (cache) return cache;
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") as Cache; } catch { cache = {}; }
  return cache!;
}
function saveCache(url: string, a: ProbedAudio[] | null) {
  const c = loadCache();
  c[url] = { a, t: Date.now() };
  const keys = Object.keys(c);
  if (keys.length > CACHE_MAX) keys.sort((x, y) => c[x].t - c[y].t).slice(0, keys.length - CACHE_MAX).forEach((k) => { delete c[k]; });
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* ignore */ }
}

/** Solo archivos de películas/series (no vivo ni HLS). */
export function isProbeable(url: string): boolean {
  const path = url.split("?")[0].toLowerCase();
  return /\.(mkv|mp4|m4v|mov)$/.test(path);
}

export function cachedProbe(url: string): ProbedAudio[] | null | undefined {
  return loadCache()[url]?.a;
}

/**
 * Pistas de audio del archivo, o null si no se pudo saber. Nunca tarda más de
 * ~2,5 s y nunca falla: ante cualquier problema devuelve null y se sigue igual.
 */
export function probeAudio(url: string): Promise<ProbedAudio[] | null> {
  const c = loadCache()[url];
  if (c) return Promise.resolve(c.a);
  const running = inflight.get(url);
  if (running) return running.p;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = 0;
  const p = (async () => {
    try {
      const timeout = new Promise<null>((res) => { timer = window.setTimeout(() => { ctrl?.abort(); res(null); }, TIMEOUT_MS); });
      const read = (async () => {
        const r = await fetch(url, { headers: { Range: `bytes=0-${MAX_BYTES - 1}` }, signal: ctrl?.signal, cache: "no-store" });
        if (!r.ok || !r.body) return null;
        const reader = r.body.getReader();
        const buf = new Uint8Array(MAX_BYTES);
        let n = 0;
        while (n < MAX_BYTES) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const take = Math.min(value.length, MAX_BYTES - n);
          buf.set(value.subarray(0, take), n);
          n += take;
          // El encabezado ya alcanza: cortar apenas se pueda.
          const got = parseAudio(buf.subarray(0, n));
          if (got) { reader.cancel().catch(() => undefined); return got; }
        }
        reader.cancel().catch(() => undefined);
        return parseAudio(buf.subarray(0, n));
      })();
      const out = await Promise.race([read, timeout]);
      // Solo se guarda lo que se pudo leer: un corte de red no debe quedar
      // anotado como "este archivo no tiene datos".
      if (out) saveCache(url, out);
      return out;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
      ctrl?.abort();
      inflight.delete(url);
    }
  })();
  inflight.set(url, { p, abort: () => ctrl?.abort() });
  return p;
}

// ===================== MKV (EBML) =====================

function vint(b: Uint8Array, pos: number, keepMarker: boolean): { v: number; len: number } | null {
  if (pos >= b.length) return null;
  const first = b[pos];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) { mask >>= 1; len++; }
  if (len > 8 || pos + len > b.length) return null;
  let v = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) {
    v = v * 256 + b[pos + i];
    if (b[pos + i] !== 0xff) allOnes = false;
  }
  // Tamaño "desconocido" (todos unos): lo tratamos como -1.
  return { v: !keepMarker && allOnes ? -1 : v, len };
}

function str(b: Uint8Array, start: number, end: number): string {
  let s = "";
  for (let i = start; i < end && b[i] !== 0; i++) s += String.fromCharCode(b[i]);
  try { return decodeURIComponent(escape(s)); } catch { return s; }
}

const SEGMENT = 0x18538067, TRACKS = 0x1654ae6b, TRACK_ENTRY = 0xae, TRACK_TYPE = 0x83,
  LANGUAGE = 0x22b59c, LANGUAGE_IETF = 0x22b59d, NAME = 0x536e, CLUSTER = 0x1f43b675;

function parseMkv(b: Uint8Array): ProbedAudio[] | null {
  // EBML header
  const h = vint(b, 0, true); if (!h || h.v !== 0x1a45dfa3) return null;
  const hs = vint(b, h.len, false); if (!hs || hs.v < 0) return null;
  let pos = h.len + hs.len + hs.v;
  const seg = vint(b, pos, true); if (!seg || seg.v !== SEGMENT) return null;
  const ss = vint(b, pos + seg.len, false); if (!ss) return null;
  pos += seg.len + ss.len;
  while (pos < b.length) {
    const id = vint(b, pos, true); if (!id) return null;
    const sz = vint(b, pos + id.len, false); if (!sz) return null;
    const body = pos + id.len + sz.len;
    if (id.v === CLUSTER) return null; // ya empezó el video y no hubo Tracks
    if (id.v === TRACKS) {
      if (sz.v < 0 || body + sz.v > b.length) return null; // falta leer más
      return parseTracks(b, body, body + sz.v);
    }
    if (sz.v < 0) return null;
    pos = body + sz.v;
  }
  return null;
}

function parseTracks(b: Uint8Array, start: number, end: number): ProbedAudio[] {
  const out: ProbedAudio[] = [];
  let pos = start;
  while (pos < end) {
    const id = vint(b, pos, true); const sz = id && vint(b, pos + id.len, false);
    if (!id || !sz || sz.v < 0) break;
    const body = pos + id.len + sz.len;
    if (id.v === TRACK_ENTRY) {
      let type = 0, lang = "eng", ietf = "", name = "";
      let p = body;
      while (p < body + sz.v) {
        const cid = vint(b, p, true); const cs = cid && vint(b, p + cid.len, false);
        if (!cid || !cs || cs.v < 0) break;
        const cb = p + cid.len + cs.len;
        if (cid.v === TRACK_TYPE) { type = 0; for (let i = 0; i < cs.v; i++) type = type * 256 + b[cb + i]; }
        else if (cid.v === LANGUAGE) lang = str(b, cb, cb + cs.v);
        else if (cid.v === LANGUAGE_IETF) ietf = str(b, cb, cb + cs.v);
        else if (cid.v === NAME) name = str(b, cb, cb + cs.v);
        p = cb + cs.v;
      }
      if (type === 2) out.push({ lang: ietf || lang, name: name || undefined });
    }
    pos = body + sz.v;
  }
  return out;
}

// ===================== MP4 =====================

function u32(b: Uint8Array, p: number) { return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]; }
function typ(b: Uint8Array, p: number) { return String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]); }

function boxes(b: Uint8Array, start: number, end: number): Array<{ t: string; s: number; e: number }> {
  const out: Array<{ t: string; s: number; e: number }> = [];
  let p = start;
  while (p + 8 <= end) {
    let size = u32(b, p); const t = typ(b, p + 4); let hdr = 8;
    if (size === 1) { if (p + 16 > end) break; size = u32(b, p + 8) * 4294967296 + u32(b, p + 12); hdr = 16; }
    else if (size === 0) size = end - p;
    if (size < hdr) break;
    out.push({ t, s: p + hdr, e: Math.min(p + size, end) });
    if (p + size > end) break;
    p += size;
  }
  return out;
}

function parseMp4(b: Uint8Array): ProbedAudio[] | null {
  if (b.length < 12 || typ(b, 4) !== "ftyp") return null;
  const top = boxes(b, 0, b.length);
  const moov = top.find((x) => x.t === "moov");
  // moov al final del archivo (sin "faststart") o todavía incompleto: no se puede.
  if (!moov || u32(b, moov.s - 8) > b.length - (moov.s - 8)) return null;
  const out: ProbedAudio[] = [];
  for (const trak of boxes(b, moov.s, moov.e).filter((x) => x.t === "trak")) {
    const mdia = boxes(b, trak.s, trak.e).find((x) => x.t === "mdia"); if (!mdia) continue;
    const kids = boxes(b, mdia.s, mdia.e);
    const hdlr = kids.find((x) => x.t === "hdlr");
    if (!hdlr || typ(b, hdlr.s + 8) !== "soun") continue;
    const name = str(b, hdlr.s + 24, hdlr.e).trim();
    let lang = "";
    const elng = kids.find((x) => x.t === "elng");
    if (elng) lang = str(b, elng.s + 4, elng.e);
    const mdhd = kids.find((x) => x.t === "mdhd");
    if (!lang && mdhd) {
      const off = mdhd.s + (b[mdhd.s] === 1 ? 4 + 28 : 4 + 16);
      const code = (b[off] << 8) | b[off + 1];
      lang = String.fromCharCode(((code >> 10) & 31) + 0x60, ((code >> 5) & 31) + 0x60, (code & 31) + 0x60);
    }
    // Los nombres genéricos que ponen los programas no dicen nada.
    out.push({ lang, name: /^(sound ?handler|soundhandler|core media audio|isomedia|gpac|mainconcept|apple sound)/i.test(name) || !name ? undefined : name });
  }
  return out;
}

export function parseAudio(b: Uint8Array): ProbedAudio[] | null {
  return parseMkv(b) ?? parseMp4(b);
}
