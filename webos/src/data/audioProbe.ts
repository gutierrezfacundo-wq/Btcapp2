// Lee del principio del archivo (MKV o MP4) los datos de cada pista de audio:
// idioma completo y nombre. El pipeline de la TV solo informa "spa", y así no
// hay forma de distinguir el doblaje latino del de España.
//
// Se hace ANTES de reproducir y en una sola conexión corta: muchos paneles
// permiten una conexión por usuario y una segunda en paralelo cortaría el video.

export interface ProbedAudio { lang?: string; name?: string; codec?: string; ch?: number }

const MAX_BYTES = 512 * 1024;
// Los paneles IPTV suelen tardar en responder (redirecciones, validación).
const TIMEOUT_MS = 4000;
const CACHE_KEY = "iptv.audioProbe.v2";
/** MP4 sin "faststart": el índice (moov) está al final; se lee aparte. */
const TAIL_BYTES = 6 * 1024 * 1024;
const TAIL_TIMEOUT_MS = 3000;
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

/**
 * Solo archivos de películas/series (no vivo ni HLS). Los enlaces de
 * TorBox/Real-Debrid muchas veces no tienen extensión: esos se prueban
 * igual cuando sabemos que es una película o un episodio (`vod`).
 */
export function isProbeable(url: string, vod = false): boolean {
  const path = url.split("?")[0].toLowerCase();
  if (/\.(mkv|mp4|m4v|mov)$/.test(path)) return true;
  const ext = path.match(/\/[^/]*\.([a-z0-9]{1,5})$/)?.[1];
  return vod && !ext;
}

export function cachedProbe(url: string): ProbedAudio[] | null | undefined {
  return loadCache()[url]?.a;
}

/**
 * Pistas de audio del archivo, o null si no se pudo saber. Nunca tarda más de
 * ~4 s (unos 7 s si es un MP4 con el índice al final) y nunca falla: ante cualquier problema devuelve null y se sigue igual.
 */
export function probeAudio(url: string): Promise<ProbedAudio[] | null> {
  const c = loadCache()[url];
  if (c) return Promise.resolve(c.a);
  const running = inflight.get(url);
  if (running) return running.p;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const p = (async () => {
    try {
      const head = await readRange(url, 0, MAX_BYTES, TIMEOUT_MS, ctrl, parseAudio,
        (b) => b.length >= 64 * 1024 && (mp4MoovAt(b) > 0 || mkvTracksAt(b) > 0));
      if (!head) return null;
      let out = head.parsed;
      if (!out) {
        // MP4 con el índice al final: buscarlo donde termina el último bloque.
        const at = mp4MoovAt(head.buf);
        // MKV con las pistas más adelante: el índice del principio dice dónde.
        const mk = at > 0 ? 0 : mkvTracksAt(head.buf);
        if (at > 0 && (!head.total || at < head.total)) {
          const tail = await readRange(url, at, TAIL_BYTES, TAIL_TIMEOUT_MS, ctrl, (b) => parseMp4Moov(b, 0));
          if (tail) out = tail.parsed;
        } else if (mk > 0 && (!head.total || mk < head.total)) {
          const tr = await readRange(url, mk, MAX_BYTES, TAIL_TIMEOUT_MS, ctrl, parseMkvTracksAt0);
          if (tr) out = tr.parsed;
        }
      }
      // Solo se guarda lo que se pudo leer: un corte de red no debe quedar
      // anotado como "este archivo no tiene datos".
      if (out) saveCache(url, out);
      return out;
    } catch {
      return null;
    } finally {
      ctrl?.abort();
      inflight.delete(url);
    }
  })();
  inflight.set(url, { p, abort: () => ctrl?.abort() });
  return p;
}

