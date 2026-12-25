// Cola de episodios de una serie (IPTV): la usa el reproductor para
// "Siguiente episodio" / "Anterior" y la tarjeta de los últimos segundos.
import type { Episode } from "./types";
import { encodeB64Url } from "./b64url";

export interface QueueItem {
  route: string;
  label: string;
  url: string;
  /** Nombre del episodio, si el panel lo trae. */
  title?: string;
  /** Miniatura 16:9 del episodio (o el póster de la serie). */
  thumb?: string;
}

export interface SeriesCtx {
  id: string;
  title: string;
  posterUrl?: string;
  favMeta?: string;
  fromSearch?: boolean;
}

export function episodeRoute(ep: Episode, s: SeriesCtx): string {
  const ft = `${s.title} · T${ep.seasonNumber} · E${ep.episodeNumber}`;
  const epMeta = `T${ep.seasonNumber} · E${ep.episodeNumber}${ep.duration ? ` · ${ep.duration}` : ""}`;
  const st = encodeB64Url({
    from: `/series/${s.id}?name=${encodeURIComponent(s.title)}&season=${ep.seasonNumber}${s.fromSearch ? "&from=search" : ""}`,
    cid: ep.id,
    fav: { id: `series:${s.id}`, name: s.title, streamUrl: ep.streamUrl, logoUrl: s.posterUrl, kind: "series-episode", meta: s.favMeta },
  });
  return `/player?url=${encodeURIComponent(ep.streamUrl)}&title=${encodeURIComponent(ft)}&meta=${encodeURIComponent(epMeta)}&st=${st}`;
}

/** Títulos que no dicen nada ("Episode 3", "S01E03", el nombre de la serie...). */
function usefulTitle(t: string, series: string): string | undefined {
  const x = (t || "").trim();
  if (!x) return undefined;
  if (/^(episod(e|io)|cap[ií]tulo|ep\.?)\s*\d+$/i.test(x)) return undefined;
  if (/^s\d+\s*e\d+$/i.test(x)) return undefined;
  // Muchos paneles ponen "Serie - S01E03 - Nombre": quedarse con el nombre.
  const m = x.match(/s\d+\s*e\d+\s*[-–:·]\s*(.+)$/i);
  if (m) return usefulTitle(m[1], series);
  if (x.toLowerCase() === series.toLowerCase()) return undefined;
  if (/s\d+\s*e\d+/i.test(x)) return undefined;
  return x;
}

/** Toda la serie en orden (temporada, episodio): al terminar una temporada sigue la otra. */
export function buildSeriesQueue(eps: Episode[], s: SeriesCtx): QueueItem[] {
  return [...eps]
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)
    .map((e) => ({
      route: episodeRoute(e, s),
      label: `T${e.seasonNumber} · E${e.episodeNumber}`,
      url: e.streamUrl,
      title: usefulTitle(e.title, s.title),
      thumb: e.thumbUrl || s.posterUrl,
    }));
}
