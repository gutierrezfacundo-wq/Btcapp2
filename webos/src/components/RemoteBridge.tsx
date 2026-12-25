import { useEffect, useRef } from "react";
import { useAppStore } from "../store/useAppStore";
import { dispatchBack } from "../navigation/backStack";
import { encodeB64Url } from "../data/b64url";
import { setPendingRemoteConfig } from "../data/remoteConfig";

interface RemoteCmd {
  action?: string;
  /** "addon": dirección del complemento; "debrid": clave o token. */
  value?: string;
  service?: string;
  url?: string;
  title?: string;
  meta?: string;
  dir?: number;
  num?: number;
}

const HEARTBEAT_MS = 5 * 60_000;

function hostOf(server: string): string {
  try {
    return new URL(/^https?:\/\//i.test(server) ? server : `http://${server}`).host.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Control remoto por celular: la TV pollea el relay (/api/cmd/<código>) y
 * ejecuta el comando más nuevo. play → reproductor; pause → video visible;
 * back → pila central de Volver; zap → lo resuelve Home (evento potri-remote).
 */
export function RemoteBridge() {
  const companionUrl = useAppStore((s) => s.companionUrl);
  const remoteCode = useAppStore((s) => s.remoteCode);
  // Servidor Xtream activo: el relay solo deja que el celular consulte ese.
  const xtreamHost = useAppStore((s) => (s.source?.kind === "xtream" ? hostOf(s.source.server) : ""));
  // Solo comandos posteriores al arranque de la app.
  const lastSeq = useRef(Date.now());

  useEffect(() => {
    if (!companionUrl || !remoteCode) return;
    let alive = true;
    let timer: number | undefined;

    const exec = (cmd: RemoteCmd) => {
      if (!cmd || typeof cmd !== "object") return;
      if (cmd.action === "pause") {
        const v = document.querySelector("video") as HTMLVideoElement | null;
        if (v) { if (v.paused) v.play().catch(() => undefined); else v.pause(); }
        return;
      }
      if (cmd.action === "back") { dispatchBack(); return; }
      // Configuración desde el celular: se confirma en la TV (pantalla Complementos).
      if (cmd.action === "addon" && typeof cmd.value === "string" && /^(https?|stremio):\/\//i.test(cmd.value.trim())) {
        setPendingRemoteConfig({ kind: "addon", url: cmd.value.trim().slice(0, 2000) });
        if (!window.location.hash.startsWith("#/addons")) window.location.hash = "#/addons";
        return;
      }
      if (cmd.action === "debrid" && (cmd.service === "torbox" || cmd.service === "realdebrid")
        && typeof cmd.value === "string" && /^[A-Za-z0-9\-_.]{10,200}$/.test(cmd.value.trim())) {
        setPendingRemoteConfig({ kind: "debrid", service: cmd.service, key: cmd.value.trim() });
        if (!window.location.hash.startsWith("#/addons")) window.location.hash = "#/addons";
        return;
      }
      if (cmd.action === "zap" || cmd.action === "zapTo") {
        window.dispatchEvent(new CustomEvent("potri-remote", { detail: cmd }));
        return;
      }
      if (cmd.action === "play" && typeof cmd.url === "string" && /^https?:\/\//i.test(cmd.url)) {
        const st = encodeB64Url({ from: "/hub" });
        const title = encodeURIComponent(cmd.title || "Desde el celular");
        const meta = cmd.meta ? `&meta=${encodeURIComponent(cmd.meta)}` : "";
        window.location.hash = `#/player?url=${encodeURIComponent(cmd.url)}&title=${title}${meta}&st=${st}`;
      }
    };

    // Cada tanto le avisamos al relay que la TV está prendida (y con qué
    // servidor): sin ese aviso el proxy del companion no atiende al celular.
    let lastBeat = 0;
    const poll = async () => {
      try {
        const now = Date.now();
        const beat = now - lastBeat > HEARTBEAT_MS;
        const hb = beat ? `&hb=1&host=${encodeURIComponent(xtreamHost)}` : "";
        const r = await fetch(`${companionUrl}/api/cmd/${remoteCode}?since=${lastSeq.current}${hb}`, { cache: "no-store" });
        if (beat && r.ok) lastBeat = now;
        const d = (await r.json()) as { pending?: boolean; seq?: number; cmd?: RemoteCmd };
        if (alive && d && !d.pending && typeof d.seq === "number" && d.seq > lastSeq.current) {
          lastSeq.current = d.seq;
          exec(d.cmd as RemoteCmd);
        }
      } catch {
        /* sin red: reintenta en el próximo ciclo */
      }
      if (alive) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 3000);
    return () => { alive = false; if (timer) window.clearTimeout(timer); };
  }, [companionUrl, remoteCode, xtreamHost]);

  return null;
}
