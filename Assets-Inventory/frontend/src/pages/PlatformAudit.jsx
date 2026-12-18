/* Platform audit: platform-scope actions with server-side search, action filter and pagination. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, PageHead, Pill, fmtDateTime } from "../ui.jsx";
import { Empty } from "../components.jsx";

function labelAction(a) {
  return String(a || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
}

function actionTone(action) {
  const a = String(action || "");
  if (/suspend|delete|archive|block|reject|fail|reset/i.test(a)) return "red";
  if (/creat|approv|clos|resolv|assign|activat|feature/i.test(a)) return "green";
  return "blue";
}

export default function PlatformAuditPage() {
  const { can, version } = useApp();
  const allowed = can("platform_audit_view");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [actions, setActions] = useState([]);
  const [data, setData] = useState({ loading: true, error: "", rows: [], total: 0 });
  const reqSeq = useRef(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    if (!allowed) return;
    const seq = ++reqSeq.current;
    setData((s) => ({ ...s, loading: true, error: "" }));
    try {
      const d = await api("/platform/audit" + qs({ q: debouncedQ, action, page, page_size: pageSize }));
      if (seq !== reqSeq.current) return;
      const rows = d?.rows || (Array.isArray(d) ? d : []);
      const total = Number(d?.total ?? rows.length);
      if (Array.isArray(d?.actions) && d.actions.length) setActions(d.actions);
      setData({ loading: false, error: "", rows, total });
    } catch (err) {
      if (seq !== reqSeq.current || err?.status === 401) return;
      setData({ loading: false, error: err?.message || "Could not load the platform audit.", rows: [], total: 0 });
    }
  }, [allowed, debouncedQ, action, page, pageSize]);

  useEffect(() => {
    load();
  }, [load, version, tick]);

  if (!allowed) {
    return (
      <>
        <PageHead title="Platform audit" sub="Platform owner actions and cross-company platform activity." />
        <section className="panel">
          <Empty title="Not available" text="Your role does not include platform audit access." />
        </section>
      </>
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / pageSize));

  return (
    <>
      <PageHead title="Platform audit" sub="Platform-scope actions: companies provisioned, status changed, features toggled, administrators created or reset, master data changed and backup downloads.">
        <button type="button" className="btn subtle" onClick={() => setTick((t) => t + 1)} disabled={data.loading}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Platform activity</h3>
            <p>Append-only record of platform staff actions across tenants</p>
          </div>
          <div className="toolbar-inline">
            <div className="search-input">
              <span>
                <Icon name="search" size={15} />
              </span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search action, company or details…" aria-label="Search platform audit" />
            </div>
            <select
              className="select"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
              aria-label="Filter platform audit by action"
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
            <div className="empty-title">Could not load the platform audit</div>
            <p>{data.error}</p>
            <button type="button" className="btn primary" onClick={() => setTick((t) => t + 1)}>
              Try again
            </button>
          </div>
        ) : data.loading && !data.rows.length ? (
          <div className="empty small">Loading platform activity…</div>
        ) : !data.rows.length ? (
          <div className="empty">
            <div className="empty-title">No platform activity found</div>
            <p>Try a different search or action filter.</p>
          </div>
        ) : (
          <>
            <div className={`table-wrap ${data.loading ? "is-loading" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Company</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((a, i) => (
                    <tr key={a.id || i}>
                      <td className="nowrap">{fmtDateTime(a.created_at)}</td>
                      <td>
                        {a.user_name || a.actor_name || a.username || "System"}
                        {a.actor_role ? <div className="tiny muted">{String(a.actor_role).replaceAll("_", " ")}</div> : null}
                      </td>
                      <td>
                        {a.company_name ? (
                          a.company_name
                        ) : a.company_code ? (
                          <span className="mono">{a.company_code}</span>
                        ) : (
                          <span className="pill gray">Platform</span>
                        )}
                      </td>
                      <td>
                        <Pill tone={actionTone(a.action)}>{labelAction(a.action)}</Pill>
                      </td>
                      <td>
                        {a.details || a.detail || "—"}
                        {a.asset_tag ? <span className="mono small"> · {a.asset_tag}</span> : null}
                      </td>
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
