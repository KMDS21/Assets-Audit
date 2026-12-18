/* Discrepancy cases: list and resolve with an explicit asset outcome. */
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Kpi, Modal, Notice, PageHead, Pill, fmtDate, fmtDateTime } from "../ui.jsx";

const OUTCOMES = ["In Store", "Lost", "Disposed"];

export default function Cases() {
  const { can, version, refresh, toast } = useApp();
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resolving, setResolving] = useState(null);
  const [outcome, setOutcome] = useState("In Store");
  const [resolution, setResolution] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const d = await api("/bootstrap");
      setCases(d.cases || []);
    } catch (e) {
      if (e?.status === 401) return;
      setError(e?.message || "Could not load cases.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, version]);

  const open = cases.filter((c) => c.status === "OPEN");
  const closed = cases.filter((c) => c.status !== "OPEN");
  const canResolve = can("cases_resolve");

  const openResolve = (c) => {
    setResolving(c);
    setOutcome("In Store");
    setResolution("");
    setFormError("");
    setBusy(false);
  };

  const submitResolve = async (e) => {
    e.preventDefault();
    if (!resolving || busy) return;
    if (!resolution.trim()) {
      setFormError("Resolution details are required.");
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      await api(`/cases/${resolving.id}/resolve`, {
        method: "POST",
        body: { resolution: resolution.trim(), outcome },
      });
      toast("Discrepancy resolved");
      setResolving(null);
      refresh();
    } catch (err) {
      if (err?.status === 401) return;
      setFormError(err?.message || "Case could not be resolved.");
      setBusy(false);
    }
  };

  const card = (c) => (
    <div className={`case-card ${c.status === "OPEN" ? "is-open" : ""}`} key={c.id}>
      <div className="case-top">
        <div>
          <h4>
            {c.asset_tag || "Asset"} · {c.asset_name || "Movement discrepancy"}
          </h4>
          <p className="muted small">{c.issue || "—"}</p>
        </div>
        <Pill tone={c.status === "OPEN" ? "amber" : "green"}>{c.status === "OPEN" ? "Open" : "Resolved"}</Pill>
      </div>
      <div className="case-meta">
        <span>
          <Icon name="movements" size={13} /> {c.reference || "—"}
        </span>
        <span>
          Opened by {c.opened_by_name || "—"} · {fmtDate(c.created_at)}
        </span>
        {c.resolved_at ? (
          <span>
            Resolved {fmtDateTime(c.resolved_at)}
            {c.resolved_by_name ? ` by ${c.resolved_by_name}` : ""}
          </span>
        ) : null}
        {c.outcome ? <Pill tone="gray">{c.outcome}</Pill> : null}
      </div>
      {c.status === "OPEN" ? (
        <div className="case-foot">
          {canResolve ? (
            <button type="button" className="btn sm primary" onClick={() => openResolve(c)}>
              Resolve case
            </button>
          ) : (
            <span className="muted small">Waiting for a user with case resolution permission.</span>
          )}
        </div>
      ) : (
        <div className="case-resolution">
          <b>Resolution:</b> {c.resolution || "—"}
        </div>
      )}
    </div>
  );

  return (
    <>
      <PageHead title="Discrepancies" sub="Shortages, damage, missing accessories and unmatched scans. A movement stays open until every case is resolved.">
        <span className={`pill ${open.length ? "amber" : "green"}`}>{open.length} open</span>
      </PageHead>

      <div className="kpi-grid four">
        <Kpi label="Open cases" value={open.length} foot="Require a resolution" iconName="cases" tone="tone-amber" />
        <Kpi label="Resolved cases" value={closed.length} foot="Closed with an outcome" iconName="check" tone="tone-green" />
      </div>

      {error ? (
        <div className="notice danger">
          <b>Could not load cases</b>
          <p>{error}</p>
          <button type="button" className="btn sm subtle" onClick={load}>
            Try again
          </button>
        </div>
      ) : null}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Open cases</h3>
            <p>Choose what happened to the asset when resolving</p>
          </div>
        </div>
        <div className="case-grid">
          {loading && !cases.length ? (
            <div className="empty small">Loading cases…</div>
          ) : open.length ? (
            open.map(card)
          ) : (
            <div className="empty">
              <div className="empty-title">No open discrepancies</div>
              <p>Every returned asset has been reconciled.</p>
            </div>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Resolved history</h3>
            <p>Past discrepancies and their outcomes</p>
          </div>
          <span className="muted small">
            {closed.length} record{closed.length === 1 ? "" : "s"}
          </span>
        </div>
        <div className="case-grid">{closed.length ? closed.map(card) : <div className="empty small">No resolved cases yet.</div>}</div>
      </section>

      {resolving ? (
        <Modal
          open
          onClose={() => !busy && setResolving(null)}
          title="Resolve discrepancy case"
          sub={`Case for ${resolving.asset_tag || "asset"}`}
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setResolving(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" form="caseResolveForm" className="btn primary" disabled={busy}>
                {busy ? "Resolving…" : "Resolve case"}
              </button>
            </>
          }
        >
          <form id="caseResolveForm" onSubmit={submitResolve} noValidate>
            <Notice tone="info" title={`Resolving ${resolving.asset_tag || "asset"}`}>
              Pick the asset's new lifecycle state, then record what happened. The case closes and the movement can be closed once nothing else is outstanding.
            </Notice>
            <div className="form-stack">
              <div className="field">
                <label htmlFor="caseOutcome">
                  Asset outcome <span className="req">*</span>
                </label>
                <select id="caseOutcome" className="select" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                  {OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
                <small>In Store → available again · Lost / Disposed → not requestable.</small>
              </div>
              <div className="field">
                <label htmlFor="caseResolution">
                  Resolution details <span className="req">*</span>
                </label>
                <textarea id="caseResolution" rows="3" value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="Recovered, authorised loss/disposal, etc." />
              </div>
            </div>
            <div className="error-text" role="alert">
              {formError}
            </div>
          </form>
        </Modal>
      ) : null}
    </>
  );
}
