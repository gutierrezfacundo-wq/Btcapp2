// Orden de películas/series (recientes, año, A–Z), calculado UNA vez por lista
// y reutilizado: filtrar una lista ya ordenada conserva el orden, así cambiar
// de categoría, género o búsqueda no vuelve a ordenar 40.000 títulos.
import { searchKey } from "./searchKey";

export type VodSort = "default" | "recent" | "year" | "az";

interface Sortable { name: string; sk?: string; vTitle?: string; year?: string; addedAt?: number }

const cache = new WeakMap<readonly object[], Map<VodSort, readonly object[]>>();

export function sortedView<T extends Sortable>(list: readonly T[], mode: VodSort): readonly T[] {
  if (mode === "default" || list.length < 2) return list;
  let byMode = cache.get(list);
  if (!byMode) { byMode = new Map(); cache.set(list, byMode); }
  const hit = byMode.get(mode);
  if (hit) return hit as readonly T[];
  // Claves precalculadas (una por título) y comparación simple: el
  // Intl.Collator de antes era lo más caro de toda la pantalla.
  let out: T[];
  if (mode === "recent") {
    out = [...list].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  } else if (mode === "year") {
    const dec = list.map((it) => ({ it, k: Number(it.year?.slice(0, 4)) || 0 }));
    dec.sort((a, b) => b.k - a.k);
    out = dec.map((d) => d.it);
  } else {
    // Por el título limpio ("ES - Spider-Man" ordena en la S, no en la E) y
    // sin signos al principio ("¡Three Amigos!" va en la T).
    const dec = list.map((it) => ({
      it,
      k: (it.vTitle ? searchKey(it.vTitle) : it.sk ?? searchKey(it.name)).replace(/^[^a-z0-9]+/, ""),
    }));
    dec.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
    out = dec.map((d) => d.it);
  }
  byMode.set(mode, out);
  return out;
}

/**
 * Prepara los órdenes de una lista en momentos libres, de a uno: cuando el
 * usuario elige "A–Z" ya está hecho. Devuelve cómo cancelarlo.
 */
export function warmSortedViews(list: readonly Sortable[]): () => void {
  const modes: VodSort[] = ["az", "recent", "year"];
  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let handle = 0;
  let cancelled = false;
  const next = () => {
    if (cancelled || !modes.length) return;
    const mode = modes.shift()!;
    handle = w.requestIdleCallback
      ? w.requestIdleCallback(() => { sortedView(list, mode); next(); }, { timeout: 15000 })
      : window.setTimeout(() => { sortedView(list, mode); next(); }, 2000);
  };
  // Unos segundos después de que llega la lista: que primero se dibuje todo.
  let start: number | undefined = window.setTimeout(() => { start = undefined; next(); }, 2000);
  return () => {
    if (start !== undefined) window.clearTimeout(start);
    cancelled = true;
    if (w.cancelIdleCallback) w.cancelIdleCallback(handle); else window.clearTimeout(handle);
  };
}
