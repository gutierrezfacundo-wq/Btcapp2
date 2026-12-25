import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FocusContext, useFocusable } from "@noriginmedia/norigin-spatial-navigation";
import QRCode from "qrcode";
import { useAppStore } from "../store/useAppStore";
import { fetchManifest } from "../data/stremio";
import {
  accountInfo, DEBRID_NAME, rdDeviceStart, rdDeviceWait,
  type AccountInfo, type DebridCreds, type DebridKind, type RdDeviceCode,
} from "../data/debrid";
import { onPendingRemoteConfig, takePendingRemoteConfig, type RemoteConfig } from "../data/remoteConfig";
import { FocusableButton } from "../components/FocusableButton";
import { FocusableInput } from "../components/FocusableInput";
import { FocusZone } from "../components/FocusZone";
import { Icon } from "../components/Icon";
import { Rail } from "../components/Rail";
import { TopBar } from "../components/TopBar";
import { Hints } from "../components/Hints";
import { useRailNav } from "../hooks/useRailNav";
import { useBack } from "../navigation/backStack";
import { focusWhenReady } from "../navigation/focusMemory";

/** Complementos oficiales sugeridos: solo datos de películas y series. */
const SUGGESTED = [
  { url: "https://v3-cinemeta.strem.io/manifest.json", name: "Cinemeta", desc: "Catálogo oficial de Stremio: películas y series populares, fichas, temporadas y episodios." },
];

