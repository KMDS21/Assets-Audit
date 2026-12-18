/* Activity log: server-side search, action filter and pagination. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, PageHead, Pill, fmtDateTime, humanize } from "../ui.jsx";
import { OwnCompanyNotice } from "../components.jsx";

function labelAction(a) {
  return String(a || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
}

function actionTone(action) {
  const a = String(action || "");
  if (/block|delete|reject|fail/i.test(a)) return "red";
  if (/creat|approv|clos|resolv|import|assign/i.test(a)) return "green";
  return "blue";
}

export default function Audit() {
  const { version, company, auditorLike } = useApp();
  const auditorScope = auditorLike;
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [actions, setActions] = useState([]);
  const [data, setData] = useState({ loading: true, error: "", rows: [], total: 0 });
  const reqSeq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    const seq = ++reqSeq.current;
    setData((s) => ({ ...s, loading: true, error: "" }));
    try {
      const d = await api("/audit" + qs({ q: debouncedQ, action, page, page_size: pageSize }));
      if (seq !== reqSeq.current) return;
      const rows = d?.rows || (Array.isArray(d) ? d : []);
      const total = Number(d?.total ?? rows.length);
      if (Array.isArray(d?.actions)) setActions(d.actions);
      setData({ loading: false, error: "", rows, total });
    } catch (e) {
      if (seq !== reqSeq.current || e?.status === 401) return;
      setData({ loading: false, error: e?.message || "Could not load the activity log.", rows: [], total: 0 });
    }
  }, [debouncedQ, action, page, pageSize]);

  useEffect(() => {
    load();
  }, [load, version]);

  const pages = Math.max(1, Math.ceil(data.total / pageSize));

  return (
    <>
      <PageHead
        title={auditorScope ? "Activity" : "Activity log"}
        sub="Append-only record of asset changes, approvals, handovers, gate scans and administrative actions."
      />

      {auditorScope ? <OwnCompanyNotice company={company} /> : null}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>System activity</h3>
            <p>Search by asset tag, movement reference, details or user</p>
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
                placeholder="Search activity…"
                aria-label="Search activity"
              />
            </div>
            <select
              className="select"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by action"
            >
              <option value="">All actions</option>
              {actions.map((a) => (
                <option key={a} value={a}>
                  {labelAction(a)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {data.error ? (
          <div className="empty">
            <div className="empty-title">Could not load the activity log</div>
            <p>{data.error}</p>
            <button type="button" className="btn primary" onClick={load}>
              Try again
            </button>
          </div>
        ) : data.loading && !data.rows.length ? (
          <div className="empty small">Loading activity…</div>
        ) : !data.rows.length ? (
          <div className="empty">
            <div className="empty-title">No activity matches</div>
            <p>Try a different search or action filter.</p>
          </div>
        ) : (
          <>
            <div className={`table-wrap ${data.loading ? "is-loading" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Asset</th>
                    <th>Movement</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((a, i) => (
                    <tr key={a.id || i}>
                      <td className="nowrap">{fmtDateTime(a.created_at)}</td>
                      <td>
                        {a.user_name || a.username || "System"}
                        {a.actor_role ? <div className="tiny muted">{String(a.actor_role).replaceAll("_", " ")}</div> : null}
                      </td>
                      <td>
                        <Pill tone={actionTone(a.action)}>{labelAction(a.action)}</Pill>
                      </td>
                      <td className="mono">{a.asset_tag || "—"}</td>
                      <td className="mono">{a.reference || "—"}</td>
                      <td>{a.details || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pager">
              <span className="muted small">
                {data.total} event{data.total === 1 ? "" : "s"}
              </span>
              <div className="pager-btns">
                <button type="button" className="btn sm subtle" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Previous
                </button>
                <span className="pager-pos">
                  Page {page} of {pages}
                </span>
                <button type="button" className="btn sm subtle" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}
