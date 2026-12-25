import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FocusContext, useFocusable } from "@noriginmedia/norigin-spatial-navigation";
import { stremioFavId, useAppStore } from "../store/useAppStore";
import {
  fetchMeta, fetchStreams, magnetOf, runtimeMinutes, sortStreams, streamHeavy, streamKind, streamLang, streamQuality, streamSizeGb, videoLabel,
  type AddonStream, type Meta, type Video,
} from "../data/stremio";
import { DEBRID_NAME, readyHashes, resolveTorrent, type ResolveProgress } from "../data/debrid";
import { encodeB64Url } from "../data/b64url";
import { FocusableButton } from "../components/FocusableButton";
import { FocusZone } from "../components/FocusZone";
import { Icon } from "../components/Icon";
import { Rail } from "../components/Rail";
import { TopBar } from "../components/TopBar";
import { Hints } from "../components/Hints";
import { useRailNav } from "../hooks/useRailNav";
import { useBack } from "../navigation/backStack";
import { focusWhenReady } from "../navigation/focusMemory";

const LANG_BADGE: Record<string, string> = { lat: "LATINO", cast: "CASTELLANO", es: "ESPAÑOL", multi: "MULTI" };
const KIND_BADGE: Record<string, string> = { direct: "DIRECTO", torrent: "TORRENT", external: "WEB", unsupported: "—" };

