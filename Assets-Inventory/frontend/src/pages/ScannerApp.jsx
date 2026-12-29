/* Dedicated mobile-first QR Scanner app (/scan).
 * - Isolated from the main web app's access token (uses scanner-audience JWT in memory + HttpOnly cookie).
 * - Stores a non-exportable ECDSA P-256 device key in IndexedDB for signed challenge-response auth.
 * - Verifies QR format & check character locally before hitting /api/v1/scanner/resolve (live DB check).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { Icon, Pill, fmtDateTime, humanize } from "../ui.jsx";

const API_BASE = "/api/v1";
const DB_NAME = "af_scanner_db";
const STORE_NAME = "device";
const RECORD_KEY = "current";

/* ---------------- IndexedDB device key storage ---------------- */

function openDeviceDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Could not open device storage."));
  });
}

async function loadPairedDevice() {
  try {
    const db = await openDeviceDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function savePairedDevice(record) {
  const db = await openDeviceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clearPairedDevice() {
  try {
    const db = await openDeviceDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
}

/* ---------------- WebCrypto ECDSA P-256 helpers ---------------- */

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function generateDeviceKeyPair() {
  if (!window.crypto?.subtle) {
    throw new Error("Secure browser cryptography (HTTPS or localhost) is required to pair this phone.");
  }
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false, // non-exportable private key
    ["sign", "verify"],
  );
  const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
  return { privateKey: pair.privateKey, publicKeyBase64: arrayBufferToBase64(spki) };
}

async function signChallenge(privateKey, challenge) {
  const data = new TextEncoder().encode(challenge);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, data);
  return arrayBufferToBase64(sig);
}

/* ---------------- Scanner HTTP client ---------------- */

async function scannerApi(path, { method = "GET", body, token } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    credentials: "include",
    cache: "no-store",
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let payload = {};
  try {
    payload = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const err = new Error(payload?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = payload?.error?.code || "";
    throw err;
  }
  return payload;
}

/* ---------------- Local QR format pre-check ---------------- */

function looksLikeAssetQr(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 512) return false;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return /^\/q\/[A-Za-z0-9_-]{12,32}\/?$/.test(u.pathname);
    } catch {
      return false;
    }
  }
  if (s.startsWith("/q/")) return /^\/q\/[A-Za-z0-9_-]{12,32}\/?$/.test(s);
  return /^[A-Za-z0-9_-]{12,32}$/.test(s);
}

const WARRANTY_TONES = {
  active: "green",
  expiring_soon: "amber",
  expired: "red",
  unknown: "sky",
  none: "gray",
};

