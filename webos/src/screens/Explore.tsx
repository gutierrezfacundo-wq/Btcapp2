import { useEffect, useMemo, useRef, useState } from "react";
import { useAddonRows as useRows, type AddonRow as Row } from "../hooks/useAddonRows";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FocusContext, useFocusable } from "@noriginmedia/norigin-spatial-navigation";
import { useAppStore } from "../store/useAppStore";
import {
  browsableCatalogs, searchableCatalogs,
  type InstalledAddon, type ManifestCatalog, type MetaPreview,
} from "../data/stremio";
import { FocusableButton } from "../components/FocusableButton";
import { FocusableInput } from "../components/FocusableInput";
import { FocusZone } from "../components/FocusZone";
import { Icon } from "../components/Icon";
import { PosterImg } from "../components/PosterImg";
import { Rail } from "../components/Rail";
import { TopBar } from "../components/TopBar";
import { Hints } from "../components/Hints";
import { useRailNav } from "../hooks/useRailNav";
import { ExploreFilters } from "../components/ExploreFilters";
import { useBack } from "../navigation/backStack";
import { focusWhenReady, restoreFocus } from "../navigation/focusMemory";


/** Filas como máximo en la portada (un complemento puede traer decenas de catálogos). */
const MAX_ROWS = 16;
const TYPE_LABEL: Record<string, string> = { movie: "Películas", series: "Series", tv: "TV", channel: "Canales" };

/** Búsqueda que se conserva al volver de una ficha (por pantalla: todo / películas / series). */
const lastQuery: Record<string, string> = {};

