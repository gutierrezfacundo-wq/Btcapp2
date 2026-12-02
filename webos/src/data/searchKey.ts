// Texto para buscar y ordenar: minúsculas y sin tildes, así "accion" encuentra
// "Acción" y la Á no queda al final del A–Z. Se calcula una vez por título (en
// el worker, al parsear) y no en cada tecla.
const MARKS = /[̀-ͯ]/g;

export function searchKey(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(MARKS, "");
}
