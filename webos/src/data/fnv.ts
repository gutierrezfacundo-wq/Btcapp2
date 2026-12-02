// Huella FNV-1a de 32 bits, incremental (por pedazos de bytes). No es
// criptográfica: solo sirve para saber si una respuesta cambió.
export class Fnv {
  private h = 0x811c9dc5;
  private n = 0;
  update(b: Uint8Array): void {
    let h = this.h;
    for (let i = 0; i < b.length; i++) {
      h ^= b[i];
      h = Math.imul(h, 0x01000193);
    }
    this.h = h;
    this.n += b.length;
  }
  /** Huella + largo: dos respuestas distintas casi nunca coinciden en ambos. */
  hex(): string {
    return (this.h >>> 0).toString(16).padStart(8, "0") + "-" + this.n.toString(36);
  }
}

export function fnvString(s: string): string {
  const f = new Fnv();
  f.update(new TextEncoder().encode(s));
  return f.hex();
}
