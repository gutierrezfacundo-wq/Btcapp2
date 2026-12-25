import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  browsableCatalogs, extraOptions, fetchCatalog, isYearList, supportsSkip, yearCatalog,
  type InstalledAddon, type ManifestCatalog, type MetaPreview,
} from "../data/stremio";
import { FocusableButton } from "./FocusableButton";
import { FocusZone } from "./FocusZone";
import { Icon } from "./Icon";
import { PosterImg } from "./PosterImg";
import { useBack } from "../navigation/backStack";
import { focusWhenReady } from "../navigation/focusMemory";

// Filtros de Películas / Series cuando salen de Explorar: lista (Populares,
// Destacados…), género, año de salida y orden. Salen de lo que ofrece cada
// catálogo del complemento (Cinemeta trae géneros y un catálogo por año).

type Sort = "default" | "new" | "rating";
const SORT_LABEL: Record<Sort, string> = { default: "Como viene", new: "Más nuevas primero", rating: "Mejor puntuadas" };

interface Filters { list: number; genre: string | null; year: string | null; sort: Sort }
/** Se conservan al volver de una ficha (por tipo). */
const memory: Record<string, Filters> = {};

function initials(s: string) {
  return s.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

const yearOf = (m: MetaPreview) => Number(/(19|20)\d\d/.exec(m.releaseInfo ?? "")?.[0] ?? 0);

/** Botón con menú desplegable (mismo patrón que Género / Orden de la lista IPTV). */
function Menu({ id, label, icon, active, options, selected, onPick }: {
  id: string; label: string; icon: string; active: boolean;
  options: { id: string; label: string }[]; selected: string; onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  useBack(() => { setOpen(false); focusWhenReady(`FLT_${id}`); }, open);
  return (
    <div className="grd-sortwrap">
      <FocusableButton focusKey={`FLT_${id}`} className={`grd-sort ${active ? "onfilter" : ""}`}
        onEnterPress={() => { setOpen(true); focusWhenReady(`FLT_${id}_${selected}`); }}>
        <Icon name={icon} /> {label}
      </FocusableButton>
      {open ? (
        <FocusZone zone={`flt:${id}`} className="sort-pop genres scroll" style={{ left: 0, right: "auto" }}>
          {options.map((o) => (
            <FocusableButton key={o.id} focusKey={`FLT_${id}_${o.id}`} className={`sort-item ${selected === o.id ? "on" : ""}`}
              onEnterPress={() => { onPick(o.id); setOpen(false); focusWhenReady(`FLT_${id}`); }}>
              <span className="sort-check"><Icon name="check" /></span> {o.label}
            </FocusableButton>
          ))}
        </FocusZone>
      ) : null}
    </div>
  );
}

/**
 * Barra de filtros + resultados. Sin filtros puestos muestra `children` (las
 * filas de siempre); con alguno, una grilla con lo que devuelve el catálogo.
 */
export function ExploreFilters({ addons, type, onOpen, children }: {
  addons: InstalledAddon[];
  type: "movie" | "series";
  onOpen: (m: MetaPreview) => void;
  children: ReactNode;
}) {
  const lists = useMemo(() => {
    const out: { addon: InstalledAddon; cat: ManifestCatalog }[] = [];
    for (const a of addons) for (const c of browsableCatalogs(a)) if (c.type === type) out.push({ addon: a, cat: c });
    return out;
  }, [addons, type]);
  const years = useMemo(() => {
    for (const a of addons) {
      const c = yearCatalog(a, type);
      if (c) return { addon: a, cat: c, options: extraOptions(c, "genre") };
    }
    return null;
  }, [addons, type]);

  const [f, setF] = useState<Filters>(() => memory[type] ?? { list: 0, genre: null, year: null, sort: "default" });
  useEffect(() => { memory[type] = f; }, [f, type]);
  const list = lists[Math.min(f.list, Math.max(0, lists.length - 1))];
  const genres = list ? extraOptions(list.cat, "genre").filter((g) => !isYearList([g])) : [];
  const active = f.list !== 0 || f.genre !== null || f.year !== null || f.sort !== "default";

  // Qué catálogo pedir: el del año si se eligió uno, si no la lista con su género.
  const source = f.year && years
    ? { addon: years.addon, cat: years.cat, extra: { genre: f.year } as Record<string, string> }
    : list ? { addon: list.addon, cat: list.cat, extra: (f.genre ? { genre: f.genre } : {}) as Record<string, string> } : null;
  const sourceKey = source ? `${source.addon.base}|${source.cat.id}|${JSON.stringify(source.extra)}` : "";

  const [items, setItems] = useState<MetaPreview[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!active || !source) return;
    let alive = true;
    setItems(null);
    fetchCatalog(source.addon, source.cat, source.extra)
      .then((r) => { if (alive) { setItems(r); setMore(supportsSkip(source.cat) && r.length > 0); } })
      .catch(() => { if (alive) { setItems([]); setMore(false); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sourceKey]);
  const loadMore = async () => {
    if (!source || !items || busy) return;
    setBusy(true);
    try {
      const r = await fetchCatalog(source.addon, source.cat, { ...source.extra, skip: String(items.length) });
      const seen = new Set(items.map((x) => x.id));
      const add = r.filter((x) => !seen.has(x.id));
      setItems([...items, ...add]);
      setMore(add.length > 0);
    } catch { setMore(false); } finally { setBusy(false); }
  };

  const shown = useMemo(() => {
    if (!items) return null;
    if (f.sort === "new") return [...items].sort((a, b) => yearOf(b) - yearOf(a));
    if (f.sort === "rating") return [...items].sort((a, b) => (Number(b.imdbRating) || 0) - (Number(a.imdbRating) || 0));
    return items;
  }, [items, f.sort]);

  if (!lists.length && !years) return <>{children}</>;
  return (
    <>
      <FocusZone zone={`flt:${type}`} className="grd-filters">
        {lists.length > 1 ? (
          <Menu id="list" icon="list" label={list ? list.cat.name ?? list.cat.id : "Lista"} active={f.list !== 0}
            options={lists.map((l, i) => ({ id: String(i), label: `${l.cat.name ?? l.cat.id}${addons.length > 1 ? ` · ${l.addon.manifest.name}` : ""}` }))}
            selected={String(f.list)} onPick={(id) => setF({ ...f, list: Number(id), genre: null, year: null })} />
        ) : null}
        {genres.length ? (
          <Menu id="genre" icon="theater_comedy" label={f.genre ?? "Género"} active={f.genre !== null}
            options={[{ id: "__all", label: "Todos" }, ...genres.map((g) => ({ id: g, label: g }))]}
            selected={f.genre ?? "__all"} onPick={(id) => setF({ ...f, genre: id === "__all" ? null : id, year: null })} />
        ) : null}
        {years ? (
          <Menu id="year" icon="calendar_month" label={f.year ?? "Año"} active={f.year !== null}
            options={[{ id: "__all", label: "Todos" }, ...years.options.map((y) => ({ id: y, label: y }))]}
            selected={f.year ?? "__all"} onPick={(id) => setF({ ...f, year: id === "__all" ? null : id, genre: null })} />
        ) : null}
        <Menu id="sort" icon="swap_vert" label={SORT_LABEL[f.sort]} active={f.sort !== "default"}
          options={(Object.keys(SORT_LABEL) as Sort[]).map((s) => ({ id: s, label: SORT_LABEL[s] }))}
          selected={f.sort} onPick={(id) => setF({ ...f, sort: id as Sort })} />
        {active ? (
          <FocusableButton focusKey="FLT_clear" className="grd-sort" onEnterPress={() => setF({ list: 0, genre: null, year: null, sort: "default" })}>
            <Icon name="filter_alt_off" /> Quitar filtros
          </FocusableButton>
        ) : null}
      </FocusZone>
      {!active ? children : shown === null ? (
        <div className="grd-scroll"><div className="grd-empty"><span className="spinner" style={{ display: "inline-block", verticalAlign: "middle", marginRight: 10 }} /> Cargando…</div></div>
      ) : !shown.length ? (
        <div className="grd-scroll"><div className="grd-empty">No hay títulos con esos filtros.</div></div>
      ) : (
        <FocusZone zone={`flt:grid:${type}`} className="grd-scroll scroll">
          <div className="flt-grid">
            {shown.map((m) => (
              <FocusableButton key={m.id} focusKey={`FG_${m.id}`} className="vr-card" onEnterPress={() => onOpen(m)}>
                <div className="vr-poster">
                  {m.poster ? <PosterImg src={m.poster} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} /> : <div className="poster-ph">{initials(m.name)}</div>}
                  {m.imdbRating ? <div className="poster-rate"><Icon name="star" size={15} /> {m.imdbRating}</div> : null}
                </div>
                <div className="vr-name">{m.name}{m.releaseInfo ? ` (${m.releaseInfo})` : ""}</div>
              </FocusableButton>
            ))}
            {more ? (
              <FocusableButton focusKey="FG_more" className="vr-card vr-more" onEnterPress={() => void loadMore()}>
                <div className="vr-poster vr-more-box"><Icon name="add" size={44} /><span>{busy ? "Cargando…" : "Cargar más"}</span></div>
                <div className="vr-name">Más resultados</div>
              </FocusableButton>
            ) : null}
          </div>
        </FocusZone>
      )}
    </>
  );
}
