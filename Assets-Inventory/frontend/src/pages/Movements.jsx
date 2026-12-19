import { useEffect, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, fmtDateTime, humanize } from "../ui.jsx";
import { DownloadButton, EmptyPanel, ErrorPanel, LoadingPanel, MovementPill, Pager, RefreshIndicator, SearchClear, useApi, useDebouncedValue } from "../backend-ui.jsx";

const MOVEMENT_TYPES = ["REGISTERED", "LOCATION_TRANSFER", "ASSIGNED", "UNASSIGNED"];

function MovementDetail({ id, onClose }) {
  const { navigate, activeCompany, isPlatform } = useApp();
  const detail = useApi((signal) => api(`/movements/${id}`, { signal }), [id]);
  const m = detail.data;
  return (
    <Modal
      open
      onClose={onClose}
      title={m ? m.typeLabel || humanize(m.type) : "Movement"}
      sub={m ? `${m.asset?.assetNumber || ""} · ${m.asset?.name || ""}` : "Loading…"}
      wide
      foot={
        <>
          {m ? <DownloadButton path={`/movements/${m.id}/pass`} filename={`movement-${m.id.slice(0, 8)}.pdf`} label="Movement pass PDF" className="btn subtle" icon="download" /> : null}
          <span className="top-spacer" />
          <button type="button" className="btn subtle" onClick={onClose}>Close</button>
        </>
      }
    >
      {detail.loading && !m ? <LoadingPanel label="Loading movement…" /> : detail.error && !m ? <ErrorPanel error={detail.error} onRetry={detail.reload} /> : m ? (
        <div className="form-stack">
          <div className="detail-grid two">
            <div className="detail-item"><small>Type</small><b><MovementPill value={m.type} label={m.typeLabel} /></b></div>
            <div className="detail-item"><small>Occurred</small><b>{fmtDateTime(m.occurredAt)}</b></div>
            <div className="detail-item"><small>Asset</small><b className="mono">{m.asset?.assetNumber || "—"}</b><div className="muted small">{m.asset?.name || ""}</div></div>
            <div className="detail-item"><small>Company</small><b>{m.company?.name || activeCompany?.name || "—"}</b></div>
            <div className="detail-item"><small>From location</small><b>{m.fromLocation?.name || "—"}</b></div>
            <div className="detail-item"><small>To location</small><b>{m.toLocation?.name || "—"}</b></div>
            <div className="detail-item"><small>From holder</small><b>{m.fromHolder?.name || "—"}</b></div>
            <div className="detail-item"><small>To holder</small><b>{m.toHolder?.name || "—"}</b></div>
            <div className="detail-item"><small>Performed by</small><b>{m.performedBy?.name || "—"}</b></div>
            <div className="detail-item"><small>Recorded</small><b>{fmtDateTime(m.createdAt)}</b></div>
            <div className="detail-item"><small>Reason / note</small><b>{m.reason || "—"}</b></div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn subtle"
              onClick={() => {
                onClose();
                navigate("assets", { asset: m.assetId, ...(isPlatform && activeCompany ? { c: activeCompany.id } : {}) });
              }}
            >
              <Icon name="assets" size={15} /> Open asset record
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export default function Movements() {
  const { activeCompany, isPlatform } = useApp();
  const companyId = activeCompany?.id || "";
  const [filters, setFilters] = useState({ q: "", type: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState("");

  useEffect(() => {
    setPage(1);
  }, [companyId]);

  const debouncedQ = useDebouncedValue(filters.q, 300);
  const list = useApi(
    (signal) =>
      companyId
        ? api(`/companies/${companyId}/movements${qs({ ...filters, q: debouncedQ, page, pageSize: 20 })}`, { signal })
        : Promise.resolve({ items: [], total: 0, totalPages: 1 }),
    [companyId, debouncedQ, filters.type, filters.from, filters.to, page],
  );

  if (!companyId) {
    return (
      <>
        <PageHead title="Movements" sub="Select a company to open its movement ledger." />
        <div className="panel"><EmptyPanel title="No company selected" text="Pick a company from the top bar or open Companies." /></div>
      </>
    );
  }

  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const pages = list.data?.totalPages || 1;
  const hasListData = Boolean(list.data);
  const set = (key) => (e) => {
    setFilters((f) => ({ ...f, [key]: e.target.value }));
    setPage(1);
  };

  return (
    <>
      <PageHead
        title="Movements"
        sub={isPlatform ? `Append-only ledger for ${activeCompany.name}` : `Showing ${activeCompany.name} only`}
      />

      <section className="panel filter-panel">
        <div className="filter-bar">
          <label className={`search-input grow ${filters.q ? "has-clear" : ""}`}>
            <span><Icon name="search" size={15} /></span>
            <input value={filters.q} onChange={set("q")} placeholder="Search asset, holder or reason" aria-label="Search movements" />
            <SearchClear value={filters.q} onClear={() => { setFilters((f) => ({ ...f, q: "" })); setPage(1); }} />
          </label>
          <select className="select" value={filters.type} onChange={set("type")} aria-label="Movement type">
            <option value="">All types</option>
            {MOVEMENT_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
          </select>
          <input type="date" className="input" value={filters.from} onChange={set("from")} aria-label="From date" />
          <input type="date" className="input" value={filters.to} onChange={set("to")} aria-label="To date" />
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Movement ledger</h3>
            <p>{total} movement{total === 1 ? "" : "s"} · newest first</p>
          </div>
        </div>
        {list.loading && !hasListData ? <LoadingPanel label="Loading movements…" /> : list.error && !hasListData ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <>
            <RefreshIndicator loading={list.loading} error={list.error} onRetry={list.reload} />
            <div className={`table-wrap ${list.loading ? "is-refreshing" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Asset</th>
                    <th>Type</th>
                    <th>Locations</th>
                    <th>Holders</th>
                    <th>Reason</th>
                    <th>By</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((m) => (
                    <tr key={m.id} className="click-row" onClick={() => setDetailId(m.id)}>
                      <td>{fmtDateTime(m.occurredAt)}</td>
                      <td>
                        <b className="mono">{m.asset?.assetNumber || "—"}</b>
                        <div className="muted tiny">{m.asset?.name || ""}</div>
                      </td>
                      <td><MovementPill value={m.type} label={m.typeLabel} /></td>
                      <td>{m.fromLocation?.name || "—"} <span className="muted">→</span> {m.toLocation?.name || "—"}</td>
                      <td>{m.fromHolder?.name || "—"} <span className="muted">→</span> {m.toHolder?.name || "—"}</td>
                      <td>{m.reason || <span className="muted">—</span>}</td>
                      <td>{m.performedBy?.name || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!items.length ? <div className="empty"><div className="empty-title">No movements found</div><p>Movements are recorded automatically when assets are registered, assigned, returned or moved.</p></div> : null}
            </div>
            {total > 20 ? <Pager page={page} pages={pages} total={total} noun="movement" onPage={setPage} /> : null}
          </>
        )}
      </section>

      {detailId ? <MovementDetail id={detailId} onClose={() => setDetailId("")} /> : null}
    </>
  );
}