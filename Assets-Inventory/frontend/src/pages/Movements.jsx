/* Asset movements: list, create/edit request, detail modal with full workflow actions. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import {
  Icon,
  MOVEMENT_LABELS,
  Modal,
  Notice,
  PageHead,
  Pill,
  StatusPill,
  fmtDate,
  fmtDateTime,
  humanize,
  pillTone,
} from "../ui.jsx";
import { Empty, OwnCompanyNotice } from "../components.jsx";

const CONDITIONS = ["New", "Good", "Fair", "Poor", "Damaged"];
const ISSUE_CONDITIONS = ["Good", "New", "Fair", "Poor", "Damaged"];

const ITEM_PILL = {
  REQUESTED: "gray",
  ISSUED: "blue",
  OUTSIDE: "blue",
  ENTERED: "amber",
  RECEIVED: "green",
  DISCREPANCY_OPEN: "red",
  RESOLVED: "green",
  RELEASED: "gray",
};

function ItemPill({ status }) {
  return <Pill tone={ITEM_PILL[status] || "gray"}>{humanize(status || "—")}</Pill>;
}

function isOverdue(m) {
  return m.status !== "CLOSED" && m.status !== "CANCELLED" && m.status !== "REJECTED" && m.expected_return && new Date(m.expected_return) < new Date();
}

function asRows(v) {
  if (Array.isArray(v)) return v;
  if (v && Array.isArray(v.rows)) return v.rows;
  return [];
}

/* ---------------- page ---------------- */

