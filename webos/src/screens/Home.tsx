import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Channel, EpgProgram } from "../data/types";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FocusContext, useFocusable } from "@noriginmedia/norigin-spatial-navigation";
import type Hls from "hls.js";
import { useAppStore, applyCatPrefs } from "../store/useAppStore";
import { collapseVariants, langFilterName, langKeyOf, type Collapsed } from "../data/variants";
import { findNextProgram, findNowPlaying } from "../data/xmltv";
import { loadShortEpg, type ShortEpgProgram } from "../data/xtream";
import { FocusableButton } from "../components/FocusableButton";
import { FocusableInput } from "../components/FocusableInput";
import { Icon } from "../components/Icon";
import { Rail, type RailId } from "../components/Rail";
import { TopBar } from "../components/TopBar";
import { Hints } from "../components/Hints";
import { VideoPreview } from "../components/VideoPreview";
import { VirtualList } from "../components/VirtualList";
import { PosterImg } from "../components/PosterImg";
import { TrackSheet } from "../components/TrackSheet";
import { FocusZone } from "../components/FocusZone";
import { useBack } from "../navigation/backStack";
import { focusWhenReady, isTyping, restoreFocus } from "../navigation/focusMemory";
import { searchKey } from "../data/searchKey";
import { sortedView, warmSortedViews } from "../data/vodSort";

type Tab = "live" | "movies" | "series" | "favorites";
// Listas y grilla VOD se virtualizan (VirtualList): se renderizan completas sin tope.

function initials(s: string) {
  return s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}
