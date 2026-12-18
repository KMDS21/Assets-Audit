import { useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, PageHead, fmtDateTime, humanize } from "../ui.jsx";
import { EmptyPanel, ErrorPanel, LoadingPanel, Pager, RolePill, useApi } from "../backend-ui.jsx";

export default function Activity({ platform = false }) {
  const { activeCompany, isPlatform, can } = useApp();
  const companyId = activeCompany?.id || "";
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const scoped = !platform && isPlatform && companyId;
  const list = useApi(
    () => api(`/audit${qs({ ...(scoped ? { companyId } : {}), q, action, entityType, from, to, page, pageSize: 25 })}`),
    [companyId, platform, q, action, entityType, from, to, page],
  );

  if (!platform && !companyId && !isPlatform) {
    return (<><PageHead title="Activity" /><div className="panel"><EmptyPanel title="No company workspace" /></div></>);
  }

  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const pages = list.data?.totalPages || 1;
  const title = platform ? "Platform activity" : "Activity";

  return (
    <>
      <PageHead
        title={title}
        sub={platform ? "Every provider and company action across the platform" : scoped ? `Showing ${activeCompany.name} only` : `Activity for ${activeCompany?.name || "your company"}`}
      />
      <section className="panel filter-panel">
        <div className="filter-bar">
          <label className="search-input grow">
            <span><Icon name="search" size={15} /></span>
            <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search actor, action, entity or summary" aria-label="Search activity" />
          </label>
          <input className="input" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} placeholder="Action contains…" aria-label="Action filter" />
          <input className="input" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} placeholder="Entity type" aria-label="Entity filter" />
          <input type="date" className="input" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="From date" />
          <input type="date" className="input" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="To date" />
        </div>
      </section>

      <section className="panel">
        <div className="panel-head"><div><h3>Audit log</h3><p>{total} event{total === 1 ? "" : "s"} · append-only</p></div></div>
        {list.loading ? <LoadingPanel label="Loading activity…" /> : list.error ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Summary</th></tr></thead>
                <tbody>
                  {items.map((a) => (
                    <tr key={a.id}>
                      <td>{fmtDateTime(a.createdAt)}</td>
                      <td>
                        <b>{a.actorName || "System"}</b>
                        <div className="muted tiny">{a.actorRole ? <RolePill value={a.actorRole} /> : ""}</div>
                      </td>
                      <td><span className="mono tiny">{a.action}</span></td>
                      <td>
                        <div className="small">{humanize(a.entityType)}</div>
                        <div className="muted tiny mono">{a.entityLabel || a.entityId || "—"}</div>
                      </td>
                      <td>{a.summary || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!items.length ? <div className="empty"><div className="empty-title">No activity found</div><p>Try clearing the filters or a wider date range.</p></div> : null}
            </div>
            {total > 25 ? <Pager page={page} pages={pages} total={total} noun="event" onPage={setPage} /> : null}
          </>
        )}
      </section>
    </>
  );
}