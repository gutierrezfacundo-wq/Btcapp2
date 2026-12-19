import { useEffect, useState } from "react";
import { fetchCatalog, type InstalledAddon, type ManifestCatalog, type MetaPreview } from "../data/stremio";

export interface AddonRow { key: string; title: string; items: MetaPreview[] | null; error?: boolean }

export interface AddonRowDef { key: string; title: string; addon: InstalledAddon; cat: ManifestCatalog; extra?: Record<string, string> }

/** Pide varios catálogos con pocas conexiones a la vez y va completando las filas. */
export function useAddonRows(defs: AddonRowDef[]): AddonRow[] {
  const [rows, setRows] = useState<AddonRow[]>([]);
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
