// Lo que el celular le manda a la TV para configurar (un complemento, la
// clave de TorBox, el token de Real-Debrid). No se aplica solo: la pantalla
// de Complementos lo muestra y pide confirmar con el control remoto.

export type RemoteConfig =
  | { kind: "addon"; url: string }
  | { kind: "debrid"; service: "torbox" | "realdebrid"; key: string };

let pending: RemoteConfig | null = null;
const listeners = new Set<() => void>();

export function setPendingRemoteConfig(c: RemoteConfig): void {
  pending = c;
  for (const l of listeners) l();
}

export function takePendingRemoteConfig(): RemoteConfig | null {
  const c = pending;
  pending = null;
  return c;
}

export function onPendingRemoteConfig(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
