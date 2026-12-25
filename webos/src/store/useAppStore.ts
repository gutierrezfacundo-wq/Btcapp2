import { create } from "zustand";
export type SubtitleLevel = 0 | 1 | 2 | 3 | 4;
export const SUBTITLE_LEVELS: { level: SubtitleLevel; label: string }[] = [
  { level: 0, label: "Chico" },
  { level: 1, label: "Mediano" },
  { level: 2, label: "Estándar" },
  { level: 3, label: "Grande" },
  { level: 4, label: "Muy grande" },
];
/** Tamaño en píxeles (a 1080p) para los subtítulos que dibuja la app (no la TV). */
export const SUBTITLE_PX: Record<SubtitleLevel, number> = { 0: 28, 1: 34, 2: 40, 3: 48, 4: 56 };
import type { QueueItem } from "../data/seriesQueue";
import type { Catalog, EpgProgram, MediaKind, Movie, SavedSource, SeriesInfo, SourceConfig } from "../data/types";
import { xtreamXmltvUrl } from "../data/types";
import { loadM3uCatalog } from "../data/m3uCatalog";
import { loadAccountInfo, loadXtreamLive, loadXtreamMovies, loadXtreamSeries } from "../data/xtream";
import { loadXmltvStream, warmUpParser } from "../data/parseClient";
import { randomCode } from "../data/randomCode";
import { readVodCache, touchVodCache, writeVodCache } from "../data/vodCache";
import { fnvString } from "../data/fnv";
import type { InstalledAddon } from "../data/stremio";
import type { DebridCreds, DebridKind } from "../data/debrid";

const ADDONS_KEY = "iptv.addons.v1";   // complementos de Stremio instalados
const DEBRID_KEY = "iptv.debrid.v1";   // cuentas de TorBox / Real-Debrid
const KIDS_STREMIO_KEY = "iptv.kidsStremio.v1"; // títulos de Explorar aptos para Felix
const MAXQ_KEY = "iptv.exploreMaxQuality.v1";    // Explorar: calidad preferida de los enlaces
const VODSOURCE_KEY = "iptv.vodSource.v1";       // Películas y Series: "iptv" o "explore"

/** Título de Explorar (complementos) guardado: para Felix y para favoritos. */
export interface StremioTitle { type: string; id: string; name: string; poster?: string }

/** ¿Algún complemento trae catálogos de películas o series? */
function hasVodCatalogs(list: InstalledAddon[]): boolean {
  return list.some((a) => (a.manifest.catalogs ?? []).some((c) => c.type === "movie" || c.type === "series"));
}

/** Id de favorito de un título de Explorar (no choca con los de la lista IPTV). */
export const stremioFavId = (type: string, id: string) => `stremio:${type}:${id}`;

function loadJson<T>(key: string, fallback: T): T {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v ?? fallback; } catch { return fallback; }
}
function saveJson(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ }
}

const SOURCE_KEY = "iptv.source.v1";          // legacy (fuente unica) — se migra
const SOURCES_KEY = "iptv.sources.v1";        // nuevo: array de listas guardadas
const ACTIVE_KEY = "iptv.activeSource.v1";    // nuevo: id de la lista activa
const FAVORITES_KEY = "iptv.favorites.v1";
const CATALOG_CACHE_KEY = "iptv.catalog.v1";
const HISTORY_KEY = "iptv.history.v1";
const PROGRESS_KEY = "iptv.progress.v1";      // posición de reproducción por contenido (continuar viendo)
const COMPANION_KEY = "iptv.companionUrl.v1"; // URL del companion (web app + relay) para vincular con el celular
const NATIVESUBS_KEY = "iptv.nativeSubs.v1";  // usar pipeline nativo de webOS para exponer subtítulos embebidos
const SUBSCALE_KEY = "iptv.subtitleScale.v1"; // tamaño de subtítulos: nivel 0..4 (antes s/m/l)
const EPGOFF_KEY = "iptv.epgOffset.v1";      // corrección horaria de la guía (horas)
const UI_KEY = "iptv.ui.v1";                  // navegación del Home (canal/categoría/tab): sobrevive al reinicio
const CATPREFS_KEY = "iptv.catPrefs.v1";     // + ":<sourceKey>": ocultar/reordenar categorías por lista
const KIDSMODE_KEY = "iptv.kidsMode.v1";     // modo Felix activo (sobrevive al reinicio)
const PIN_KEY = "iptv.parentalPin.v1";       // PIN parental (protege la salida del modo Felix)
const KIDSPREFS_KEY = "iptv.kidsPrefs.v1";   // + ":<sourceKey>": contenido apto para niños
const KIDSTIMER_KEY = "iptv.kidsTimer.v1";   // fin del temporizador del modo Felix (ms epoch)
const REMOTECODE_KEY = "iptv.remoteCode.v1"; // código fijo del control remoto por celular
const EPGAUTO_KEY = "iptv.epgAuto.v1";       // corrección horaria automática de la guía (on/off)
const TITLEAUDIO_KEY = "iptv.titleAudio.v1"; // audio elegido por película / serie
const TITLEAUDIO_MAX = 500;
const PREFAUDIO_KEY = "iptv.prefAudio.v1";   // idioma preferido de audio ("" = sin preferencia)
const PREFSUBS_KEY = "iptv.prefSubs.v1";     // subtítulos preferidos ("" | "off" | código de idioma)
const GROUPVARIANTS_KEY = "iptv.groupVariants.v1"; // agrupar las versiones (idioma/calidad) de un mismo título

