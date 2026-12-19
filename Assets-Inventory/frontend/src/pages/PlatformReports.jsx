import { useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Bars, Icon, Kpi, Modal, PageHead, fmtDateTime, humanize } from "../ui.jsx";
import {
  CompanyStatusPill,
  DownloadButton,
  ErrorPanel,
  LoadingPanel,
  MovementPill,
  RolePill,
  useApi,
} from "../backend-ui.jsx";

function CompanyReport({ company, onClose }) {
  const report = useApi((signal) => api(`/platform/companies/${company.id}/report`, { signal }), [company.id]);
  const r = report.data;
  return (
    <Modal
      open
      onClose={onClose}
      title={company.name}
      sub={`Platform report · ${company.code}`}
      wide
      foot={
        <>
          <DownloadButton path={`/reports/summary.xlsx${qs({ companyId: company.id })}`} filename={`company-summary-${company.code}.xlsx`} label="Summary XLSX" className="btn subtle" />
          <span className="top-spacer" />
          <button type="button" className="btn subtle" onClick={onClose}>Close</button>
        </>
      }
    >
      {report.loading && !r ? <LoadingPanel label="Building company report…" /> : report.error && !r ? <ErrorPanel error={report.error} onRetry={report.reload} /> : r ? (
        <div className="form-stack">
          <div className="kpi-grid">
            <Kpi label="Assets" value={r.summary.totals.assets} foot={`${r.summary.limits.usage.assets} / ${r.summary.limits.maxAssets}`} iconName="assets" tone="tone-blue" />
            <Kpi label="Accounts" value={`${r.summary.limits.usage.users} / ${r.summary.limits.maxUsers}`} foot="Company logins" iconName="lock" />
            <Kpi label="Expiring soon" value={r.summary.warranty.expiringSoon} foot={`${r.summary.warranty.warnDays} day window`} iconName="warning" tone="tone-amber" />
            <Kpi label="Expired" value={r.summary.warranty.expired} foot="Warranty ended" iconName="reports" tone="tone-red" />
          </div>
          <div className="grid-2">
            <Bars title="By status" rows={Object.entries(r.summary.byStatus).map(([label, count]) => ({ label: humanize(label), count }))} />
            <Bars title="By condition" rows={Object.entries(r.summary.byCondition).map(([label, count]) => ({ label: humanize(label), count }))} />
          </div>
          <div className="grid-2">
            <section className="panel">
              <div className="panel-head"><div><h3>Recent movements</h3><p>Latest ledger entries</p></div></div>
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>When</th><th>Asset</th><th>Type</th></tr></thead>
                  <tbody>
                    {r.recentMovements.map((m) => (
                      <tr key={m.id}><td>{fmtDateTime(m.occurredAt)}</td><td className="mono">{m.asset?.assetNumber || "—"}</td><td><MovementPill value={m.type} label={m.typeLabel} /></td></tr>
                    ))}
                  </tbody>
                </table>
                {!r.recentMovements.length ? <div className="empty small">No movements.</div> : null}
              </div>
            </section>
            <section className="panel">
              <div className="panel-head"><div><h3>Recent activity</h3><p>Company audit trail</p></div></div>
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>When</th><th>Actor</th><th>Action</th></tr></thead>
                  <tbody>
                    {r.recentActivity.map((a) => (
                      <tr key={a.id}><td>{fmtDateTime(a.createdAt)}</td><td>{a.actorName}<div className="muted tiny"><RolePill value={a.actorRole} /></div></td><td className="mono tiny">{a.action}</td></tr>
                    ))}
                  </tbody>
                </table>
                {!r.recentActivity.length ? <div className="empty small">No activity.</div> : null}
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export default function PlatformReports() {
  const { selectCompany } = useApp();
  const overview = useApi((signal) => api("/platform/overview", { signal }), []);
  const [reportCompany, setReportCompany] = useState(null);
  const o = overview.data;

  return (
    <>
      <PageHead title="Platform reports" sub="Every company, plan usage and warranty watch in one portfolio." />
      {overview.loading && !o ? <LoadingPanel label="Loading platform overview…" /> : overview.error && !o ? <ErrorPanel error={overview.error} onRetry={overview.reload} /> : o ? (
        <>
          <div className="kpi-grid">
            <Kpi label="Companies" value={o.totals.companies} foot={`${o.totals.activeCompanies} active · ${o.totals.suspendedCompanies} suspended`} iconName="platform" tone="tone-blue" />
            <Kpi label="Assets" value={o.totals.assets} foot={`${o.totals.expiringSoon} expiring soon`} iconName="assets" />
            <Kpi label="Accounts" value={o.totals.companyUsers} foot={`${o.totals.providerManagers} provider managers`} iconName="users" />
            <Kpi label="Holders" value={o.totals.holders} foot="Names on assets" iconName="users" />
            <Kpi label="Locations" value={o.totals.locations} foot="Across all companies" iconName="setup" />
          </div>

          <section className="panel">
            <div className="panel-head"><div><h3>Company portfolio</h3><p>{o.companies.length} companies · plan usage and warranty state</p></div></div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Company</th><th>Status</th><th>Accounts</th><th>Assets</th><th>Locations</th><th>Warranty</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {o.companies.map((c) => (
                    <tr key={c.id}>
                      <td><b>{c.name}</b><div className="muted tiny mono">{c.code}</div></td>
                      <td><CompanyStatusPill value={c.status} /></td>
                      <td>{c.counts.users} <span className="muted small">/ {c.limits.users.max}</span></td>
                      <td>{c.counts.assets} <span className="muted small">/ {c.limits.assets.max}</span></td>
                      <td>{c.counts.locations} <span className="muted small">/ {c.limits.locations.max}</span></td>
                      <td>
                        {c.counts.expiringSoon ? <span className="pill amber">{c.counts.expiringSoon} soon</span> : null}
                        {c.counts.expired ? <span className="pill red">{c.counts.expired} expired</span> : null}
                        {!c.counts.expiringSoon && !c.counts.expired ? <span className="muted small">Clear</span> : null}
                      </td>
                      <td>
                        <div className="toolbar-inline table-actions">
                          <button type="button" className="btn sm subtle" onClick={() => setReportCompany(c)}>Report</button>
                          <button type="button" className="btn sm primary" onClick={() => selectCompany(c.id)}>Open</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
      {reportCompany ? <CompanyReport company={reportCompany} onClose={() => setReportCompany(null)} /> : null}
    </>
  );
}