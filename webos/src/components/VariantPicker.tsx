import { FocusableButton } from "./FocusableButton";
import { FocusZone } from "./FocusZone";
import { Icon } from "./Icon";

export interface VariantOption {
  id: string;
  /** Lo que distingue a la versión ("Español", "Inglés · 4K"), si el nombre lo dice. */
  vLabel?: string;
  /** Latino o de España, si se sabe (también por la categoría). */
  vEs?: "lat" | "cast";
  category?: string;
}

/** "Latino" / "Castellano" al frente si el nombre no lo decía (salió de la categoría). */
function versionLabel(v: VariantOption): string | undefined {
  const es = v.vEs === "lat" ? "Latino" : v.vEs === "cast" ? "Castellano" : undefined;
  if (!es) return v.vLabel;
  if (!v.vLabel) return es;
  if (/Latino|Castellano/.test(v.vLabel)) return v.vLabel;
  return `${es} · ${v.vLabel.replace(/^Español(?: · )?/, "")}`.replace(/ · $/, "");
}

/**
 * Versiones de un mismo título (idioma/calidad) en la ficha. Cada chip dice lo
 * que la distingue y, debajo, la categoría del proveedor de donde sale (dos
 * versiones "Español" pueden venir de categorías distintas).
 */
export function VariantPicker({ variants, currentId, focusPrefix, onPick }: {
  variants: VariantOption[];
  currentId: string;
  /** Prefijo de los focusKey: `${focusPrefix}_${id}`. */
  focusPrefix: string;
  onPick: (id: string) => void;
}) {
  if (variants.length < 2) return null;
  return (
    <div className="det-vers">
      <div className="det-vers-h"><Icon name="translate" /> {variants.length} versiones</div>
      <FocusZone zone={`${focusPrefix}:zone`} preferred={`${focusPrefix}_${currentId}`} className="det-vers-row">
        {variants.map((v, i) => {
          const shown = versionLabel(v);
          const label = shown || v.category || `Versión ${i + 1}`;
          const sub = shown && v.category ? v.category : undefined;
          return (
            <FocusableButton
              key={v.id}
              focusKey={`${focusPrefix}_${v.id}`}
              className={`chip det-ver ${v.id === currentId ? "on" : ""}`}
              onEnterPress={() => { if (v.id !== currentId) onPick(v.id); }}
            >
              <span className="det-ver-l">{label}</span>
              {sub ? <span className="det-ver-c">{sub}</span> : null}
            </FocusableButton>
          );
        })}
      </FocusZone>
    </div>
  );
}
