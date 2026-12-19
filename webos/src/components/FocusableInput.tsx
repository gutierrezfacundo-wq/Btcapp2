import { useFocusable } from "@noriginmedia/norigin-spatial-navigation";
import { useEffect, useRef } from "react";
import { useBack } from "../navigation/backStack";

interface Props {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: "text" | "password";
  focusKey?: string;
  /** Input desnudo (sin caja propia): para usar dentro de .fld-in / .a-search / .grd-search. */
  bare?: boolean;
  /**
   * Terminó de escribir: OK en el teclado de la TV o Volver con el buscador
   * seleccionado. En la TV, Volver primero cierra el teclado y después llega
   * a la app: sin esto salía de la pantalla en vez de ir a los resultados.
   * Devolver false para que Volver siga de largo (p.ej. sin resultados).
   */
  onDone?: () => boolean | void;
}

export function FocusableInput({ value, onChange, placeholder, type = "text", focusKey, bare = true, onDone }: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { ref, focused, focusSelf } = useFocusable({
    focusKey,
    onEnterPress: () => inputRef.current?.focus(),
  });

  const done = (): boolean | void => {
    if (!onDone) return false;
    const r = onDone();
    if (r !== false) inputRef.current?.blur();
    return r;
  };
  useBack(done, focused && !!onDone);
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // OK / "Listo" del teclado de la TV: ir a los resultados.
    if ((e.key === "Enter" || e.keyCode === 13) && onDone) {
      if (done() !== false) { e.preventDefault(); e.stopPropagation(); }
    }
  };

  useEffect(() => {
    if (focused) inputRef.current?.focus();
    else inputRef.current?.blur();
  }, [focused]);

  // Solo foco por click, NO por hover: pasar el puntero cerca de un input
  // (p.ej. yendo hacia el teclado en pantalla) no debe "seleccionarlo" solo.
  if (bare) {
    return (
      <div ref={ref} className={`bare ${focused ? "focused" : ""}`} onClick={focusSelf}>
        <input
          ref={inputRef}
          className="bare-input"
          type={type}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
    );
  }

  return (
    <div ref={ref} className={`focusable ${focused ? "focused" : ""}`} onClick={focusSelf}>
      <input
        ref={inputRef}
        className={`input ${focused ? "focused" : ""}`}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
