/* Scanner phones: pair a dedicated mobile phone with an 8-digit one-time code,
 * list/revoke active phones immediately, and view recent QR scan history.
 */
import { useEffect, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Pill, fmtDateTime } from "../ui.jsx";
import { EmptyPanel, ErrorPanel, LoadingPanel, useApi } from "../backend-ui.jsx";

function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function PairPhoneModal({ open, onClose, onCreated }) {
  const { toast } = useApp();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issued, setIssued] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setError("");
      setIssued(null);
      setSecondsLeft(0);
    }
  }, [open]);

  useEffect(() => {
    if (!issued?.expiresAt) return;
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(issued.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [issued]);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await api("/scanner/pairing-codes", {
        method: "POST",
        body: { password },
      });
      setIssued(res);
      setPassword("");
      onCreated?.();
    } catch (err) {
      setError(err?.message || "Could not create a pairing code.");
    } finally {
      setBusy(false);
    }
  };

  const scannerUrl = `${window.location.origin}/scan`;
  const copyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied`);
    } catch {
      toast("Could not copy to clipboard", "error");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pair a scanner phone"
      sub="Generate a single-use 8-digit pairing code valid for 5 minutes."
      narrow
      foot={
        issued ? (
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn subtle" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" form="pairCodeForm" className="btn primary" disabled={busy}>
              {busy ? "Generating…" : "Generate code"}
            </button>
          </>
        )
      }
    >
      {!issued ? (
        <form id="pairCodeForm" className="form-stack" onSubmit={submit}>
          <p className="muted small">
            For security, confirm your current password before generating a pairing code for your account.
          </p>
          <div className="field">
            <label htmlFor="pairPassword">Current password *</label>
            <input
              id="pairPassword"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
          {error ? <div className="error-text" role="alert">{error}</div> : null}
        </form>
      ) : (
        <div className="form-stack">
          <div className="pairing-code-box">
            <span className="pattern-preview-label">One-time pairing code</span>
            <strong className="pairing-code-digits mono">{issued.formattedCode}</strong>
            <small className={secondsLeft === 0 ? "pattern-preview-err" : ""}>
              {secondsLeft > 0 ? `Expires in ${formatCountdown(secondsLeft)} · single use` : "Code expired — generate a new one"}
            </small>
            <div className="toolbar-inline spaced-top">
              <button type="button" className="btn sm subtle" onClick={() => copyText(issued.code, "Pairing code")}>
                <Icon name="copy" size={14} /> Copy code
              </button>
              <button type="button" className="btn sm subtle" onClick={() => copyText(scannerUrl, "Scanner link")}>
                <Icon name="copy" size={14} /> Copy /scan link
              </button>
            </div>
          </div>

          <div className="notice info">
            <b>On your phone:</b>
            <p className="small">
              1. Open <code className="mono">{scannerUrl}</code> in Chrome or Safari.
              <br />
              2. Sign in with your account and enter the 8-digit code above.
              <br />
              3. Name the phone (e.g. &ldquo;Warehouse Pixel&rdquo;) and tap <b>Pair this phone</b>.
            </p>
          </div>
        </div>
      )}
    </Modal>
  );
}

const SCAN_RESULT_PILL = {
  FOUND: { tone: "green", label: "Found" },
  RETIRED: { tone: "amber", label: "Label replaced" },
  NOT_FOUND: { tone: "red", label: "Not found" },
  INVALID_FORMAT: { tone: "gray", label: "Invalid QR" },
  RATE_LIMITED: { tone: "red", label: "Rate limited" },
};

export default function ScannerDevices() {
  const { activeCompany, isPlatform, toast, confirm } = useApp();
  const [scope, setScope] = useState("own");
  const [pairOpen, setPairOpen] = useState(false);

  const devices = useApi(
    (signal) => api(`/scanner/devices${qs({ scope })}`, { signal }),
    [scope],
  );
  const events = useApi(
    (signal) =>
      api(
        `/scanner/events${qs({
          companyId: isPlatform && activeCompany?.id ? activeCompany.id : undefined,
          page: 1,
          pageSize: 20,
        })}`,
        { signal },
      ),
    [isPlatform, activeCompany?.id],
  );

  const revoke = async (device) => {
    const ok = await confirm({
      title: `Revoke "${device.name}"?`,
      message: "This phone will be blocked on its very next scan request. It will need a new pairing code to be used again.",
      confirmText: "Revoke phone",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/scanner/devices/${device.id}`, { method: "DELETE", body: {} });
      toast(`Revoked "${device.name}"`);
      devices.reload();
    } catch (err) {
      toast(err?.message || "Could not revoke phone.", "error");
    }
  };

  const items = devices.data?.items || [];
  const canManageOthers = Boolean(devices.data?.canManageOthers);
  const maxPerUser = devices.data?.maxPerUser || 3;
  const activeOwnCount = items.filter((d) => d.isOwn && d.status === "ACTIVE").length;
  const scanRows = events.data?.items || [];

  return (
    <>
      <PageHead
        title="Scanner phones"
        sub={`Pair dedicated phones to scan asset QR tags securely · up to ${maxPerUser} active phones per account`}
      >
        <a href="/scan" target="_blank" rel="noopener noreferrer" className="btn subtle">
          <Icon name="eye" size={15} /> Open /scan
        </a>
        <button type="button" className="btn primary" onClick={() => setPairOpen(true)}>
          <Icon name="plus" size={16} /> Pair phone
        </button>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Paired phones</h3>
            <p>
              {scope === "own"
                ? `${activeOwnCount} of ${maxPerUser} active phone slots used`
                : `Showing paired phones across your managed scope`}
            </p>
          </div>
          {canManageOthers ? (
            <div className="toolbar-inline">
              <button type="button" className={`btn sm ${scope === "own" ? "primary" : "subtle"}`} onClick={() => setScope("own")}>
                My phones
              </button>
              <button type="button" className={`btn sm ${scope === "all" ? "primary" : "subtle"}`} onClick={() => setScope("all")}>
                All phones
              </button>
            </div>
          ) : null}
        </div>

        {devices.loading && !devices.data ? (
          <LoadingPanel label="Loading paired phones…" />
        ) : devices.error && !devices.data ? (
          <ErrorPanel error={devices.error} onRetry={devices.reload} />
        ) : !items.length ? (
          <EmptyPanel
            title="No paired phones yet"
            text='Click "Pair phone" to generate an 8-digit code and register a dedicated phone for QR scanning.'
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Phone</th>
                  {scope === "all" ? <th>Account</th> : null}
                  <th>Status</th>
                  <th>Paired</th>
                  <th>Last scan / seen</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {items.map((d) => {
                  const locked = d.lockedUntil && new Date(d.lockedUntil).getTime() > Date.now();
                  return (
                    <tr key={d.id}>
                      <td>
                        <b>{d.name}</b>
                        {d.revokeReason ? <div className="muted tiny">{d.revokeReason}</div> : null}
                      </td>
                      {scope === "all" ? (
                        <td>
                          <div>{d.user?.name || "—"}</div>
                          <div className="muted tiny">
                            {d.user?.username || ""}
                            {d.company ? ` · ${d.company.code}` : ""}
                          </div>
                        </td>
                      ) : null}
                      <td>
                        {d.status === "REVOKED" ? (
                          <Pill tone="gray">Revoked</Pill>
                        ) : locked ? (
                          <Pill tone="red">Locked</Pill>
                        ) : (
                          <Pill tone="green">Active</Pill>
                        )}
                      </td>
                      <td>{fmtDateTime(d.pairedAt)}</td>
                      <td>{d.lastSeenAt ? fmtDateTime(d.lastSeenAt) : "Never"}</td>
                      <td>
                        {d.status === "ACTIVE" ? (
                          <button type="button" className="btn sm danger ghost" onClick={() => revoke(d)}>
                            Revoke
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Recent scan history</h3>
            <p>Every scan is checked live against the database and logged here.</p>
          </div>
          <button type="button" className="btn sm subtle" onClick={events.reload}>
            <Icon name="refresh" size={14} /> Refresh
          </button>
        </div>
        {events.loading && !events.data ? (
          <LoadingPanel label="Loading scan history…" />
        ) : events.error && !events.data ? (
          <ErrorPanel error={events.error} onRetry={events.reload} />
        ) : !scanRows.length ? (
          <EmptyPanel title="No scans recorded yet" text="Scans made from paired phones will appear here." />
        ) : (
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Asset</th>
                  <th>Result</th>
                  <th>Phone</th>
                  <th>User</th>
                </tr>
              </thead>
              <tbody>
                {scanRows.map((ev) => {
                  const badge = SCAN_RESULT_PILL[ev.result] || { tone: "gray", label: ev.result };
                  return (
                    <tr key={ev.id}>
                      <td>{fmtDateTime(ev.occurredAt)}</td>
                      <td>
                        {ev.asset ? (
                          <>
                            <b className="mono">{ev.asset.assetNumber}</b>
                            <div className="muted tiny">{ev.asset.name}</div>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td><Pill tone={badge.tone}>{badge.label}</Pill></td>
                      <td>{ev.device?.name || "—"}</td>
                      <td>{ev.user?.name || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PairPhoneModal open={pairOpen} onClose={() => setPairOpen(false)} onCreated={devices.reload} />
    </>
  );
}