export default function Movements() {
  const app = useApp();
  const { can, version, refresh, toast, openMovement, company, auditorLike } = app;
  const auditorScope = auditorLike;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [requestOpen, setRequestOpen] = useState(null); // { existing?: {movement, items} }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      let list = [];
      if (auditorScope) {
        // Auditors never touch the company dashboard payload; read the scoped ledger directly.
        const r = await api("/movements");
        list = asRows(r);
      } else {
        try {
          const d = await api("/bootstrap");
          list = d.movements || [];
        } catch (e) {
          if (e?.status === 401) return;
          const r = await api("/movements");
          list = asRows(r);
        }
      }
      setRows(list);
    } catch (e) {
      if (e?.status === 401) return;
      setError(e?.message || "Could not load movements.");
    } finally {
      setLoading(false);
    }
  }, [auditorScope]);

  useEffect(() => {
    load();
  }, [load, version]);

  const statuses = useMemo(() => [...new Set(rows.map((m) => m.status))].filter(Boolean), [rows]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter(
      (m) =>
        (!status || m.status === status) &&
        (!term || [m.reference, m.requester_name, m.destination, m.purpose].join(" ").toLowerCase().includes(term)),
    );
  }, [rows, q, status]);

  const canSeeAll = can("movements_view_all");

  return (
    <>
      <PageHead title="Asset movements" sub="One reference tracks every request, approval, handover, gate scan and return.">
        {can("movements_request") ? (
          <button type="button" className="btn primary" onClick={() => setRequestOpen({})}>
            <Icon name="plus" size={16} /> New movement request
          </button>
        ) : null}
      </PageHead>

      {auditorScope ? (
        <OwnCompanyNotice company={company} />
      ) : !canSeeAll ? (
        <Notice tone="info">You are viewing your own movement requests only.</Notice>
      ) : null}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Movement register</h3>
            <p>
              {rows.length} request{rows.length === 1 ? "" : "s"} in scope
            </p>
          </div>
          <div className="toolbar-inline">
            <div className="search-input">
              <span>
                <Icon name="search" size={15} />
              </span>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search reference, requester, destination…"
                aria-label="Search movements"
              />
            </div>
            <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {MOVEMENT_LABELS[s] || s}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error ? (
          <div className="empty">
            <div className="empty-title">Could not load movements</div>
            <p>{error}</p>
            <button type="button" className="btn primary" onClick={load}>
              Try again
            </button>
          </div>
        ) : loading && !rows.length ? (
          <Empty small text="Loading movements…" />
        ) : !filtered.length ? (
          <div className="empty">
            <div className="empty-title">No movement records found</div>
            <p>Adjust the filters or create a new movement request.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Requested by</th>
                  <th>Destination</th>
                  <th>Return due</th>
                  <th>Assets</th>
                  <th>Status</th>
                  <th className="right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <button type="button" className="link-btn strong" onClick={() => openMovement(m.id)}>
                        {m.reference || `Movement #${m.id}`}
                      </button>
                      <div className="tiny muted">{fmtDate(m.created_at)}</div>
                    </td>
                    <td>{m.requester_name || "—"}</td>
                    <td>
                      {m.destination || "—"}
                      <div className="tiny muted">{m.purpose || ""}</div>
                    </td>
                    <td className={isOverdue(m) ? "text-red" : ""}>
                      {fmtDate(m.expected_return)}
                      {isOverdue(m) ? <div className="tiny text-red">Overdue</div> : null}
                    </td>
                    <td>{m.item_count ?? "—"}</td>
                    <td>
                      <StatusPill status={m.status} />
                    </td>
                    <td className="right">
                      <button type="button" className="btn sm subtle" onClick={() => openMovement(m.id)}>
                        Open <Icon name="chevron" size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {requestOpen ? (
        <RequestModal
          existing={requestOpen.existing || null}
          onClose={() => setRequestOpen(null)}
          onDone={() => {
            setRequestOpen(null);
            toast(requestOpen.existing ? "Request updated" : "Movement request submitted for approval");
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

/* ---------------- request create / edit modal ---------------- */

function RequestModal({ existing, onClose, onDone }) {
  const { toast } = useApp();
  const editing = Boolean(existing);
  const m = existing ? existing.movement || existing : null;
  const items = existing?.items || m?.items || [];

  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(() => new Set(items.map((i) => Number(i.asset_id ?? i.id))));
  const [form, setForm] = useState({
    purpose: m?.purpose || "",
    destination: m?.destination || "",
    expected_return: (m?.expected_return || "").slice(0, 10),
    accessories: items[0]?.accessories || "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let list = [];
      try {
        const res = await api("/assets?status=AVAILABLE&page_size=100&sort=asset_tag&dir=asc");
        list = asRows(res);
      } catch {
        list = [];
      }
      for (const it of items) {
        const aid = Number(it.asset_id ?? it.id);
        if (!list.some((a) => Number(a.id) === aid)) {
          list.unshift({
            id: aid,
            asset_tag: it.asset_tag || `Asset #${aid}`,
            name: it.asset_name || it.name || "",
            category: it.category || "",
          });
        }
      }
      if (!cancelled) {
        setAssets(list);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [items]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (id, checked) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(Number(id));
      else next.delete(Number(id));
      return next;
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const ids = [...selected];
    if (!form.purpose.trim() || !form.destination.trim() || !form.expected_return) {
      setError("Purpose, destination and expected return date are required.");
      return;
    }
    if (!ids.length) {
      setError("Select at least one asset.");
      return;
    }
    setBusy(true);
    setError("");
    const payload = {
      purpose: form.purpose.trim(),
      destination: form.destination.trim(),
      expected_return: form.expected_return,
      items: ids.map((id) => ({ asset_id: id, accessories: form.accessories.trim() })),
    };
    try {
      if (editing) {
        await api(`/movements/${m.id}`, { method: "PATCH", body: payload });
      } else {
        await api("/movements", { method: "POST", body: payload });
      }
      onDone(payload);
    } catch (err) {
      if (err?.status === 401) return;
      setError(err?.message || "Could not save the movement request.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={editing ? "Edit movement request" : "New movement request"}
      sub={editing ? `Update the scope of ${m?.reference || "this request"} and resubmit it for approval.` : "Provide the purpose, destination, return date and asset list."}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="movRequestForm" className="btn primary" disabled={busy}>
            {busy ? "Submitting…" : editing ? "Save changes" : "Submit for approval"} <Icon name="chevron" size={15} />
          </button>
        </>
      }
    >
      <form id="movRequestForm" onSubmit={submit} noValidate>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="reqPurpose">
              Purpose of movement <span className="req">*</span>
            </label>
            <input id="reqPurpose" value={form.purpose} onChange={(e) => set("purpose", e.target.value)} placeholder="e.g. Client site installation" required />
          </div>
          <div className="field">
            <label htmlFor="reqDestination">
              Destination <span className="req">*</span>
            </label>
            <input id="reqDestination" value={form.destination} onChange={(e) => set("destination", e.target.value)} placeholder="Office / site / location" required />
          </div>
          <div className="field">
            <label htmlFor="reqReturn">
              Expected return date <span className="req">*</span>
            </label>
            <input id="reqReturn" type="date" value={form.expected_return} onChange={(e) => set("expected_return", e.target.value)} required />
          </div>
          <div className="field full">
            <label htmlFor="reqAccessories">
              Accessories / items accompanying the assets <span className="muted">(optional)</span>
            </label>
            <input id="reqAccessories" value={form.accessories} onChange={(e) => set("accessories", e.target.value)} placeholder="e.g. Charger, bag, power adapter" />
          </div>
          <div className="field full">
            <label>
              Select assets <span className="req">*</span>
            </label>
            {loading ? (
              <Empty small text="Loading available assets…" />
            ) : assets.length ? (
              <div className="pick-list">
                {assets.map((a) => (
                  <label className="pick-item" key={a.id}>
                    <input type="checkbox" checked={selected.has(Number(a.id))} onChange={(e) => toggle(a.id, e.target.checked)} />
                    <span className="pick-main">
                      <b>{a.asset_tag}</b> · {a.name || ""}
                    </span>
                    <span className="pick-meta">{a.category || ""}</span>
                  </label>
                ))}
              </div>
            ) : (
              <Empty small text="No available assets to request." />
            )}
            <small>Only assets that are available, In Use / In Store and not already on an open movement are listed.</small>
          </div>
        </div>
        <div className="error-text" role="alert">
          {error}
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- movement detail overlay ---------------- */

export function MovementDetailModal({ id, onClose }) {
  const app = useApp();
  const { me, can, toast, refresh } = app;
  const [data, setData] = useState({ loading: true, error: "", movement: null, items: [], scans: [] });
  const [passQr, setPassQr] = useState("");
  const [tick, setTick] = useState(0);
  const [issueOpen, setIssueOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let qr = "";
    setData((s) => ({ ...s, loading: true, error: "" }));
    (async () => {
      try {
        const d = await api(`/movements/${id}`);
        if (cancelled) return;
        setData({ loading: false, error: "", movement: d.movement || d, items: d.items || [], scans: d.scans || [] });
        try {
          const pass = await api(`/movements/${id}/pass`);
          if (!cancelled) {
            qr = pass?.qr || pass?.qr_data_url || pass?.data_url || "";
            setPassQr(qr);
          }
        } catch {
          if (!cancelled) setPassQr("");
        }
      } catch (e) {
        if (cancelled) return;
        if (e?.status === 401) return;
        setData({ loading: false, error: e?.message || "Movement could not be loaded.", movement: null, items: [], scans: [] });
      }
    })();
    return () => {
      cancelled = true;
      if (qr?.startsWith("blob:")) URL.revokeObjectURL(qr);
    };
  }, [id, tick]);

  const m = data.movement;
  const items = data.items;
  const scans = data.scans;
  const st = m?.status || "";
  const isRequester = Boolean(m && Number(m.requester_id) === Number(me?.id));
  const adminLike = can("roles_manage", "users_manage", "settings_admin");
  const canDecide = can("movements_decide") && !isRequester;
  const canOps = can("movements_issue_receive");
  const issuedAny = items.some((i) => ["ISSUED", "OUTSIDE", "ENTERED", "RECEIVED", "DISCREPANCY_OPEN", "RESOLVED"].includes(i.item_status));

  const reload = () => {
    setTick((t) => t + 1);
    refresh();
  };

  const act = async (fn, okMsg) => {
    try {
      await fn();
      toast(okMsg);
      reload();
      return true;
    } catch (e) {
      if (e?.status === 401) return false;
      toast(e?.message || "Action failed", "error");
      return false;
    }
  };

  const decide = async (decision) => {
    let note = "";
    if (decision !== "APPROVE") {
      note = await app.prompt({
        title: decision === "REJECT" ? "Reject request" : "Request changes",
        label: decision === "REJECT" ? "Reason for rejection (required)" : "What needs to change? (required)",
        placeholder: decision === "REJECT" ? "Explain why this request is rejected" : "Describe the changes required",
        confirmText: decision === "REJECT" ? "Reject request" : "Send back for changes",
        multiline: true,
        required: true,
        danger: decision === "REJECT",
      });
      if (!note) return;
    } else {
      const ok = await app.confirm({
        title: "Approve request",
        message: "Approve this movement request and lock the asset scope?",
        confirmText: "Approve",
      });
      if (!ok) return;
    }
    const done = await act(() => api(`/movements/${id}/decision`, { method: "POST", body: { decision, note } }), "Decision recorded");
    if (done) onClose?.();
  };

  const resubmit = async () => {
    const done = await act(() => api(`/movements/${id}/resubmit`, { method: "POST" }), "Request resubmitted for approval");
    if (done) onClose?.();
  };

  const cancel = async () => {
    const ok = await app.confirm({
      title: "Cancel request",
      message: "Cancel this movement request? Reserved assets will be released.",
      confirmText: "Cancel request",
      cancelText: "Keep request",
      danger: true,
    });
    if (!ok) return;
    const done = await act(() => api(`/movements/${id}/cancel`, { method: "POST" }), "Movement request cancelled");
    if (done) onClose?.();
  };

  const closeMovement = async () => {
    const ok = await app.confirm({
      title: "Close movement",
      message: "Confirm all assets and discrepancies are reconciled and close this movement?",
      confirmText: "Close movement",
    });
    if (!ok) return;
    const done = await act(() => api(`/movements/${id}/close`, { method: "POST" }), "Movement closed");
    if (done) onClose?.();
  };

  const releaseItem = async (item) => {
    const ok = await app.confirm({
      title: "Release item",
      message: `Release ${item.asset_tag || "this asset"} from the movement? The asset becomes available again.`,
      confirmText: "Release item",
    });
    if (!ok) return;
    await act(() => api(`/movements/${id}/release`, { method: "POST", body: { item_id: Number(item.id) } }), "Item released");
  };

  const cancellable = ["PENDING_APPROVAL", "CHANGES_REQUESTED", "APPROVED"].includes(st) && !issuedAny && (isRequester || adminLike);
  const releasable = (i) => canOps && ["APPROVED", "PARTIALLY_ISSUED"].includes(st) && i.item_status === "REQUESTED";

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={<span className="mono">{m?.reference || (data.loading ? "Loading…" : "Movement")}</span>}
        sub={m ? `Movement record · requested by ${m.requester_name || "—"}` : "Movement record"}
        wide
        foot={
          <>
            <button type="button" className="btn subtle" onClick={onClose}>
              Close
            </button>
            {(st === "PENDING_APPROVAL" || st === "CHANGES_REQUESTED") && canDecide ? (
              <>
                <button type="button" className="btn danger" onClick={() => decide("REJECT")}>
                  Reject
                </button>
                <button type="button" className="btn" onClick={() => decide("CHANGES")}>
                  Request changes
                </button>
                <button type="button" className="btn primary" onClick={() => decide("APPROVE")}>
                  Approve request
                </button>
              </>
            ) : null}
            {st === "CHANGES_REQUESTED" && (isRequester || adminLike) ? (
              <>
                <button type="button" className="btn" onClick={() => setEditOpen(true)}>
                  <Icon name="edit" size={15} /> Edit items
                </button>
                <button type="button" className="btn primary" onClick={resubmit}>
                  Resubmit for approval
                </button>
              </>
            ) : null}
            {cancellable ? (
              <button type="button" className="btn danger ghost" onClick={cancel}>
                Cancel request
              </button>
            ) : null}
            {["APPROVED", "PARTIALLY_ISSUED"].includes(st) && canOps ? (
              <button type="button" className="btn primary" onClick={() => setIssueOpen(true)}>
                Confirm collection
              </button>
            ) : null}
            {["AWAITING_RECEIPT", "PARTIAL_RETURN"].includes(st) && canOps ? (
              <button type="button" className="btn primary" onClick={() => setReceiveOpen(true)}>
                Receive &amp; inspect
              </button>
            ) : null}
            {["RECEIVED_PENDING_CLOSE", "PARTIAL_RETURN"].includes(st) && canOps ? (
              <button type="button" className="btn success" onClick={closeMovement}>
                Close movement
              </button>
            ) : null}
          </>
        }
      >
        {data.loading && !m ? (
          <Empty small text="Loading movement…" />
        ) : data.error ? (
          <div className="notice danger">{data.error}</div>
        ) : (
          <>
            <div className="detail-grid">
              <div className="detail-item">
                <small>Movement reference</small>
                <b className="mono">{m.reference}</b>
              </div>
              <div className="detail-item">
                <small>Status</small>
                <div>
                  <StatusPill status={m.status} />
                </div>
              </div>
              <div className="detail-item">
                <small>Requested by</small>
                <b>{m.requester_name || "—"}</b>
              </div>
              <div className="detail-item">
                <small>Approver</small>
                <b>{m.approver_name || "Pending"}</b>
              </div>
              <div className="detail-item">
                <small>Destination</small>
                <b>{m.destination || "—"}</b>
              </div>
              <div className="detail-item">
                <small>Expected return</small>
                <b>{fmtDate(m.expected_return)}</b>
              </div>
            </div>

            <div className="notice subtle">
              <b>Purpose:</b> {m.purpose || "—"}
              {m.approval_note ? <div className="tiny muted">Approval note: {m.approval_note}</div> : null}
            </div>

            <div className="pass-box">
              <div>
                <b>Scannable movement pass</b>
                <p className="muted small">Security scans this pass and each asset barcode. The pass is linked to the live movement record.</p>
                <span className="mono mono-strong">{m.reference}</span>
              </div>
              {passQr ? (
                <img className="qr-img" src={passQr} alt="Movement pass QR code" width="104" height="104" />
              ) : (
                <span className="muted small">Pass QR unavailable</span>
              )}
            </div>

            <div className="section-head">
              <h3>Movement items</h3>
              <span className="muted small">
                {items.length} asset{items.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Accessories</th>
                    <th>Issue condition</th>
                    <th>Item status</th>
                    <th>Return condition</th>
                    {canOps ? <th /> : null}
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <b>{i.asset_tag || `Asset #${i.asset_id}`}</b>
                        <div className="tiny muted">{i.asset_name || ""}</div>
                      </td>
                      <td>{i.accessories || "—"}</td>
                      <td>{i.issue_condition || "—"}</td>
                      <td>
                        <ItemPill status={i.item_status} />
                      </td>
                      <td>
                        {i.return_condition || "—"}
                        {i.discrepancy ? <div className="tiny text-red">{i.discrepancy}</div> : null}
                      </td>
                      {canOps ? (
                        <td className="right">
                          {releasable(i) ? (
                            <button type="button" className="btn sm ghost" onClick={() => releaseItem(i)}>
                              Release
                            </button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="section-head">
              <h3>Scan history</h3>
              <span className="muted small">
                {scans.length} event{scans.length === 1 ? "" : "s"}
              </span>
            </div>
            {scans.length ? (
              <div className="timeline">
                {scans.map((s) => (
                  <div className="timeline-item" key={s.id}>
                    <span className={`timeline-dot ${s.result === "BLOCKED" ? "red" : ""}`} />
                    <div>
                      <b>
                        {humanize(s.scan_type || "")} · {s.scanned_value || ""}
                      </b>
                      <p>
                        {s.operator_name || "—"} · {s.location || "—"} ·{" "}
                        <Pill tone={pillTone(s.result || "PASS")}>{s.result || "PASS"}</Pill>
                      </p>
                    </div>
                    <time>{fmtDateTime(s.created_at)}</time>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty small">No scan events recorded yet.</div>
            )}
          </>
        )}
      </Modal>

      {issueOpen && m ? (
        <IssueModal
          movement={m}
          items={items}
          onClose={() => setIssueOpen(false)}
          onDone={() => {
            setIssueOpen(false);
            toast("Collection recorded — movement is ready for gate exit");
            reload();
          }}
        />
      ) : null}
      {receiveOpen && m ? (
        <ReceiveModal
          movement={m}
          items={items}
          onClose={() => setReceiveOpen(false)}
          onDone={() => {
            setReceiveOpen(false);
            toast("Return inspection recorded");
            reload();
          }}
        />
      ) : null}
      {editOpen && m ? (
        <RequestModal
          existing={{ movement: m, items }}
          onClose={() => setEditOpen(false)}
          onDone={() => {
            setEditOpen(false);
            reload();
          }}
        />
      ) : null}
    </>
  );
}

/* ---------------- issue modal ---------------- */

function IssueModal({ movement, items, onClose, onDone }) {
  const pending = items.filter((i) => i.item_status === "REQUESTED");
  const [selected, setSelected] = useState(() => new Set(pending.map((i) => Number(i.id))));
  const [conds, setConds] = useState(() => {
    const o = {};
    for (const i of pending) o[i.id] = "Good";
    return o;
  });
  const [location, setLocation] = useState("Stores counter");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const toggle = (id, checked) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(Number(id));
      else next.delete(Number(id));
      return next;
    });

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const chosen = [...selected];
    if (!chosen.length) {
      setError("Select at least one asset to issue.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/movements/${movement.id}/issue`, {
        method: "POST",
        body: {
          items: chosen.map((item_id) => {
            const item = pending.find((i) => Number(i.id) === item_id);
            return { item_id, condition: conds[item_id] || "Good", asset_tag: item?.asset_tag, location };
          }),
        },
      });
      onDone();
    } catch (err) {
      if (err?.status === 401) return;
      setError(err?.message || "Collection could not be recorded.");
      setBusy(false);
    }
  };

  if (!pending.length) {
    return (
      <Modal open onClose={onClose} title="Confirm asset collection" narrow foot={<button type="button" className="btn subtle" onClick={onClose}>Close</button>}>
        <Empty small text="No items are waiting to be issued." />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="Confirm asset collection"
      sub="Record handover before the assets can pass the security gate."
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="issueForm" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Confirm handover"}
          </button>
        </>
      }
    >
      <form id="issueForm" onSubmit={submit} noValidate>
        <Notice tone="info" title="Collection verification">
          Confirm only assets physically handed over. Record the condition of each asset; remaining items stay on the movement for a later collection.
        </Notice>
        <div className="field">
          <label htmlFor="issuePass">Movement pass</label>
          <input id="issuePass" value={movement.reference || ""} readOnly />
        </div>
        <div className="pick-list">
          {pending.map((i) => (
            <div key={i.id} className="pick-item static">
              <label className="pick-check">
                <input type="checkbox" checked={selected.has(Number(i.id))} onChange={(e) => toggle(i.id, e.target.checked)} />
                <span className="pick-main">
                  <b>{i.asset_tag || ""}</b> · {i.asset_name || ""}
                </span>
              </label>
              <select className="select sm" value={conds[i.id] || "Good"} onChange={(e) => setConds((c) => ({ ...c, [i.id]: e.target.value }))} aria-label={`Condition for ${i.asset_tag || ""}`}>
                {ISSUE_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
        <div className="field">
          <label htmlFor="issueLocation">Handover location</label>
          <input id="issueLocation" value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>
        <div className="error-text" role="alert">
          {error}
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- receive modal ---------------- */

function ReceiveModal({ movement, items, onClose, onDone }) {
  const entered = items.filter((i) => i.item_status === "ENTERED");
  const [selected, setSelected] = useState(() => new Set(entered.map((i) => Number(i.id))));
  const [conds, setConds] = useState(() => {
    const o = {};
    for (const i of entered) o[i.id] = "Good";
    return o;
  });
  const [discs, setDiscs] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const toggle = (id, checked) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(Number(id));
      else next.delete(Number(id));
      return next;
    });

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const chosen = [...selected];
    if (!chosen.length) {
      setError("Select at least one asset to receive.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/movements/${movement.id}/receive`, {
        method: "POST",
        body: {
          items: chosen.map((item_id) => ({
            item_id,
            condition: conds[item_id] || "Good",
            discrepancy: (discs[item_id] || "").trim(),
          })),
        },
      });
      onDone();
    } catch (err) {
      if (err?.status === 401) return;
      setError(err?.message || "Return inspection could not be recorded.");
      setBusy(false);
    }
  };

  if (!entered.length) {
    return (
      <Modal open onClose={onClose} title="Receive & inspect returned assets" narrow foot={<button type="button" className="btn subtle" onClick={onClose}>Close</button>}>
        <Empty small text="No assets are waiting at the return gate." />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="Receive & inspect returned assets"
      sub={`Movement ${movement.reference || ""}`}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="receiveForm" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Record receipt"}
          </button>
        </>
      }
    >
      <form id="receiveForm" onSubmit={submit} noValidate>
        <Notice tone="info" title="Receipt inspection">
          Only assets already scanned at return entry can be received. Record their condition and any discrepancy — a discrepancy opens a case automatically.
        </Notice>
        {entered.map((i) => (
          <div className="receive-card" key={i.id}>
            <label className="pick-check">
              <input type="checkbox" checked={selected.has(Number(i.id))} onChange={(e) => toggle(i.id, e.target.checked)} />
              <span className="pick-main">
                <b>{i.asset_tag || ""}</b> · {i.asset_name || ""}
              </span>
            </label>
            <div className="form-grid two">
              <div className="field">
                <label htmlFor={`rcond_${i.id}`}>Condition</label>
                <select id={`rcond_${i.id}`} className="select" value={conds[i.id] || "Good"} onChange={(e) => setConds((c) => ({ ...c, [i.id]: e.target.value }))}>
                  {CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor={`rdisc_${i.id}`}>Discrepancy (leave blank if none)</label>
                <input
                  id={`rdisc_${i.id}`}
                  value={discs[i.id] || ""}
                  onChange={(e) => setDiscs((d) => ({ ...d, [i.id]: e.target.value }))}
                  placeholder="Missing charger / damaged screen…"
                />
              </div>
            </div>
          </div>
        ))}
        <div className="error-text" role="alert">
          {error}
        </div>
      </form>
    </Modal>
  );
}
