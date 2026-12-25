// ============================================================
// Memoria de foco entre pantallas y tabs.
// norigin (saveLastFocusedChild) solo recuerda mientras la zona siga
// montada; esto persiste al desmontar (cambiar de tab, volver del Player).
// FocusableButton escribe acá automáticamente vía FocusZone.
// También reemplaza TODOS los setTimeout(() => setFocus(...), 60/80/140)
// por reintentos por frame: focusWhenReady / restoreFocus.
// ============================================================
import {
  doesFocusableExist,
  setFocus,
} from "@noriginmedia/norigin-spatial-navigation";

const mem = new Map<string, string>();

/**
 * ¿El usuario está escribiendo en un buscador? Los movimientos de foco
 * AUTOMÁTICOS (terminó de cargar una sección, falló la vista previa…) no
 * deben ejecutarse en ese momento: sacaban el foco de la caja de búsqueda y
 * en la TV se cerraba el teclado ("se sale solo").
 */
export function isTyping(): boolean {
  const el = typeof document !== "undefined" ? document.activeElement : null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
}

export function rememberFocus(scope: string, focusKey: string): void {
  mem.set(scope, focusKey);
}

export function recallFocus(scope: string): string | undefined {
  return mem.get(scope);
}

/**
 * Enfoca `key` en cuanto exista (reintenta por rAF hasta `tries` frames).
 * Sustituto directo de window.setTimeout(() => setFocus(key), N):
 * sin carreras — espera exactamente a que el componente esté registrado.
 */
export function focusWhenReady(key: string, tries = 20): void {
  if (doesFocusableExist(key)) {
    setFocus(key);
    return;
  }
  if (tries <= 0) return;
  requestAnimationFrame(() => focusWhenReady(key, tries - 1));
}

/**
 * Restaura el último foco recordado para `scope`; si ya no existe
 * (lista filtrada, fila virtualizada fuera de rango), cae al fallback.
 */
export function restoreFocus(scope: string, fallback: string, tries = 20): void {
  const key = mem.get(scope);
  attempt(key ?? fallback, fallback, tries);
}

function attempt(key: string, fallback: string, tries: number): void {
  if (doesFocusableExist(key)) {
    setFocus(key);
    return;
  }
  if (tries <= 0) {
    if (key !== fallback && doesFocusableExist(fallback)) setFocus(fallback);
    return;
  }
  requestAnimationFrame(() => attempt(key, fallback, tries - 1));
}
