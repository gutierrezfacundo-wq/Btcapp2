// Soltar un <video> del todo al salir del reproductor.
//
// Antes se hacía solo removeAttribute("src") + load(): con un <source> adentro
// (el que usa la TV para los MKV) load() volvía a cargar LA MISMA película, y
// el reproductor de la TV —que corre aparte del navegador— la seguía
// reproduciendo de fondo: se escuchaba en el menú. Ahora: pausa, sin fuente
// (ni src ni <source>) y recién ahí load(), que deja el video vacío.
export function releaseVideo(v: HTMLVideoElement | null | undefined): void {
  if (!v) return;
  try { v.pause(); } catch { /* noop */ }
  v.muted = true;
  v.querySelectorAll("source").forEach((s) => s.removeAttribute("src"));
  v.removeAttribute("src");
  try { v.load(); } catch { /* noop */ }
}
