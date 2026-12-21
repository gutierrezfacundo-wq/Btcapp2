// Matching tolerante de idiomas de pistas: los proveedores etiquetan como
// quieren ("spa", "Español", "LAT", "es-419"...), así que comparamos contra
// alias conocidos por idioma preferido.

const LANG_ALIASES: Record<string, string[]> = {
  es: ["es", "spa", "esp", "spanish", "español", "espanol", "castellano", "latino", "lat", "la", "es-419"],
  en: ["en", "eng", "english", "ingles", "inglés"],
  pt: ["pt", "por", "portuguese", "portugues", "português", "pt-br", "brazil"],
};

/** Lo que sabemos de una pista de audio: idioma y, si el archivo lo trae, nombre. */
export interface AudioDesc { lang: string; name?: string; codec?: string; ch?: number }

/** ¿El nombre de la pista es solo el nombre de un idioma ("English", "Español")? */
export function isLanguageWord(name: string): boolean {
  const n = name.toLowerCase().trim();
  return Object.values(LANG_ALIASES).some((a) => a.includes(n))
    || ["french", "français", "francés", "italian", "italiano", "german", "deutsch", "alemán"].includes(n);
}

export function langMatches(value: string | undefined | null, pref: string): boolean {
  if (!value || !pref) return false;
  const v = value.toLowerCase().trim();
  // Por palabras: "Español (Latino)" o "es-419" sí; "French" no es "en"
  // ni "Polaco" es "la" (comparar por subcadena daba esos falsos positivos).
  const words = v.split(/[^a-z0-9ñáéíóúü]+/).filter(Boolean);
  return (LANG_ALIASES[pref] ?? [pref]).some((a) => v === a || words.includes(a));
}

/** ¿Dos etiquetas son el mismo idioma? ("spa" y "es-419", "eng" y "en"...). */
export function sameLanguage(a: string | undefined | null, b: string | undefined | null): boolean {
  const x = (a || "").toLowerCase().trim(), y = (b || "").toLowerCase().trim();
  if (!x || !y) return false;
  if (x === y || x.split(/[-_]/)[0] === y.split(/[-_]/)[0]) return true;
  return Object.keys(LANG_ALIASES).some((k) => langMatches(x, k) && langMatches(y, k));
}

export const AUDIO_LANG_OPTIONS = [
  { id: "", label: "Sin preferencia" },
  { id: "es", label: "Español (latino si hay dos)" },
  { id: "en", label: "Inglés" },
  { id: "pt", label: "Portugués" },
];

export const SUB_LANG_OPTIONS = [
  { id: "", label: "Sin preferencia" },
  { id: "off", label: "Desactivados" },
  { id: "es", label: "Español" },
  { id: "en", label: "Inglés" },
];

/**
 * Variante de una pista en español: "lat" (Latinoamérica) o "es" (España).
 * Sale de la etiqueta de idioma completa (es-419, es-MX / es-ES) o del nombre
 * que trae la pista en el archivo ("Latino", "Castellano"...). null = no se sabe
 * (o no es español).
 */
export function spanishVariant(lang: string | undefined | null, name?: string | null): "lat" | "es" | null {
  const l = (lang || "").toLowerCase().trim();
  const n = (name || "").toLowerCase();
  const isEs = langMatches(l, "es") || langMatches(n, "es");
  if (!isEs) return null;
  // Etiqueta BCP 47: es-ES es España; cualquier otra región (419, MX, AR, US...) es latino.
  const region = l.match(/^(?:es|spa)[-_]([a-z0-9]+)$/)?.[1];
  if (region) return region === "es" ? "es" : "lat";
  if (/latin|\blat\b|latam|m[eé]xic|neutro|hispanoam/.test(n)) return "lat";
  if (/castellano|castilian|españa|espana|spain|europe|ib[eé]ric|\bcast\b|\besp\b/.test(n)) return "es";
  return null;
}
