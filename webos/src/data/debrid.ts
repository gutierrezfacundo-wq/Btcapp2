// TorBox y Real-Debrid: reciben un torrent (magnet), lo bajan en SUS
// servidores y devuelven un enlace HTTPS directo al archivo. La TV no hace
// P2P: reproduce ese enlace como cualquier película.
//
// - TorBox: se vincula con la clave de API de la cuenta (torbox.app/settings).
// - Real-Debrid: con un código en pantalla (real-debrid.com/device), o con
//   el token de la cuenta (real-debrid.com/apitoken).

export type DebridKind = "torbox" | "realdebrid";

export interface DebridCreds {
  kind: DebridKind;
  /** TorBox: clave de API. Real-Debrid: token de acceso. */
  token: string;
  /** Real-Debrid vinculado con código: para renovar el token cuando vence. */
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}

export const DEBRID_NAME: Record<DebridKind, string> = { torbox: "TorBox", realdebrid: "Real-Debrid" };

/** Cliente público de Real-Debrid para apps de código abierto (flujo con código). */
const RD_CLIENT_ID = "X245A4XAIBGVM";

/** Direcciones de los servicios (se pueden cambiar para pruebas). */
function bases(): { torbox: string; realdebrid: string } {
  const def = { torbox: "https://api.torbox.app", realdebrid: "https://api.real-debrid.com" };
  try {
    const o = JSON.parse(localStorage.getItem("iptv.debridBase.v1") || "null");
    return o ? { ...def, ...o } : def;
  } catch { return def; }
}

export class DebridError extends Error {}

async function call<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; body: T }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 20000);
  try {
    const r = await fetch(url, { ...init, signal: init.signal ?? ctrl.signal, cache: "no-store" });
    const text = await r.text();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { status: r.status, body: body as T };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new DebridError("El servicio no respondió a tiempo.");
    throw new DebridError("No se pudo conectar con el servicio.");
  } finally {
    clearTimeout(t);
  }
}

function form(data: Record<string, string>): URLSearchParams {
  const f = new URLSearchParams();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return f;
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DebridError("Cancelado")); }, { once: true });
});

const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|ts|m2ts|webm|wmv|mpg|mpeg)$/i;

/** Archivo a reproducir: el que dice el complemento, si no el de esa posición, si no el video más grande. */
function pickFile<F>(files: F[], name: (f: F) => string, size: (f: F) => number, idOf: (f: F) => number,
  wantName: string | undefined, wantIdx: number | undefined, idOffset: number): F | undefined {
  if (!files.length) return undefined;
  if (wantName) {
    const w = wantName.toLowerCase();
    const hit = files.find((f) => name(f).toLowerCase().split("/").pop() === w) ?? files.find((f) => name(f).toLowerCase().endsWith(w));
    if (hit) return hit;
  }
  if (wantIdx !== undefined && wantIdx >= 0) {
    const hit = files.find((f) => idOf(f) === wantIdx + idOffset);
    if (hit && VIDEO_EXT.test(name(hit))) return hit;
  }
  const videos = files.filter((f) => VIDEO_EXT.test(name(f)));
  return (videos.length ? videos : files).reduce((a, b) => (size(b) > size(a) ? b : a));
}

// ===================== Cuenta =====================

export interface AccountInfo { name: string; premium: boolean; until?: string }

export async function accountInfo(c: DebridCreds, onCreds?: (c: DebridCreds) => void): Promise<AccountInfo> {
  if (c.kind === "torbox") {
    const r = await call<{ success?: boolean; data?: { email?: string; plan?: number; premium_expires_at?: string } }>(
      `${bases().torbox}/v1/api/user/me`, { headers: { Authorization: `Bearer ${c.token}` } });
    if (r.status === 401 || r.status === 403 || !r.body?.success) throw new DebridError("TorBox no aceptó la clave. Revisala en torbox.app/settings.");
    const d = r.body.data ?? {};
    return { name: d.email ?? "Cuenta TorBox", premium: (d.plan ?? 0) > 0, until: d.premium_expires_at };
  }
  const r = await rdCall<{ username?: string; type?: string; expiration?: string }>(c, "/user", {}, onCreds);
  return { name: r.username ?? "Cuenta Real-Debrid", premium: r.type === "premium", until: r.expiration };
}

// ===================== Real-Debrid =====================

async function rdRefresh(c: DebridCreds): Promise<DebridCreds> {
  if (!c.refreshToken || !c.clientId || !c.clientSecret) throw new DebridError("Real-Debrid venció el acceso: volvé a vincular la cuenta.");
  const r = await call<{ access_token?: string; refresh_token?: string }>(`${bases().realdebrid}/oauth/v2/token`, {
    method: "POST",
    body: form({ client_id: c.clientId, client_secret: c.clientSecret, code: c.refreshToken, grant_type: "http://oauth.net/grant_type/device/1.0" }),
  });
  if (!r.body?.access_token) throw new DebridError("Real-Debrid venció el acceso: volvé a vincular la cuenta.");
  return { ...c, token: r.body.access_token, refreshToken: r.body.refresh_token ?? c.refreshToken };
}

