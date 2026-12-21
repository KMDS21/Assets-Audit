import { useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { PageHead, fmtDateTime, humanize } from "../ui.jsx";
import { EmptyPanel, ErrorPanel, LoadingPanel, Pager, RefreshIndicator, RolePill, useApi } from "../backend-ui.jsx";

export default function Activity({ platform = false }) {
  const { activeCompany, isPlatform } = useApp();
  const companyId = activeCompany?.id || "";
  const [page, setPage] = useState(1);

  const scoped = !platform && isPlatform && companyId;
  const list = useApi(
    (signal) =>
      api(
        `/audit${qs({ ...(scoped ? { companyId } : {}), page, pageSize: 25 })}`,
        { signal },
      ),
    [companyId, platform, page],
  );

  if (!platform && !companyId && !isPlatform) {
    return (<><PageHead title="Activity" /><div className="panel"><EmptyPanel title="No company workspace" /></div></>);
  }

  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const pages = list.data?.totalPages || 1;
  const hasListData = Boolean(list.data);
  const title = platform ? "Platform activity" : "Activity";

  return (
    <>
      <PageHead
        title={title}
        sub={platform ? "Every provider and company action across the platform" : scoped ? `Showing ${activeCompany.name} only` : `Activity for ${activeCompany?.name || "your company"}`}
      />
      <section className="panel">
        <div className="panel-head"><div><h3>Audit log</h3><p>{total} event{total === 1 ? "" : "s"} · append-only</p></div></div>
        {list.loading && !hasListData ? <LoadingPanel label="Loading activity…" /> : list.error && !hasListData ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <>
            <RefreshIndicator loading={list.loading} error={list.error} onRetry={list.reload} />
            <div className={`table-wrap ${list.loading ? "is-refreshing" : ""}`}>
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
              {!items.length ? <div className="empty"><div className="empty-title">No activity found</div><p>Actions taken in the workspace will appear here.</p></div> : null}
            </div>
            {total > 25 ? <Pager page={page} pages={pages} total={total} noun="event" onPage={setPage} /> : null}
          </>
        )}
      </section>
    </>
  );
}