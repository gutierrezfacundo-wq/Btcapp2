// Copia local de las películas y series (IndexedDB). Al abrir la app se
// muestran al instante desde acá y la descarga del proveedor queda como
// actualización de fondo: si la respuesta es idéntica (misma huella) no se
// toca nada; si cambió, se reemplaza.
//
// localStorage no sirve para esto (decenas de MB, y escribir es sincrónico):
// ver saveCatalogCache en el store. Acá cada lista va en tandas de 2000
// títulos, cada una en su propio pedido, así ni leer ni escribir traba el
// control remoto. Si IndexedDB no está disponible, todo sigue como antes.

const DB_NAME = "potri-vod";
const DB_VERSION = 1;
/** Sube cuando cambia la forma de los objetos guardados: invalida lo viejo. */
const FORMAT = 4;
/** Títulos por pedido: cada escritura serializa su tanda de una vez, así que
 *  tandas chicas = pausas chicas. */
const CHUNK = 500;
/** Listas guardadas como máximo (lista × sección): las más viejas se borran. */
const MAX_ENTRIES = 6;

interface Meta {
  key: string;
  format: number;
  hash: string;
  gen: string;
  chunks: number;
  count: number;
  savedAt: number;
  extra: unknown;
}

export interface VodCacheEntry<T, E> { items: T[]; extra: E; hash: string; savedAt: number }

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
        if (!db.objectStoreNames.contains("chunks")) db.createObjectStore("chunks");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function reqP<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Cede el hilo entre tanda y tanda (en la TV, para que entren las teclas). */
function yieldIdle(): Promise<void> {
  return new Promise((resolve) => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => resolve(), { timeout: 3000 });
    else setTimeout(resolve, 16);
  });
}

const chunkKey = (key: string, gen: string, i: number) => `${key}|${gen}|${i}`;

/** Lo guardado para `key`, o null si no hay (o está incompleto / es de otro formato). */
export async function readVodCache<T, E>(key: string): Promise<VodCacheEntry<T, E> | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const meta = await reqP(db.transaction("meta").objectStore("meta").get(key)) as Meta | undefined;
    if (!meta || meta.format !== FORMAT) return null;
    const items: T[] = [];
    for (let i = 0; i < meta.chunks; i++) {
      const part = await reqP(db.transaction("chunks").objectStore("chunks").get(chunkKey(key, meta.gen, i))) as T[] | undefined;
      if (!part) return null;
      for (const it of part) items.push(it);
    }
    if (items.length !== meta.count) return null;
    return { items, extra: meta.extra as E, hash: meta.hash, savedAt: meta.savedAt };
  } catch {
    return null;
  }
}

/** Escrituras en curso por clave: una más nueva cancela la anterior. */
const writing = new Map<string, number>();
let writeSeq = 0;

/** Guarda la lista en segundo plano. Nunca falla (sin espacio: queda sin copia). */
export async function writeVodCache<T, E>(key: string, items: T[], extra: E, hash: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const token = ++writeSeq;
  writing.set(key, token);
  const gen = `${Date.now().toString(36)}${token}`;
  const chunks = Math.ceil(items.length / CHUNK);
  try {
    for (let i = 0; i < chunks; i++) {
      await yieldIdle();
      if (writing.get(key) !== token) return; // la pisó una más nueva
      const tx = db.transaction("chunks", "readwrite");
      tx.objectStore("chunks").put(items.slice(i * CHUNK, (i + 1) * CHUNK), chunkKey(key, gen, i));
      await txDone(tx);
    }
    if (writing.get(key) !== token) return;
    // Recién ahora se apunta a la copia nueva; después se borra la vieja.
    // (Sin await entre pedidos de una misma transacción: en el Chromium de la
    // TV la transacción se cierra sola si se cede el hilo en el medio.)
    const old = await reqP(db.transaction("meta").objectStore("meta").get(key)) as Meta | undefined;
    const tx = db.transaction(["meta", "chunks"], "readwrite");
    const meta: Meta = { key, format: FORMAT, hash, gen, chunks, count: items.length, savedAt: Date.now(), extra };
    tx.objectStore("meta").put(meta);
    if (old && old.gen !== gen) tx.objectStore("chunks").delete(IDBKeyRange.bound(`${key}|${old.gen}|`, `${key}|${old.gen}|￿`));
    await txDone(tx);
    await prune(db);
  } catch {
    /* sin espacio o IndexedDB con problemas: seguimos sin copia */
  } finally {
    if (writing.get(key) === token) writing.delete(key);
  }
}

/** Marca la copia como vigente (el proveedor mandó lo mismo). */
export async function touchVodCache(key: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const meta = await reqP(db.transaction("meta").objectStore("meta").get(key)) as Meta | undefined;
    if (!meta) return;
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put({ ...meta, savedAt: Date.now() });
    await txDone(tx);
  } catch { /* ignore */ }
}

/** Deja solo las listas usadas más recientemente. */
async function prune(db: IDBDatabase) {
  const all = await reqP(db.transaction("meta").objectStore("meta").getAll()) as Meta[];
  if (all.length <= MAX_ENTRIES) return;
  const drop = all.sort((a, b) => b.savedAt - a.savedAt).slice(MAX_ENTRIES);
  const tx = db.transaction(["meta", "chunks"], "readwrite");
  for (const m of drop) {
    tx.objectStore("meta").delete(m.key);
    tx.objectStore("chunks").delete(IDBKeyRange.bound(`${m.key}|${m.gen}|`, `${m.key}|${m.gen}|￿`));
  }
  await txDone(tx);
}
