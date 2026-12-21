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
        <div className="filter-bar filter-bar-labeled">
          <div className="filter-field filter-field-search">
            <span className="filter-label">Search</span>
            <label className={`search-input ${filters.q ? "has-clear" : ""}`}>
              <span><Icon name="search" size={15} /></span>
              <input value={filters.q} onChange={set("q")} placeholder="Search asset, holder or reason" aria-label="Search movements" />
              <SearchClear value={filters.q} onClear={() => { setFilters((f) => ({ ...f, q: "" })); setPage(1); }} />
            </label>
          </div>
          <div className="filter-field">
            <span className="filter-label">Movement type</span>
            <select className="select" value={filters.type} onChange={set("type")} aria-label="Movement type">
              <option value="">All types</option>
              {MOVEMENT_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Start date</span>
            <input type="date" className="input" value={filters.from} max={filters.to || undefined} onChange={set("from")} aria-label="Start date" />
          </div>
          <div className="filter-field">
            <span className="filter-label">End date</span>
            <input type="date" className="input" value={filters.to} min={filters.from || undefined} onChange={set("to")} aria-label="End date" />
          </div>
          {filters.q || filters.type || filters.from || filters.to ? (
            <button
              type="button"
              className="btn sm subtle filter-clear"
              onClick={() => { setFilters({ q: "", type: "", from: "", to: "" }); setPage(1); }}
            >
              Clear filters
            </button>
          ) : null}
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
                      <td>
                        <div className="small">{m.fromLocation?.name || m.toLocation?.name || "—"}</div>
                        {m.fromLocation && m.toLocation && m.fromLocation.name !== m.toLocation.name ? (
                          <div className="muted tiny">{m.toLocation.name}</div>
                        ) : null}
                      </td>
                      <td>
                        <div className="small">{m.fromHolder?.name || m.toHolder?.name || "—"}</div>
                        {m.fromHolder && m.toHolder && m.fromHolder.name !== m.toHolder.name ? (
                          <div className="muted tiny">{m.toHolder.name}</div>
                        ) : null}
                      </td>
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