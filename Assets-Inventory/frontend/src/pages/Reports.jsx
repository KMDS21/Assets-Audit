/* Company reports: KPIs, breakdowns, warranty and movement health, Excel export. */
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Bars, Icon, Kpi, PageHead, Pill, StatusPill, fmtDate, fmtDateTime } from "../ui.jsx";
import { OwnCompanyNotice, downloadWithToast } from "../components.jsx";

const num = (v) => (v === undefined || v === null || isNaN(Number(v)) ? 0 : Number(v));

function normalizeRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    label: r.label ?? r.name ?? r.status ?? r.category ?? r.site ?? r.role ?? r.role_name ?? r.key ?? "—",
    count: num(r.count ?? r.n ?? r.total ?? r.value),
  }));
}

export default function Reports() {
  const { company, can, hasFeature, version, toast, auditorLike } = useApp();
  const auditorScope = auditorLike;
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: "" }));
    try {
      const d = await api("/reports/company");
      setState({ loading: false, error: "", data: d });
    } catch (e) {
      if (e?.status === 401) return;
      setState({ loading: false, error: e?.message || "Could not load reports.", data: null });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, version]);

  const doExport = async () => {
    setExporting(true);
    try {
      await downloadWithToast("/reports/company.xlsx", "company-report.xlsx", toast);
    } finally {
      setExporting(false);
    }
  };

  const d = state.data;
  const s = d?.stats || d?.kpis || d?.summary || {};
  const b = d?.breakdowns || {};
  const stats = {
    totalAssets: num(s.totalAssets ?? s.total_assets ?? s.assets_total ?? s.assets),
    available: num(s.available ?? s.available_assets),
    allocated: num(s.allocated),
    outside: num(s.outside),
    inStore: num(s.inStore ?? s.in_store ?? s.in_store_count),
    warrantyExpiring: num(s.warrantyExpiring ?? s.warranty_expiring),
    warrantyExpired: num(s.warrantyExpired ?? s.warranty_expired),
    movementsTotal: num(s.movements_total ?? s.movementsTotal ?? s.movements),
    movementsOpen: num(s.movements_open ?? s.movementsOpen ?? s.open_movements),
    overdue: num(s.overdue ?? s.overdue_returns ?? s.overdueReturns),
    avgHoursOut: s.avg_hours_out ?? s.avgHoursOut ?? s.avg_time_out_hours ?? null,
    openCases: num(s.open_cases ?? s.openCases),
    totalCases: num(s.total_cases ?? s.totalCases),
    usersTotal: num(s.users_total ?? s.usersTotal ?? s.users),
    activity30: num(s.activity_last_30_days ?? s.activity30 ?? s.audit_last_30_days),
    imports: num(s.imports ?? s.import_count ?? s.imports_total),
  };
  const byStatus = b.byStatus || b.by_status || d?.byStatus || d?.by_status || [];
  const byLifecycle = b.byLifecycle || b.by_lifecycle || d?.byLifecycle || [];
  const byBranch = b.byBranch || b.by_branch || d?.byBranch || [];
  const byCategory = b.byCategory || b.by_category || d?.byCategory || [];
  const byRole = b.usersByRole || b.users_by_role || d?.usersByRole || [];
  const expiring = d?.warranty?.expiring || d?.warranty_expiring || d?.warrantyExpiring || [];
  const overdue = d?.overdue || d?.overdue_movements || d?.overdueReturns || [];
  const avgOut = stats.avgHoursOut === null ? "—" : `${Number(stats.avgHoursOut).toFixed(1)} h`;
  const generated = d?.generated_at || new Date().toISOString();
  const canExport = hasFeature("import_export") && can("export");

  return (
    <>
      <PageHead
        title="Company reports"
        sub={`Decision-ready summary of the asset register, movements, warranty exposure and user activity for ${company?.name || "your company"}.`}
      >
        {canExport ? (
          <button type="button" className="btn primary" onClick={doExport} disabled={exporting || !d}>
            <Icon name="download" size={15} /> {exporting ? "Exporting…" : "Export Excel"}
          </button>
        ) : null}
      </PageHead>

      {auditorScope ? <OwnCompanyNotice company={company} /> : null}

      {state.error ? (
        <div className="panel error-panel">
          <h2>Could not load reports</h2>
          <p>{state.error}</p>
          <button type="button" className="btn primary" onClick={load}>
            <Icon name="refresh" size={15} /> Try again
          </button>
        </div>
      ) : !d ? (
        <section className="panel">
          <div className="empty small">Loading reports…</div>
        </section>
      ) : (
        <>
          <div className="report-meta">
            <span className="pill blue">
              <Icon name="reports" size={13} /> Company report
            </span>
            <span className="muted small">Generated {fmtDateTime(generated)}</span>
          </div>

          <div className="kpi-grid">
            <Kpi label="Registered assets" value={stats.totalAssets} foot="Total in the register" iconName="assets" />
            <Kpi label="Available" value={stats.available} foot="Ready to allocate" iconName="check" tone="tone-green" />
            <Kpi label="Outside premises" value={stats.outside} foot="Currently beyond the gate" iconName="movements" tone="tone-blue" />
            <Kpi label="Warranty expiring" value={stats.warrantyExpiring} foot="Next 90 days" iconName="warning" tone="tone-amber" />
            <Kpi label="Warranty expired" value={stats.warrantyExpired} foot="Past warranty date" iconName="warning" tone="tone-red" />
            <Kpi label="Open movements" value={stats.movementsOpen} foot={`${stats.movementsTotal} total movements`} iconName="audit" tone="tone-blue" />
            <Kpi label="Overdue returns" value={stats.overdue} foot="Past expected return date" iconName="audit" tone="tone-red" />
            <Kpi label="Average time out" value={avgOut} foot="Closed movements" iconName="refresh" />
            <Kpi label="Open cases" value={stats.openCases} foot={`${stats.totalCases} total discrepancies`} iconName="cases" tone="tone-amber" />
            <Kpi label="Users" value={stats.usersTotal} foot="Active company accounts" iconName="users" />
            <Kpi label="Activity (30 days)" value={stats.activity30} foot="Audited events" iconName="audit" />
            <Kpi label="Imports" value={stats.imports} foot="CSV import runs" iconName="import" />
          </div>

          <div className="grid-2">
            <Bars title="Assets by status" sub="Operational state of the register" rows={normalizeRows(byStatus)} iconName="assets" />
            <Bars title="Assets by lifecycle" sub="In Use, In Store, lost and disposed" rows={normalizeRows(byLifecycle)} iconName="refresh" />
            <Bars title="Assets by location" sub="Distribution across sites" rows={normalizeRows(byBranch)} iconName="platform" />
            <Bars title="Assets by category" sub="Register mix by category" rows={normalizeRows(byCategory)} iconName="setup" />
          </div>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h3>Warranty watchlist</h3>
                  <p>Expiring soon or already expired</p>
                </div>
                <span className="muted small">
                  {expiring.length} asset{expiring.length === 1 ? "" : "s"}
                </span>
              </div>
              {expiring.length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Asset tag</th>
                        <th>Description</th>
                        <th>Location</th>
                        <th>Warranty expiry</th>
                        <th>State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {expiring.slice(0, 15).map((a, i) => {
                        const expired = a.warranty_expiry && new Date(a.warranty_expiry) < new Date();
                        return (
                          <tr key={a.id || i}>
                            <td className="mono">
                              <b>{a.asset_tag || "—"}</b>
                            </td>
                            <td>{a.name || "—"}</td>
                            <td>{a.branch_name || a.branch || "—"}</td>
                            <td>{fmtDate(a.warranty_expiry)}</td>
                            <td>
                              <Pill tone={expired ? "red" : "amber"}>{expired ? "Expired" : "Expiring"}</Pill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty small">No assets are near their warranty expiry.</div>
              )}
            </section>

            <section className="panel">
              <div className="panel-head">
                <div>
                  <h3>Overdue returns</h3>
                  <p>Movements past their expected return date</p>
                </div>
                <span className="muted small">
                  {overdue.length} movement{overdue.length === 1 ? "" : "s"}
                </span>
              </div>
              {overdue.length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Reference</th>
                        <th>Requested by</th>
                        <th>Destination</th>
                        <th>Due</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overdue.slice(0, 15).map((m, i) => (
                        <tr key={m.id || i}>
                          <td className="mono">
                            <b>{m.reference || `Movement #${m.id}`}</b>
                          </td>
                          <td>{m.requester_name || "—"}</td>
                          <td>{m.destination || "—"}</td>
                          <td className="text-red">{fmtDate(m.expected_return)}</td>
                          <td>
                            <StatusPill status={m.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty small">No overdue returns — every movement is on schedule.</div>
              )}
            </section>
          </div>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>Users by role</h3>
                <p>How the company is staffed</p>
              </div>
            </div>
            {normalizeRows(byRole).length ? (
              <div className="role-chips">
                {normalizeRows(byRole).map((r) => (
                  <div className="role-chip" key={r.label}>
                    <span>{r.label}</span>
                    <b>{r.count}</b>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty small">No user breakdown available.</div>
            )}
          </section>
        </>
      )}
    </>
  );
}