async function readRange(
  url: string, from: number, max: number, ms: number, ctrl: AbortController | null,
  parse: (b: Uint8Array) => ProbedAudio[] | null, giveUp?: (b: Uint8Array) => boolean,
): Promise<{ buf: Uint8Array; total: number; parsed: ProbedAudio[] | null } | null> {
  let timer = 0;
  // Cada tramo tiene su propio corte; se aborta la conexión al terminar.
  const sub = typeof AbortController !== "undefined" ? new AbortController() : null;
  const onAbort = () => sub?.abort();
  ctrl?.signal.addEventListener("abort", onAbort);
  try {
    const timeout = new Promise<null>((res) => { timer = window.setTimeout(() => { sub?.abort(); res(null); }, ms); });
    const read = (async () => {
      const r = await fetch(url, { headers: { Range: `bytes=${from}-${from + max - 1}` }, signal: sub?.signal, cache: "no-store" });
      if (!r.ok || !r.body) return null;
      // Si el servidor ignora el Range y manda el archivo desde el principio,
      // el tramo del final no sirve.
      if (from > 0 && r.status !== 206) return null;
      const total = Number((r.headers.get("content-range") || "").split("/")[1]) || 0;
      const reader = r.body.getReader();
      const buf = new Uint8Array(max);
      let n = 0;
      while (n < max) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const take = Math.min(value.length, max - n);
        buf.set(value.subarray(0, take), n);
        n += take;
        // El encabezado ya alcanza: cortar apenas se pueda.
        const got = parse(buf.subarray(0, n));
        if (got) { reader.cancel().catch(() => undefined); return { buf: buf.subarray(0, n), total, parsed: got }; }
        // Ya se ve que el índice no está al principio: no seguir bajando video.
        if (giveUp?.(buf.subarray(0, n))) break;
      }
      reader.cancel().catch(() => undefined);
      const b = buf.subarray(0, n);
      return { buf: b, total, parsed: parse(b) };
    })();
    return await Promise.race([read, timeout]);
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    sub?.abort();
    ctrl?.signal.removeEventListener("abort", onAbort);
  }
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
  LANGUAGE = 0x22b59c, LANGUAGE_IETF = 0x22b59d, NAME = 0x536e, CLUSTER = 0x1f43b675,
  CODEC_ID = 0x86, AUDIO = 0xe1, CHANNELS = 0x9f,
  SEEK_HEAD = 0x114d9b74, SEEK = 0x4dbb, SEEK_ID = 0x53ab, SEEK_POS = 0x53ac;

/** Inicio de los datos del Segment, o -1. */
function mkvSegmentStart(b: Uint8Array): number {
  const h = vint(b, 0, true); if (!h || h.v !== 0x1a45dfa3) return -1;
  const hs = vint(b, h.len, false); if (!hs || hs.v < 0) return -1;
  const pos = h.len + hs.len + hs.v;
  const seg = vint(b, pos, true); if (!seg || seg.v !== SEGMENT) return -1;
  const ss = vint(b, pos + seg.len, false); if (!ss) return -1;
  return pos + seg.len + ss.len;
}

/**
 * Si las pistas (Tracks) NO están entre lo leído pero el índice del principio
 * (SeekHead) dice dónde están, devuelve esa posición; si no, 0.
 */
export function mkvTracksAt(b: Uint8Array): number {
  const start = mkvSegmentStart(b); if (start < 0) return 0;
  let pos = start;
  let at = 0;
  while (pos < b.length) {
    const id = vint(b, pos, true); const sz = id && vint(b, pos + id.len, false);
    if (!id || !sz || sz.v < 0) break;
    const body = pos + id.len + sz.len;
    if (id.v === TRACKS) return 0; // está acá: alcanza con leer un poco más
    if (id.v === SEEK_HEAD && body + sz.v <= b.length) {
      let p = body;
      while (p < body + sz.v) {
        const sid = vint(b, p, true); const ssz = sid && vint(b, p + sid.len, false);
        if (!sid || !ssz || ssz.v < 0) break;
        const sb = p + sid.len + ssz.len;
        if (sid.v === SEEK) {
          let q = sb, target = 0, where = -1;
          while (q < sb + ssz.v) {
            const cid = vint(b, q, true); const cs = cid && vint(b, q + cid.len, false);
            if (!cid || !cs || cs.v < 0) break;
            const cb = q + cid.len + cs.len;
            let v = 0; for (let i = 0; i < cs.v && i < 8; i++) v = v * 256 + b[cb + i];
            if (cid.v === SEEK_ID) target = v; else if (cid.v === SEEK_POS) where = v;
            q = cb + cs.v;
          }
          if (target === TRACKS && where >= 0) at = start + where;
        }
        p = sb + ssz.v;
      }
    }
    if (id.v === CLUSTER) break;
    pos = body + sz.v;
  }
  return at >= b.length ? at : 0;
}

/** Lee un elemento Tracks que empieza en 0 (tramo pedido aparte). */
function parseMkvTracksAt0(b: Uint8Array): ProbedAudio[] | null {
  const id = vint(b, 0, true); if (!id || id.v !== TRACKS) return null;
  const sz = vint(b, id.len, false); if (!sz || sz.v < 0) return null;
  const body = id.len + sz.len;
  if (body + sz.v > b.length) return null;
  return parseTracks(b, body, body + sz.v);
}

