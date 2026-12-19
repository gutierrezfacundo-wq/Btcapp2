import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FocusContext, useFocusable } from "@noriginmedia/norigin-spatial-navigation";
import { useAppStore } from "../store/useAppStore";
import {
  browsableCatalogs, fetchCatalog, searchableCatalogs,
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
import { useBack } from "../navigation/backStack";
import { focusWhenReady, restoreFocus } from "../navigation/focusMemory";

interface Row { key: string; title: string; items: MetaPreview[] | null; error?: boolean }

/** Filas como máximo en la portada (un complemento puede traer decenas de catálogos). */
const MAX_ROWS = 16;
const TYPE_LABEL: Record<string, string> = { movie: "Películas", series: "Series", tv: "TV", channel: "Canales" };

let lastQuery = "";

function initials(s: string) {
  return s.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

/** Pide varios catálogos con pocas conexiones a la vez y va completando las filas. */
function useRows(defs: { key: string; title: string; addon: InstalledAddon; cat: ManifestCatalog; extra?: Record<string, string> }[]) {
  const [rows, setRows] = useState<Row[]>([]);
  const sig = defs.map((d) => d.key + JSON.stringify(d.extra ?? {})).join("|");
  useEffect(() => {
    let alive = true;
    setRows(defs.map((d) => ({ key: d.key, title: d.title, items: null })));
    const queue = defs.map((d, i) => ({ d, i }));
    const worker = async () => {
      for (let job = queue.shift(); job && alive; job = queue.shift()) {
        const { d, i } = job;
        let items: MetaPreview[] = [];
        let error = false;
        try { items = (await fetchCatalog(d.addon, d.cat, d.extra)).slice(0, 40); } catch { error = true; }
        if (!alive) return;
        setRows((cur) => cur.map((r, j) => (j === i ? { ...r, items, error } : r)));
      }
    };
    for (let w = 0; w < 4; w++) void worker();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return rows;
}

export function Explore() {
  const navigate = useNavigate();
  const railNav = useRailNav();
  const addons = useAppStore((s) => s.addons);
  const kidsMode = useAppStore((s) => s.kidsMode);
  const kidsStremio = useAppStore((s) => s.kidsStremio);
  const [query, setQuery] = useState(lastQuery);
  const [debounced, setDebounced] = useState(lastQuery.trim());
  useEffect(() => {
    lastQuery = query;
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
        out.push({ key: `${a.base}|${c.type}|${c.id}`, title: `${c.name ?? c.id} · ${TYPE_LABEL[c.type] ?? c.type}`, addon: a, cat: c });
      }
    }
    return out;
  }, [addons]);
  const searchDefs = useMemo(() => {
    if (debounced.length < 2) return [];
    const out: { key: string; title: string; addon: InstalledAddon; cat: ManifestCatalog; extra: Record<string, string> }[] = [];
    for (const a of addons) {
      for (const c of searchableCatalogs(a)) {
        out.push({ key: `s|${a.base}|${c.type}|${c.id}`, title: `${TYPE_LABEL[c.type] ?? c.type} · ${a.manifest.name}`, addon: a, cat: c, extra: { search: debounced } });
      }
    }
    return out;
  }, [addons, debounced]);
  const searching = !kidsMode && debounced.length >= 2;
  const fetched = useRows(kidsMode ? [] : searching ? searchDefs : homeDefs);
  // Modo Felix: solo lo marcado como apto, sin buscador ni complementos.
  const kidsRows = useMemo((): Row[] => (["movie", "series"] as const).map((t) => ({
    key: `kids|${t}`,
    title: `Para Felix · ${TYPE_LABEL[t]}`,
    items: kidsStremio.filter((x) => x.type === t).map((x) => ({ id: x.id, type: x.type, name: x.name, poster: x.poster })),
  })), [kidsStremio]);
  const rows = kidsMode ? kidsRows : fetched;
  const shown = rows.filter((r) => r.items === null || r.items.length > 0);

  // Al volver de una ficha: foco en la tarjeta abierta; si no, al buscador.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const firstKids = kidsMode ? kidsStremio[0] : undefined;
    restoreFocus("explore", kidsMode ? (firstKids ? `EX_0_${kidsStremio.find((x) => x.type === "movie")?.id ?? firstKids.id}` : "RAIL_explore")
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
        <TopBar title="Explorar" />
        <div className="a-body">
          <Rail active="explore" onSelect={railNav} />
          <div className="a-screen">
            <div className="grd">
              <div className="grd-h">
                <div className="grd-htitle"><span className="grd-title">Explorar</span>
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
                    <FocusableInput focusKey="EXP_SEARCH" value={query} onChange={setQuery} placeholder="Buscar películas y series…"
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
                <FocusZone zone="explore" className="grd-scroll scroll">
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
              )}
            </div>
          </div>
        </div>
        <Hints items={[{ k: "↕↔", label: "Navegar" }, { k: "OK", label: "Abrir" }, { k: "Esc", label: "Volver" }]} />
      </div>
    </FocusContext.Provider>
  );
}