export default function ScannerApp() {
  const [phase, setPhase] = useState("booting"); // booting | pair | login | scan
  const [device, setDevice] = useState(null); // { deviceId, deviceName, privateKey }
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);

  // Auth forms
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [deviceName, setDeviceName] = useState(() => {
    const ua = navigator.userAgent || "";
    if (/iPhone/i.test(ua)) return "iPhone Scanner";
    if (/Android/i.test(ua)) return "Android Scanner";
    return "Mobile Scanner";
  });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  // Camera & scanning
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const lastCodeRef = useRef({ code: "", at: 0 });
  const [cameraState, setCameraState] = useState("idle"); // idle | active | unsupported | denied
  const [cameraError, setCameraError] = useState("");
  const [torchOn, setTorchOn] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [resolving, setResolving] = useState(false);
  const [scanResult, setScanResult] = useState(null); // { kind: "found" | "replaced" | "error", asset?, message? }

  const refreshWithDevice = useCallback(async (dev) => {
    const { challenge } = await scannerApi("/scanner/challenge", {
      method: "POST",
      body: { deviceId: dev.deviceId },
    });
    const signature = await signChallenge(dev.privateKey, challenge);
    const res = await scannerApi("/scanner/refresh", {
      method: "POST",
      body: { deviceId: dev.deviceId, challenge, signature },
    });
    setToken(res.access_token);
    setUser(res.user);
    return res.access_token;
  }, []);

  // Boot: check IndexedDB for paired device & try silent signed refresh
  useEffect(() => {
    let alive = true;
    (async () => {
      const saved = await loadPairedDevice();
      if (!alive) return;
      if (!saved?.deviceId || !saved?.privateKey) {
        setPhase("pair");
        return;
      }
      setDevice(saved);
      try {
        await refreshWithDevice(saved);
        if (alive) setPhase("scan");
      } catch (err) {
        if (!alive) return;
        if (err?.code === "DEVICE_REVOKED" || err?.code === "DEVICE_NOT_PAIRED") {
          await clearPairedDevice();
          setDevice(null);
          setAuthError("This phone was revoked. Pair it again from the web app.");
          setPhase("pair");
        } else {
          setPhase("login");
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [refreshWithDevice]);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setTorchOn(false);
    setTorchAvailable(false);
  }, []);

  const resolveCode = useCallback(
    async (rawCode) => {
      const trimmed = String(rawCode || "").trim();
      if (!trimmed || resolving) return;
      if (!looksLikeAssetQr(trimmed)) {
        setScanResult({ kind: "error", message: "Not a valid asset QR label." });
        return;
      }
      setResolving(true);
      try {
        let activeToken = token;
        const call = (tok) =>
          scannerApi("/scanner/resolve", {
            method: "POST",
            token: tok,
            body: { code: trimmed },
          });
        let res;
        try {
          res = await call(activeToken);
        } catch (err) {
          if (err?.code === "SCANNER_TOKEN_EXPIRED" && device) {
            activeToken = await refreshWithDevice(device);
            res = await call(activeToken);
          } else {
            throw err;
          }
        }
        if (navigator.vibrate) navigator.vibrate(60);
        setScanResult({ kind: "found", asset: res.asset });
        setManualCode("");
        setManualOpen(false);
      } catch (err) {
        if (err?.code === "DEVICE_REVOKED") {
          stopCamera();
          await clearPairedDevice();
          setDevice(null);
          setToken("");
          setAuthError("This phone has been revoked. Pair it again from the web app.");
          setPhase("pair");
          return;
        }
        if (err?.code === "QR_LABEL_REPLACED") {
          setScanResult({ kind: "replaced", message: err.message });
        } else {
          setScanResult({ kind: "error", message: err?.message || "Asset not found." });
        }
      } finally {
        setResolving(false);
      }
    },
    [device, refreshWithDevice, resolving, stopCamera, token],
  );

  // Start camera when in scan phase and no result card is blocking
  useEffect(() => {
    if (phase !== "scan" || scanResult || manualOpen) {
      stopCamera();
      return;
    }
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState("unsupported");
        setCameraError("Camera access is not available in this browser. Use manual entry below.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = typeof track?.getCapabilities === "function" ? track.getCapabilities() : {};
        setTorchAvailable(Boolean(caps?.torch));
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraState("active");
        setCameraError("");

        const useNative = typeof window.BarcodeDetector !== "undefined";
        const detector = useNative ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;
        const canvas = useNative ? null : document.createElement("canvas");
        const ctx = canvas ? canvas.getContext("2d", { willReadFrequently: true }) : null;
        let lastFrameAt = 0;

        const handleDetected = (rawValue) => {
          const value = String(rawValue || "").trim();
          if (!value) return false;
          const now = Date.now();
          if (value !== lastCodeRef.current.code || now - lastCodeRef.current.at > 2000) {
            lastCodeRef.current = { code: value, at: now };
            resolveCode(value);
            return true;
          }
          return false;
        };

        const scanFrame = async () => {
          if (cancelled || !videoRef.current) return;
          const video = videoRef.current;
          const now = Date.now();
          if (video.readyState >= 2 && video.videoWidth > 0 && now - lastFrameAt >= 120) {
            lastFrameAt = now;
            try {
              if (detector) {
                const codes = await detector.detect(video);
                if (codes.length && handleDetected(codes[0].rawValue)) return;
              } else if (canvas && ctx) {
                const scale = Math.min(1, 640 / video.videoWidth);
                const w = Math.max(1, Math.round(video.videoWidth * scale));
                const h = Math.max(1, Math.round(video.videoHeight * scale));
                if (canvas.width !== w || canvas.height !== h) {
                  canvas.width = w;
                  canvas.height = h;
                }
                ctx.drawImage(video, 0, 0, w, h);
                const imageData = ctx.getImageData(0, 0, w, h);
                const found = jsQR(imageData.data, w, h, { inversionAttempts: "dontInvert" });
                if (found?.data && handleDetected(found.data)) return;
              }
            } catch {
              /* ignore single frame error */
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      } catch (err) {
        if (cancelled) return;
        setCameraState("denied");
        setCameraError(err?.name === "NotAllowedError" ? "Camera permission denied. Allow camera access or tap 'Type ID'." : "Could not start the camera.");
      }
    })();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [phase, scanResult, manualOpen, resolveCode, stopCamera]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track || !torchAvailable) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      /* ignore */
    }
  };

  const handlePair = async (e) => {
    e.preventDefault();
    setAuthError("");
    setAuthBusy(true);
    try {
      const { privateKey, publicKeyBase64 } = await generateDeviceKeyPair();
      const res = await scannerApi("/scanner/pair", {
        method: "POST",
        body: {
          username: username.trim(),
          password,
          code: pairCode.replace(/\s+/g, ""),
          deviceName: deviceName.trim(),
          publicKey: publicKeyBase64,
        },
      });
      const rec = { deviceId: res.device.id, deviceName: res.device.name, privateKey };
      await savePairedDevice(rec);
      setDevice(rec);
      setToken(res.access_token);
      setUser(res.user);
      setPassword("");
      setPairCode("");
      setPhase("scan");
    } catch (err) {
      setAuthError(err?.message || "Could not pair this phone.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!device) return setPhase("pair");
    setAuthError("");
    setAuthBusy(true);
    try {
      const { challenge } = await scannerApi("/scanner/challenge", {
        method: "POST",
        body: { deviceId: device.deviceId },
      });
      const signature = await signChallenge(device.privateKey, challenge);
      const res = await scannerApi("/scanner/login", {
        method: "POST",
        body: {
          username: username.trim(),
          password,
          deviceId: device.deviceId,
          challenge,
          signature,
        },
      });
      setToken(res.access_token);
      setUser(res.user);
      setPassword("");
      setPhase("scan");
    } catch (err) {
      if (err?.code === "DEVICE_NOT_PAIRED" || err?.code === "DEVICE_REVOKED") {
        await clearPairedDevice();
        setDevice(null);
        setPhase("pair");
      }
      setAuthError(err?.message || "Sign-in failed.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    stopCamera();
    try {
      await scannerApi("/scanner/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    setToken("");
    setUser(null);
    setScanResult(null);
    setPhase(device ? "login" : "pair");
  };

  const resetPairing = async () => {
    stopCamera();
    await clearPairedDevice();
    setDevice(null);
    setToken("");
    setUser(null);
    setAuthError("");
    setPhase("pair");
  };

  if (phase === "booting") {
    return (
      <div className="scanner-shell">
        <div className="scanner-card">
          <p className="eyebrow">ASSET SCANNER</p>
          <h2>Checking paired phone…</h2>
          <p className="muted small">Verifying device key with the server.</p>
        </div>
      </div>
    );
  }

  if (phase === "pair" || phase === "login") {
    const isPair = phase === "pair";
    return (
      <div className="scanner-shell">
        <div className="scanner-card">
          <div className="scanner-head">
            <div>
              <p className="eyebrow">ASSET SCANNER</p>
              <h2>{isPair ? "Pair this phone" : `Sign in · ${device?.deviceName || "Scanner"}`}</h2>
            </div>
          </div>
          <p className="muted small">
            {isPair
              ? "Generate an 8-digit pairing code in the main web app under Scanner phones, then enter it below."
              : "This phone is paired. Sign in with your account to start scanning."}
          </p>
          <form className="form-stack spaced-top" onSubmit={isPair ? handlePair : handleLogin}>
            <div className="field">
              <label htmlFor="scUser">Username or email *</label>
              <input id="scUser" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
            </div>
            <div className="field">
              <label htmlFor="scPass">Password *</label>
              <input id="scPass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </div>
            {isPair ? (
              <>
                <div className="field">
                  <label htmlFor="scCode">8-digit pairing code *</label>
                  <input
                    id="scCode"
                    className="mono"
                    inputMode="numeric"
                    placeholder="4821 7753"
                    value={pairCode}
                    onChange={(e) => setPairCode(e.target.value)}
                    maxLength={12}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="scName">Phone name *</label>
                  <input id="scName" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} maxLength={80} required />
                </div>
              </>
            ) : null}
            {authError ? <div className="notice danger" role="alert">{authError}</div> : null}
            <button type="submit" className="btn primary block" disabled={authBusy}>
              {authBusy ? (isPair ? "Pairing…" : "Signing in…") : isPair ? "Pair this phone" : "Sign in"}
            </button>
            {!isPair ? (
              <button type="button" className="btn ghost block sm" onClick={resetPairing}>
                Pair as a different phone
              </button>
            ) : null}
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="scanner-shell scanner-active">
      <header className="scanner-topbar">
        <div>
          <b>{device?.deviceName || "Asset Scanner"}</b>
          <div className="muted tiny">{user?.name || "Signed in"} · Read-only</div>
        </div>
        <button type="button" className="btn sm subtle" onClick={handleSignOut}>
          <Icon name="logout" size={14} /> Sign out
        </button>
      </header>

      {!scanResult ? (
        <main className="scanner-stage">
          {!manualOpen ? (
            <div className="scanner-viewport">
              <video ref={videoRef} className="scanner-video" playsInline muted />
              <div className="scanner-reticle" aria-hidden="true" />
              {cameraState !== "active" ? (
                <div className="scanner-camera-msg">
                  <p>{cameraError || "Starting camera…"}</p>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="scanner-card">
              <h3>Type QR ID</h3>
              <p className="muted small">Enter the 17-character QR ID or paste the full /q/ link.</p>
              <form
                className="form-stack spaced-top"
                onSubmit={(e) => {
                  e.preventDefault();
                  resolveCode(manualCode);
                }}
              >
                <div className="field">
                  <label htmlFor="manualQr">QR ID or URL</label>
                  <input
                    id="manualQr"
                    className="mono"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="e.g. 7K4M9P2X..."
                    autoFocus
                    required
                  />
                </div>
                <div className="toolbar-inline">
                  <button type="submit" className="btn primary" disabled={resolving}>
                    {resolving ? "Checking…" : "Look up asset"}
                  </button>
                  <button type="button" className="btn subtle" onClick={() => setManualOpen(false)}>
                    Back to camera
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="scanner-controls">
            {torchAvailable && !manualOpen ? (
              <button type="button" className={`btn ${torchOn ? "primary" : "subtle"}`} onClick={toggleTorch}>
                {torchOn ? "Torch on" : "Torch"}
              </button>
            ) : null}
            <button type="button" className="btn subtle" onClick={() => setManualOpen((v) => !v)}>
              {manualOpen ? "Use camera" : "Type ID"}
            </button>
          </div>
          <p className="muted small" style={{ textAlign: "center" }}>
            {resolving ? "Verifying with database…" : "Point the camera at the QR on the asset sticker."}
          </p>
        </main>
      ) : scanResult.kind === "found" ? (
        <main className="scanner-card scanner-result">
          <div className="scanner-asset-number mono">{scanResult.asset.assetNumber}</div>
          <div className="scanner-asset-title">
            <b>{scanResult.asset.name}</b>
            <span className="muted small">
              {scanResult.asset.category?.name} · {scanResult.asset.type?.name}
            </span>
          </div>
          <div className="chip-row spaced-top">
            <Pill tone={scanResult.asset.status === "IN_USE" ? "green" : scanResult.asset.status === "IN_STORE" ? "amber" : "red"}>
              {scanResult.asset.statusLabel}
            </Pill>
            <Pill tone="sky">{scanResult.asset.conditionLabel}</Pill>
            <Pill tone={WARRANTY_TONES[scanResult.asset.warrantyState] || "gray"}>
              Warranty: {humanize(scanResult.asset.warrantyState)}
              {scanResult.asset.warrantyDaysLeft !== null ? ` (${scanResult.asset.warrantyDaysLeft}d)` : ""}
            </Pill>
          </div>

          <div className="detail-grid two spaced-top">
            {scanResult.asset.company ? (
              <div className="detail-item"><small>Company</small><b>{scanResult.asset.company.name}</b></div>
            ) : null}
            <div className="detail-item"><small>Location</small><b>{scanResult.asset.location?.name || "—"}</b></div>
            <div className="detail-item">
              <small>Holder</small>
              <b>{scanResult.asset.holder?.name || "Unassigned"}</b>
            </div>
            <div className="detail-item">
              <small>Model</small>
              <b>{[scanResult.asset.brand, scanResult.asset.model].filter(Boolean).join(" ") || "—"}</b>
            </div>
            <div className="detail-item"><small>Serial</small><b className="mono">{scanResult.asset.serialNumber || "—"}</b></div>
            {scanResult.asset.latestMovement ? (
              <div className="detail-item">
                <small>Last movement</small>
                <b>
                  {scanResult.asset.latestMovement.typeLabel} · {fmtDateTime(scanResult.asset.latestMovement.occurredAt)}
                </b>
              </div>
            ) : null}
          </div>

          <div className="scanner-result-actions spaced-top">
            <a href={scanResult.asset.webPath} target="_blank" rel="noopener noreferrer" className="btn subtle">
              Open in web app
            </a>
            <button type="button" className="btn primary" onClick={() => setScanResult(null)}>
              Scan next
            </button>
          </div>
        </main>
      ) : (
        <main className="scanner-card">
          <div className={`notice ${scanResult.kind === "replaced" ? "warn" : "danger"}`}>
            <b>{scanResult.kind === "replaced" ? "Label replaced" : "Scan failed"}</b>
            <p>{scanResult.message}</p>
          </div>
          <div className="spaced-top">
            <button type="button" className="btn primary block" onClick={() => setScanResult(null)}>
              Scan next
            </button>
          </div>
        </main>
      )}
    </div>
  );
}