/** Llamada autenticada a Real-Debrid; si el token venció, lo renueva una vez. */
async function rdCall<T>(c: DebridCreds, path: string, init: RequestInit = {}, onCreds?: (c: DebridCreds) => void): Promise<T> {
  let creds = c;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await call<T & { error?: string; error_code?: number }>(`${bases().realdebrid}/rest/1.0${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${creds.token}` },
    });
    if (r.status === 401 && attempt === 0 && creds.refreshToken) {
      creds = await rdRefresh(creds);
      onCreds?.(creds);
      continue;
    }
    if (r.status === 401) throw new DebridError("Real-Debrid no aceptó el acceso: volvé a vincular la cuenta.");
    if (r.status === 403) throw new DebridError("Real-Debrid no permite esta acción (¿cuenta sin premium?).");
    if (r.status >= 400) throw new DebridError(`Real-Debrid: ${r.body?.error ?? `error ${r.status}`}`);
    return r.body;
  }
  throw new DebridError("Real-Debrid no respondió.");
}

export interface RdDeviceCode { deviceCode: string; userCode: string; verificationUrl: string; interval: number; expiresIn: number }

/** Paso 1 del vínculo con código: pide el código que se muestra en la TV. */
export async function rdDeviceStart(): Promise<RdDeviceCode> {
  const r = await call<{ device_code?: string; user_code?: string; verification_url?: string; interval?: number; expires_in?: number }>(
    `${bases().realdebrid}/oauth/v2/device/code?client_id=${RD_CLIENT_ID}&new_credentials=yes`);
  const b = r.body;
  if (!b?.device_code || !b.user_code) throw new DebridError("Real-Debrid no dio un código. Probá de nuevo.");
  return {
    deviceCode: b.device_code, userCode: b.user_code,
    verificationUrl: b.verification_url ?? "https://real-debrid.com/device",
    interval: Math.max(2, b.interval ?? 5), expiresIn: b.expires_in ?? 600,
  };
}

/** Paso 2: esperar a que el usuario cargue el código en real-debrid.com/device. */
export async function rdDeviceWait(code: RdDeviceCode, signal: AbortSignal): Promise<DebridCreds> {
  const base = bases().realdebrid;
  const until = Date.now() + code.expiresIn * 1000;
  while (Date.now() < until) {
    await sleep(code.interval * 1000, signal);
    const r = await call<{ client_id?: string; client_secret?: string }>(
      `${base}/oauth/v2/device/credentials?client_id=${RD_CLIENT_ID}&code=${encodeURIComponent(code.deviceCode)}`, { signal });
    if (!r.body?.client_id || !r.body.client_secret) continue; // todavía no lo cargó
    const t = await call<{ access_token?: string; refresh_token?: string }>(`${base}/oauth/v2/token`, {
      method: "POST",
      body: form({ client_id: r.body.client_id, client_secret: r.body.client_secret, code: code.deviceCode, grant_type: "http://oauth.net/grant_type/device/1.0" }),
    });
    if (!t.body?.access_token) throw new DebridError("Real-Debrid no terminó el vínculo. Probá de nuevo.");
    return { kind: "realdebrid", token: t.body.access_token, refreshToken: t.body.refresh_token, clientId: r.body.client_id, clientSecret: r.body.client_secret };
  }
  throw new DebridError("El código venció. Pedí uno nuevo.");
}

interface RdInfo { id: string; status: string; progress?: number; files?: { id: number; path: string; bytes: number; selected?: number }[]; links?: string[] }

async function rdResolve(c: DebridCreds, magnet: string, fileName: string | undefined, fileIdx: number | undefined,
  onProgress: (p: ResolveProgress) => void, signal: AbortSignal, onCreds?: (c: DebridCreds) => void): Promise<string> {
  const added = await rdCall<{ id?: string }>(c, "/torrents/addMagnet", { method: "POST", body: form({ magnet }) }, onCreds);
  if (!added.id) throw new DebridError("Real-Debrid no aceptó el torrent.");
  let selected = false;
  for (;;) {
    if (signal.aborted) throw new DebridError("Cancelado");
    const info = await rdCall<RdInfo>(c, `/torrents/info/${added.id}`, {}, onCreds);
    if (["magnet_error", "error", "virus", "dead"].includes(info.status)) throw new DebridError("Real-Debrid no pudo bajar este torrent.");
    if (info.status === "waiting_files_selection" && !selected) {
      const f = pickFile(info.files ?? [], (x) => x.path, (x) => x.bytes, (x) => x.id, fileName, fileIdx, 1);
      if (!f) throw new DebridError("El torrent no tiene archivos.");
      await rdCall(c, `/torrents/selectFiles/${added.id}`, { method: "POST", body: form({ files: String(f.id) }) }, onCreds);
      selected = true;
      continue;
    }
    if (info.status === "downloaded" && info.links?.length) {
      // Solo se eligió un archivo: su enlace es el primero.
      const u = await rdCall<{ download?: string }>(c, "/unrestrict/link", { method: "POST", body: form({ link: info.links[0] }) }, onCreds);
      if (!u.download) throw new DebridError("Real-Debrid no dio el enlace del archivo.");
      return u.download;
    }
    onProgress({ status: info.status === "downloading" ? "downloading" : "queued", progress: (info.progress ?? 0) / 100 });
    await sleep(2500, signal);
  }
}

