/* Platform reports: cross-company KPIs, plan distribution and per-company report downloads. */
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Bars, Icon, Kpi, PageHead, Pill, fmtDateTime } from "../ui.jsx";
import { Empty, downloadWithToast } from "../components.jsx";
import { CompanyStatus, asArray, num } from "./PlatformShared.jsx";

const pick = (...vals) => vals.find((v) => v !== undefined && v !== null && v !== "" && !isNaN(Number(v)));

export default function PlatformReportsPage() {
  const { can, version, refresh, navigate, toast } = useApp();
  const allowed = can("platform_reports_view");
  const [state, setState] = useState({ loading: true, error: "", data: null, companies: [] });
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: "" }));
    try {
      const [ov, co] = await Promise.allSettled([api("/platform/overview"), api("/platform/companies?page_size=100")]);
      if (ov.status === "rejected") throw ov.reason;
      const companies = co.status === "fulfilled" ? asArray(co.value) : asArray(ov.value?.companies);
      setState({ loading: false, error: "", data: ov.value || {}, companies });
    } catch (err) {
      if (err?.status === 401) return;
      setState({ loading: false, error: err?.message || "Could not load platform reports.", data: null, companies: [] });
    }
  }, []);

  useEffect(() => {
    if (allowed) load();
  }, [allowed, load, version, tick]);

  if (!allowed) {
    return (
      <>
        <PageHead title="Platform reports" sub="Cross-company reports and company report downloads." />
        <section className="panel">
          <Empty title="Not available" text="Your role does not include platform reports." />
        </section>
      </>
    );
  }

  const d = state.data || {};
  const s = d.totals || d.stats || d;
  const companies = state.companies.length ? state.companies : d.companies || d.rows || [];
  const stateMap = s.assets_by_state || s.assetsByState || d.assets_by_state || d.by_state || {};
  const stateRows = Array.isArray(stateMap) ? stateMap : Object.entries(stateMap || {}).map(([label, count]) => ({ label: label.replaceAll("_", " "), count: num(count) }));
  const lifecycleRows = d.by_lifecycle || d.byLifecycle || d.breakdowns?.byLifecycle || [];
  const byPlanRaw = d.by_plan || d.byPlan || s.by_plan || [];
  const byPlan = byPlanRaw.length
    ? byPlanRaw.map((r) => ({ label: r.label ?? r.plan ?? "—", count: num(r.count ?? r.n ?? r.companies) }))
    : Object.entries(
        companies.reduce((acc, c) => {
          const k = c.plan || "standard";
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {}),
      ).map(([label, count]) => ({ label, count }));
  const byStatus = Object.entries(
    companies.reduce((acc, c) => {
      const k = String(c.status || "active").toLowerCase();
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {}),
  ).map(([label, count]) => ({ label: label.replace(/^./, (x) => x.toUpperCase()), count }));

  const totals = {
    companies: num(pick(s.companies_total, s.companies, s.total_companies, companies.length)),
    active: num(pick(s.companies_active, s.active_companies, companies.filter((c) => (c.status || "active") === "active").length)),
    suspended: num(pick(s.companies_suspended, s.suspended_companies, companies.filter((c) => c.status === "suspended").length)),
    users: num(pick(s.users_total, s.users, s.total_users)),
    assets: num(pick(s.assets_total, s.assets, s.total_assets)),
    assigned: pick(s.assets_assigned, s.assigned_assets, s.assigned, stateMap.assigned, stateMap.in_use, stateMap.inUse),
    unassigned: pick(s.assets_unassigned, s.unassigned_assets, s.unassigned, stateMap.unassigned, stateMap.in_store, stateMap.inStore),
    warrantyExpiring: pick(s.warranty_expiring, s.warrantyExpiring, d.warranty_expiring_count, Array.isArray(d.warranty_expiring) ? d.warranty_expiring.length : undefined),
    openMovements: num(pick(s.movements_open, s.open_movements, s.active_movements)),
    overdue: num(pick(s.overdue, s.overdue_returns)),
    cases: num(pick(s.open_cases, s.openCases, s.cases)),
  };

  const show = (v) => (v === undefined || v === null || v === "" ? "—" : v);

  return (
    <>
      <PageHead title="Platform reports" sub="Cross-company summary of client companies, plans, assets, assignments, warranty exposure and open work.">
        <button type="button" className="btn subtle" onClick={() => { setTick((t) => t + 1); refresh(); }} disabled={state.loading}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      {state.error ? (
        <div className="panel error-panel">
          <h2>Could not load platform reports</h2>
          <p>{state.error}</p>
          <button type="button" className="btn primary" onClick={() => setTick((t) => t + 1)}>
            <Icon name="refresh" size={15} /> Try again
          </button>
        </div>
      ) : state.loading && !state.data ? (
        <section className="panel">
          <div className="empty small">Loading platform reports…</div>
        </section>
      ) : (
        <>
          <div className="report-meta">
            <span className="pill blue">
              <Icon name="reports" size={13} /> Platform-wide report
            </span>
            <span className="muted small">Generated {fmtDateTime(new Date().toISOString())}</span>
          </div>

          <div className="kpi-grid">
            <Kpi label="Client companies" value={totals.companies} foot={`${totals.active} active · ${totals.suspended} suspended`} iconName="platform" />
            <Kpi label="Total users" value={totals.users} foot="Across all client companies" iconName="users" tone="tone-blue" />
            <Kpi label="Registered assets" value={totals.assets} foot="Across all client registers" iconName="assets" tone="tone-green" />
            <Kpi label="Assigned" value={show(totals.assigned)} foot="Active assignments" iconName="assign" tone="tone-green" />
            <Kpi label="Unassigned" value={show(totals.unassigned)} foot="In store, no custodian" iconName="unassign" tone="tone-blue" />
            <Kpi label="Warranty expiring" value={show(totals.warrantyExpiring)} foot="Within warranty window" iconName="warning" tone="tone-amber" />
            <Kpi label="Open movements" value={totals.openMovements} foot="In progress everywhere" iconName="movements" tone="tone-blue" />
            <Kpi label="Overdue returns" value={totals.overdue} foot="Past expected return date" iconName="audit" tone="tone-red" />
            <Kpi label="Open cases" value={totals.cases} foot="Discrepancies awaiting resolution" iconName="cases" tone="tone-amber" />
          </div>

          <div className="grid-2">
            <Bars title="Companies by plan" sub="Plan distribution across client companies" rows={byPlan} iconName="reports" />
            <Bars title="Companies by status" sub="Active, suspended and archived tenants" rows={byStatus} iconName="platform" />
            <Bars title="Assets by state" sub="Assigned vs unassigned and lifecycle state" rows={stateRows} iconName="assets" />
            <Bars title="Assets by lifecycle" sub="In Use, In Store, Disposed and Lost" rows={lifecycleRows} iconName="refresh" />
          </div>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>Company comparison</h3>
                <p>One row per client company — usage, open work and report download.</p>
              </div>
              <span className="muted small">{companies.length} compan{companies.length === 1 ? "y" : "ies"}</span>
            </div>
            {companies.length ? (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Code</th>
                      <th>Plan</th>
                      <th>Status</th>
                      <th>Users</th>
                      <th>Assets</th>
                      <th>Open movements</th>
                      <th>Open cases</th>
                      <th>Last activity</th>
                      <th className="right">Report</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((c) => {
                      const used = num(c.user_count ?? c.users_count ?? c.users);
                      const usedA = num(c.asset_count ?? c.assets_count ?? c.assets);
                      return (
                        <tr key={c.id ?? c.code}>
                          <td>
                            <button type="button" className="link-btn strong" onClick={() => navigate("platform-companies", { company: String(c.id) })}>
                              {c.name || c.company_name || "—"}
                            </button>
                          </td>
                          <td className="mono">{c.code || "—"}</td>
                          <td>{c.plan || "—"}</td>
                          <td>
                            <CompanyStatus value={c.status} />
                          </td>
                          <td>
                            <span className={c.max_users && used / c.max_users >= 0.9 ? "text-red" : ""}>{used}</span>
                            <span className="muted"> / {c.max_users ?? "∞"}</span>
                          </td>
                          <td>
                            <span className={c.max_assets && usedA / c.max_assets >= 0.9 ? "text-red" : ""}>{usedA}</span>
                            <span className="muted"> / {c.max_assets ?? "∞"}</span>
                          </td>
                          <td>{show(c.open_movements ?? c.active_movements ?? c.movements_open)}</td>
                          <td>{show(c.open_cases ?? c.cases_open)}</td>
                          <td className="nowrap">{c.last_activity_at ? fmtDateTime(c.last_activity_at) : <span className="muted">—</span>}</td>
                          <td className="right">
                            <button
                              type="button"
                              className="btn sm subtle"
                              onClick={() => downloadWithToast(`/platform/companies/${c.id}/report.xlsx`, `company-${c.code || c.id}-report.xlsx`, toast)}
                            >
                              <Icon name="download" size={14} /> Excel
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No companies yet" text="Create the first client company to see cross-company reports." />
            )}
          </section>

          <div className="chip-row">
            <Pill tone="blue">
              <Icon name="check" size={12} /> Exports keep the active filters and company scoping
            </Pill>
            <Pill tone="gray">per-company reports download from each company row</Pill>
          </div>
        </>
      )}
    </>
  );
}