function initials(s: string) {
  return s.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

/** Ficha de un título de los complementos: datos, episodios y enlaces para ver. */
export function MetaDetail() {
  const { type = "movie", id = "" } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const railNav = useRailNav();
  const addons = useAppStore((s) => s.addons);
  const debrid = useAppStore((s) => s.debrid);
  const debridMain = useAppStore((s) => s.debridMain);
  const setDebrid = useAppStore((s) => s.setDebrid);
  const progress = useAppStore((s) => s.progress);
  const pushHistory = useAppStore((s) => s.pushHistory);
  const prefAudioLang = useAppStore((s) => s.prefAudioLang);
  const kidsMode = useAppStore((s) => s.kidsMode);
  const prefer = kidsMode ? "es" : prefAudioLang;
  const favorites = useAppStore((s) => s.favorites);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const kidsStremio = useAppStore((s) => s.kidsStremio);
  const toggleKidsStremio = useAppStore((s) => s.toggleKidsStremio);
  const favId = stremioFavId(type, id);
  const isFav = favorites.some((f) => f.id === favId);
  const isKidsOk = kidsStremio.some((t) => t.type === type && t.id === id);
  const creds = debridMain ? debrid[debridMain] : undefined;

  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaDone, setMetaDone] = useState(false);
  const name = meta?.name ?? params.get("name") ?? "Título";
  const isSeries = type === "series" || (meta?.videos?.length ?? 0) > 0;
  // Modo Felix: solo lo marcado como apto.
  useEffect(() => { if (kidsMode && !isKidsOk) navigate("/explore", { replace: true }); }, [kidsMode, isKidsOk]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleFav = () => toggleFavorite({
    id: favId, name, streamUrl: "", logoUrl: meta?.poster,
    kind: isSeries ? "series-episode" : "movie",
    meta: [meta?.releaseInfo, (meta?.genres ?? []).slice(0, 2).join(", ")].filter(Boolean).join(" · ") || undefined,
  });

  useEffect(() => {
    let alive = true;
    fetchMeta(addons, type, id).then((m) => { if (alive) { setMeta(m); setMetaDone(true); } });
    return () => { alive = false; };
  }, [addons, type, id]);

  // ===== Temporadas y episodios =====
  const videos = useMemo(() => (meta?.videos ?? []).filter((v) => v.id), [meta]);
  const seasons = useMemo(() => {
    const set = new Set<number>();
    for (const v of videos) set.add(v.season ?? 0);
    // La temporada 0 (especiales) al final.
    return [...set].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
  }, [videos]);
  const epParam = params.get("ep");
  const [season, setSeason] = useState<number | null>(null);
  useEffect(() => {
    if (season !== null || !seasons.length) return;
    const fromEp = epParam ? videos.find((v) => v.id === epParam)?.season : undefined;
    setSeason(fromEp ?? seasons[0]);
  }, [seasons, season, epParam, videos]);
  const seasonVideos = useMemo(
    () => videos.filter((v) => (v.season ?? 0) === season).sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0)),
    [videos, season],
  );

  // ===== Enlaces =====
  /** Episodio elegido (series) o la película. */
  const [video, setVideo] = useState<Video | null>(null);
  const streamId = isSeries ? video?.id ?? null : id;
  const [streams, setStreams] = useState<AddonStream[] | null>(null);
  const [ready, setReady] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!streamId || !metaDone) return;
    let alive = true;
    setStreams(null);
    setReady(new Set());
    fetchStreams(addons, isSeries ? "series" : type, streamId).then(async (list) => {
      if (!alive) return;
      setStreams(list);
      if (creds) {
        const r = await readyHashes(creds, list.filter((s) => s.infoHash).map((s) => s.infoHash!));
        if (alive) setReady(r);
      }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamId, metaDone, addons, type, isSeries]);
  const maxQuality = useAppStore((s) => s.exploreMaxQuality);
  const runtimeMin = runtimeMinutes(meta?.runtime);
  const isHeavy = (s: AddonStream) => streamHeavy(s, isSeries ? undefined : runtimeMin, isSeries);
  const sorted = useMemo(
    () => sortStreams(streams ?? [], prefer, (s) => !!s.infoHash && ready.has(s.infoHash.toLowerCase()), { maxQuality, heavy: isHeavy }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streams, prefer, ready, maxQuality, runtimeMin, isSeries],
  );
  useEffect(() => {
    if (streams && sorted.length) focusWhenReady("MS_0");
  }, [streams]); // eslint-disable-line react-hooks/exhaustive-deps

  // ===== Reproducir =====
  const [resolving, setResolving] = useState<{ name: string; p: ResolveProgress | null; error?: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const showing = !!resolving;
  useEffect(() => { if (showing) focusWhenReady("RES_CANCEL"); }, [showing]);
  const cancelResolve = () => { abortRef.current?.abort(); abortRef.current = null; setResolving(null); focusWhenReady("MS_0"); };

  const playUrl = (url: string) => {
    const vid = isSeries ? video?.id : id;
    const epTitle = isSeries && video ? videoLabel(video) : "";
    const here = `${location.pathname}?name=${encodeURIComponent(name)}${isSeries && video ? `&ep=${encodeURIComponent(video.id)}` : ""}`;
    const st = encodeB64Url({ from: here, cid: `stremio:${vid}`, ak: `stremio:${id}` });
    const title = epTitle ? `${name} · ${epTitle}` : name;
    // "Seguir viendo" del Inicio: vuelve a la ficha (los enlaces vencen), con la barra de progreso.
    pushHistory({
      id: favId, name, route: here, posterUrl: meta?.poster, sub: epTitle || undefined,
      kind: isSeries ? "series-episode" : "movie", cid: `stremio:${vid}`,
    });
    navigate(`/player?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}&st=${st}`);
  };

  const pick = async (s: AddonStream) => {
    const kind = streamKind(s);
    if (kind === "direct") { playUrl(s.url!); return; }
    if (kind !== "torrent") {
      setResolving({ name: s.name ?? "", p: null, error: "Este enlace se abre fuera de la app (YouTube o una web): no se puede ver en la TV." });
      return;
    }
    if (!creds) {
      setResolving({ name: s.name ?? "", p: null, error: "Para ver este enlace vinculá TorBox o Real-Debrid en Complementos." });
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setResolving({ name: s.name ?? "", p: null });
    try {
      const url = await resolveTorrent(creds, {
        magnet: magnetOf(s),
        fileName: s.behaviorHints?.filename,
        fileIdx: s.fileIdx,
        signal: ctrl.signal,
        onProgress: (p) => { if (!ctrl.signal.aborted) setResolving((r) => (r ? { ...r, p } : r)); },
        onCreds: setDebrid,
      });
      if (ctrl.signal.aborted) return;
      abortRef.current = null;
      setResolving(null);
      playUrl(url);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setResolving({ name: s.name ?? "", p: null, error: (e as Error).message });
    }
  };

  // Volver: cierra lo que esté abierto (preparación, enlaces del episodio) y si no, sale.
  useBack(() => {
    if (resolving) { cancelResolve(); return; }
    if (isSeries && video) { const v = video; setVideo(null); setStreams(null); focusWhenReady(`EP_${v.id}`); return; }
    navigate(-1);
  });
  useEffect(() => {
    if (!metaDone) return;
    if (isSeries) focusWhenReady(epParam ? `EP_${epParam}` : seasonVideos[0] ? `EP_${seasonVideos[0].id}` : "MD_BACK");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaDone, isSeries, season]);

  const { ref, focusKey } = useFocusable({ trackChildren: true, focusKey: "METADETAIL" });

  const streamList = (
    <FocusZone zone="meta:streams" className="det-eps scroll">
      {streams === null ? (
        <div className="grd-empty"><span className="spinner" style={{ width: 22, height: 22, display: "inline-block", verticalAlign: "middle", marginRight: 10 }} /> Buscando enlaces en tus complementos…</div>
      ) : !sorted.length ? (
        <div className="grd-empty">Tus complementos no tienen enlaces para {isSeries ? "este episodio" : "este título"}.</div>
      ) : sorted.map((s, i) => {
        const lang = streamLang(s);
        const q = streamQuality(s);
        const gb = streamSizeGb(s);
        const kind = streamKind(s);
        const isReady = !!s.infoHash && ready.has(s.infoHash.toLowerCase());
        const lines = [s.title, s.description].filter(Boolean).join("\n").split("\n").map((x) => x.trim()).filter(Boolean);
        return (
          <FocusableButton key={`${i}_${s.infoHash ?? s.url ?? ""}`} focusKey={`MS_${i}`} className="fav-row" onEnterPress={() => void pick(s)}>
            <span className={`fav-badge ${lang ? "movie" : "series"}`}>{lang ? LANG_BADGE[lang] : KIND_BADGE[kind]}</span>
            <span className="fav-thumb">
              <Icon name={kind === "direct" ? "play_arrow" : isReady ? "bolt" : kind === "torrent" ? "cloud_download" : "block"} />
            </span>
            <span className="fav-mid">
              <div className="fav-name">{[q, (s.name ?? "").split("\n")[0]].filter(Boolean).join(" · ")}</div>
              <div className="fav-meta">{[isHeavy(s) ? "⚠ Muy pesado: puede trabarse" : null, isReady ? "Listo al instante" : null, ...lines.slice(0, 2)].filter(Boolean).join(" · ")}</div>
            </span>
            {gb ? <span className="ep-dur">{gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(gb * 1000)} MB`}</span> : null}
          </FocusableButton>
        );
      })}
    </FocusZone>
  );

  return (
    <FocusContext.Provider value={focusKey}>
      <div className="ascreen" ref={ref}>
        <TopBar title="Explorar" />
        <div className="a-body">
          <Rail active="explore" onSelect={railNav} />
          <div className="a-screen">
            {!metaDone ? (
              <div className="ld"><div className="ld-spin spinner" /><div className="ld-step">Cargando…</div></div>
            ) : (
              <div className="det">
                {meta?.background ? <div className="det-bg" style={{ backgroundImage: `url(${meta.background})` }} /> : null}
                <div className="det-top">
                  <FocusableButton focusKey="MD_BACK" className="det-back" onEnterPress={() => navigate(-1)}>
                    <Icon name="arrow_back" /> Volver
                  </FocusableButton>
                </div>
                <div className="det-hero">
                  <div className="det-art">
                    {meta?.poster ? <img src={meta.poster} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 18 }} /> : initials(name)}
                  </div>
                  <div className="det-info">
                    <div className="det-title">{name}</div>
                    <div className="det-meta">
                      {meta?.imdbRating ? <span className="det-mchip rate"><Icon name="star" /> {meta.imdbRating}</span> : null}
                      {meta?.releaseInfo ? <span className="det-mchip">{meta.releaseInfo}</span> : null}
                      {meta?.runtime ? <span className="det-mchip">{meta.runtime}</span> : null}
                      {(meta?.genres ?? []).slice(0, 3).map((g) => <span key={g} className="det-mchip">{g}</span>)}
                      {creds ? <span className="det-mchip"><Icon name="bolt" /> {DEBRID_NAME[creds.kind]}</span> : null}
                    </div>
                    {meta?.description ? <div className="det-syn">{meta.description}</div> : null}
                    {meta?.cast?.length ? <div className="det-syn" style={{ opacity: 0.7 }}>Con {meta.cast.slice(0, 5).join(", ")}</div> : null}
                    {isSeries && video ? <div className="det-syn"><b>{videoLabel(video)}</b> — elegí un enlace</div> : null}
                    <FocusZone zone="meta:actions" style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 6 }}>
                      <FocusableButton focusKey="MD_FAV" className="btn" onEnterPress={toggleFav}>
                        <Icon name={isFav ? "star" : "star_border"} /> {isFav ? "En favoritos" : "Favorito"}
                      </FocusableButton>
                      {!kidsMode ? (
                        <FocusableButton focusKey="MD_KIDS" className={`btn ${isKidsOk ? "kids-on" : ""}`}
                          onEnterPress={() => toggleKidsStremio({ type, id, name, poster: meta?.poster })}>
                          <Icon name="child_care" /> {isKidsOk ? "Apto para Felix ✓" : "Apto para Felix"}
                        </FocusableButton>
                      ) : null}
                    </FocusZone>
                  </div>
                </div>
                {!isSeries ? streamList : video ? streamList : (
                  <>
                    {seasons.length > 1 ? (
                      <FocusZone zone="meta:seasons" className="det-seasons">
                        {seasons.map((s) => (
                          <FocusableButton key={s} className={`chip ${s === season ? "on" : ""}`} onEnterPress={() => setSeason(s)}>
                            {s === 0 ? "Especiales" : `Temporada ${s}`}
                          </FocusableButton>
                        ))}
                      </FocusZone>
                    ) : null}
                    <FocusZone zone="meta:episodes" className="det-eps scroll">
                      {!seasonVideos.length ? <div className="grd-empty">Sin episodios</div> : seasonVideos.map((v) => {
                        const p = progress[`stremio:${v.id}`];
                        const watched = p && p.dur > 0 && p.pos > p.dur - 60;
                        return (
                          <FocusableButton key={v.id} focusKey={`EP_${v.id}`} className="ep-row" onEnterPress={() => setVideo(v)}>
                            <span className="ep-num">E{String(v.episode ?? v.number ?? 0).padStart(2, "0")}</span>
                            <span className="ep-thumb">
                              {v.thumbnail ? <img src={v.thumbnail} alt="" loading="lazy" decoding="async" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 10 }} /> : <Icon name="play_arrow" />}
                            </span>
                            <span className="ep-mid">
                              <div className="ep-title">{v.title || v.name || `Episodio ${v.episode ?? v.number ?? ""}`}</div>
                              <div className="ep-sub">{v.overview || v.description || (v.released ? v.released.slice(0, 10) : "")}</div>
                            </span>
                            {watched ? <span className="ep-flag"><Icon name="check_circle" /> Visto</span>
                              : p && p.pos > 30 ? <span className="ep-flag"><Icon name="play_circle" /> Continuar</span> : null}
                          </FocusableButton>
                        );
                      })}
                    </FocusZone>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
        {resolving ? (
          <div className="pair" style={{ position: "fixed", inset: 0, background: "rgba(10,10,12,.86)", zIndex: 50 }}>
            <div className="pair-card" style={{ maxWidth: 900 }}>
              {resolving.error ? <Icon name="error_outline" size={56} /> : <div className="ld-spin spinner" />}
              <div className="pair-side">
                <div className="pair-title">
                  {resolving.error ? "No se pudo reproducir"
                    : resolving.p ? `Preparando en ${creds ? DEBRID_NAME[creds.kind] : ""}… ${Math.round((resolving.p.progress ?? 0) * 100)}%`
                      : `Pidiéndolo a ${creds ? DEBRID_NAME[creds.kind] : "el servicio"}…`}
                </div>
                <div className="pair-desc">
                  {resolving.error ?? (resolving.p
                    ? "El servicio todavía no lo tenía: lo está bajando en sus servidores. Podés esperar o elegir otro enlace (los marcados \"Listo al instante\" arrancan enseguida)."
                    : "Si el servicio ya lo tiene, arranca en unos segundos.")}
                </div>
                <div className="pair-btns">
                  <FocusableButton focusKey="RES_CANCEL" className="btn primary" onEnterPress={cancelResolve}>
                    {resolving.error ? "Volver a los enlaces" : "Cancelar"}
                  </FocusableButton>
                  {resolving.error && !creds ? (
                    <FocusableButton className="btn" onEnterPress={() => { cancelResolve(); navigate("/addons"); }}>Ir a Complementos</FocusableButton>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}
        <Hints items={[{ k: "↕", label: "Navegar" }, { k: "OK", label: "Elegir" }, { k: "Esc", label: "Volver" }]} />
      </div>
    </FocusContext.Provider>
  );
}