// ===================== TorBox =====================

interface TbFile { id: number; name: string; short_name?: string; size: number }
interface TbTorrent { id: number; download_finished?: boolean; download_present?: boolean; progress?: number; download_state?: string; files?: TbFile[] }

async function tb<T>(c: DebridCreds, path: string, init: RequestInit = {}): Promise<T> {
  const r = await call<{ success?: boolean; detail?: string; error?: string; data?: T }>(`${bases().torbox}/v1/api${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${c.token}` },
  });
  if (r.status === 401 || r.status === 403) throw new DebridError("TorBox no aceptó la clave. Revisala en torbox.app/settings.");
  if (!r.body?.success) throw new DebridError(`TorBox: ${r.body?.detail ?? r.body?.error ?? `error ${r.status}`}`);
  return r.body.data as T;
}

async function tbResolve(c: DebridCreds, magnet: string, fileName: string | undefined, fileIdx: number | undefined,
  onProgress: (p: ResolveProgress) => void, signal: AbortSignal): Promise<string> {
  const fd = new FormData();
  fd.set("magnet", magnet);
  fd.set("allow_zip", "false");
  const created = await tb<{ torrent_id?: number; id?: number }>(c, "/torrents/createtorrent", { method: "POST", body: fd });
  const id = created?.torrent_id ?? created?.id;
  if (id === undefined) throw new DebridError("TorBox no aceptó el torrent.");
  for (;;) {
    if (signal.aborted) throw new DebridError("Cancelado");
    const t = await tb<TbTorrent>(c, `/torrents/mylist?id=${id}&bypass_cache=true`);
    if (t && (t.download_present || t.download_finished) && t.files?.length) {
      const f = pickFile(t.files, (x) => x.short_name || x.name, (x) => x.size, (x) => x.id, fileName, fileIdx, 0);
      if (!f) throw new DebridError("El torrent no tiene archivos.");
      const url = await tb<string>(c, `/torrents/requestdl?token=${encodeURIComponent(c.token)}&torrent_id=${id}&file_id=${f.id}&redirect=false`);
      if (typeof url !== "string" || !url) throw new DebridError("TorBox no dio el enlace del archivo.");
      return url;
    }
    if (t?.download_state && /error|failed|stalled \(no seeds\)/i.test(t.download_state)) {
      throw new DebridError("TorBox no pudo bajar este torrent (sin fuentes).");
    }
    onProgress({ status: "downloading", progress: t?.progress ?? 0 });
    await sleep(2500, signal);
  }
}

/** Cuáles de estos torrents ya están listos en TorBox (Real-Debrid ya no lo informa). */
export async function readyHashes(c: DebridCreds, hashes: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (c.kind !== "torbox" || !hashes.length) return out;
  try {
    for (let i = 0; i < hashes.length; i += 50) {
      const chunk = hashes.slice(i, i + 50).map((h) => h.toLowerCase());
      const d = await tb<Record<string, unknown> | null>(c, `/torrents/checkcached?hash=${chunk.join(",")}&format=object`);
      for (const h of Object.keys(d ?? {})) out.add(h.toLowerCase());
    }
  } catch { /* sin datos: no se marcan */ }
  return out;
}

// ===================== Común =====================

export interface ResolveProgress { status: "queued" | "downloading"; progress?: number }

/**
 * Pasa el torrent al servicio y espera el enlace directo al archivo. Si el
 * servicio ya lo tenía, es casi inmediato; si no, informa el progreso.
 */
export function resolveTorrent(c: DebridCreds, opts: {
  magnet: string; fileName?: string; fileIdx?: number;
  onProgress: (p: ResolveProgress) => void; signal: AbortSignal; onCreds?: (c: DebridCreds) => void;
}): Promise<string> {
  return c.kind === "torbox"
    ? tbResolve(c, opts.magnet, opts.fileName, opts.fileIdx, opts.onProgress, opts.signal)
    : rdResolve(c, opts.magnet, opts.fileName, opts.fileIdx, opts.onProgress, opts.signal, opts.onCreds);
}