function initials(s: string) {
  return s.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

/** Complementos de Stremio y cuentas de TorBox / Real-Debrid. */
export function Addons() {
  const navigate = useNavigate();
  const railNav = useRailNav();
  const addons = useAppStore((s) => s.addons);
  const addAddon = useAppStore((s) => s.addAddon);
  const removeAddon = useAppStore((s) => s.removeAddon);
  const debrid = useAppStore((s) => s.debrid);
  const debridMain = useAppStore((s) => s.debridMain);
  const setDebrid = useAppStore((s) => s.setDebrid);
  const removeDebrid = useAppStore((s) => s.removeDebrid);
  const setDebridMain = useAppStore((s) => s.setDebridMain);
  const companionUrl = useAppStore((s) => s.companionUrl);
  const kidsMode = useAppStore((s) => s.kidsMode);
  const vodSource = useAppStore((s) => s.vodSource);
  const maxQuality = useAppStore((s) => s.exploreMaxQuality);
  const setMaxQuality = useAppStore((s) => s.setExploreMaxQuality);
  const setVodSource = useAppStore((s) => s.setVodSource);
  useEffect(() => { if (kidsMode) navigate("/explore", { replace: true }); }, [kidsMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const { ref, focusKey } = useFocusable({ trackChildren: true, focusKey: "ADDONS" });
  useEffect(() => { focusWhenReady(addons.length ? "AD_URL" : "AD_SUG_0"); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ===== Agregar complemento =====
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const add = async (u: string) => {
    if (!u.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const a = await fetchManifest(u);
      addAddon(a);
      setUrl("");
      setMsg({ ok: true, text: `Agregado: ${a.manifest.name}` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  // Quitar: el primer OK pide confirmar.
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  // ===== Cuentas =====
  const [info, setInfo] = useState<Partial<Record<DebridKind, AccountInfo | string>>>({});
  useEffect(() => {
    for (const k of Object.keys(debrid) as DebridKind[]) {
      const c = debrid[k]!;
      accountInfo(c, setDebrid)
        .then((i) => setInfo((cur) => ({ ...cur, [k]: i })))
        .catch((e: Error) => setInfo((cur) => ({ ...cur, [k]: e.message })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Object.keys(debrid).join(",")]);

  const [tbKey, setTbKey] = useState("");
  const [rdToken, setRdToken] = useState("");
  const [linkMsg, setLinkMsg] = useState<Partial<Record<DebridKind, string>>>({});
  const link = async (c: DebridCreds) => {
    setLinkMsg((m) => ({ ...m, [c.kind]: "Verificando…" }));
    try {
      const i = await accountInfo(c);
      setDebrid(c);
      setInfo((cur) => ({ ...cur, [c.kind]: i }));
      setLinkMsg((m) => ({ ...m, [c.kind]: i.premium ? "" : "Vinculada, pero la cuenta no tiene un plan activo." }));
      if (c.kind === "torbox") setTbKey(""); else setRdToken("");
    } catch (e) {
      setLinkMsg((m) => ({ ...m, [c.kind]: (e as Error).message }));
    }
  };

  // Real-Debrid con código en pantalla.
  const [rdCode, setRdCode] = useState<RdDeviceCode | null>(null);
  const [rdQr, setRdQr] = useState<string | null>(null);
  const rdAbort = useRef<AbortController | null>(null);
  const startRd = async () => {
    rdAbort.current?.abort();
    const ctrl = new AbortController();
    rdAbort.current = ctrl;
    setLinkMsg((m) => ({ ...m, realdebrid: "Pidiendo código…" }));
    try {
      const code = await rdDeviceStart();
      if (ctrl.signal.aborted) return;
      setRdCode(code);
      setLinkMsg((m) => ({ ...m, realdebrid: "" }));
      QRCode.toDataURL(code.verificationUrl, { width: 240, margin: 1, color: { dark: "#0a0a0c", light: "#f3f2f5" } })
        .then(setRdQr).catch(() => setRdQr(null));
      const creds = await rdDeviceWait(code, ctrl.signal);
      setRdCode(null);
      await link(creds);
      focusWhenReady("AD_RD_MAIN");
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setRdCode(null);
      setLinkMsg((m) => ({ ...m, realdebrid: (e as Error).message }));
    }
  };
  useEffect(() => () => rdAbort.current?.abort(), []);

  // ===== Lo que manda el celular (hay que confirmarlo acá) =====
  const [remote, setRemote] = useState<RemoteConfig | null>(() => takePendingRemoteConfig());
  useEffect(() => onPendingRemoteConfig(() => { const c = takePendingRemoteConfig(); if (c) setRemote(c); }), []);
  useEffect(() => { if (remote) focusWhenReady("AD_REMOTE_OK"); }, [remote]);
  const acceptRemote = () => {
    const r = remote;
    setRemote(null);
    if (!r) return;
    if (r.kind === "addon") void add(r.url);
    else void link({ kind: r.service, token: r.key });
  };

  useBack(() => {
    if (remote) { setRemote(null); return; }
    if (rdCode) { rdAbort.current?.abort(); setRdCode(null); return; }
    navigate(-1);
  });

  const account = (k: DebridKind) => {
    const c = debrid[k];
    if (!c) return null;
    const i = info[k];
    return (
      <div className="fld">
        <div className="fld-l">{DEBRID_NAME[k]}{debridMain === k ? " · se usa para reproducir" : ""}</div>
        <div className="ad-desc">
          {typeof i === "string" ? <span style={{ color: "var(--err)" }}>{i}</span>
            : i ? `${i.name}${i.premium ? " · plan activo" : " · sin plan activo"}${i.until ? ` hasta ${i.until.slice(0, 10)}` : ""}` : "Verificando…"}
        </div>
        <div className="pair-btns">
          {debridMain !== k ? (
            <FocusableButton focusKey={k === "realdebrid" ? "AD_RD_MAIN" : "AD_TB_MAIN"} className="btn" onEnterPress={() => setDebridMain(k)}>
              Usar para reproducir
            </FocusableButton>
          ) : <FocusableButton focusKey={k === "realdebrid" ? "AD_RD_MAIN" : "AD_TB_MAIN"} className="btn primary" onEnterPress={() => undefined}>
            <Icon name="check" /> En uso
          </FocusableButton>}
          <FocusableButton className="btn danger" onEnterPress={() => removeDebrid(k)}>Desvincular</FocusableButton>
        </div>
      </div>
    );
  };

  return (
    <FocusContext.Provider value={focusKey}>
      <div className="ascreen" ref={ref}>
        <TopBar title="Complementos" />
        <div className="a-body">
          <Rail active="explore" onSelect={railNav} />
          <div className="a-screen">
            <FocusZone zone="addons" className="grd-scroll scroll" style={{ padding: "8px 40px 60px", display: "flex", flexDirection: "column", gap: 22 }}>
              {remote ? (
                <div className="fld" style={{ border: "1px solid var(--accent)", borderRadius: 16, padding: 18 }}>
                  <div className="fld-l">Desde el celular</div>
                  <div className="ad-desc">
                    {remote.kind === "addon" ? <>¿Agregar el complemento <b>{remote.url}</b>?</>
                      : <>¿Vincular {DEBRID_NAME[remote.service]} con la clave que mandaste?</>}
                  </div>
                  <div className="pair-btns">
                    <FocusableButton focusKey="AD_REMOTE_OK" className="btn primary" onEnterPress={acceptRemote}>Sí</FocusableButton>
                    <FocusableButton className="btn" onEnterPress={() => setRemote(null)}>No</FocusableButton>
                  </div>
                </div>
              ) : null}

              <div className="src-h-t">Complementos</div>
              <div className="ad-desc">
                Agregá complementos de Stremio pegando su dirección (la que termina en <span className="mono">manifest.json</span>).
                {companionUrl ? " También podés mandarla desde el celular, en la página del control remoto." : ""}
              </div>
              <div className="fld">
                <div className="fld-in"><Icon name="link" />
                  <FocusableInput focusKey="AD_URL" value={url} onChange={setUrl} placeholder="https://…/manifest.json"
                    onDone={() => { if (!url.trim()) return false; void add(url); }} />
                </div>
                <div className="pair-btns">
                  <FocusableButton focusKey="AD_ADD" className="btn primary" onEnterPress={() => void add(url)}>
                    {busy ? "Agregando…" : "Agregar"}
                  </FocusableButton>
                </div>
                {msg ? <div className="ad-desc" style={{ color: msg.ok ? "var(--ok, #7fd18b)" : "var(--err)" }}>{msg.text}</div> : null}
              </div>
              {SUGGESTED.filter((s) => !addons.some((a) => a.base === s.url.replace(/\/manifest\.json$/, ""))).map((s, i) => (
                <FocusableButton key={s.url} focusKey={`AD_SUG_${i}`} className="fav-row" onEnterPress={() => void add(s.url)}>
                  <span className="fav-badge series">SUGERIDO</span>
                  <span className="fav-thumb"><Icon name="add" /></span>
                  <span className="fav-mid"><div className="fav-name">{s.name}</div><div className="fav-meta">{s.desc}</div></span>
                </FocusableButton>
              ))}
              {addons.map((a) => (
                <FocusableButton key={a.base} className="fav-row"
                  onEnterPress={() => { if (confirmRemove === a.base) { removeAddon(a.base); setConfirmRemove(null); } else setConfirmRemove(a.base); }}>
                  <span className="fav-badge movie">{(a.manifest.types ?? []).slice(0, 2).join(" · ").toUpperCase() || "COMPLEMENTO"}</span>
                  <span className="fav-thumb">{a.manifest.logo ? <img src={a.manifest.logo} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : initials(a.manifest.name)}</span>
                  <span className="fav-mid">
                    <div className="fav-name">{a.manifest.name}{a.manifest.version ? ` · v${a.manifest.version}` : ""}</div>
                    <div className="fav-meta">{confirmRemove === a.base ? "Apretá OK otra vez para quitarlo" : a.manifest.description ?? a.base}</div>
                  </span>
                  <Icon name={confirmRemove === a.base ? "delete" : "extension"} className="fav-go" />
                </FocusableButton>
              ))}

              <div className="sep" />
              <div className="src-h-t">Películas y Series</div>
              <div className="ad-desc">
                De dónde salen las secciones Películas y Series (del menú y del Inicio): de tu lista IPTV, o de
                Explorar (los catálogos de tus complementos, reproducidos con TorBox o Real-Debrid). La lista IPTV
                sigue para En vivo, y Explorar siempre está en su botón del menú.
              </div>
              <FocusZone zone="addons:vod" className="pair-btns">
                <FocusableButton focusKey="AD_VOD_IPTV" className={`btn ${vodSource === "iptv" ? "primary" : ""}`} onEnterPress={() => setVodSource("iptv")}>
                  {vodSource === "iptv" ? <Icon name="check" /> : null} Lista IPTV
                </FocusableButton>
                <FocusableButton focusKey="AD_VOD_EXPLORE" className={`btn ${vodSource === "explore" ? "primary" : ""}`} onEnterPress={() => setVodSource("explore")}>
                  {vodSource === "explore" ? <Icon name="check" /> : null} Explorar (complementos)
                </FocusableButton>
              </FocusZone>

              <div className="sep" />
              <div className="src-h-t">Calidad de los enlaces</div>
              <div className="ad-desc">
                Los 4K suelen ser archivos enormes (40–80 GB) y por WiFi se congelan. Con "Hasta 1080p" se ofrecen
                primero los 1080p, y los muy pesados (REMUX) quedan al final de la lista.
              </div>
              <FocusZone zone="addons:maxq" className="pair-btns">
                <FocusableButton focusKey="AD_MAXQ_1080" className={`btn ${maxQuality === "1080p" ? "primary" : ""}`} onEnterPress={() => setMaxQuality("1080p")}>
                  {maxQuality === "1080p" ? <Icon name="check" /> : null} Hasta 1080p (recomendado)
                </FocusableButton>
                <FocusableButton focusKey="AD_MAXQ_4K" className={`btn ${maxQuality === "4k" ? "primary" : ""}`} onEnterPress={() => setMaxQuality("4k")}>
                  {maxQuality === "4k" ? <Icon name="check" /> : null} 4K primero
                </FocusableButton>
              </FocusZone>

              <div className="sep" />
              <div className="src-h-t">TorBox y Real-Debrid</div>
              <div className="ad-desc">
                Los enlaces de torrent se reproducen a través de tu cuenta: el servicio lo baja en sus servidores y la TV
                lo ve como cualquier película. Si vinculás los dos, elegí cuál usar.
              </div>

              {account("torbox") ?? (
                <div className="fld">
                  <div className="fld-l">TorBox · clave de API (torbox.app/settings)</div>
                  <div className="fld-in"><Icon name="key" />
                    <FocusableInput focusKey="AD_TB_KEY" value={tbKey} onChange={setTbKey} placeholder="Clave de API"
                      onDone={() => { if (!tbKey.trim()) return false; void link({ kind: "torbox", token: tbKey.trim() }); }} />
                  </div>
                  <div className="pair-btns">
                    <FocusableButton className="btn primary" onEnterPress={() => tbKey.trim() && void link({ kind: "torbox", token: tbKey.trim() })}>Vincular TorBox</FocusableButton>
                  </div>
                  {linkMsg.torbox ? <div className="ad-desc">{linkMsg.torbox}</div> : null}
                </div>
              )}

              {account("realdebrid") ?? (
                <div className="fld">
                  <div className="fld-l">Real-Debrid</div>
                  {rdCode ? (
                    <div className="pair-card" style={{ margin: 0 }}>
                      <div className="pair-qr">{rdQr ? <img src={rdQr} alt="QR" width={240} height={240} /> : <div className="spinner" />}</div>
                      <div className="pair-side">
                        <div className="pair-step"><span className="pair-num">1</span> Entrá a <b>{rdCode.verificationUrl.replace(/^https?:\/\//, "")}</b> (o escaneá el QR)</div>
                        <div className="pair-step"><span className="pair-num">2</span> Escribí este código:</div>
                        <div className="pair-code" style={{ fontSize: 40 }}><b>{rdCode.userCode}</b></div>
                        <div className="pair-desc">Esperando que lo confirmes… (Volver para cancelar)</div>
                      </div>
                    </div>
                  ) : (
                    <div className="pair-btns">
                      <FocusableButton focusKey="AD_RD_CODE" className="btn primary" onEnterPress={() => void startRd()}>Vincular con código</FocusableButton>
                    </div>
                  )}
                  <div className="fld-l" style={{ marginTop: 12 }}>O con el token de la cuenta (real-debrid.com/apitoken)</div>
                  <div className="fld-in"><Icon name="key" />
                    <FocusableInput value={rdToken} onChange={setRdToken} placeholder="Token"
                      onDone={() => { if (!rdToken.trim()) return false; void link({ kind: "realdebrid", token: rdToken.trim() }); }} />
                  </div>
                  <div className="pair-btns">
                    <FocusableButton className="btn" onEnterPress={() => rdToken.trim() && void link({ kind: "realdebrid", token: rdToken.trim() })}>Vincular con token</FocusableButton>
                  </div>
                  {linkMsg.realdebrid ? <div className="ad-desc">{linkMsg.realdebrid}</div> : null}
                </div>
              )}
            </FocusZone>
          </div>
        </div>
        <Hints items={[{ k: "↕", label: "Navegar" }, { k: "OK", label: "Elegir" }, { k: "Esc", label: "Volver" }]} />
      </div>
    </FocusContext.Provider>
  );
}