function genId(): string {
  return `src-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** Pista de audio elegida para un título: idioma (si la pista lo dice) y posición. */
export interface TitleAudio { lang: string; index: number; variant?: "lat" | "es" | null; t: number }

/** Código del control remoto: 8 símbolos al azar (unas 10^12 combinaciones). */
function genRemoteCode(): string {
  return randomCode(8);
}

/** Carga las listas guardadas, migrando la fuente unica vieja si hace falta. */
function loadSavedSources(): { sources: SavedSource[]; activeId: string | null } {
  try {
    const raw = localStorage.getItem(SOURCES_KEY);
    if (raw) {
      const sources = JSON.parse(raw) as SavedSource[];
      const activeId = localStorage.getItem(ACTIVE_KEY) || sources[0]?.id || null;
      return { sources, activeId };
    }
  } catch {
    /* ignore */
  }
  // Migracion: fuente unica legacy -> primer SavedSource activo
  try {
    const legacy = localStorage.getItem(SOURCE_KEY);
    if (legacy) {
      const config = JSON.parse(legacy) as SourceConfig;
      const migrated: SavedSource = {
        id: genId(),
        name: config.kind === "xtream" ? "Mi lista Xtream" : "Mi lista M3U",
        config,
      };
      localStorage.setItem(SOURCES_KEY, JSON.stringify([migrated]));
      localStorage.setItem(ACTIVE_KEY, migrated.id);
      return { sources: [migrated], activeId: migrated.id };
    }
  } catch {
    /* ignore */
  }
  return { sources: [], activeId: null };
}

function persistSources(sources: SavedSource[], activeId: string | null) {
  try {
    localStorage.setItem(SOURCES_KEY, JSON.stringify(sources));
    if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* ignore */
  }
}

interface CatalogCacheEntry {
  sourceKey: string;
  savedAt: number;
  catalog: Catalog;
}

function sourceKeyOf(s: SourceConfig): string {
  return s.kind === "m3u" ? `m3u:${s.playlistUrl}` : `xt:${s.server}:${s.username}`;
}

/** Corre `fn` cuando el navegador está libre (o a lo sumo en `timeout` ms). */
function runWhenIdle(fn: () => void, timeout = 2000) {
  const ric = (window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (ric) ric(fn, { timeout });
  else setTimeout(fn, 200);
}

/** Espera a que el navegador esté libre: para arrancar trabajo de fondo. */
function idle(minDelayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(() => runWhenIdle(resolve), minDelayMs));
}

type Section = "movies" | "series";

/** `background`: precarga silenciosa (no muestra progreso ni re-renderiza
 *  pantallas). `force`: volver a bajarla aunque ya esté cargada (al recargar
 *  la lista), mostrando lo anterior mientras tanto. */
export interface EnsureOpts {
  background?: boolean;
  force?: boolean;
}

interface SectionJob {
  /** Lista a la que pertenece: una descarga de otra lista no se reutiliza. */
  source: SourceConfig;
  /** ¿Alguien está mirando esta carga? Si no, no se publica el progreso:
   *  cada set() de progreso re-renderiza el Hub y Home sin que nadie lo vea. */
  visible: boolean;
  p: Promise<void>;
}

/** Descargas de películas/series en curso: entrar a la sección mientras la
 *  precarga baja no tiene que disparar una segunda descarga idéntica (doble
 *  parseo y una conexión más al proveedor). */
const inflight: Partial<Record<Section, SectionJob>> = {};

/** Sube con cada reload(): el trabajo de fondo de una carga anterior (otra
 *  lista) no pisa el catálogo de la actual. */
let loadGeneration = 0;

// ===== Copia local de películas y series (ver data/vodCache) =====

/** Clave de la copia: lista + sección. La contraseña entra como huella porque
 *  los links de cada título la llevan adentro: si cambia, la copia no sirve. */
function vodKey(s: SourceConfig, section: Section): string {
  return `${section}|${sourceKeyOf(s)}|${s.kind === "xtream" ? fnvString(s.password) : ""}`;
}

/** Huella de lo que hay en el catálogo de cada sección (vino de la copia o de la red). */
const vodKnown: Partial<Record<Section, { key: string; hash: string }>> = {};
/** La sección se mostró desde la copia: falta preguntarle al proveedor si cambió. */
const vodStale: Partial<Record<Section, boolean>> = {};
/** Lectura de la copia en curso: una descarga pedida mientras tanto la espera. */
let vodPrime: Promise<void> | null = null;

const sectionFields = (section: Section) => section === "movies"
  ? { list: "movies", cats: "movieCategories" } as const
  : { list: "series", cats: "seriesCategories" } as const;

/** Muestra películas y series desde la copia local, sin esperar al proveedor. */
async function primeVodFromCache(source: SourceConfig, stillCurrent: () => boolean): Promise<void> {
  const { getState: get, setState: set } = useAppStore;
  if (source.kind !== "xtream") return;
  for (const section of ["movies", "series"] as const) {
    if (get().loadedSections[section]) continue;
    const key = vodKey(source, section);
    const entry = await readVodCache<Movie & SeriesInfo, Catalog["movieCategories"]>(key);
    if (!stillCurrent() || !entry || get().loadedSections[section]) continue;
    const f = sectionFields(section);
    const job = inflight[section];
    const wasWaiting = !!job && job.source === source && job.visible;
    if (job && wasWaiting) job.visible = false; // lo que sigue es actualización de fondo
    set({
      catalog: { ...get().catalog, [f.list]: entry.items, [f.cats]: entry.extra },
      loadedSections: { ...get().loadedSections, [section]: true },
      ...(wasWaiting ? { loadingStep: null, loadingProgress: null } : {}),
    });
    vodKnown[section] = { key, hash: entry.hash };
    vodStale[section] = true;
    fillHistoryCategories(section, entry.items);
  }
}

function sameChannels(a: Catalog["liveChannels"], b: Catalog["liveChannels"]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x.id !== y.id || x.name !== y.name || x.streamUrl !== y.streamUrl || x.logoUrl !== y.logoUrl
      || x.groupTitle !== y.groupTitle || x.tvgId !== y.tvgId || x.archiveDays !== y.archiveDays) return false;
  }
  return true;
}

function sameCategories(a: Catalog["liveCategories"], b: Catalog["liveCategories"]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].name !== b[i].name) return false;
  return true;
}

function loadCatalogCache(s: SourceConfig): Catalog | null {
  try {
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw) as CatalogCacheEntry;
    return entry.sourceKey === sourceKeyOf(s) ? entry.catalog : null;
  } catch {
    return null;
  }
}

/**
 * Guarda en caché SOLO el vivo (canales + categorías), que es lo que se
 * muestra al instante al arrancar. Antes se guardaba el catálogo entero: con
 * las películas el JSON pesaba decenas de MB, armarlo trababa la TV más de un
 * segundo, no entraba en el almacenamiento, fallaba y se borraba la caché —
 * así que encima cada arranque terminaba siendo en frío.
 */
function saveCatalogCache(s: SourceConfig, catalog: Catalog) {
  const live: Catalog = { ...emptyCatalog, liveChannels: catalog.liveChannels, liveCategories: catalog.liveCategories };
  // Fuera del camino de la interacción: JSON.stringify + localStorage son sincrónicos.
  runWhenIdle(() => writeCatalogCache(s, live));
}

function writeCatalogCache(s: SourceConfig, catalog: Catalog) {
  try {
    const entry: CatalogCacheEntry = {
      sourceKey: sourceKeyOf(s),
      savedAt: Date.now(),
      catalog,
    };
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Catalogo demasiado grande para localStorage: seguimos sin cache.
    try {
      localStorage.removeItem(CATALOG_CACHE_KEY);
    } catch {
      /* ignore */
    }
  }
}

// ===== Preferencias de categorías (ocultar / reordenar), por lista =====
export interface SectionCatPrefs {
  /** Nombres de categorías en el orden elegido (las que falten van al final). */
  order: string[];
  /** Nombres de categorías ocultas. */
  hidden: string[];
}
export interface CatPrefs {
  live: SectionCatPrefs;
  movies: SectionCatPrefs;
  series: SectionCatPrefs;
}
export type CatSection = keyof CatPrefs;

const emptySectionPrefs = (): SectionCatPrefs => ({ order: [], hidden: [] });
const emptyCatPrefs = (): CatPrefs => ({ live: emptySectionPrefs(), movies: emptySectionPrefs(), series: emptySectionPrefs() });

function loadCatPrefs(s: SourceConfig | null): CatPrefs {
  if (!s) return emptyCatPrefs();
  try {
    const raw = localStorage.getItem(`${CATPREFS_KEY}:${sourceKeyOf(s)}`);
    if (raw) return { ...emptyCatPrefs(), ...(JSON.parse(raw) as Partial<CatPrefs>) };
  } catch {
    /* ignore */
  }
  return emptyCatPrefs();
}

/** Aplica orden + ocultas a una lista de categorías (por nombre). */
export function applyCatPrefs<T extends { name: string }>(cats: T[], prefs: SectionCatPrefs, includeHidden = false): T[] {
  const hidden = new Set(prefs.hidden);
  const list = includeHidden ? cats : cats.filter((c) => !hidden.has(c.name));
  if (!prefs.order.length) return list;
  const pos = new Map(prefs.order.map((n, i) => [n, i]));
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const pa = pos.get(a.c.name);
      const pb = pos.get(b.c.name);
      if (pa != null && pb != null) return pa - pb;
      if (pa != null) return -1;
      if (pb != null) return 1;
      return a.i - b.i; // no listadas: al final, en orden del proveedor
    })
    .map((x) => x.c);
}

// ===== Modo Felix (niños): contenido apto, por lista =====
export interface KidsPrefs {
  /** Nombres de categorías aptas, por sección. */
  live: string[];
  movies: string[];
  series: string[];
  /** Ids de contenido suelto marcado como apto (canal, película o serie). */
  items: string[];
}
const emptyKidsPrefs = (): KidsPrefs => ({ live: [], movies: [], series: [], items: [] });

function loadKidsPrefs(s: SourceConfig | null): KidsPrefs {
  if (!s) return emptyKidsPrefs();
  try {
    const raw = localStorage.getItem(`${KIDSPREFS_KEY}:${sourceKeyOf(s)}`);
    if (raw) return { ...emptyKidsPrefs(), ...(JSON.parse(raw) as Partial<KidsPrefs>) };
  } catch {
    /* ignore */
  }
  return emptyKidsPrefs();
}

export interface FavoriteItem {
  id: string;
  name: string;
  streamUrl: string;
  logoUrl?: string;
  kind: MediaKind;
  /** Subtítulo enriquecido para la fila de Favoritos (ej. "Nº 415 · 4K", "2024 · Acción"). */
  meta?: string;
}

function loadFavorites(): FavoriteItem[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    return raw ? (JSON.parse(raw) as FavoriteItem[]) : [];
  } catch {
    return [];
  }
}

/** Item "Seguir viendo": ultimo contenido abierto (canal / pelicula / serie). */
export interface HistoryItem {
  id: string;
  name: string;
  /** Ruta para volver a abrirlo (player o detalle de serie). */
  route: string;
  posterUrl?: string;
  sub?: string;
  kind: MediaKind;
  /** Id del contenido cuyo progreso se guarda (ej. episodio de la serie). */
  cid?: string;
  /** Categoría del proveedor: el Inicio oculta lo de categorías ocultas sin
   *  esperar a que cargue esa sección del catálogo. */
  category?: string;
  at: number;
}

const HISTORY_MAX = 12;

function loadHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryItem[]) : [];
  } catch {
    return [];
  }
}

interface AppState {
  /** Listas guardadas y cual esta activa. */
  sources: SavedSource[];
  activeSourceId: string | null;
  /** Config de la fuente activa (derivado; null si no hay activa). */
  source: SourceConfig | null;

  catalog: Catalog;
  loading: boolean;
  loadingStep: string | null;
  loadingProgress: { current: number; total: number } | null;
  error: string | null;
  favorites: FavoriteItem[];
  history: HistoryItem[];
  /** Posición de reproducción por contenido (segundos) para "continuar viendo". */
  progress: Record<string, { pos: number; dur: number }>;
  /** URL base del companion (web app + relay) para vincular con el celular vía QR. */
  companionUrl: string;
  /** Pipeline nativo de webOS (source+MIME) para exponer subtítulos embebidos. */
  nativeSubs: boolean;
  /** Tamaño de los subtítulos en el reproductor. */
  /** Tamaño de subtítulos: 0 (chico) … 4 (muy grande). El de fábrica de la TV (2) queda grande. */
  subtitleScale: SubtitleLevel;
  /** Corrección horaria de la guía EPG, en horas (-12..12): ajuste fino manual. */
  epgOffsetH: number;
  /** Corrección automática de la guía (comparando el reloj del proveedor). */
  epgAutoOn: boolean;
  /** Desfasaje detectado del proveedor (ms); 0 hasta que se consulta. */
  epgAutoMs: number;
  /** Formatos de vivo que permite el proveedor (null = desconocido). */
  allowedFormats: string[] | null;
  /** Idioma preferido de audio ("" = el que venga). */
  prefAudioLang: string;
  /**
   * Audio que el usuario eligió en cada título (clave: película o serie
   * entera). Gana sobre el idioma preferido general.
   */
  titleAudio: Record<string, TitleAudio>;
  /** Subtítulos preferidos: "" sin preferencia, "off" apagados, o idioma. */
  prefSubLang: string;
  /** Una tarjeta por título juntando sus versiones de idioma/calidad. */
  groupVariants: boolean;
  /** Ocultar/reordenar categorías de la lista activa. */
  catPrefs: CatPrefs;
  /** Modo Felix (niños) activo: toda la app queda restringida a lo apto. */
  kidsMode: boolean;
  /** PIN parental (4 dígitos, "" = sin PIN). */
  parentalPin: string;
  /** Contenido apto para niños de la lista activa. */
  kidsPrefs: KidsPrefs;
  /** Temporizador del modo Felix: momento de apagado (ms epoch), null = sin límite. */
  kidsTimerEndsAt: number | null;
  /** Código fijo del control remoto por celular (se genera una sola vez). */
  remoteCode: string;
  /** Cola de reproducción (episodios de la serie en curso) para "siguiente episodio". */
  playQueue: QueueItem[];
  epgByChannel: Map<string, EpgProgram[]>;

  /** Indica si una seccion VOD ya se cargo a demanda. */
  loadedSections: { movies: boolean; series: boolean };

  /** Estado de navegacion del Home: sobrevive al ir/volver de otras pantallas. */
  ui: {
    tab: "live" | "movies" | "series" | "favorites";
    category: string | null;
    selectedChannelId: string | null;
  };
  setUi: (patch: Partial<AppState["ui"]>) => void;

  // Multi-lista
  addSource: (name: string, config: SourceConfig) => string;
  updateSource: (id: string, patch: { name?: string; config?: SourceConfig }) => void;
  removeSource: (id: string) => void;
  setActiveSource: (id: string) => Promise<void>;

  clearSource: () => void;
  reload: () => Promise<void>;
  /** `background`: precarga silenciosa (no muestra progreso ni re-renderiza
   *  pantallas); si después alguien la pide de verdad, el progreso aparece. */
  ensureMovies: (opts?: EnsureOpts) => Promise<void>;
  ensureSeries: (opts?: EnsureOpts) => Promise<void>;
  toggleFavorite: (item: FavoriteItem) => void;
  isFavorite: (id: string) => boolean;
  pushHistory: (item: Omit<HistoryItem, "at">) => void;
  saveProgress: (id: string, pos: number, dur: number) => void;
  clearProgress: (id: string) => void;
  setCompanionUrl: (url: string) => void;
  /** Código nuevo para el control remoto: el celular que tenía el viejo deja de funcionar. */
  regenerateRemoteCode: () => void;
  /** Complementos de Stremio, en el orden en que se consultan. */
  addons: InstalledAddon[];
  addAddon: (a: InstalledAddon) => void;
  removeAddon: (base: string) => void;
  /** Cuentas de TorBox / Real-Debrid vinculadas; la principal se usa para reproducir. */
  debrid: Partial<Record<DebridKind, DebridCreds>>;
  debridMain: DebridKind | null;
  setDebrid: (c: DebridCreds) => void;
  removeDebrid: (k: DebridKind) => void;
  setDebridMain: (k: DebridKind) => void;
  /** Títulos de Explorar que Felix puede ver (en modo Felix, Explorar muestra solo estos). */
  kidsStremio: StremioTitle[];
  /** De dónde salen Películas y Series del menú y del Inicio: la lista IPTV o Explorar (complementos). */
  vodSource: "iptv" | "explore";
  /** Explorar: hasta qué calidad preferir los enlaces (4K se traba por WiFi). */
  exploreMaxQuality: "1080p" | "4k";
  setExploreMaxQuality: (q: "1080p" | "4k") => void;
  setVodSource: (v: "iptv" | "explore") => void;
  toggleKidsStremio: (t: StremioTitle) => void;
  setNativeSubs: (on: boolean) => void;
  setSubtitleScale: (s: SubtitleLevel) => void;
  setEpgOffsetH: (h: number) => void;
  setEpgAutoOn: (on: boolean) => void;
  setPrefAudioLang: (lang: string) => void;
  setTitleAudio: (key: string, pick: { lang: string; index: number; variant?: "lat" | "es" | null }) => void;
  setPrefSubLang: (lang: string) => void;
  setGroupVariants: (on: boolean) => void;
  setCatPrefs: (section: CatSection, prefs: SectionCatPrefs) => void;
  setKidsMode: (on: boolean) => void;
  setParentalPin: (pin: string) => void;
  toggleKidsCategory: (section: CatSection, name: string) => void;
  toggleKidsItem: (id: string) => void;
  /** Arranca el temporizador del modo Felix (minutos) o lo apaga (null). */
  setKidsTimer: (minutes: number | null) => void;
  setPlayQueue: (q: QueueItem[]) => void;
}

const emptyCatalog: Catalog = {
  liveChannels: [],
  liveCategories: [],
  movies: [],
  movieCategories: [],
  series: [],
  seriesCategories: [],
};

const initial = loadSavedSources();

export const useAppStore = create<AppState>((set, get) => ({
  sources: initial.sources,
  activeSourceId: initial.activeId,
  source: initial.sources.find((s) => s.id === initial.activeId)?.config ?? null,
  catalog: emptyCatalog,
  loading: false,
  loadingStep: null,
  loadingProgress: null,
  error: null,
  favorites: loadFavorites(),
  history: loadHistory(),
  progress: (() => { try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}"); } catch { return {}; } })(),
  companionUrl: (() => { try { return localStorage.getItem(COMPANION_KEY) ?? ""; } catch { return ""; } })(),
  nativeSubs: (() => { try { return localStorage.getItem(NATIVESUBS_KEY) !== "0"; } catch { return true; } })(),
  subtitleScale: (() => {
    try {
      const v = localStorage.getItem(SUBSCALE_KEY);
      // Valores viejos: s/m/l (que la TV no entendía).
      if (v === "s") return 0; if (v === "m") return 1; if (v === "l") return 3;
      const n = Number(v);
      return (v !== null && n >= 0 && n <= 4 ? n : 0) as SubtitleLevel;
    } catch { return 0; }
  })(),
  playQueue: [],
  epgOffsetH: (() => { try { const v = Number(localStorage.getItem(EPGOFF_KEY)); return Number.isFinite(v) ? Math.max(-12, Math.min(12, v)) : 0; } catch { return 0; } })(),
  epgAutoOn: (() => { try { return localStorage.getItem(EPGAUTO_KEY) !== "0"; } catch { return true; } })(),
  epgAutoMs: 0,
  allowedFormats: null,
  titleAudio: (() => {
    try {
      const v = JSON.parse(localStorage.getItem(TITLEAUDIO_KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch { return {}; }
  })(),
  prefAudioLang: (() => { try { return localStorage.getItem(PREFAUDIO_KEY) ?? ""; } catch { return ""; } })(),
  prefSubLang: (() => { try { return localStorage.getItem(PREFSUBS_KEY) ?? ""; } catch { return ""; } })(),
  groupVariants: (() => { try { return localStorage.getItem(GROUPVARIANTS_KEY) !== "0"; } catch { return true; } })(),
  catPrefs: loadCatPrefs(initial.sources.find((s) => s.id === initial.activeId)?.config ?? null),
  kidsMode: (() => { try { return localStorage.getItem(KIDSMODE_KEY) === "1"; } catch { return false; } })(),
  parentalPin: (() => { try { return localStorage.getItem(PIN_KEY) ?? ""; } catch { return ""; } })(),
  kidsPrefs: loadKidsPrefs(initial.sources.find((s) => s.id === initial.activeId)?.config ?? null),
  // Un temporizador vencido de una sesión anterior no se arrastra: se limpia.
  kidsTimerEndsAt: (() => {
    try {
      const v = Number(localStorage.getItem(KIDSTIMER_KEY));
      if (Number.isFinite(v) && v > Date.now()) return v;
      localStorage.removeItem(KIDSTIMER_KEY);
    } catch { /* ignore */ }
    return null;
  })(),
  addons: loadJson<InstalledAddon[]>(ADDONS_KEY, []),
  debrid: loadJson<Partial<Record<DebridKind, DebridCreds>>>(DEBRID_KEY, {}),
  debridMain: loadJson<DebridKind | null>(`${DEBRID_KEY}.main`, null),
  kidsStremio: loadJson<StremioTitle[]>(KIDS_STREMIO_KEY, []),
  exploreMaxQuality: loadJson<"1080p" | "4k">(MAXQ_KEY, "1080p"),
  vodSource: (() => {
    // Si el usuario no eligió: Explorar apenas hay un complemento con catálogos
    // de películas o series (si no, Películas y Series quedarían en la lista IPTV
    // aunque haya configurado los complementos).
    const saved = loadJson<string | null>(VODSOURCE_KEY, null);
    if (saved === "explore" || saved === "iptv") return saved;
    return hasVodCatalogs(loadJson<InstalledAddon[]>(ADDONS_KEY, [])) ? "explore" : "iptv";
  })(),
  remoteCode: (() => {
    try {
      let c = localStorage.getItem(REMOTECODE_KEY);
      if (!c) { c = genRemoteCode(); localStorage.setItem(REMOTECODE_KEY, c); }
      return c;
    } catch { return genRemoteCode(); }
  })(),
  epgByChannel: new Map(),
  loadedSections: { movies: false, series: false },
  ui: (() => {
    const base = { tab: "live" as const, category: null, selectedChannelId: null };
    try { return { ...base, ...JSON.parse(localStorage.getItem(UI_KEY) ?? "{}") }; } catch { return base; }
  })(),
  setUi: (patch) => {
    const ui = { ...get().ui, ...patch };
    try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* ignore */ }
    set({ ui });
  },

  addSource: (name, config) => {
    const entry: SavedSource = { id: genId(), name: name.trim() || "Lista", config };
    const sources = [...get().sources, entry];
    persistSources(sources, get().activeSourceId);
    set({ sources });
    return entry.id;
  },

  updateSource: (id, patch) => {
    const sources = get().sources.map((s) =>
      s.id === id ? { ...s, ...(patch.name != null ? { name: patch.name } : {}), ...(patch.config ? { config: patch.config } : {}) } : s,
    );
    persistSources(sources, get().activeSourceId);
    const isActive = id === get().activeSourceId;
    set({
      sources,
      ...(isActive ? { source: sources.find((s) => s.id === id)?.config ?? null } : {}),
      // Cambiaron servidor o credenciales de la lista activa: lo cargado
      // (con las URLs viejas) se descarta y se vuelve a bajar.
      ...(isActive && patch.config
        ? { catalog: emptyCatalog, epgByChannel: new Map(), loadedSections: { movies: false, series: false } }
        : {}),
    });
  },

  removeSource: (id) => {
    const remaining = get().sources.filter((s) => s.id !== id);
    let activeId = get().activeSourceId;
    if (activeId === id) activeId = remaining[0]?.id ?? null;
    persistSources(remaining, activeId);
    const nextConfig = remaining.find((s) => s.id === activeId)?.config ?? null;
    const activeChanged = activeId !== get().activeSourceId;
    set({
      sources: remaining,
      activeSourceId: activeId,
      source: nextConfig,
      catPrefs: loadCatPrefs(nextConfig),
      kidsPrefs: loadKidsPrefs(nextConfig),
      // Cambió la lista activa: nada de la anterior queda a la vista.
      ...(activeChanged
        ? { catalog: emptyCatalog, epgByChannel: new Map(), loadedSections: { movies: false, series: false } }
        : {}),
    });
    if (activeId) void get().reload();
    else set({ catalog: emptyCatalog, epgByChannel: new Map() });
  },

  setActiveSource: async (id) => {
    const src = get().sources.find((s) => s.id === id);
    if (!src) return;
    persistSources(get().sources, id);
    set({
      activeSourceId: id,
      source: src.config,
      catalog: emptyCatalog,
      epgByChannel: new Map(),
      loadedSections: { movies: false, series: false },
      ui: { tab: "live", category: null, selectedChannelId: null },
      catPrefs: loadCatPrefs(src.config),
      kidsPrefs: loadKidsPrefs(src.config),
    });
    try { localStorage.setItem(UI_KEY, JSON.stringify({ tab: "live", category: null, selectedChannelId: null })); } catch { /* ignore */ }
    await get().reload();
  },

  clearSource: () => {
    set({
      catalog: emptyCatalog,
      epgByChannel: new Map(),
      loadedSections: { movies: false, series: false },
    });
  },

  ensureMovies: (opts) => ensureSection("movies", opts),
  ensureSeries: (opts) => ensureSection("series", opts),

  reload: async () => {
    const source = get().source;
    if (!source) return;
    const gen = ++loadGeneration;
    // Si mientras esperamos la red cambian de lista (o vuelven a recargar),
    // lo que llegue de esta carga ya no se aplica.
    const stale = () => gen !== loadGeneration || get().source !== source;
    // Lo que ya había de esta misma lista (películas/series) se conserva
    // mientras se refresca: setActiveSource/removeSource lo vacían al cambiar
    // de lista, así que acá solo puede ser de la actual.
    const prev = get().catalog;
    const keepVod = {
      movies: prev.movies, movieCategories: prev.movieCategories,
      series: prev.series, seriesCategories: prev.seriesCategories,
    };
    const vodWasLoaded = { ...get().loadedSections };

    // 1) Mostrar cache al instante si existe
    const cached = loadCatalogCache(source);
    if (cached && cached.liveChannels.length > 0) {
      set({ catalog: { ...cached, ...keepVod }, loading: false, error: null });
    } else {
      set({ loading: true, error: null });
    }

    // 1b) Películas y series guardadas: se leen ya, en paralelo con la red
    // del vivo (la descarga de cada sección después solo las actualiza).
    if (source.kind === "xtream") {
      const p = primeVodFromCache(source, () => !stale())
        .catch(() => undefined)
        .finally(() => { if (vodPrime === p) vodPrime = null; });
      vodPrime = p;
    }

    // 2) Refrescar de red.
    // En Xtream se carga primero solo el vivo (rápido); películas, series y la
    // guía van después, en segundo plano (loadInBackground).
    try {
      const onProgress = (step: string, current: number, total: number) => {
        if (!stale()) set({ loadingStep: step, loadingProgress: { current, total } });
      };
      set({ loadingStep: "Conectando…", loadingProgress: { current: 0, total: 2 } });
      if (source.kind === "m3u") {
        const catalog = await loadM3uCatalog(source);
        if (stale()) return;
        set({
          catalog,
          loading: false,
          loadingStep: null,
          loadingProgress: null,
          error: null,
          loadedSections: { movies: true, series: true },
        });
        saveCatalogCache(source, catalog);
      } else {
        const live = await loadXtreamLive(source, onProgress);
        if (stale()) return;
        // Si el vivo que llegó es igual al de la caché (lo normal de un día
        // para otro), se conservan los mismos arrays: así las pantallas que ya
        // lo muestran no se re-dibujan enteras mientras el usuario navega.
        const cur = get().catalog;
        const sameLive = sameChannels(cur.liveChannels, live.liveChannels)
          && sameCategories(cur.liveCategories, live.liveCategories);
        const next: Catalog = sameLive ? cur : { ...cur, ...live };
        set({
          catalog: next,
          loading: false,
          loadingStep: null,
          loadingProgress: null,
          error: null,
        });
        if (!sameLive) saveCatalogCache(source, next);
        // Capacidades del proveedor (chico y lo usa la vista previa del vivo
        // para elegir m3u8 o ts): ya mismo.
        void loadAccountInfo(source)
          .then((a) => {
            if (!stale()) set({ epgAutoMs: a.epgAutoOffsetMs ?? 0, allowedFormats: a.allowedFormats ?? null });
          })
          .catch(() => undefined);
      }
      void loadInBackground(gen, source, vodWasLoaded);
    } catch (e) {
      if (stale()) return;
      const msg = e instanceof Error ? e.message : "Error desconocido";
      // Si hay cache visible, no pisamos la lista con el error.
      if (!cached || cached.liveChannels.length === 0) {
        set({ loading: false, loadingStep: null, loadingProgress: null, error: msg });
      } else {
        set({ loading: false, loadingStep: null, loadingProgress: null });
      }
    }
  },

  toggleFavorite: (item) => {
    const list = get().favorites;
    const exists = list.some((f) => f.id === item.id);
    const next = exists ? list.filter((f) => f.id !== item.id) : [...list, item];
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    set({ favorites: next });
  },

  isFavorite: (id) => get().favorites.some((f) => f.id === id),

  pushHistory: (item) => {
    const entry: HistoryItem = { ...item, at: Date.now() };
    const next = [entry, ...get().history.filter((h) => h.id !== item.id)].slice(0, HISTORY_MAX);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    set({ history: next });
  },

  saveProgress: (id, pos, dur) => {
    // El pipeline nativo de webOS puede reportar duration Infinity/0 (MKV/TS):
    // guardamos igual con dur=0 (desconocida) para no perder el progreso.
    if (!id || !isFinite(pos)) return;
    const d = isFinite(dur) && dur > 0 ? dur : 0;
    const next = { ...get().progress };
    // Recién empezado, o (con duración conocida) cerca del final: no guardar.
    if (pos < 15 || (d > 0 && pos > d - 30)) delete next[id];
    else next[id] = { pos, dur: d };
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    set({ progress: next });
  },
  clearProgress: (id) => {
    const next = { ...get().progress };
    delete next[id];
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    set({ progress: next });
  },

  addAddon: (a) => {
    // Si ya estaba (misma dirección o mismo id), se reemplaza en su lugar.
    const cur = get().addons;
    const i = cur.findIndex((x) => x.base === a.base || x.manifest.id === a.manifest.id);
    const next = i >= 0 ? cur.map((x, j) => (j === i ? a : x)) : [...cur, a];
    saveJson(ADDONS_KEY, next);
    set({ addons: next });
    // Primer complemento con catálogos y el usuario no eligió: pasar a Explorar.
    if (loadJson<string | null>(VODSOURCE_KEY, null) === null && hasVodCatalogs(next)) set({ vodSource: "explore" });
  },
  removeAddon: (base) => {
    const next = get().addons.filter((x) => x.base !== base);
    saveJson(ADDONS_KEY, next);
    set({ addons: next });
  },
  setDebrid: (c) => {
    const next = { ...get().debrid, [c.kind]: c };
    saveJson(DEBRID_KEY, next);
    const main = get().debridMain && next[get().debridMain!] ? get().debridMain : c.kind;
    saveJson(`${DEBRID_KEY}.main`, main);
    set({ debrid: next, debridMain: main });
  },
  removeDebrid: (k) => {
    const next = { ...get().debrid };
    delete next[k];
    const left = (Object.keys(next) as DebridKind[])[0] ?? null;
    const main = get().debridMain === k ? left : get().debridMain;
    saveJson(DEBRID_KEY, next);
    saveJson(`${DEBRID_KEY}.main`, main);
    set({ debrid: next, debridMain: main });
  },
  setVodSource: (v) => {
    saveJson(VODSOURCE_KEY, v);
    set({ vodSource: v });
  },
  toggleKidsStremio: (t) => {
    const cur = get().kidsStremio;
    const has = cur.some((x) => x.type === t.type && x.id === t.id);
    const next = has ? cur.filter((x) => !(x.type === t.type && x.id === t.id)) : [...cur, t];
    saveJson(KIDS_STREMIO_KEY, next);
    set({ kidsStremio: next });
  },
  setDebridMain: (k) => {
    if (!get().debrid[k]) return;
    saveJson(`${DEBRID_KEY}.main`, k);
    set({ debridMain: k });
  },

  regenerateRemoteCode: () => {
    const c = genRemoteCode();
    try { localStorage.setItem(REMOTECODE_KEY, c); } catch { /* ignore */ }
    set({ remoteCode: c });
  },

  setCompanionUrl: (url) => {
    const u = url.trim().replace(/\/+$/, "");
    try { localStorage.setItem(COMPANION_KEY, u); } catch { /* ignore */ }
    set({ companionUrl: u });
  },

  setNativeSubs: (on) => {
    try { localStorage.setItem(NATIVESUBS_KEY, on ? "1" : "0"); } catch { /* ignore */ }
    set({ nativeSubs: on });
  },

  setSubtitleScale: (s) => {
    try { localStorage.setItem(SUBSCALE_KEY, String(s)); } catch { /* ignore */ }
    set({ subtitleScale: s });
  },

  setPlayQueue: (q) => set({ playQueue: q }),

  setExploreMaxQuality: (q) => {
    try { localStorage.setItem(MAXQ_KEY, JSON.stringify(q)); } catch { /* ignore */ }
    set({ exploreMaxQuality: q });
  },

  setEpgOffsetH: (h) => {
    const v = Math.max(-12, Math.min(12, Math.round(h)));
    try { localStorage.setItem(EPGOFF_KEY, String(v)); } catch { /* ignore */ }
    set({ epgOffsetH: v });
  },

  setEpgAutoOn: (on) => {
    try { localStorage.setItem(EPGAUTO_KEY, on ? "1" : "0"); } catch { /* ignore */ }
    set({ epgAutoOn: on });
  },

  setTitleAudio: (key, pick) => {
    if (!key) return;
    const next: Record<string, TitleAudio> = { ...get().titleAudio, [key]: { ...pick, t: Date.now() } };
    // Tope: se olvidan los más viejos.
    const keys = Object.keys(next);
    if (keys.length > TITLEAUDIO_MAX) {
      keys.sort((a, b) => next[a].t - next[b].t).slice(0, keys.length - TITLEAUDIO_MAX).forEach((k) => { delete next[k]; });
    }
    try { localStorage.setItem(TITLEAUDIO_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    set({ titleAudio: next });
  },

  setPrefAudioLang: (lang) => {
    try { localStorage.setItem(PREFAUDIO_KEY, lang); } catch { /* ignore */ }
    set({ prefAudioLang: lang });
  },

  setPrefSubLang: (lang) => {
    try { localStorage.setItem(PREFSUBS_KEY, lang); } catch { /* ignore */ }
    set({ prefSubLang: lang });
  },

  setGroupVariants: (on) => {
    try { localStorage.setItem(GROUPVARIANTS_KEY, on ? "1" : "0"); } catch { /* ignore */ }
    set({ groupVariants: on });
  },

  setCatPrefs: (section, prefs) => {
    const next = { ...get().catPrefs, [section]: prefs };
    const src = get().source;
    if (src) {
      try { localStorage.setItem(`${CATPREFS_KEY}:${sourceKeyOf(src)}`, JSON.stringify(next)); } catch { /* ignore */ }
    }
    set({ catPrefs: next });
  },

  setKidsMode: (on) => {
    try { localStorage.setItem(KIDSMODE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
    // Al salir del modo se apaga también el temporizador.
    if (!on) {
      try { localStorage.removeItem(KIDSTIMER_KEY); } catch { /* ignore */ }
      set({ kidsMode: on, kidsTimerEndsAt: null });
      return;
    }
    set({ kidsMode: on });
  },

  setKidsTimer: (minutes) => {
    const endsAt = minutes ? Date.now() + minutes * 60000 : null;
    try {
      if (endsAt) localStorage.setItem(KIDSTIMER_KEY, String(endsAt));
      else localStorage.removeItem(KIDSTIMER_KEY);
    } catch { /* ignore */ }
    set({ kidsTimerEndsAt: endsAt });
  },

  setParentalPin: (pin) => {
    try { localStorage.setItem(PIN_KEY, pin); } catch { /* ignore */ }
    set({ parentalPin: pin });
  },

  toggleKidsCategory: (section, name) => {
    const prefs = get().kidsPrefs;
    const list = prefs[section].includes(name)
      ? prefs[section].filter((n) => n !== name)
      : [...prefs[section], name];
    const next = { ...prefs, [section]: list };
    const src = get().source;
    if (src) {
      try { localStorage.setItem(`${KIDSPREFS_KEY}:${sourceKeyOf(src)}`, JSON.stringify(next)); } catch { /* ignore */ }
    }
    set({ kidsPrefs: next });
  },

  toggleKidsItem: (id) => {
    const prefs = get().kidsPrefs;
    const items = prefs.items.includes(id) ? prefs.items.filter((i) => i !== id) : [...prefs.items, id];
    const next = { ...prefs, items };
    const src = get().source;
    if (src) {
      try { localStorage.setItem(`${KIDSPREFS_KEY}:${sourceKeyOf(src)}`, JSON.stringify(next)); } catch { /* ignore */ }
    }
    set({ kidsPrefs: next });
  },
}));

/** Carga (una sola vez por lista) las películas o las series de Xtream. */
function ensureSection(section: Section, opts?: EnsureOpts): Promise<void> {
  const { getState: get, setState: set } = useAppStore;
  const s = get();
  const source = s.source;
  if (!source || source.kind !== "xtream") return Promise.resolve();
  const loaded = s.loadedSections[section];
  // Mostrada desde la copia local: igual hay que preguntarle al proveedor.
  if (loaded && !opts?.force && !vodStale[section]) return Promise.resolve();
  const label = section === "movies" ? "Películas" : "Series";
  // Lo pidió alguien que está mirando y todavía no hay nada que mostrar.
  const showNow = !opts?.background && !loaded;

  const running = inflight[section];
  if (running && running.source === source) {
    if (showNow && !running.visible) {
      running.visible = true;
      set({ loadingStep: label, loadingProgress: { current: 0, total: 2 }, error: null });
    }
    return running.p;
  }
  // (Si había una descarga de otra lista, se la ignora: su resultado se
  // descarta al llegar porque la lista ya no es la misma.)

  const job: SectionJob = { source, visible: showNow, p: Promise.resolve() };
  if (showNow) set({ loadingStep: label, loadingProgress: { current: 0, total: 2 }, error: null });
  job.p = (async () => {
    try {
      const onProgress = (step: string, current: number, total: number) => {
        if (job.visible && get().source === source) set({ loadingStep: step, loadingProgress: { current, total } });
      };
      // Si se está leyendo la copia local, primero eso (es mucho más rápido).
      if (vodPrime) await vodPrime;
      if (get().source !== source) return;
      if (job.visible && get().loadedSections[section]) {
        job.visible = false;
        set({ loadingStep: null, loadingProgress: null });
      }
      const key = vodKey(source, section);
      // Huella de lo que ya se muestra: si el proveedor manda lo mismo, no se
      // parsea ni se re-dibuja nada.
      const known = get().loadedSections[section] && vodKnown[section]?.key === key ? vodKnown[section]!.hash : undefined;
      const part = section === "movies"
        ? await loadXtreamMovies(source, onProgress, known)
        : await loadXtreamSeries(source, onProgress, known);
      if (get().source !== source) return; // cambiaron de lista mientras bajaba
      vodStale[section] = false;
      if (part.unchanged) {
        if (job.visible) set({ loadingStep: null, loadingProgress: null });
        void touchVodCache(key);
        return;
      }
      const f = sectionFields(section);
      const list: Array<Movie | SeriesInfo> = "movies" in part ? part.movies : part.series;
      const cats = "movies" in part ? part.movieCategories : part.seriesCategories;
      set({
        catalog: { ...get().catalog, [f.list]: list, [f.cats]: cats },
        loadedSections: { ...get().loadedSections, [section]: true },
        ...(job.visible ? { loadingStep: null, loadingProgress: null } : {}),
      });
      vodKnown[section] = { key, hash: part.hash };
      fillHistoryCategories(section, list);
      // Copia local para el próximo arranque, sin apuro.
      runWhenIdle(() => { void writeVodCache(key, list, cats, part.hash); }, 10000);
    } catch (e) {
      // Si falló la precarga silenciosa no se avisa: al entrar a la sección
      // se reintenta y ahí sí se muestra el error.
      if (get().source !== source || !job.visible) return;
      set({
        loadingStep: null,
        loadingProgress: null,
        error: e instanceof Error ? e.message : `Error cargando ${label.toLowerCase()}`,
      });
    } finally {
      if (inflight[section] === job) inflight[section] = undefined;
    }
  })();
  inflight[section] = job;
  return job.p;
}

/**
 * El historial guardado antes de que se registrara la categoría no la tiene:
 * apenas carga la sección se completa (una sola vez), así el Inicio puede
 * ocultar lo de categorías ocultas desde el primer momento en los próximos
 * arranques, sin esperar a que bajen las películas.
 */
function fillHistoryCategories(section: Section, list: Array<{ id: string; category?: string }>) {
  const { getState: get, setState: set } = useAppStore;
  const hist = get().history;
  const kind = section === "movies" ? "movie" : "series-episode";
  const want = new Map<string, number>(); // id del catálogo → posición en el historial
  hist.forEach((h, i) => {
    if (h.kind === kind && h.category === undefined) want.set(h.id.replace(/^series:/, ""), i);
  });
  if (!want.size) return;
  let next: HistoryItem[] | null = null;
  for (const it of list) {
    const i = want.get(it.id);
    if (i === undefined || it.category === undefined) continue;
    next = next ?? [...hist];
    next[i] = { ...next[i], category: it.category };
  }
  if (!next) return;
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  set({ history: next });
}

/**
 * Lo pesado, en segundo plano y de a una cosa por vez, recién cuando la app ya
 * responde. Antes películas, series y la guía completa arrancaban todas juntas
 * apenas aparecía el vivo, y el D-pad quedaba muerto varios segundos.
 * Orden: películas → series → guía (lo que el usuario abre primero, primero).
 */
async function loadInBackground(
  gen: number,
  source: SourceConfig,
  /** Secciones que ya estaban cargadas antes de esta recarga: se refrescan. */
  refresh: { movies: boolean; series: boolean },
) {
  const { getState: get, setState: set } = useAppStore;
  const stillCurrent = () => gen === loadGeneration && get().source === source;
  if (source.kind === "xtream") {
    warmUpParser(); // el ping del worker corre mientras esperamos
    // La copia local de películas y series (la arrancó reload) va primero.
    if (vodPrime) await vodPrime;
  }
  await idle(1500);
  if (!stillCurrent()) return;
  if (source.kind === "xtream") {
    await get().ensureMovies({ background: true, force: refresh.movies });
    if (!stillCurrent()) return;
    await idle(300);
    await get().ensureSeries({ background: true, force: refresh.series });
    if (!stillCurrent()) return;
  }
  const epgUrl = source.kind === "m3u" ? source.epgUrl : xtreamXmltvUrl(source);
  if (!epgUrl) {
    set({ epgByChannel: new Map() }); // que no quede la guía de otra lista
    return;
  }
  await idle(300);
  try {
    const keep = new Set<string>();
    for (const c of get().catalog.liveChannels) if (c.tvgId) keep.add(c.tvgId);
    const map = await loadEpg(epgUrl, keep);
    if (stillCurrent()) set({ epgByChannel: map });
  } catch {
    if (stillCurrent()) set({ epgByChannel: new Map() });
  }
}

/**
 * La guía solo se usa para el "ahora / después" de cada canal: alcanza con los
 * canales de la lista y una ventana alrededor de ahora. Los horarios se
 * guardan tal como vienen y la corrección (automática hasta ±14 h + manual
 * hasta ±12 h) se aplica al mostrarlos, así que la ventana cubre ±28 h, más
 * margen adelante para que la app pueda quedar abierta horas.
 */
async function loadEpg(url: string, keepChannels: Set<string>) {
  const now = Date.now();
  return loadXmltvStream(url, 120000, {
    keepChannels: keepChannels.size > 0 ? keepChannels : undefined,
    fromMs: now - 28 * 3600_000,
    toMs: now + 40 * 3600_000,
  });
}
