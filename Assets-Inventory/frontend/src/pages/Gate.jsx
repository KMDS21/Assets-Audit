/* Security gate console: exit / return-entry validation by movement pass and asset tags. */
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, MOVEMENT_LABELS, PageHead, StatusPill, fmtDate } from "../ui.jsx";

const OPEN_GATE = ["ISSUED", "PARTIALLY_ISSUED", "OUTSIDE", "AWAITING_RECEIPT", "PARTIAL_RETURN"];

const RULES = [
  ["01", "Live pass validation", "The movement reference must match the live record and its status must allow this scan type."],
  ["02", "Asset-level verification", "Each barcode must belong to the movement and be issued for exit or outstanding for return."],
  ["03", "Duplicate prevention", "Already-exited or unissued items are blocked. Blocked attempts are recorded, not silently dropped."],
  ["04", "Independent event log", "Operator, time, location and result are retained. Return entry never closes a movement."],
];

export default function Gate() {
  const { refresh, toast, version } = useApp();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scanType, setScanType] = useState("EXIT");
  const [location, setLocation] = useState("Main Security Gate");
  const [pass, setPass] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { tone, title, text }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api("/bootstrap");
      setRows((d.movements || []).filter((m) => OPEN_GATE.includes(m.status)));
    } catch (e) {
      if (e?.status !== 401) setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, version]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const ref = pass.trim();
    const tagList = tags
      .split(/[\n,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    setResult(null);
    if (!ref) {
      setResult({ tone: "danger", title: "Pass required", text: "Enter or scan the movement pass reference." });
      return;
    }
    if (!tagList.length) {
      setResult({ tone: "danger", title: "Asset required", text: "Scan at least one asset barcode." });
      return;
    }
    setBusy(true);
    try {
      const found = await api("/lookup?" + new URLSearchParams({ q: ref }));
      if (!found || found.type !== "movement") throw new Error("Movement pass not recognised");
      const r = await api(`/movements/${found.id}/gate`, {
        method: "POST",
        body: { scan_type: scanType, pass: ref, asset_tags: tagList, location: location.trim() },
      });
      const msg = r?.message || "Scan recorded";
      setResult({
        tone: "success",
        title: msg,
        text: `${scanType.replaceAll("_", " ")} · ${tagList.length} asset(s) · ${new Date().toLocaleTimeString()}`,
      });
      toast(msg);
      setTags("");
      refresh();
    } catch (err) {
      if (err?.status === 401) return;
      const msg = err?.message || "Gate scan rejected";
      setResult({ tone: "danger", title: "Scan blocked", text: msg });
      toast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title="Security gate" sub="Validate the live movement pass and every asset crossing the gate — exits and return entries are logged independently.">
        <span className="pill blue">
          <Icon name="gate" size={14} /> Gate control
        </span>
      </PageHead>

      <div className="grid-2 gate-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Gate scan console</h3>
              <p>Scan or type the movement pass and asset tags</p>
            </div>
            <span className="panel-icon">
              <Icon name="gate" size={18} />
            </span>
          </div>
          <form className="form-stack" onSubmit={submit} noValidate>
            <div className="form-grid two">
              <div className="field">
                <label htmlFor="gateType">Scan type</label>
                <select id="gateType" className="select" value={scanType} onChange={(e) => setScanType(e.target.value)}>
                  <option value="EXIT">Security exit</option>
                  <option value="RETURN_ENTRY">Return entry</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="gateLocation">Gate / location</label>
                <input id="gateLocation" value={location} onChange={(e) => setLocation(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="gatePass">
                Movement pass reference <span className="req">*</span>
              </label>
              <input id="gatePass" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Scan or enter AM-YYYYMMDD-XXXXX" autoComplete="off" required />
            </div>
            <div className="field">
              <label htmlFor="gateTags">
                Asset barcode(s) <span className="req">*</span>
              </label>
              <textarea id="gateTags" rows="3" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Scan one asset tag per line or separate with commas" />
              <small>Only assets in the issued movement can exit; only outstanding assets can re-enter.</small>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? "Validating…" : "Validate & record scan"} <Icon name="chevron" size={15} />
              </button>
              <button type="button" className="btn ghost" onClick={load}>
                <Icon name="refresh" size={15} /> Refresh lists
              </button>
            </div>
          </form>
          <div className="gate-result" role="status">
            {result ? (
              <div className={`notice ${result.tone}`}>
                <b>{result.title}</b>
                <div>{result.text}</div>
              </div>
            ) : null}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Gate control rules</h3>
              <p>Applied to every scan</p>
            </div>
          </div>
          <div className="rule-list">
            {RULES.map(([no, title, text]) => (
              <div className="rule" key={no}>
                <span className="rule-no">{no}</span>
                <div>
                  <b>{title}</b>
                  <p>{text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Movements expecting gate action</h3>
            <p>Issued for exit or awaiting return entry</p>
          </div>
          <span className="muted small">
            {rows.length} movement{rows.length === 1 ? "" : "s"}
          </span>
        </div>
        {loading && !rows.length ? (
          <div className="empty small">Loading movements…</div>
        ) : rows.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Requested by</th>
                  <th>Destination</th>
                  <th>Return due</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <button
                        type="button"
                        className="link-btn strong mono"
                        onClick={() => {
                          setPass(m.reference || "");
                          const el = document.getElementById("gatePass");
                          if (el) el.focus();
                        }}
                      >
                        {m.reference}
                      </button>
                      <div className="tiny muted">{fmtDate(m.created_at)}</div>
                    </td>
                    <td>{m.requester_name || "—"}</td>
                    <td>{m.destination || "—"}</td>
                    <td>{fmtDate(m.expected_return)}</td>
                    <td>
                      <StatusPill status={m.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty small">No movements are currently waiting at the gate.</div>
        )}
      </section>
    </>
  );
}
