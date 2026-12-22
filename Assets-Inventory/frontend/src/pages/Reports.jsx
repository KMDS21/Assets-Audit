import { useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Bars, Icon, Kpi, PageHead, Pill, fmtDateTime, humanize } from "../ui.jsx";
import {
  AssetStatusPill,
  ConditionPill,
  DownloadButton,
  EmptyPanel,
  ErrorPanel,
  LoadingPanel,
  MovementPill,
  WarrantyPill,
  useApi,
} from "../backend-ui.jsx";

const WARRANTY_STATES = [
  ["", "All warranty states"],
  ["active", "Active"],
  ["expiring_soon", "Expiring soon"],
  ["expired", "Expired"],
  ["unknown", "Unknown"],
  ["none", "No warranty"],
];

export default function Reports() {
  const { activeCompany, isPlatform, can, params, navigate } = useApp();
  const companyId = activeCompany?.id || "";
  const [warrantyState, setWarrantyState] = useState(params.warranty || "");
  const [warrantyPage, setWarrantyPage] = useState(1);

  const companyParam = isPlatform ? { companyId } : {};
  const summary = useApi(
    (signal) => (companyId ? api(`/reports/summary${qs(companyParam)}`, { signal }) : Promise.resolve(null)),
    [companyId, isPlatform],
  );
  const warranty = useApi(
    (signal) =>
      companyId
        ? api(`/reports/warranty${qs({ ...companyParam, state: warrantyState, page: warrantyPage, pageSize: 50 })}`, { signal })
        : Promise.resolve(null),
    [companyId, isPlatform, warrantyState, warrantyPage],
  );

  if (!companyId) {
    return (
      <>
        <PageHead title="Reports" sub="Select a company to open its report pack." />
        <div className="panel"><EmptyPanel title="No company selected" text="Pick a company from the top bar or open Companies." /></div>
      </>
    );
  }
  if (!can("reports_view")) {
    return (<><PageHead title="Reports" /><div className="panel"><EmptyPanel title="Not available" text="You do not have permission to view reports." /></div></>);
  }

  const s = summary.data;
  const w = warranty.data;
  const exportQs = qs(companyParam);

  return (
    <>
      <PageHead
        title="Reports"
        sub={isPlatform ? `Company summary and warranty watch · ${activeCompany.name}` : `Showing ${activeCompany.name} only`}
      >
        {can("export") ? (
          <>
            <DownloadButton path={`/reports/summary.xlsx${exportQs}`} filename="company-summary.xlsx" label="Summary XLSX" className="btn subtle" />
            <DownloadButton path={`/reports/summary.pdf${exportQs}`} filename="company-summary.pdf" label="Summary PDF" className="btn subtle" />
          </>
        ) : null}
      </PageHead>

      {summary.loading && !s ? <LoadingPanel label="Building report…" /> : summary.error && !s ? <ErrorPanel error={summary.error} onRetry={summary.reload} /> : s ? (
        <>
          <div className="kpi-grid">
            <Kpi label="Assets" value={s.totals.assets} foot={`${s.limits.usage.assets} of ${s.limits.maxAssets} plan slots used`} iconName="assets" tone="tone-blue" />
            <Kpi label="Holders" value={s.totals.holders} foot="Names on assets" iconName="users" />
            <Kpi label="Accounts" value={`${s.limits.usage.users} / ${s.limits.maxUsers}`} foot="Company login accounts" iconName="lock" />
            <Kpi label="Expiring soon" value={s.warranty.expiringSoon} foot={`Within ${s.warranty.warnDays} days`} iconName="warning" tone="tone-amber" />
            <Kpi label="Expired" value={s.warranty.expired} foot="Warranty has ended" iconName="reports" tone="tone-red" />
          </div>

          <div className="grid-2">
            <Bars title="Assets by status" sub="Current register" iconName="assets" rows={Object.entries(s.byStatus).map(([label, count]) => ({ label: humanize(label), count }))} />
            <Bars title="Assets by condition" sub="Physical condition" iconName="check" rows={Object.entries(s.byCondition).map(([label, count]) => ({ label: humanize(label), count }))} />
          </div>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-head">
                <div><h3>By location</h3><p>Where the register sits today</p></div>
                {can("export") ? (
                  <DownloadButton
                    path={`/reports/locations.pdf${exportQs}`}
                    filename="assets-by-location.pdf"
                    label="PDF"
                    className="btn subtle sm"
                  />
                ) : null}
              </div>
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>Location</th><th>Code</th><th>Assets</th></tr></thead>
                  <tbody>
                    {s.byLocation.map((l) => (
                      <tr key={l.id}><td><b>{l.name}</b>{l.isActive ? null : <div className="muted tiny">Inactive</div>}</td><td className="mono">{l.code}</td><td>{l.assetCount}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="panel">
              <div className="panel-head"><div><h3>By category</h3><p>Catalogue coverage</p></div></div>
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>Category</th><th>Code</th><th>Assets</th></tr></thead>
                  <tbody>
                    {s.byCategory.map((c) => (
                      <tr key={c.id}><td><b>{c.name}</b></td><td className="mono">{c.code}</td><td>{c.assetCount}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="panel">
            <div className="panel-head">
              <div><h3>Recent movements</h3><p>Newest ledger entries for this company</p></div>
              <button type="button" className="btn subtle sm" onClick={() => navigate("movements")}>Open ledger</button>
            </div>
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>When</th><th>Asset</th><th>Type</th><th>Route</th><th>By</th></tr></thead>
                <tbody>
                  {(s.recentMovements || []).map((m) => (
                    <tr key={m.id}>
                      <td>{fmtDateTime(m.occurredAt)}</td>
                      <td className="mono">{m.asset?.assetNumber || "—"}</td>
                      <td><MovementPill value={m.type} label={m.typeLabel} /></td>
                      <td>{m.fromLocation?.name || "—"} <span className="muted">→</span> {m.toLocation?.name || "—"}</td>
                      <td>{m.performedBy?.name || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!(s.recentMovements || []).length ? <div className="empty small">No movements recorded yet.</div> : null}
            </div>
          </section>
        </>
      ) : null}

      <section className="panel">
        <div className="panel-head">
          <div><h3>Warranty watch</h3><p>{w ? `${w.total} asset${w.total === 1 ? "" : "s"} matching · ${w.summary?.warnDays ?? 90} day warning window` : "Loading…"}</p></div>
          <div className="toolbar-inline">
            <select className="select" value={warrantyState} onChange={(e) => { setWarrantyState(e.target.value); setWarrantyPage(1); }} aria-label="Warranty state">
              {WARRANTY_STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {can("export") ? (
              <DownloadButton
                path={`/reports/warranty.pdf${qs({ ...companyParam, state: warrantyState })}`}
                filename="warranty-watch.pdf"
                label="PDF"
                className="btn subtle sm"
              />
            ) : null}
          </div>
        </div>
        {warranty.loading && !w ? <LoadingPanel label="Loading warranty report…" /> : warranty.error && !w ? <ErrorPanel error={warranty.error} onRetry={warranty.reload} /> : w ? (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Asset</th><th>Type</th><th>Location</th><th>Holder</th><th>Status</th><th>Condition</th><th>Warranty ends</th><th>State</th></tr></thead>
              <tbody>
                {w.items.map((r) => (
                  <tr key={r.id} className="click-row" onClick={() => navigate("assets", { asset: r.id, ...(isPlatform ? { c: companyId } : {}) })}>
                    <td><b className="mono">{r.assetNumber}</b><div className="small">{r.name}</div></td>
                    <td>{r.type?.name || "—"}</td>
                    <td>{r.location?.name || "—"}</td>
                    <td>{r.holder?.name || "—"}</td>
                    <td><AssetStatusPill value={r.status} /></td>
                    <td><ConditionPill value={r.condition} /></td>
                    <td>{r.warrantyEnd || "—"}</td>
                    <td><WarrantyPill state={r.warrantyState} days={r.warrantyDaysLeft} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!w.items.length ? <div className="empty small">No assets match this warranty filter.</div> : null}
          </div>
        ) : null}
      </section>
    </>
  );
}