const MKV_CODECS: Record<string, string> = {
  A_AC3: "AC3", A_EAC3: "E-AC3", A_DTS: "DTS", A_TRUEHD: "TrueHD", A_OPUS: "Opus",
  A_VORBIS: "Vorbis", A_FLAC: "FLAC", A_MPEG: "MP3", "A_MPEG/L3": "MP3", A_PCM: "PCM",
};
function mkvCodec(id: string): string | undefined {
  if (!id) return undefined;
  if (id.startsWith("A_AAC")) return "AAC";
  if (id.startsWith("A_PCM")) return "PCM";
  if (id.startsWith("A_DTS")) return "DTS";
  return MKV_CODECS[id] ?? id.replace(/^A_/, "");
}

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
      let type = 0, lang = "eng", ietf = "", name = "", codec = "", ch = 0;
      let p = body;
      while (p < body + sz.v) {
        const cid = vint(b, p, true); const cs = cid && vint(b, p + cid.len, false);
        if (!cid || !cs || cs.v < 0) break;
        const cb = p + cid.len + cs.len;
        if (cid.v === TRACK_TYPE) { type = 0; for (let i = 0; i < cs.v; i++) type = type * 256 + b[cb + i]; }
        else if (cid.v === LANGUAGE) lang = str(b, cb, cb + cs.v);
        else if (cid.v === LANGUAGE_IETF) ietf = str(b, cb, cb + cs.v);
        else if (cid.v === NAME) name = str(b, cb, cb + cs.v);
        else if (cid.v === CODEC_ID) codec = str(b, cb, cb + cs.v);
        else if (cid.v === AUDIO) {
          let q = cb;
          while (q < cb + cs.v) {
            const aid = vint(b, q, true); const as = aid && vint(b, q + aid.len, false);
            if (!aid || !as || as.v < 0) break;
            const ab = q + aid.len + as.len;
            if (aid.v === CHANNELS) { ch = 0; for (let i = 0; i < as.v; i++) ch = ch * 256 + b[ab + i]; }
            q = ab + as.v;
          }
        }
        p = cb + cs.v;
      }
      if (type === 2) out.push({ lang: ietf || lang, name: name || undefined, codec: mkvCodec(codec), ch: ch || undefined });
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

const MP4_CODECS: Record<string, string> = {
  mp4a: "AAC", "ac-3": "AC3", "ec-3": "E-AC3", Opus: "Opus", fLaC: "FLAC", dtsc: "DTS", dtsh: "DTS", dtsl: "DTS", ".mp3": "MP3",
};

function parseMp4(b: Uint8Array): ProbedAudio[] | null {
  if (b.length < 12 || typ(b, 4) !== "ftyp") return null;
  const moov = boxes(b, 0, b.length).find((x) => x.t === "moov");
  return moov ? parseMp4Moov(b, moov.s - 8) : null;
}

/** Dónde empieza el moov si NO está entre lo leído (0 = no aplica). */
export function mp4MoovAt(b: Uint8Array): number {
  if (b.length < 12 || typ(b, 4) !== "ftyp") return 0;
  let p = 0;
  while (p + 8 <= b.length) {
    let size = u32(b, p); const t = typ(b, p + 4);
    if (t === "moov") return 0; // está acá (quizás incompleto: falta leer más)
    if (size === 1) { if (p + 16 > b.length) return 0; size = u32(b, p + 8) * 4294967296 + u32(b, p + 12); }
    if (size < 8) return 0;
    p += size;
  }
  return p > b.length ? p : 0;
}

/** Lee las pistas de un moov completo que empieza en `at`. */
function parseMp4Moov(b: Uint8Array, at: number): ProbedAudio[] | null {
  if (at + 8 > b.length || typ(b, at + 4) !== "moov") return null;
  const size = u32(b, at);
  // Todavía incompleto: no se puede.
  if (size < 8 || size > b.length - at) return null;
  const out: ProbedAudio[] = [];
  for (const trak of boxes(b, at + 8, at + size).filter((x) => x.t === "trak")) {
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
    let codec: string | undefined, ch: number | undefined;
    const minf = kids.find((x) => x.t === "minf");
    const stbl = minf && boxes(b, minf.s, minf.e).find((x) => x.t === "stbl");
    const stsd = stbl && boxes(b, stbl.s, stbl.e).find((x) => x.t === "stsd");
    if (stsd && stsd.s + 8 + 26 <= stsd.e) {
      const e = stsd.s + 8; // versión+flags, cantidad
      const ft = typ(b, e + 4);
      codec = MP4_CODECS[ft] ?? ft.trim();
      const c = (b[e + 24] << 8) | b[e + 25];
      if (c > 0 && c <= 16) ch = c;
    }
    // Los nombres genéricos que ponen los programas no dicen nada.
    out.push({ lang, codec, ch, name: /^(sound ?handler|soundhandler|core media audio|isomedia|gpac|mainconcept|apple sound)/i.test(name) || !name ? undefined : name });
  }
  return out;
}

export function parseAudio(b: Uint8Array): ProbedAudio[] | null {
  return parseMkv(b) ?? parseMp4(b);
}