function quality(name: string): string | null {
  if (/4k|uhd|2160/i.test(name)) return "4K";
  if (/fhd|1080/i.test(name)) return "FHD";
  if (/\bhd\b|720/i.test(name)) return "HD";
  if (/\bsd\b|480/i.test(name)) return "SD";
  return null;
}
function fmtClock(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// Cache del EPG corto por canal (respaldo cuando el XMLTV no lo trae).
const shortEpgCache = new Map<string, { at: number; list: ShortEpgProgram[] }>();

/**
 * Fila de canal memoizada: al seleccionar/mover el foco solo se re-renderizan las
 * filas cuyo `sel`/`fav` cambió, no las 250. Los callbacks deben ser estables.
 */
const ChannelRow = memo(function ChannelRow({
  channel, num, sel, fav, epg, epgOff, onEnter, onFav,
}: {
  channel: Channel;
  num: number | string;
  sel: boolean;
  fav: boolean;
  epg: Map<string, EpgProgram[]>;
  epgOff: number;
  onEnter: (id: string) => void;
  onFav: (c: Channel) => void;
}) {
  const now = findNowPlaying(epg, channel.tvgId, epgOff);
  const ql = quality(channel.name);
  return (
    <FocusableButton
      focusKey={`CH_${channel.id}`}
      className={`a-ch ${sel ? "playing" : ""}`}
      onEnterPress={() => onEnter(channel.id)}
    >
      <span className="a-ch-num">{num}</span>
      <span className="a-ch-logo">{channel.logoUrl ? <img src={channel.logoUrl} alt="" loading="lazy" decoding="async" style={{ width: "100%", height: "100%", objectFit: "contain", borderRadius: 11 }} /> : initials(channel.name)}</span>
      <span className="a-ch-info">
        <div className="a-ch-name">{channel.name}</div>
        {now ? <div className="a-ch-now">{now.title}</div> : null}
        {now && now.stopMs > now.startMs ? (
          <div className="a-ch-prog"><i style={{ width: `${Math.max(0, Math.min(100, ((Date.now() - now.startMs) / (now.stopMs - now.startMs)) * 100))}%` }} /></div>
        ) : null}
      </span>
      {channel.archiveDays ? <span className="a-ch-arch"><Icon name="history" /></span> : null}
      {ql ? <span className="a-ch-q">{ql}</span> : null}
      {fav ? <span className="a-ch-fav" onClick={(e) => { e.stopPropagation(); onFav(channel); }}><Icon name="star" /></span> : null}
    </FocusableButton>
  );
});

const NO_VOD: ReadonlyArray<{ genre?: string }> = [];

export function Home() {
  const navigate = useNavigate();
  const [search] = useSearchParams();

  const catalog = useAppStore((s) => s.catalog);
  const favorites = useAppStore((s) => s.favorites);
  const loading = useAppStore((s) => s.loading);
  const loadingStep = useAppStore((s) => s.loadingStep);
  const loadingProgress = useAppStore((s) => s.loadingProgress);
  const error = useAppStore((s) => s.error);
  const source = useAppStore((s) => s.source);
  const reload = useAppStore((s) => s.reload);
  const ensureMovies = useAppStore((s) => s.ensureMovies);
  const ensureSeries = useAppStore((s) => s.ensureSeries);
  const loadedSections = useAppStore((s) => s.loadedSections);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const epgByChannel = useAppStore((s) => s.epgByChannel);
  // Corrección de la guía: automática (reloj del proveedor) + ajuste fino manual.
  const epgOffMs = useAppStore((s) => (s.epgAutoOn ? s.epgAutoMs : 0) + s.epgOffsetH * 3600000);
  const ui = useAppStore((s) => s.ui);
  const setUi = useAppStore((s) => s.setUi);

  const [tab, setTabState] = useState<Tab>((search.get("tab") as Tab) ?? ui.tab ?? "live");
  const [category, setCategoryState] = useState<string | null>(ui.category);
  const [selectedChannelId, setSelectedChannelIdState] = useState<string | null>(ui.selectedChannelId);
  const setTab = (t: Tab) => { setTabState(t); setUi({ tab: t }); };
  const setCategory = (c: string | null) => { setCategoryState(c); setUi({ category: c }); };
  const setSelectedChannelId = (id: string | null) => { setSelectedChannelIdState(id); setUi({ selectedChannelId: id }); };

  const [query, setQuery] = useState(() => gridMemory[(search.get("tab") as Tab) ?? ui.tab ?? "live"]?.query ?? "");
  const [searchOpen, setSearchOpen] = useState(search.get("search") === "1");
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => { if (!source) navigate("/setup"); }, [source, navigate]);

  // Back: buscador abierto lo cierra; si no, vuelve al Inicio (o a los
  // resultados de búsqueda si se llegó desde el buscador global).
  // (El fullscreen del preview registra su propia capa más profunda.)
  const fromSearch = search.get("from") === "search";
  useBack(() => {
    if (searchOpen) { setSearchOpen(false); return; }
    navigate(fromSearch ? "/search" : "/hub");
  }, !fullscreen);

  useEffect(() => {
    if (tab === "movies" && !loadedSections.movies) ensureMovies();
    if (tab === "series" && !loadedSections.series) ensureSeries();
  }, [tab, loadedSections, ensureMovies, ensureSeries]);

  const { ref, focusKey } = useFocusable({ trackChildren: true, focusKey: "HOME" });
  // Enfocar recién cuando el contenido del tab existe (si no, el intento vence
  // durante el spinner de carga y el D-pad queda sin foco inicial). En Vivo con
  // canal seleccionado: SIEMPRE volver a ese canal (la lista lo centra sola).
  const liveReady = catalog.liveChannels.length > 0;
  // Una sola vez por tab: antes también corría cuando terminaba de cargar
  // OTRA sección de fondo y le sacaba el foco a quien estuviera escribiendo.
  const initialFocusDone = useRef<string | null>(null);
  useEffect(() => {
    const ready = tab === "live" ? liveReady
      : tab === "favorites" ? true
      : tab === "movies" ? loadedSections.movies : loadedSections.series;
    if (!ready || initialFocusDone.current === tab) return;
    initialFocusDone.current = tab;
    if (isTyping()) return;
    if (tab === "live" && selectedChannelId) {
      focusWhenReady(`CH_${selectedChannelId}`, 40);
      return;
    }
    restoreFocus(`home:${tab}`, "CAT_0");
  }, [tab, liveReady, loadedSections.movies, loadedSections.series]); // eslint-disable-line react-hooks/exhaustive-deps

  const railSelect = (id: RailId) => {
    if (id === "hub") navigate("/hub");
    else if (id === "settings") navigate("/setup");
    else if (id === "reload") reload();
    else if (id === "search") navigate("/search");
    else if (id === "explore") navigate("/explore");
    else if ((id === "movies" || id === "series") && useAppStore.getState().vodSource === "explore") navigate(`/explore?type=${id === "movies" ? "movie" : "series"}`);
    else { setTab(id as Tab); setCategory(null); setQuery(""); setGenre(null); setLang(null); }
  };

  // ===== Datos =====
  const channelNumbers = useMemo(() => {
    const m = new Map<string, number>();
    catalog.liveChannels.forEach((c, i) => m.set(c.id, i + 1));
    return m;
  }, [catalog.liveChannels]);

  // Preferencias del usuario: categorías ocultas y orden propio (por lista).
  const catPrefs = useAppStore((s) => s.catPrefs);
  // Modo Felix: solo categorías/contenido marcados como aptos.
  const kidsMode = useAppStore((s) => s.kidsMode);
  const kidsPrefs = useAppStore((s) => s.kidsPrefs);
  const kidsCats = useMemo(() => new Set(!kidsMode ? []
    : tab === "live" ? kidsPrefs.live
    : tab === "movies" ? kidsPrefs.movies
    : tab === "series" ? kidsPrefs.series : []), [kidsMode, kidsPrefs, tab]);
  const kidsItems = useMemo(() => new Set(kidsMode ? kidsPrefs.items : []), [kidsMode, kidsPrefs]);
  const sectionPrefs = tab === "live" ? catPrefs.live
    : tab === "movies" ? catPrefs.movies
    : tab === "series" ? catPrefs.series : null;
  const rawCategories = tab === "live" ? catalog.liveCategories
    : tab === "movies" ? catalog.movieCategories
    : tab === "series" ? catalog.seriesCategories : [];
  const categories = useMemo(() => {
    const base = kidsMode ? rawCategories.filter((c) => kidsCats.has(c.name)) : rawCategories;
    return sectionPrefs ? applyCatPrefs(base, sectionPrefs) : base;
  }, [rawCategories, sectionPrefs, kidsMode, kidsCats]);
  const hiddenCats = useMemo(() => new Set(sectionPrefs?.hidden ?? []), [sectionPrefs]);

  // En modo Felix no hay pestaña Favoritos.
  useEffect(() => {
    if (kidsMode && tab === "favorites") { setTabState("live"); setUi({ tab: "live" }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kidsMode, tab]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    const inc = (k?: string) => { if (k) m.set(k, (m.get(k) ?? 0) + 1); };
    if (tab === "live") catalog.liveChannels.forEach((c) => inc(c.groupTitle));
    else if (tab === "movies") catalog.movies.forEach((x) => inc(x.category ?? undefined));
    else if (tab === "series") catalog.series.forEach((x) => inc(x.category ?? undefined));
    return m;
  }, [tab, catalog]);

  // El input se actualiza al instante; el filtrado (caro) se difiere para no trabar el tipeo.
  const deferredQuery = useDeferredValue(query);
  // Sin tildes ni mayúsculas, igual que la clave `sk` de cada título.
  const q = searchKey(deferredQuery.trim());

  // Orden de la grilla VOD: por defecto (proveedor) / recientes / año / A-Z.
  const [sortMode, setSortMode] = useState<SortMode>(() => gridMemory[tab]?.sortMode ?? "default");
  // Filtro por género de metadata (Comedia, Familia…), si el proveedor lo manda.
  const [genre, setGenre] = useState<string | null>(() => gridMemory[tab]?.genre ?? null);
  // Filtro por idioma de la versión (latino, España, inglés…): ver langKeyOf.
  const [lang, setLang] = useState<string | null>(() => gridMemory[tab]?.lang ?? null);
  useEffect(() => {
    gridMemory[tab] = { ...gridMemory[tab], query, sortMode, genre, lang };
  }, [tab, query, sortMode, genre, lang]);
  const remember = (id: string) => { gridMemory[tab] = { ...gridMemory[tab], query, sortMode, genre, lang, pickedId: id }; };
  // Lista de la pestaña actual: los géneros no se recalculan en Películas
  // cuando llegan las series (ni al revés).
  const vodSource: ReadonlyArray<{ genre?: string }> =
    tab === "movies" ? catalog.movies : tab === "series" ? catalog.series : NO_VOD;
  const genres = useMemo(() => {
    const src = vodSource;
    if (!src.length) return [];
    const count = new Map<string, { label: string; n: number }>();
    for (const it of src) {
      if (!it.genre) continue;
      for (const raw of it.genre.split(/[,/|]/)) {
        const label = raw.trim();
        if (label.length < 2) continue;
        const k = label.toLowerCase();
        const e = count.get(k);
        if (e) e.n += 1; else count.set(k, { label, n: 1 });
      }
    }
    return [...count.values()]
      .filter((e) => e.n >= 3)          // géneros con contenido real
      .sort((a, b) => b.n - a.n)
      .slice(0, 24)
      .map((e) => e.label);
  }, [vodSource]);
  // En "Todas" también se excluye el contenido de las categorías ocultas.
  // En modo Felix solo pasa lo apto (categoría apta o título marcado).
  const liveFiltered = useMemo(() => {
    if (tab !== "live") return [];
    const all = kidsMode
      ? catalog.liveChannels.filter((c) => kidsCats.has(c.groupTitle ?? "") || kidsItems.has(c.id))
      : catalog.liveChannels;
    const byCat = category ? all.filter((c) => c.groupTitle === category)
      : hiddenCats.size ? all.filter((c) => !hiddenCats.has(c.groupTitle ?? "")) : all;
    return q ? byCat.filter((c) => searchKey(c.name).includes(q)) : byCat;
  }, [tab, catalog.liveChannels, category, q, hiddenCats, kidsMode, kidsCats, kidsItems]);
  // Idiomas que hay en la sección (para el menú), con cuántos títulos.
  const langs = useMemo(() => {
    const src = vodSource as ReadonlyArray<{ vLang?: string; vEs?: "lat" | "cast"; vLabel?: string }>;
    const count = new Map<string, number>();
    for (const it of src) { const k = langKeyOf(it); count.set(k, (count.get(k) ?? 0) + 1); }
    const FIRST = ["lat", "cast", "es"];
    return [...count]
      .filter(([k, n]) => n >= 3 && k !== "")
      .sort((a, b) => {
        const fa = FIRST.indexOf(a[0]), fb = FIRST.indexOf(b[0]);
        if (fa >= 0 || fb >= 0) return (fa < 0 ? 99 : fa) - (fb < 0 ? 99 : fb);
        return b[1] - a[1];
      })
      .map(([k, n]) => ({ id: k, label: langFilterName(k), n }))
      // "Sin idioma indicado" al final, solo si hay otros con qué compararlo.
      .concat(count.get("") && count.size > 1 ? [{ id: "", label: langFilterName(""), n: count.get("")! }] : []);
  }, [vodSource]);

  // Lo que se puede mostrar (modo Felix) va en su propio memo: así su orden
  // queda guardado (sortedView) y no se recalcula con cada filtro.
  const moviesAll = useMemo(() => !kidsMode ? catalog.movies
    : catalog.movies.filter((m) => kidsCats.has(m.category ?? "") || kidsItems.has(m.id)),
  [catalog.movies, kidsMode, kidsCats, kidsItems]);
  const seriesAll = useMemo(() => !kidsMode ? catalog.series
    : catalog.series.filter((s) => kidsCats.has(s.category ?? "") || kidsItems.has(s.id)),
  [catalog.series, kidsMode, kidsCats, kidsItems]);
  // Los órdenes de la sección que se está mirando se preparan en momentos libres.
  useEffect(() => {
    const list = tab === "movies" ? moviesAll : tab === "series" ? seriesAll : null;
    return list && list.length ? warmSortedViews(list) : undefined;
  }, [tab, moviesAll, seriesAll]);
  // Orden primero (guardado por lista) y después los filtros: filtrar una
  // lista ordenada conserva el orden, así que cambiar de categoría, género o
  // búsqueda no vuelve a ordenar todo.
  const filterVod = useCallback(<T extends { name: string; sk?: string; gk?: string; category?: string; genre?: string; vLang?: string; vEs?: "lat" | "cast"; vLabel?: string; vTitle?: string; year?: string; addedAt?: number }>(all: readonly T[]): T[] => {
    let out = sortedView(all, sortMode) as T[];
    if (category) out = out.filter((m) => m.category === category);
    else if (hiddenCats.size) out = out.filter((m) => !hiddenCats.has(m.category ?? ""));
    // Antes de agrupar versiones: así la tarjeta muestra la versión de ese idioma.
    if (lang !== null) out = out.filter((m) => langKeyOf(m) === lang);
    if (genre) {
      const g = genre.toLowerCase();
      out = out.filter((m) => (m.gk ?? m.genre?.toLowerCase() ?? "").includes(g));
    }
    if (q) out = out.filter((m) => (m.sk ?? searchKey(m.name)).includes(q));
    return out;
  }, [sortMode, category, hiddenCats, genre, q, lang]);
  const moviesFiltered = useMemo(() => (tab !== "movies" ? [] : filterVod(moviesAll)), [tab, moviesAll, filterVod]);
  const seriesFiltered = useMemo(() => (tab !== "series" ? [] : filterVod(seriesAll)), [tab, seriesAll, filterVod]);

  const openSeries = (id: string, name: string) => {
    navigate(`/series/${id}?name=${encodeURIComponent(name)}`);
  };

  const selectedChannel = selectedChannelId
    ? catalog.liveChannels.find((c) => c.id === selectedChannelId) ?? null : null;

  // Set de favoritos (lookup O(1)) y callbacks estables para que ChannelRow memoice.
  const favIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const selRef = useRef(selectedChannelId);
  selRef.current = selectedChannelId;
  const liveFilteredRef = useRef<Channel[]>([]);

  const liveSelIdx = useMemo(
    () => (selectedChannelId ? liveFiltered.findIndex((c) => c.id === selectedChannelId) : -1),
    [liveFiltered, selectedChannelId],
  );
  liveFilteredRef.current = liveFiltered;
  // Categorías con "Todas" al frente, para virtualizar la columna.
  const catItems = useMemo(() => [{ id: "__all__", name: "Todas" }, ...categories], [categories]);
  const selCatIdx = category === null ? 0 : catItems.findIndex((c) => c.name === category);

  // Versiones del mismo título ("EN - …", "ES - …", "4K - …"): una tarjeta
  // por título, con la del idioma preferido al frente. Ver data/variants.
  const groupOn = useAppStore((s) => s.groupVariants);
  const prefAudioLang = useAppStore((s) => s.prefAudioLang);
  const preferLang = kidsMode ? "es" : prefAudioLang;
  const moviesShown = useMemo((): Collapsed<(typeof moviesFiltered)[number]> =>
    groupOn ? collapseVariants(moviesFiltered, preferLang) : { items: moviesFiltered, counts: [] },
  [groupOn, moviesFiltered, preferLang]);
  const seriesShown = useMemo((): Collapsed<(typeof seriesFiltered)[number]> =>
    groupOn ? collapseVariants(seriesFiltered, preferLang) : { items: seriesFiltered, counts: [] },
  [groupOn, seriesFiltered, preferLang]);

  // Datos livianos para la grilla virtualizada (sin closures por item).
  const gridItems = useMemo(() => {
    if (tab === "movies") return moviesShown.items.map((m, i) => toGridData(m, m.rating, groupOn, moviesShown.counts[i]));
    if (tab === "series") return seriesShown.items.map((s, i) => toGridData(s, undefined, groupOn, seriesShown.counts[i]));
    return [];
  }, [tab, moviesShown, seriesShown, groupOn]);
  const onPickGrid = (index: number) => {
    if (tab === "movies") {
      const m = moviesShown.items[index];
      if (m) { remember(m.id); navigate(`/movie/${m.id}`); }
    } else {
      const s = seriesShown.items[index];
      if (s) { remember(s.id); openSeries(s.id, s.name); }
    }
  };
  // Abrir por id (las filas estilo Netflix no comparten índice con la grilla).
  const onPickId = useCallback((id: string) => {
    remember(id);
    if (tab === "movies") navigate(`/movie/${id}`);
    else {
      const s = catalog.series.find((x) => x.id === id);
      if (s) openSeries(s.id, s.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, catalog.series, query, sortMode, genre]);
  const pickedId = gridMemory[tab]?.pickedId;

  // ===== Vista por filas (estilo Netflix) para Películas/Series =====
  // Solo cuando no hay filtros activos: con categoría, búsqueda, género u
  // orden elegidos se muestra la grilla clásica.
  const history = useAppStore((s) => s.history);
  const vodRails = useMemo((): Rail[] | null => {
    if (tab !== "movies" && tab !== "series") return null;
    if (category !== null || q !== "" || genre !== null || lang !== null || sortMode !== "default") return null;
    // Ya vienen sin ocultas y filtradas por Felix. `list`: una por título
    // (Novedades, "Porque viste"); `all`: todas las versiones (filas por
    // categoría, así cada categoría muestra la versión que tiene).
    const shown = tab === "movies" ? moviesShown : seriesShown;
    const list = shown.items;
    const all = tab === "movies" ? moviesFiltered : seriesFiltered;
    if (!list.length) return null;
    const versions = new Map<string, number>();
    shown.counts.forEach((n, i) => { if (n > 1) versions.set(list[i].id, n); });
    const toGrid = (x: typeof list[number]): GridData =>
      toGridData(x, (x as { rating?: string }).rating, groupOn, versions.get(x.id));
    const rails: Rail[] = [];
    // Novedades de la sección: top 20 por fecha de alta, sin ordenar toda la lista.
    const newest: typeof list = [];
    for (const x of list) {
      const at = x.addedAt ?? 0;
      if (at <= 0 || (newest.length === 20 && at <= (newest[19].addedAt ?? 0))) continue;
      let i = newest.length;
      while (i > 0 && (newest[i - 1].addedAt ?? 0) < at) i--;
      newest.splice(i, 0, x);
      if (newest.length > 20) newest.pop();
    }
    if (newest.length >= 4) rails.push({ title: "Novedades", items: newest.map(toGrid), more: { kind: "recent" } });
    // Porque viste X (último del historial de este tipo)
    const wantKind = tab === "movies" ? "movie" : "series-episode";
    const seed = history.find((h) => h.kind === wantKind);
    if (seed) {
      const sid = seed.id.replace(/^series:/, "");
      const src = list.find((x) => x.id === (tab === "movies" ? seed.id : sid));
      const g = (src?.genre ?? "").split(/[,/|]/)[0].trim().toLowerCase();
      if (src && (g || src.category)) {
        const seen = new Set(history.map((h) => h.id.replace(/^series:/, "")));
        // Ni el título visto ni otras versiones de él.
        const match = list.filter((x) =>
          x.id !== src.id && (src.vg === undefined || x.vg !== src.vg) && !seen.has(x.id) &&
          (g ? (x.genre ?? "").toLowerCase().includes(g) : x.category === src.category));
        if (match.length >= 4) rails.push({ title: `Porque viste ${groupOn ? src.vTitle ?? src.name : src.name}`, items: match.slice(0, 20).map(toGrid) });
      }
    }
    // Una fila por categoría, en el orden del usuario (ocultas ya excluidas).
    // Una sola pasada repartiendo en baldes, en vez de recorrer la lista
    // entera una vez por categoría.
    const buckets = new Map<string, typeof list>();
    const bucketGroups = new Map<string, Set<number>>();
    for (const c of categories.slice(0, 20)) if (!buckets.has(c.name)) { buckets.set(c.name, []); bucketGroups.set(c.name, new Set()); }
    const overflow = new Set<string>();
    for (const x of all) {
      const b = x.category !== undefined ? buckets.get(x.category) : undefined;
      if (!b) continue;
      if (b.length >= 20) { overflow.add(x.category!); continue; }
      // Sin repetir el mismo título dentro de una fila.
      if (groupOn && x.vg !== undefined) {
        const seenG = bucketGroups.get(x.category!)!;
        if (seenG.has(x.vg)) continue;
        seenG.add(x.vg);
      }
      b.push(x);
    }
    for (const [name, items] of buckets) {
      // "Ver más" cuando la categoría tiene más de lo que entra en la fila.
      if (items.length >= 3) rails.push({ title: name, items: items.map(toGrid), more: overflow.has(name) ? { kind: "cat", cat: name } : undefined });
    }
    return rails.length ? rails : null;
  }, [tab, category, q, genre, lang, sortMode, moviesFiltered, seriesFiltered, moviesShown, seriesShown, groupOn, categories, history]);
  const onRowEnter = useCallback((id: string) => {
    if (selRef.current === id) setFullscreen(true);
    else setSelectedChannelId(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Zapping en pantalla completa: canal anterior/siguiente en la lista actual.
  const onZap = useCallback((dir: 1 | -1) => {
    const list = liveFilteredRef.current;
    if (!list.length) return;
    const idx = list.findIndex((c) => c.id === selRef.current);
    const next = list[((idx < 0 ? 0 : idx + dir) + list.length) % list.length];
    if (next) setSelectedChannelId(next.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onZapToNumber = useCallback((n: number) => {
    // En modo Felix el número refiere a la lista apta, no al catálogo completo.
    const c = kidsMode ? liveFilteredRef.current[n - 1] : catalog.liveChannels[n - 1];
    if (c) setSelectedChannelId(c.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.liveChannels, kidsMode]);

  // Zapping pedido desde el celular (RemoteBridge emite potri-remote).
  useEffect(() => {
    const onRemote = (e: Event) => {
      const d = (e as CustomEvent).detail as { action?: string; dir?: number; num?: number };
      if (d?.action === "zap") onZap(d.dir === -1 ? -1 : 1);
      else if (d?.action === "zapTo" && d.num) onZapToNumber(d.num);
    };
    window.addEventListener("potri-remote", onRemote);
    return () => window.removeEventListener("potri-remote", onRemote);
  }, [onZap, onZapToNumber]);

  const onRowFav = useCallback((c: Channel) => {
    const n = channelNumbers.get(c.id);
    const meta = [n ? `Nº ${n}` : null, quality(c.name)].filter(Boolean).join(" · ") || undefined;
    toggleFavorite({ id: c.id, name: c.name, streamUrl: c.streamUrl, logoUrl: c.logoUrl, kind: c.kind, meta });
  }, [toggleFavorite, channelNumbers]);

  const title = tab === "live" ? "En vivo" : tab === "movies" ? "Películas" : tab === "series" ? "Series" : "Favoritos";

  // Películas/Series se bajan a demanda: mostramos spinner mientras la sección carga.
  const sectionLoading =
    (tab === "movies" && !loadedSections.movies) || (tab === "series" && !loadedSections.series);
  const retrySection = () => { if (tab === "movies") ensureMovies(); else if (tab === "series") ensureSeries(); };

  return (
    <FocusContext.Provider value={focusKey}>
      <div className="ascreen" ref={ref}>
        <TopBar
          title={title}
          center={tab === "live" && category ? <div className="a-catnow">{category}</div> : undefined}
        />
        <div className="a-body">
          <Rail active={tab} onSelect={railSelect} reloading={loading} />
          <FocusZone key={`home:${tab}`} zone={`home:${tab}`} className={`a-screen ${tab === "live" && !loading && !error ? "live-row" : ""}`}>
            {loading && !catalog.liveChannels.length ? (
              /* Skeletons con la geometría real: la pantalla nunca queda vacía. */
              <div className="a-body-sk">
                <div className="a-cats sk-side">
                  {Array.from({ length: 9 }, (_, i) => <div key={i} className="sk sk-cat" style={{ animationDelay: `${i * 60}ms` }} />)}
                </div>
                <div className="a-list sk-main">
                  <div className="a-list-h">{loadingStep ?? "Cargando…"}{loadingProgress ? ` · ${loadingProgress.current}/${loadingProgress.total}` : ""}</div>
                  {Array.from({ length: 9 }, (_, i) => <div key={i} className="sk sk-ch" style={{ animationDelay: `${i * 60}ms` }} />)}
                </div>
              </div>
            ) : error && !catalog.liveChannels.length ? (
              <div className="ld">
                <Icon name="wifi_off" className="eo-ic" />
                <div className="ld-step" style={{ color: "var(--err)" }}>{error}</div>
                <FocusableButton className="btn primary" onEnterPress={reload}>Reintentar</FocusableButton>
              </div>
            ) : tab === "live" ? (
              <>
                <FocusZone zone="cats" preferred="CAT_0" className="a-cats">
                  <div className="a-cats-h"><span className="a-cats-t">Categorías</span><span className="a-cats-c">{categories.length}</span></div>
                  {searchOpen ? (
                    <div className="a-search">
                      <Icon name="search" />
                      <FocusableInput focusKey="SEARCH_IN" value={query} onChange={setQuery} placeholder="Buscar canal…" />
                    </div>
                  ) : null}
                  <VirtualList
                    className="a-cats-list scroll"
                    items={catItems}
                    estRowHeight={50}
                    overscan={12}
                    scrollToIndex={selCatIdx}
                    getKey={(c) => c.id}
                    renderRow={(c) => (
                      c.id === "__all__" ? (
                        <FocusableButton focusKey="CAT_0" className={`a-cat ${category === null ? "sel" : ""}`} onEnterPress={() => setCategory(null)}>
                          <span className="a-cat-n">Todas</span><span className="a-cat-t">{catalog.liveChannels.length}</span>
                        </FocusableButton>
                      ) : (
                        <FocusableButton focusKey={`CATG_${c.id}`} className={`a-cat ${category === c.name ? "sel" : ""}`} onEnterPress={() => setCategory(c.name)}>
                          <span className="a-cat-n">{c.name}</span><span className="a-cat-t">{counts.get(c.name) ?? 0}</span>
                        </FocusableButton>
                      )
                    )}
                  />
                </FocusZone>

                <FocusZone zone="list" className="a-list">
                  <div className="a-list-h">Canales · {category ?? "Todas"} · {liveFiltered.length}</div>
                  <VirtualList
                    className="a-list-vp scroll"
                    items={liveFiltered}
                    estRowHeight={83}
                    overscan={10}
                    scrollToIndex={liveSelIdx}
                    getKey={(c) => c.id}
                    renderRow={(c) => (
                      <ChannelRow
                        channel={c}
                        num={channelNumbers.get(c.id) ?? "—"}
                        sel={c.id === selectedChannelId}
                        fav={favIds.has(c.id)}
                        epg={epgByChannel}
                        epgOff={epgOffMs}
                        onEnter={onRowEnter}
                        onFav={onRowFav}
                      />
                    )}
                  />
                </FocusZone>

                <PreviewPanel
                  channel={selectedChannel}
                  channelNumber={selectedChannelId ? channelNumbers.get(selectedChannelId) ?? null : null}
                  epgByChannel={epgByChannel}
                  fullscreen={fullscreen}
                  onEnterFullscreen={() => setFullscreen(true)}
                  onExitFullscreen={() => setFullscreen(false)}
                  onCatchup={() => { if (selectedChannelId) navigate(`/catchup/${selectedChannelId}`); }}
                  onZap={onZap}
                  onZapToNumber={onZapToNumber}
                  channels={liveFiltered}
                  channelNumbers={channelNumbers}
                  onSelectChannel={(id) => setSelectedChannelId(id)}
                />
              </>
            ) : tab === "favorites" ? (
              <FavScreen
                favorites={favorites}
                onOpen={(f) => {
                  // De Explorar (complementos): "stremio:<tipo>:<id>".
                  const st = /^stremio:([^:]+):(.+)$/.exec(f.id);
                  if (st) navigate(`/meta/${encodeURIComponent(st[1])}/${encodeURIComponent(st[2])}?name=${encodeURIComponent(f.name)}`);
                  else if (f.kind === "movie") navigate(`/movie/${f.id}`);
                  else if (f.kind === "series-episode") navigate(`/series/${f.id.replace(/^series:/, "")}?name=${encodeURIComponent(f.name)}`);
                  else { setSelectedChannelId(f.id); setTab("live"); }
                }}
                onToggle={toggleFavorite}
              />
            ) : sectionLoading ? (
              error ? (
                <div className="ld">
                  <Icon name="wifi_off" className="eo-ic" />
                  <div className="ld-step" style={{ color: "var(--err)" }}>{error}</div>
                  <FocusableButton className="btn primary" onEnterPress={retrySection}>Reintentar</FocusableButton>
                </div>
              ) : (
                <div className="ld">
                  <div className="ld-spin spinner" />
                  <div className="ld-step">{loadingStep ?? (tab === "movies" ? "Cargando películas…" : "Cargando series…")}</div>
                  {loadingProgress ? <div className="ld-count">{loadingProgress.current} / {loadingProgress.total}</div> : null}
                </div>
              )
            ) : (
              <GridScreen
                title={title}
                count={tab === "movies" ? moviesShown.items.length : seriesShown.items.length}
                categories={categories}
                category={category}
                onCategory={setCategory}
                query={query}
                onQuery={setQuery}
                items={gridItems}
                onPick={onPickGrid}
                sortMode={sortMode}
                onSortChange={(m) => setSortMode(m as SortMode)}
                genres={genres}
                genre={genre}
                onGenre={setGenre}
                langs={langs}
                lang={lang}
                onLang={setLang}
                rails={vodRails}
                onPickId={onPickId}
                onMore={(m) => { if (m.kind === "cat") setCategory(m.cat); else setSortMode("recent"); }}
                pickedId={pickedId}
              />
            )}
          </FocusZone>
        </div>
        <Hints items={tab === "live"
          ? [{ k: "↕↔", label: "Navegar" }, { k: "OK", label: "Ver / Pantalla completa" }, { k: "F", label: "Favorito" }, { k: "Esc", label: "Volver" }]
          : [{ k: "↕↔", label: "Navegar" }, { k: "OK", label: "Seleccionar" }, { k: "Esc", label: "Volver" }]} />
      </div>
    </FocusContext.Provider>
  );
}

// ===================== PREVIEW + FULLSCREEN + TRACKS =====================
interface PreviewChannel { id: string; name: string; streamUrl: string; logoUrl?: string; tvgId?: string; archiveDays?: number }

function PreviewPanel({
  channel, channelNumber, epgByChannel, fullscreen, onEnterFullscreen, onExitFullscreen, onCatchup, onZap, onZapToNumber,
  channels, channelNumbers, onSelectChannel,
}: {
  channel: PreviewChannel | null;
  channelNumber: number | null;
  epgByChannel: Map<string, ReturnType<typeof findNowPlaying>[]> | unknown;
  fullscreen: boolean;
  onEnterFullscreen: () => void;
  onExitFullscreen: () => void;
  onCatchup: () => void;
  onZap: (dir: 1 | -1) => void;
  onZapToNumber: (n: number) => void;
  /** Lista actual de canales (para la lista flotante en pantalla completa). */
  channels: Channel[];
  channelNumbers: Map<string, number>;
  onSelectChannel: (id: string) => void;
}) {
  const epgOffMs = useAppStore((s) => (s.epgAutoOn ? s.epgAutoMs : 0) + s.epgOffsetH * 3600000);
  const xmltvNow = channel ? findNowPlaying(epgByChannel as never, channel.tvgId, epgOffMs) : null;
  const xmltvNext = channel ? findNextProgram(epgByChannel as never, channel.tvgId, epgOffMs) : null;

  // Respaldo: si el XMLTV no trae este canal, pedimos get_short_epg al
  // proveedor (cacheado 5 min por canal para no castigarlo al zappear).
  const [shortList, setShortList] = useState<ShortEpgProgram[] | null>(null);
  useEffect(() => {
    setShortList(null);
    if (xmltvNow || !channel) return;
    const sid = channel.id.match(/^xt-live-(\d+)$/)?.[1];
    const src = useAppStore.getState().source;
    if (!sid || !src || src.kind !== "xtream") return;
    const cached = shortEpgCache.get(sid);
    if (cached && Date.now() - cached.at < 5 * 60000) { setShortList(cached.list); return; }
    let alive = true;
    loadShortEpg(src, sid, 2)
      .then((list) => { shortEpgCache.set(sid, { at: Date.now(), list }); if (alive) setShortList(list); })
      .catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel?.id, xmltvNow == null]);

  const nowMs = Date.now();
  const shifted = (p: ShortEpgProgram) => ({ title: p.title, startMs: p.startMs + epgOffMs, stopMs: p.stopMs + epgOffMs, description: undefined as string | undefined });
  const now = xmltvNow ?? (shortList ? shortList.map(shifted).find((p) => p.startMs <= nowMs && nowMs < p.stopMs) ?? null : null);
  const next = xmltvNext ?? (shortList ? shortList.map(shifted).find((p) => p.startMs > nowMs) ?? null : null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [hls, setHls] = useState<Hls | null>(null);
  const [res, setRes] = useState<{ w: number; h: number } | null>(null);
  const [bitrate, setBitrate] = useState(0);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [fsOverlay, setFsOverlay] = useState(true);
  // Etiqueta del botón de acción enfocado (los botones son solo íconos).
  const [ctrlHint, setCtrlHint] = useState<string | null>(null);
  const fsTimer = useRef<number | null>(null);
  const prevFs = useRef(false);
  const tracksRef = useRef(false); tracksRef.current = tracksOpen;
  // Lista de canales flotante (estilo TiviMate): elegir sin dejar de mirar.
  const [chListOpen, setChListOpen] = useState(false);
  const chListRef = useRef(false); chListRef.current = chListOpen;
  const fsOverlayRef = useRef(true); fsOverlayRef.current = fsOverlay;
  const closeChList = () => { setChListOpen(false); focusWhenReady("FS_PAUSE"); };
  const ql = channel ? quality(channel.name) : null;
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const favorites = useAppStore((s) => s.favorites);
  const isFav = !!channel && favorites.some((f) => f.id === channel.id);
  const toggleFav = () => { if (channel) toggleFavorite({ id: channel.id, name: channel.name, streamUrl: channel.streamUrl, logoUrl: channel.logoUrl, kind: "live", meta: [channelNumber ? `Nº ${channelNumber}` : null, ql].filter(Boolean).join(" · ") || undefined }); };
  // Marcar el canal como apto para el modo Felix (solo visible fuera del modo).
  const kidsMode = useAppStore((s) => s.kidsMode);
  const kidsItemIds = useAppStore((s) => s.kidsPrefs.items);
  const toggleKidsItem = useAppStore((s) => s.toggleKidsItem);
  const isKidsOk = !!channel && kidsItemIds.includes(channel.id);

  useEffect(() => { setPaused(false); setTracksOpen(false); setBitrate(0); setRes(null); }, [channel?.id]);
  useEffect(() => { if (!fullscreen) setChListOpen(false); }, [fullscreen]);
  const togglePause = () => { const v = videoElRef.current; if (!v) return; if (v.paused) { v.play().catch(() => undefined); setPaused(false); setCtrlHint("Pausa"); } else { v.pause(); setPaused(true); setCtrlHint("Reproducir"); } };
  const poke = () => { setFsOverlay(true); if (fsTimer.current) window.clearTimeout(fsTimer.current); fsTimer.current = window.setTimeout(() => { if (!tracksRef.current) setFsOverlay(false); }, 5000); };

  // Back en fullscreen: si la hoja de pistas está abierta, su propio useBack
  // (más profundo) la cierra; si no, salimos a la lista.
  useBack(() => { onExitFullscreen(); }, fullscreen);

  // Zapping numérico: tipeás el número del canal y salta solo.
  const [zapBuf, setZapBuf] = useState("");
  const zapBufRef = useRef(""); zapBufRef.current = zapBuf;
  const zapTimer = useRef<number | null>(null);
  const commitZap = () => {
    const n = parseInt(zapBufRef.current, 10);
    setZapBuf("");
    if (zapTimer.current) { window.clearTimeout(zapTimer.current); zapTimer.current = null; }
    if (n > 0) onZapToNumber(n);
  };

  useEffect(() => {
    if (!fullscreen) { if (prevFs.current) focusWhenReady(channel ? `CH_${channel.id}` : "PV_PAUSE"); prevFs.current = false; return; }
    prevFs.current = true; poke(); focusWhenReady("FS_PAUSE");
    const onKey = (e: KeyboardEvent) => {
      if (!tracksRef.current && !chListRef.current) {
        // ↑↓ y CH± cambian de canal sin salir de pantalla completa.
        if (e.key === "ArrowUp" || e.keyCode === 33) { e.preventDefault(); e.stopPropagation(); onZap(-1); }
        else if (e.key === "ArrowDown" || e.keyCode === 34) { e.preventDefault(); e.stopPropagation(); onZap(1); }
        else if (/^[0-9]$/.test(e.key)) {
          e.preventDefault(); e.stopPropagation();
          const next = (zapBufRef.current + e.key).slice(0, 4);
          setZapBuf(next); zapBufRef.current = next;
          if (zapTimer.current) window.clearTimeout(zapTimer.current);
          zapTimer.current = window.setTimeout(commitZap, 1800);
        } else if (e.key === "Enter" && zapBufRef.current) {
          e.preventDefault(); e.stopPropagation(); commitZap();
        } else if (e.key === "Enter" && !fsOverlayRef.current) {
          // OK con los controles ocultos: abre la lista de canales flotante.
          e.preventDefault(); e.stopPropagation(); setChListOpen(true);
        }
      }
      poke();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); if (fsTimer.current) window.clearTimeout(fsTimer.current); if (zapTimer.current) window.clearTimeout(zapTimer.current); };
  }, [fullscreen]); // eslint-disable-line react-hooks/exhaustive-deps

  const progPct = now && now.stopMs > now.startMs ? Math.max(0, Math.min(100, ((Date.now() - now.startMs) / (now.stopMs - now.startMs)) * 100)) : 0;

  return (
    <FocusZone zone="preview" className="a-prev">
      {!channel ? (
        <div className="a-prev-empty"><Icon name="live_tv" size={64} /><div>Apretá OK en un canal para verlo acá con sonido. OK de nuevo: pantalla completa.</div></div>
      ) : (
        <>
          <div className={fullscreen ? "a-fs" : "a-video"} style={fullscreen ? { position: "fixed", inset: 0, zIndex: 60, borderRadius: 0 } : undefined}
            onClick={() => { if (!fullscreen) onEnterFullscreen(); }}>
            <VideoPreview url={channel.streamUrl} muted={false}
              onVideoEl={(el) => { videoElRef.current = el; }} onHls={setHls}
              onResolution={(w, h) => setRes(w > 0 ? { w, h } : null)}
              onBitrate={setBitrate} />
            {!fullscreen ? (
              <>
                <div className="a-vid-grad" />
                {res || bitrate ? (
                  <div className="a-vid-top">
                    <span className="a-vid-feed">
                      {res ? `${res.h}p` : ""}{res && bitrate ? " · " : ""}{bitrate ? `${Math.round(bitrate / 1e6)} Mbps` : ""}
                    </span>
                  </div>
                ) : null}
                <div className="a-vid-name">{channel.name}</div>
                <div className="a-vid-chips">
                  {channelNumber !== null ? <span className="a-chip" style={{ background: "var(--surface2)" }}>Nº {channelNumber}</span> : null}
                  {ql ? <span className="a-chip" style={{ background: "var(--accent)", color: "#1a1500" }}>{ql}</span> : null}
                </div>
              </>
            ) : (
              <>
                <div className="a-fs-grad" style={{ opacity: fsOverlay ? 1 : 0, transition: "opacity .25s" }} />
                {zapBuf ? <div className="zap-num mono">{zapBuf}</div> : null}
                <div style={{ opacity: fsOverlay ? 1 : 0, transition: "opacity .25s", pointerEvents: fsOverlay ? "auto" : "none" }}>
                  <div className="a-fs-top">
                    <div className="a-fs-name">{channel.name}</div>
                    <div className="a-fs-meta">
                      {channelNumber !== null ? <span className="a-chip" style={{ background: "var(--surface2)" }}>Nº {channelNumber}</span> : null}
                      {ql ? <span className="a-chip" style={{ background: "var(--accent)", color: "#1a1500" }}>{ql}</span> : null}
                      {res ? <span className="a-chip" style={{ background: "var(--surface2)" }}>{res.w}×{res.h}</span> : null}
                      {bitrate ? <span className="a-chip" style={{ background: "var(--surface2)" }}>{Math.round(bitrate / 1e6)} Mbps</span> : null}
                    </div>
                    {now ? <div className="a-fs-now">AHORA · {now.title}</div> : null}
                  </div>
                  <div className="a-fs-bottom">
                    {now && now.stopMs > now.startMs ? (
                      <div className="a-fs-bar">
                        <span className="a-pbar-track"><i style={{ display: "block", height: "100%", width: `${progPct}%`, background: "var(--accent)", borderRadius: 4 }} /></span>
                        <span className="a-pbar-time">{fmtClock(now.stopMs)}</span>
                      </div>
                    ) : null}
                    <div className="a-fs-ctrls">
                      <FocusableButton focusKey="FS_PAUSE" className="a-fs-btn" onEnterPress={togglePause}><Icon name={paused ? "play_arrow" : "pause"} /> {paused ? "Reproducir" : "Pausa"}</FocusableButton>
                      <FocusableButton focusKey="FS_LIST" className="a-fs-btn" onEnterPress={() => setChListOpen(true)}><Icon name="list" /> Canales</FocusableButton>
                      <FocusableButton focusKey="FS_TRACKS" className="a-fs-btn" onEnterPress={() => { setTracksOpen((v) => !v); poke(); }}><Icon name="tune" /> Pistas</FocusableButton>
                      <FocusableButton className="a-fs-btn" onEnterPress={toggleFav}><Icon name={isFav ? "star" : "star_border"} /> {isFav ? "Quitar" : "Favorito"}</FocusableButton>
                      <FocusableButton className="a-fs-btn" onEnterPress={onCatchup}><Icon name="calendar_month" /> Guía</FocusableButton>
                      <FocusableButton className="a-fs-btn" onEnterPress={onExitFullscreen}><Icon name="arrow_back" /> Volver</FocusableButton>
                    </div>
                  </div>
                  {tracksOpen ? <TrackSheet hls={hls} onClose={() => { setTracksOpen(false); focusWhenReady("FS_TRACKS"); }} /> : null}
                  {chListOpen && channel ? (
                    <ChannelListOverlay
                      channels={channels}
                      numbers={channelNumbers}
                      selectedId={channel.id}
                      epgByChannel={epgByChannel}
                      epgOffMs={epgOffMs}
                      onPick={(id) => { onSelectChannel(id); closeChList(); poke(); }}
                      onClose={() => { closeChList(); poke(); }}
                    />
                  ) : null}
                </div>
              </>
            )}
          </div>

          {!fullscreen ? (
            <>
              <div className="a-pmeta">
                {now ? (
                  <>
                    <div className="a-plabel">Ahora</div>
                    <div className="a-ptitle">{now.title}</div>
                    <div className="a-pbar">
                      <span className="a-pbar-track"><i style={{ display: "block", height: "100%", width: `${progPct}%`, background: "var(--accent)", borderRadius: 4 }} /></span>
                      <span className="a-pbar-time">{fmtClock(now.stopMs)}</span>
                    </div>
                    {now.description ? <div className="a-pdesc">{now.description}</div> : null}
                  </>
                ) : <div className="a-pdesc">Sin guía para este canal.</div>}
                {next ? (
                  <div className="a-pnext"><span className="a-pnext-t">{fmtClock(next.startMs)} · DESPUÉS</span><span className="a-pnext-n">{next.title}</span></div>
                ) : null}
              </div>
              {/* Solo íconos: la etiqueta del botón enfocado se muestra debajo. */}
              <div className="a-ctrls a-ctrls-ic">
                <FocusableButton focusKey="PV_PAUSE" className="a-btn" onFocus={() => setCtrlHint(paused ? "Reproducir" : "Pausa")} onEnterPress={togglePause}><Icon name={paused ? "play_arrow" : "pause"} size={30} /></FocusableButton>
                <FocusableButton className="a-btn primary" onFocus={() => setCtrlHint("Pantalla completa")} onEnterPress={onEnterFullscreen}><Icon name="fullscreen" size={30} /></FocusableButton>
                <FocusableButton className="a-btn" onFocus={() => setCtrlHint(isFav ? "Quitar de favoritos" : "Agregar a favoritos")} onEnterPress={toggleFav}><Icon name={isFav ? "star" : "star_border"} size={30} /></FocusableButton>
                <FocusableButton className="a-btn" onFocus={() => setCtrlHint("Guía del canal")} onEnterPress={onCatchup}><Icon name="calendar_month" size={30} /></FocusableButton>
                {!kidsMode && channel ? (
                  <FocusableButton className={`a-btn ${isKidsOk ? "kids-on" : ""}`} onFocus={() => setCtrlHint(isKidsOk ? "Apto para Felix ✓" : "Marcar apto para Felix")} onEnterPress={() => toggleKidsItem(channel.id)}>
                    <Icon name="child_care" size={30} />
                  </FocusableButton>
                ) : null}
              </div>
              {ctrlHint ? <div className="a-ctrls-hint">{ctrlHint}</div> : null}
            </>
          ) : null}
        </>
      )}
    </FocusZone>
  );
}


// ===================== GRID (películas / series) =====================

type SortMode = "default" | "recent" | "year" | "az";
/** "Ver más" al final de una fila: abrir la categoría, o todo por recientes. */
type RailMore = { kind: "cat"; cat: string } | { kind: "recent" };
interface Rail { title: string; items: GridData[]; more?: RailMore }

/**
 * Lo que el usuario tenía en cada pestaña (búsqueda, orden, género y la
 * última tarjeta que abrió). Home se desmonta al entrar a una ficha: sin
 * esto, al volver se perdía la búsqueda y aparecía la lista entera.
 */
const gridMemory: Partial<Record<string, { query: string; sortMode: SortMode; genre: string | null; lang?: string | null; pickedId?: string }>> = {};
interface GridData {
  id: string;
  name: string;
  posterUrl?: string;
  year?: string;
  rating?: string;
  genre?: string;
  /** Marca de la tarjeta: "3 versiones" o lo que distingue a esta ("Inglés"). */
  badge?: string;
}

/**
 * Tarjeta de película/serie. Con las versiones agrupadas se muestra el título
 * limpio ("Spider-Man: Brand New Day" y no "4K-TOP - Spider-Man…") y una marca
 * con cuántas versiones hay o, si es una sola, qué la distingue.
 */
function toGridData(
  x: { id: string; name: string; posterUrl?: string; year?: string; category?: string; vTitle?: string; vLabel?: string },
  rating: string | undefined,
  groupOn: boolean,
  versions: number | undefined,
): GridData {
  const many = groupOn && (versions ?? 1) > 1;
  return {
    id: x.id,
    name: groupOn ? x.vTitle ?? x.name : x.name,
    posterUrl: x.posterUrl,
    year: x.year,
    rating,
    genre: many ? undefined : x.category,
    badge: !groupOn ? undefined : many ? `${versions} versiones` : x.vLabel,
  };
}

const SORT_OPTIONS = [
  { id: "default", label: "Por defecto" },
  { id: "recent", label: "Recientes" },
  { id: "year", label: "Año" },
  { id: "az", label: "A-Z" },
] as const;
const SORT_LABEL: Record<string, string> = { default: "Por defecto", recent: "Recientes", year: "Año", az: "A-Z" };

function GridScreen({
  title, count, categories, category, onCategory, query, onQuery, items, onPick, sortMode, onSortChange, genres, genre, onGenre, langs, lang, onLang, rails, onPickId, onMore, pickedId,
}: {
  title: string;
  count: number;
  categories: { id: string; name: string }[];
  category: string | null;
  onCategory: (c: string | null) => void;
  query: string;
  onQuery: (q: string) => void;
  items: GridData[];
  onPick: (index: number) => void;
  sortMode: string;
  onSortChange: (m: string) => void;
  genres: string[];
  genre: string | null;
  onGenre: (g: string | null) => void;
  langs: { id: string; label: string; n: number }[];
  lang: string | null;
  onLang: (l: string | null) => void;
  /** Vista por filas estilo Netflix (null = grilla clásica). */
  rails: Rail[] | null;
  onPickId: (id: string) => void;
  onMore: (m: RailMore) => void;
  /** Última tarjeta abierta: al volver de la ficha se la deja a la vista. */
  pickedId?: string;
}) {
  // "Ver más": al cambiar a la grilla, el foco va a su primera tarjeta.
  const focusFirst = useRef(false);
  useEffect(() => {
    if (!focusFirst.current || !items.length) return;
    focusFirst.current = false;
    focusWhenReady(`GRD_${items[0].id}`, 40);
  }, [items]);
  const more = (m: RailMore) => { focusFirst.current = true; onMore(m); };
  // Volver de una ficha: fila de la tarjeta abierta, para que se monte y
  // reciba el foco (la grilla y las filas están virtualizadas).
  const pickedRow = useMemo(() => {
    if (!pickedId) return undefined;
    if (rails) { const r = rails.findIndex((x) => x.items.some((it) => it.id === pickedId)); return r >= 0 ? r : undefined; }
    const i = items.findIndex((it) => it.id === pickedId);
    return i >= 0 ? Math.floor(i / 6) : undefined;
  }, [pickedId, rails, items]);
  // Menú de orden: lista desplegable (OK abre, ↑↓ elige, OK aplica, Back cierra).
  const [sortOpen, setSortOpen] = useState(false);
  useBack(() => { setSortOpen(false); focusWhenReady("GRD_SORT"); }, sortOpen);
  const openSort = () => {
    setSortOpen(true);
    setGenreOpen(false);
    setLangOpen(false);
    focusWhenReady(`SORT_${sortMode}`);
  };
  const pickSort = (m: string) => {
    onSortChange(m);
    setSortOpen(false);
    focusWhenReady("GRD_SORT");
  };
  // Menú de género (Comedia, Familia…): mismo patrón que el de orden.
  const [genreOpen, setGenreOpen] = useState(false);
  useBack(() => { setGenreOpen(false); focusWhenReady("GRD_GENRE"); }, genreOpen);
  const openGenre = () => {
    setGenreOpen(true);
    setSortOpen(false);
    setLangOpen(false);
    focusWhenReady(genre ? `GEN_${genre}` : "GEN__all");
  };
  const pickGenre = (g: string | null) => {
    onGenre(g);
    setGenreOpen(false);
    focusWhenReady("GRD_GENRE");
  };
  // Menú de idioma: mismo patrón.
  const [langOpen, setLangOpen] = useState(false);
  useBack(() => { setLangOpen(false); focusWhenReady("GRD_LANG"); }, langOpen);
  const openLang = () => {
    setLangOpen(true);
    setSortOpen(false);
    setGenreOpen(false);
    focusWhenReady(lang !== null ? `LNG_${lang || "none"}` : "LNG__all");
  };
  const pickLang = (l: string | null) => {
    onLang(l);
    setLangOpen(false);
    focusWhenReady("GRD_LANG");
  };
  const langLabel = lang === null ? "Idioma" : langs.find((l) => l.id === lang)?.label ?? "Idioma";
  // Filas de a 6 para virtualizar la grilla (solo se montan las visibles).
  const rows = useMemo(() => {
    const r: GridData[][] = [];
    for (let i = 0; i < items.length; i += 6) r.push(items.slice(i, i + 6));
    return r;
  }, [items]);
  return (
    <div className="grd">
      <div className="grd-h">
        <div className="grd-htitle"><span className="grd-title">{title}</span><span className="grd-count">{count.toLocaleString()} títulos</span></div>
        {/* Siempre visible: si el proveedor no manda géneros en la lista
            (muchos no lo hacen para películas), el menú lo explica. */}
        <div className="grd-sortwrap">
          <FocusableButton focusKey="GRD_GENRE" className={`grd-sort ${genre ? "onfilter" : ""}`} onEnterPress={openGenre}>
            <Icon name="theater_comedy" /> {genre ?? "Género"}
          </FocusableButton>
          {genreOpen ? (
            <FocusZone zone="grd:genre" className="sort-pop genres scroll">
              {genres.length ? (
                <FocusableButton focusKey="GEN__all" className={`sort-item ${genre === null ? "on" : ""}`} onEnterPress={() => pickGenre(null)}>
                  <span className="sort-check"><Icon name="check" /></span> Todos
                </FocusableButton>
              ) : (
                <FocusableButton focusKey="GEN__all" className="sort-item sort-note" onEnterPress={() => pickGenre(null)}>
                  Tu proveedor no manda el género de {title.toLowerCase()} en la lista, así que no se puede filtrar por género.
                </FocusableButton>
              )}
              {genres.map((g) => (
                <FocusableButton key={g} focusKey={`GEN_${g}`} className={`sort-item ${genre === g ? "on" : ""}`} onEnterPress={() => pickGenre(g)}>
                  <span className="sort-check"><Icon name="check" /></span> {g}
                </FocusableButton>
              ))}
            </FocusZone>
          ) : null}
        </div>
        <div className="grd-sortwrap">
          <FocusableButton focusKey="GRD_LANG" className={`grd-sort ${lang !== null ? "onfilter" : ""}`} onEnterPress={openLang}>
            <Icon name="translate" /> {langLabel}
          </FocusableButton>
          {langOpen ? (
            <FocusZone zone="grd:lang" className="sort-pop genres scroll">
              {langs.length ? (
                <FocusableButton focusKey="LNG__all" className={`sort-item ${lang === null ? "on" : ""}`} onEnterPress={() => pickLang(null)}>
                  <span className="sort-check"><Icon name="check" /></span> Todos
                </FocusableButton>
              ) : (
                <FocusableButton focusKey="LNG__all" className="sort-item sort-note" onEnterPress={() => pickLang(null)}>
                  Los nombres de tu proveedor no dicen el idioma, así que no se puede filtrar por idioma.
                </FocusableButton>
              )}
              {langs.map((l) => (
                <FocusableButton key={l.id || "none"} focusKey={`LNG_${l.id || "none"}`} className={`sort-item ${lang === l.id ? "on" : ""}`} onEnterPress={() => pickLang(l.id)}>
                  <span className="sort-check"><Icon name="check" /></span> {l.label} <span className="sort-n">{l.n.toLocaleString()}</span>
                </FocusableButton>
              ))}
            </FocusZone>
          ) : null}
        </div>
        <div className="grd-sortwrap">
          <FocusableButton focusKey="GRD_SORT" className="grd-sort" onEnterPress={openSort}>
            <Icon name="swap_vert" /> {SORT_LABEL[sortMode]}
          </FocusableButton>
          {sortOpen ? (
            <FocusZone zone="grd:sort" className="sort-pop">
              {SORT_OPTIONS.map((o) => (
                <FocusableButton key={o.id} focusKey={`SORT_${o.id}`} className={`sort-item ${sortMode === o.id ? "on" : ""}`} onEnterPress={() => pickSort(o.id)}>
                  <span className="sort-check"><Icon name="check" /></span> {o.label}
                </FocusableButton>
              ))}
            </FocusZone>
          ) : null}
        </div>
        <div className="grd-search">
          <Icon name="search" />
          <FocusableInput focusKey="SEARCH_IN" value={query} onChange={onQuery} placeholder={`Buscar ${title.toLowerCase()}…`}
            onDone={() => {
              // Terminó de escribir: a los resultados (sin búsqueda, Volver sale como siempre).
              if (!query.trim() || !items.length) return false;
              focusWhenReady(`GRD_${items[0].id}`);
            }} />
        </div>
      </div>
      {/* "scroll": la fila se desliza con el foco (sin eso el foco avanzaba
          por categorías que quedaban fuera de la pantalla, invisibles). */}
      <div className="grd-chips scroll">
        <FocusableButton focusKey="CAT_0" className={`chip ${category === null ? "on" : ""}`} onEnterPress={() => onCategory(null)}>Todas</FocusableButton>
        {categories.map((c) => (
          <FocusableButton key={c.id} className={`chip ${category === c.name ? "on" : ""}`} onEnterPress={() => onCategory(c.name)}>{c.name}</FocusableButton>
        ))}
      </div>
      {rails ? (
        /* Vista por filas estilo Netflix: Novedades, Porque viste y categorías. */
        <VirtualList
          className="grd-scroll scroll"
          items={rails}
          estRowHeight={332}
          overscan={2}
          scrollToIndex={pickedRow}
          getKey={(r) => r.title}
          renderRow={(r, ri) => (
            <div className="vr-row">
              <div className="vr-h">{r.title}</div>
              <FocusZone zone={`vr:${ri}`} className="vr-scroll scroll">
                {r.items.map((it) => (
                  <FocusableButton key={it.id} focusKey={`VR_${ri}_${it.id}`} className="vr-card" onEnterPress={() => onPickId(it.id)}>
                    <div className="vr-poster">
                      {it.posterUrl ? <PosterImg src={it.posterUrl} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} /> : <div className="poster-ph">{initials(it.name)}</div>}
                      {it.rating ? <div className="poster-rate"><Icon name="star" size={15} /> {it.rating}</div> : null}
                      {it.badge ? <div className="poster-ver">{it.badge}</div> : null}
                    </div>
                    <div className="vr-name">{it.name}</div>
                  </FocusableButton>
                ))}
                {r.more ? (
                  <FocusableButton key="__more" focusKey={`VR_${ri}_more`} className="vr-card vr-more" onEnterPress={() => more(r.more!)}
                    onArrowPress={(d) => d !== "right"}>
                    <div className="vr-poster vr-more-box"><Icon name="arrow_forward" size={44} /><span>Ver más</span></div>
                    <div className="vr-name">{r.more.kind === "cat" ? "Toda la categoría" : "Todo por recientes"}</div>
                  </FocusableButton>
                ) : null}
              </FocusZone>
            </div>
          )}
        />
      ) : items.length === 0 ? (
        <div className="grd-scroll"><div className="grd-empty">Sin resultados{query ? ` para «${query}»` : ""}</div></div>
      ) : (
        <VirtualList
          className="grd-scroll scroll"
          items={rows}
          estRowHeight={470}
          overscan={3}
          scrollToIndex={pickedRow}
          getKey={(_r, i) => `row-${i}`}
          renderRow={(row, i) => (
            <div className="grd-row">
              {row.map((it, j) => (
                <FocusableButton key={it.id} focusKey={`GRD_${it.id}`} className="poster" onEnterPress={() => onPick(i * 6 + j)}>
                  <div className="poster-img">
                    {it.posterUrl ? <PosterImg src={it.posterUrl} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} /> : <div className="poster-ph">{initials(it.name)}</div>}
                    {it.rating ? <div className="poster-rate"><Icon name="star" size={15} /> {it.rating}</div> : null}
                    {it.badge ? <div className="poster-ver">{it.badge}</div> : null}
                    <div className="poster-meta">
                      <div className="poster-name">{it.name}</div>
                      {it.year || it.genre ? <div className="poster-year">{[it.year, it.genre].filter(Boolean).join(" · ")}</div> : null}
                    </div>
                  </div>
                </FocusableButton>
              ))}
            </div>
          )}
        />
      )}
    </div>
  );
}

/**
 * Lista de canales flotante sobre la pantalla completa (estilo TiviMate):
 * elegís otro canal mirando el actual. OK sintoniza, Back cierra.
 */
function ChannelListOverlay({
  channels, numbers, selectedId, epgByChannel, epgOffMs, onPick, onClose,
}: {
  channels: Channel[];
  numbers: Map<string, number>;
  selectedId: string;
  epgByChannel: unknown;
  epgOffMs: number;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  useBack(() => { onClose(); });
  const selIdx = useMemo(() => channels.findIndex((c) => c.id === selectedId), [channels, selectedId]);
  useEffect(() => { focusWhenReady(`CHL_${selectedId}`, 30); }, [selectedId]);
  return (
    <div className="fs-chlist">
      <div className="fs-chlist-h">Canales · {channels.length}</div>
      <FocusZone zone="fs:chlist" className="fs-chlist-body">
        <VirtualList
          className="fs-chlist-vp scroll"
          items={channels}
          estRowHeight={64}
          overscan={10}
          scrollToIndex={selIdx}
          getKey={(c) => c.id}
          renderRow={(c) => {
            const nowP = findNowPlaying(epgByChannel as never, c.tvgId, epgOffMs);
            return (
              <FocusableButton
                focusKey={`CHL_${c.id}`}
                className={`fs-ch ${c.id === selectedId ? "sel" : ""}`}
                onEnterPress={() => onPick(c.id)}
              >
                <span className="fs-ch-num mono">{numbers.get(c.id) ?? "—"}</span>
                <span className="fs-ch-mid">
                  <div className="fs-ch-name">{c.name}</div>
                  {nowP ? <div className="fs-ch-now">{nowP.title}</div> : null}
                </span>
                {c.id === selectedId ? <Icon name="play_arrow" /> : null}
              </FocusableButton>
            );
          }}
        />
      </FocusZone>
      <div className="fs-chlist-hint">OK sintoniza · Volver cierra</div>
    </div>
  );
}

// ===================== FAVORITOS =====================
const FAV_FILTERS: { id: string; label: string; kind: string | null }[] = [
  { id: "all", label: "Todos", kind: null },
  { id: "live", label: "En vivo", kind: "live" },
  { id: "movie", label: "Películas", kind: "movie" },
  { id: "series", label: "Series", kind: "series-episode" },
];
function favBadge(kind: string) { return kind === "live" ? "live" : kind === "movie" ? "movie" : "series"; }
function favBadgeLabel(kind: string) { return kind === "live" ? "EN VIVO" : kind === "movie" ? "PELÍCULA" : "SERIE"; }

function FavScreen({ favorites, onOpen, onToggle }: {
  favorites: { id: string; name: string; streamUrl: string; logoUrl?: string; kind: string; meta?: string }[];
  onOpen: (f: { id: string; name: string; kind: string }) => void;
  onToggle: (i: { id: string; name: string; streamUrl: string; logoUrl?: string; kind: "live" | "movie" | "series-episode" }) => void;
}) {
  const [filter, setFilter] = useState("all");
  const kind = FAV_FILTERS.find((f) => f.id === filter)?.kind ?? null;
  const shown = kind ? favorites.filter((f) => f.kind === kind) : favorites;
  return (
    <div className="grd">
      <div className="grd-h"><div className="grd-htitle"><span className="grd-title">Favoritos</span><span className="grd-count">{favorites.length} guardados</span></div></div>
      <div className="grd-chips">
        {FAV_FILTERS.map((f, i) => (
          <FocusableButton key={f.id} focusKey={i === 0 ? "CAT_0" : undefined} className={`chip ${filter === f.id ? "on" : ""}`} onEnterPress={() => setFilter(f.id)}>{f.label}</FocusableButton>
        ))}
      </div>
      <div className="fav-list scroll">
        {shown.length === 0 ? <div className="grd-empty">Sin favoritos</div> : shown.map((f) => (
          <FocusableButton key={f.id} className="fav-row" onEnterPress={() => onOpen(f)}>
            <span className={`fav-badge ${favBadge(f.kind)}`}>{favBadgeLabel(f.kind)}</span>
            <span className="fav-thumb">{f.logoUrl ? <img src={f.logoUrl} alt="" loading="lazy" decoding="async" style={{ width: "100%", height: "100%", objectFit: "contain", borderRadius: 10 }} /> : initials(f.name)}</span>
            <span className="fav-mid"><div className="fav-name">{f.name}</div><div className="fav-meta">{f.meta || favBadgeLabel(f.kind)}</div></span>
            <span className="fav-star" onClick={(e) => { e.stopPropagation(); onToggle({ id: f.id, name: f.name, streamUrl: f.streamUrl, logoUrl: f.logoUrl, kind: f.kind as "live" | "movie" | "series-episode" }); }}><Icon name="star" /></span>
            <Icon name="play_circle" className="fav-go" />
          </FocusableButton>
        ))}
      </div>
    </div>
  );
}