function initials(s: string) {
  return s.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

export function Explore() {
  const navigate = useNavigate();
  const railNav = useRailNav();
  const addons = useAppStore((s) => s.addons);
  const kidsMode = useAppStore((s) => s.kidsMode);
  const kidsStremio = useAppStore((s) => s.kidsStremio);
  // ?type=movie|series: Películas o Series cuando salen de Explorar (Ajustes).
  const [params] = useSearchParams();
  const only = params.get("type") === "movie" || params.get("type") === "series" ? params.get("type")! : null;
  const qKey = only ?? "all";
  const [query, setQuery] = useState(lastQuery[qKey] ?? "");
  const [debounced, setDebounced] = useState((lastQuery[qKey] ?? "").trim());
  useEffect(() => {
    lastQuery[qKey] = query;
    const t = window.setTimeout(() => setDebounced(query.trim()), 500);
    return () => window.clearTimeout(t);
  }, [query]);

  const { ref, focusKey } = useFocusable({ trackChildren: true, focusKey: "EXPLORE" });
  useBack(() => { navigate("/hub"); });

  const homeDefs = useMemo(() => {
    const out: { key: string; title: string; addon: InstalledAddon; cat: ManifestCatalog }[] = [];
    for (const a of addons) {
      for (const c of browsableCatalogs(a)) {
        if (out.length >= MAX_ROWS) break;
        if (only && c.type !== only) continue;
        out.push({ key: `${a.base}|${c.type}|${c.id}`, title: `${c.name ?? c.id} · ${TYPE_LABEL[c.type] ?? c.type}`, addon: a, cat: c });
      }
    }
    return out;
  }, [addons, only]);
  const searchDefs = useMemo(() => {
    if (debounced.length < 2) return [];
    const out: { key: string; title: string; addon: InstalledAddon; cat: ManifestCatalog; extra: Record<string, string> }[] = [];
    for (const a of addons) {
      for (const c of searchableCatalogs(a)) {
        if (only && c.type !== only) continue;
        out.push({ key: `s|${a.base}|${c.type}|${c.id}`, title: `${TYPE_LABEL[c.type] ?? c.type} · ${a.manifest.name}`, addon: a, cat: c, extra: { search: debounced } });
      }
    }
    return out;
  }, [addons, debounced, only]);
  const searching = !kidsMode && debounced.length >= 2;
  const fetched = useRows(kidsMode ? [] : searching ? searchDefs : homeDefs);
  // Modo Felix: solo lo marcado como apto, sin buscador ni complementos.
  const kidsRows = useMemo((): Row[] => (["movie", "series"] as const).filter((t) => !only || t === only).map((t) => ({
    key: `kids|${t}`,
    title: `Para Felix · ${TYPE_LABEL[t]}`,
    items: kidsStremio.filter((x) => x.type === t).map((x) => ({ id: x.id, type: x.type, name: x.name, poster: x.poster })),
  })), [kidsStremio, only]);
  const rows = kidsMode ? kidsRows : fetched;
  const shown = rows.filter((r) => r.items === null || r.items.length > 0);

  // Al volver de una ficha: foco en la tarjeta abierta; si no, al buscador.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const firstKids = kidsMode ? kidsStremio[0] : undefined;
    const kidsFirst = kidsStremio.find((x) => (only ? x.type === only : x.type === "movie")) ?? (only ? undefined : firstKids);
    restoreFocus(`explore:${qKey}`, kidsMode ? (kidsFirst ? `EX_0_${kidsFirst.id}` : "RAIL_explore")
      : addons.length ? "EXP_SEARCH" : "EXP_ADDONS");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (m: MetaPreview) => {
    navigate(`/meta/${encodeURIComponent(m.type)}/${encodeURIComponent(m.id)}?name=${encodeURIComponent(m.name)}`);
  };

  const firstCard = shown.find((r) => r.items?.length)?.items?.[0];

  return (
    <FocusContext.Provider value={focusKey}>
      <div className="ascreen" ref={ref}>
        <TopBar title={only ? TYPE_LABEL[only] : "Explorar"} />
        <div className="a-body">
          <Rail active={only === "movie" ? "movies" : only === "series" ? "series" : "explore"} onSelect={railNav} />
          <div className="a-screen">
            <div className="grd">
              <div className="grd-h">
                <div className="grd-htitle"><span className="grd-title">{only ? TYPE_LABEL[only] : "Explorar"}</span>
                  <span className="grd-count">{addons.length} complemento{addons.length === 1 ? "" : "s"}</span></div>
                {!kidsMode ? (
                  <div className="grd-sortwrap">
                    <FocusableButton focusKey="EXP_ADDONS" className="grd-sort" onEnterPress={() => navigate("/addons")}>
                      <Icon name="extension" /> Complementos
                    </FocusableButton>
                  </div>
                ) : null}
                {addons.length && !kidsMode ? (
                  <div className="grd-search">
                    <Icon name="search" />
                    <FocusableInput focusKey="EXP_SEARCH" value={query} onChange={setQuery} placeholder={only === "movie" ? "Buscar películas…" : only === "series" ? "Buscar series…" : "Buscar películas y series…"}
                      onDone={() => {
                        if (!firstCard) return false;
                        focusWhenReady(`EX_0_${firstCard.id}`);
                      }} />
                  </div>
                ) : null}
              </div>
              {kidsMode && !shown.length ? (
                <div className="grd-scroll"><div className="grd-empty">Todavía no hay películas ni series de Explorar marcadas para Felix.</div></div>
              ) : !addons.length ? (
                <div className="grd-scroll"><div className="grd-empty">
                  Todavía no agregaste complementos. Entrá a <b>Complementos</b> para sumar catálogos y fuentes.
                </div></div>
              ) : !shown.length ? (
                <div className="grd-scroll"><div className="grd-empty">
                  {searching ? `Sin resultados para «${debounced}»` : "Tus complementos no traen catálogos para mostrar."}
                </div></div>
              ) : (
                <MaybeFilters on={!!only && !kidsMode && !searching} addons={addons} type={only as "movie" | "series"} onOpen={open}>
                <FocusZone zone={`explore:${qKey}`} className="grd-scroll scroll">
                  {shown.map((r, ri) => (
                    <div className="vr-row" key={r.key}>
                      <div className="vr-h">{r.title}</div>
                      <FocusZone zone={`exp:${r.key}`} className="vr-scroll scroll">
                        {r.items === null ? (
                          <div className="vr-card"><div className="vr-poster"><div className="poster-ph"><span className="spinner" /></div></div></div>
                        ) : r.items.map((m) => (
                          <FocusableButton key={m.id} focusKey={`EX_${ri}_${m.id}`} className="vr-card" onEnterPress={() => open(m)}>
                            <div className="vr-poster">
                              {m.poster ? <PosterImg src={m.poster} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} /> : <div className="poster-ph">{initials(m.name)}</div>}
                              {m.imdbRating ? <div className="poster-rate"><Icon name="star" size={15} /> {m.imdbRating}</div> : null}
                            </div>
                            <div className="vr-name">{m.name}{m.releaseInfo ? ` (${m.releaseInfo})` : ""}</div>
                          </FocusableButton>
                        ))}
                      </FocusZone>
                    </div>
                  ))}
                </FocusZone>
                </MaybeFilters>
              )}
            </div>
          </div>
        </div>
        <Hints items={[{ k: "↕↔", label: "Navegar" }, { k: "OK", label: "Abrir" }, { k: "Esc", label: "Volver" }]} />
      </div>
    </FocusContext.Provider>
  );
}

/** Filtros (género, año, orden) solo en Películas / Series, sin búsqueda ni modo Felix. */
function MaybeFilters({ on, addons, type, onOpen, children }: {
  on: boolean; addons: InstalledAddon[]; type: "movie" | "series"; onOpen: (m: MetaPreview) => void; children: React.ReactNode;
}) {
  return on ? <ExploreFilters addons={addons} type={type} onOpen={onOpen}>{children}</ExploreFilters> : <>{children}</>;
}
