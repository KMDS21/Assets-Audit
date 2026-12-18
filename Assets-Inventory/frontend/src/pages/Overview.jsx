/* Role-specific landing views (D67): no shared dashboard.
   Platform command centre / operations workspace, company overview,
   company operations, My assets and audit overview. */
import { useEffect, useState } from "react";
import { api } from "../api.js";
import { PageError, useApp } from "../context.jsx";
import { homeKind } from "../nav.js";
import {
  Bars,
  ConditionPill,
  Icon,
  Kpi,
  LifecyclePill,
  Notice,
  PageHead,
  Pill,
  StatusPill,
  Timeline,
  WarrantyPill,
  fmtDate,
  fmtDateTime,
  MOVEMENT_LABELS,
} from "../ui.jsx";
import { Empty, Loading, QrModal, WarrantyCell } from "../components.jsx";

const num = (v) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? 0 : Number(v));
const hasNum = (v) => v !== undefined && v !== null && v !== "" && !isNaN(Number(v));
const pick = (...vals) => vals.find(hasNum);

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function parseStats(s = {}) {
  return {
    total: num(s.totalAssets ?? s.total_assets),
    available: num(s.available ?? s.available_assets),
    inUse: num(s.inUse ?? s.in_use ?? s.assigned),
    inStore: num(s.inStore ?? s.in_store),
    outside: num(s.outside),
    pending: num(s.pending ?? s.pendingApprovals ?? s.pending_approvals),
    overdue: num(s.overdue ?? s.overdueReturns ?? s.overdue_returns),
    openCases: num(s.openCases ?? s.open_cases),
    warrantyExpiring: num(s.warrantyExpiring ?? s.warranty_expiring),
    warrantyExpired: num(s.warrantyExpired ?? s.warranty_expired),
    unassigned: num(s.unassigned ?? s.unassigned_assets),
  };
}

function parseBreakdowns(b = {}) {
  return {
    byBranch: b.byBranch || b.by_branch || b.byLocation || [],
    byCategory: b.byCategory || b.by_category || [],
    byLifecycle: b.byLifecycle || b.by_lifecycle || [],
  };
}

function isOverdue(m) {
  return m.status !== "CLOSED" && m.status !== "CANCELLED" && m.status !== "REJECTED" && m.expected_return && new Date(m.expected_return) < new Date();
}

function MovementMiniTable({ rows, onOpen, emptyText = "No movement records yet." }) {
  if (!rows.length) return <Empty small text={emptyText} />;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>Reference</th>
            <th>Requested by</th>
            <th>Destination</th>
            <th>Return due</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td>
                <button type="button" className="link-btn strong" onClick={() => onOpen(m.id)}>
                  {m.reference || "Movement #" + m.id}
                </button>
                <div className="tiny muted">{fmtDate(m.created_at)}</div>
              </td>
              <td>{m.requester_name || "—"}</td>
              <td>
                {m.destination || "—"}
                {m.purpose ? <div className="tiny muted">{m.purpose}</div> : null}
              </td>
              <td className={isOverdue(m) ? "text-red" : ""}>
                {fmtDate(m.expected_return)}
                {isOverdue(m) ? <div className="tiny text-red">Overdue</div> : null}
              </td>
              <td>
                <StatusPill status={m.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PendingApprovalsPanel({ rows, onOpen }) {
  const pending = rows.filter((m) => m.status === "PENDING_APPROVAL");
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Pending approvals</h3>
          <p>Requests waiting for a manager decision</p>
        </div>
        <span className="pill amber">{pending.length} pending</span>
      </div>
      {pending.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Requested by</th>
                <th>Destination</th>
                <th>Return due</th>
                <th className="right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((m) => (
                <tr key={m.id}>
                  <td>
                    <button type="button" className="link-btn strong mono" onClick={() => onOpen(m.id)}>
                      {m.reference || "Movement #" + m.id}
                    </button>
                    <div className="tiny muted">{fmtDate(m.created_at)}</div>
                  </td>
                  <td>{m.requester_name || "—"}</td>
                  <td>{m.destination || "—"}</td>
                  <td className={isOverdue(m) ? "text-red" : ""}>{fmtDate(m.expected_return)}</td>
                  <td className="right">
                    <button type="button" className="btn sm subtle" onClick={() => onOpen(m.id)}>
                      Review <Icon name="chevron" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty small text="No requests are waiting for approval." />
      )}
    </section>
  );
}

/* ---------------- tenant: company admin ---------------- */

function CompanyAdminOverview() {
  const { company, me, navigate, openMovement, can, refresh } = useApp();
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    api("/bootstrap")
      .then((data) => {
        if (!cancelled) setState({ loading: false, error: "", data });
      })
      .catch((e) => {
        if (!cancelled && e?.status !== 401) setState({ loading: false, error: e?.message || "Could not load the overview.", data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  if (state.loading && !state.data) return <Loading label="Loading company overview…" />;
  if (state.error) return <PageError message={state.error} onRetry={() => setTick((t) => t + 1)} />;

  const d = state.data || {};
  const stats = parseStats(d.stats || {});
  const b = parseBreakdowns(d.breakdowns || {});
  const movements = d.movements || d.recentMovements || [];
  const activity = d.audit || d.recentActivity || [];
  const firstName = (me?.name || "there").split(/\s+/)[0];

  return (
    <>
      <PageHead
        title={`${greeting()}, ${firstName}`}
        sub={`Here is the live position of ${company?.name || "your company"}'s assets and movements today.`}
      >
        {can("movements_request") ? (
          <button type="button" className="btn primary" onClick={() => navigate("movements", { new: "1" })}>
            <Icon name="plus" size={16} /> New movement request
          </button>
        ) : null}
        <button type="button" className="btn subtle" onClick={refresh}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      <div className="kpi-grid">
        <Kpi label="Registered assets" value={stats.total} foot="In the company register" iconName="assets" />
        <Kpi label="Available" value={stats.available} foot="Ready for allocation" iconName="check" tone="tone-green" />
        <Kpi label="In use" value={stats.inUse} foot="Assigned to custodians" iconName="assign" tone="tone-blue" />
        <Kpi label="In store" value={stats.inStore} foot="Unassigned in storage" iconName="building" />
        <Kpi label="Outside premises" value={stats.outside} foot="Beyond the gate now" iconName="movements" tone="tone-blue" />
        <Kpi label="Pending approvals" value={stats.pending} foot="Awaiting a manager decision" iconName="audit" tone="tone-amber" />
        <Kpi label="Warranty expiring" value={stats.warrantyExpiring} foot="Within the warranty window" iconName="warning" tone="tone-amber" />
        <Kpi label="Warranty expired" value={stats.warrantyExpired} foot="Past warranty date" iconName="warning" tone="tone-red" />
        <Kpi label="Open cases" value={stats.openCases} foot="Discrepancies to resolve" iconName="cases" tone="tone-amber" />
        <Kpi label="Unassigned" value={stats.unassigned} foot="No custodian recorded" iconName="users" />
      </div>

      <div className="grid-3">
        <Bars title="Assets by location" sub="Distribution across sites and locations" rows={b.byBranch} iconName="platform" />
        <Bars title="Assets by category" sub="Register mix by asset category" rows={b.byCategory} iconName="assets" />
        <Bars title="Assets by lifecycle" sub="In Use, In Store, Disposed and Lost" rows={b.byLifecycle} iconName="refresh" />
      </div>

      <PendingApprovalsPanel rows={movements} onOpen={openMovement} />

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Recent asset movements</h3>
              <p>Requests across the movement lifecycle</p>
            </div>
            {can("movements_view_own", "movements_view_all") ? (
              <button type="button" className="link-btn" onClick={() => navigate("movements")}>
                View all <Icon name="chevron" size={12} />
              </button>
            ) : null}
          </div>
          <MovementMiniTable rows={movements.slice(0, 6)} onOpen={openMovement} />
        </section>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Activity timeline</h3>
              <p>Latest recorded actions</p>
            </div>
            {can("audit_view") ? (
              <button type="button" className="link-btn" onClick={() => navigate("audit")}>
                Full activity log <Icon name="chevron" size={12} />
              </button>
            ) : null}
          </div>
          <Timeline items={activity} limit={7} />
        </section>
      </div>
    </>
  );
}

/* ---------------- tenant: company manager ---------------- */

function ManagerOverview() {
  const { me, openMovement, can, navigate, refresh } = useApp();
  const [state, setState] = useState({ loading: true, error: "", data: null, auditors: [] });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    (async () => {
      try {
        const [boot, usersRes] = await Promise.allSettled([api("/bootstrap"), api("/users?page_size=25")]);
        if (cancelled) return;
        if (boot.status === "rejected") throw boot.reason;
        let auditors = [];
        if (usersRes.status === "fulfilled") {
          const v = usersRes.value;
          const rows = v?.rows || (Array.isArray(v) ? v : []);
          auditors = rows.filter((u) => String(u.role_key || u.role || "").toLowerCase() === "auditor");
        }
        setState({ loading: false, error: "", data: boot.value, auditors });
      } catch (e) {
        if (!cancelled && e?.status !== 401) setState({ loading: false, error: e?.message || "Could not load the overview.", data: null, auditors: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  if (state.loading && !state.data) return <Loading label="Loading company operations…" />;
  if (state.error) return <PageError message={state.error} onRetry={() => setTick((t) => t + 1)} />;

  const d = state.data || {};
  const stats = parseStats(d.stats || {});
  const b = parseBreakdowns(d.breakdowns || {});
  const movements = d.movements || [];
  const firstName = (me?.name || "there").split(/\s+/)[0];

  return (
    <>
      <PageHead
        title={`Company operations`}
        sub={`${greeting()}, ${firstName}. Approvals, asset position and your team of auditors at a glance.`}
      >
        {can("movements_request") ? (
          <button type="button" className="btn primary" onClick={() => navigate("movements", { new: "1" })}>
            <Icon name="plus" size={16} /> New movement request
          </button>
        ) : null}
        <button type="button" className="btn subtle" onClick={refresh}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      <div className="kpi-grid">
        <Kpi label="Pending approvals" value={stats.pending} foot="Awaiting your decision" iconName="audit" tone="tone-amber" />
        <Kpi label="Registered assets" value={stats.total} foot="Held by the company" iconName="assets" />
        <Kpi label="Available" value={stats.available} foot="Ready to allocate" iconName="check" tone="tone-green" />
        <Kpi label="In use" value={stats.inUse} foot="Assigned to custodians" iconName="assign" tone="tone-blue" />
        <Kpi label="In store" value={stats.inStore} foot="Unassigned in storage" iconName="building" />
        <Kpi label="Outside premises" value={stats.outside} foot="Beyond the gate now" iconName="movements" tone="tone-blue" />
        <Kpi label="Warranty expiring" value={stats.warrantyExpiring} foot="Within the warranty window" iconName="warning" tone="tone-amber" />
        <Kpi label="Open cases" value={stats.openCases} foot="Discrepancies to resolve" iconName="cases" tone="tone-amber" />
      </div>

      <div className="grid-2">
        <PendingApprovalsPanel rows={movements} onOpen={openMovement} />
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Team auditors</h3>
              <p>Read-only audit accounts in your company</p>
            </div>
            {can("users_manage_auditors", "users_manage") ? (
              <button type="button" className="link-btn" onClick={() => navigate("users")}>
                {can("users_manage") ? "Manage users" : "Manage auditors"} <Icon name="chevron" size={12} />
              </button>
            ) : null}
          </div>
          {state.auditors.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Auditor</th>
                    <th>Username</th>
                    <th>Status</th>
                    <th>Last sign-in</th>
                  </tr>
                </thead>
                <tbody>
                  {state.auditors.map((u) => {
                    const active = u.active === undefined ? true : Boolean(Number(u.active) || u.active === true);
                    return (
                      <tr key={u.id}>
                        <td>
                          <b>{u.name || "—"}</b>
                          {u.email ? <div className="tiny muted">{u.email}</div> : null}
                        </td>
                        <td className="mono">{u.username || "—"}</td>
                        <td>
                          <Pill tone={active ? "green" : "gray"}>{active ? "Active" : "Inactive"}</Pill>
                        </td>
                        <td>{u.last_login_at ? fmtDateTime(u.last_login_at) : <span className="muted">Never</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty small text="No auditor accounts have been created yet." />
          )}
        </section>
      </div>

      <div className="grid-2">
        <Bars title="Assets by lifecycle" sub="In Use, In Store, Disposed and Lost" rows={b.byLifecycle} iconName="refresh" />
        <Bars title="Assets by category" sub="Register mix by asset category" rows={b.byCategory} iconName="assets" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Recent asset movements</h3>
            <p>Requests across your company</p>
          </div>
          <button type="button" className="link-btn" onClick={() => navigate("movements")}>
            View all <Icon name="chevron" size={12} />
          </button>
        </div>
        <MovementMiniTable rows={movements.slice(0, 6)} onOpen={openMovement} />
      </section>
    </>
  );
}

/* ---------------- tenant: employee (My assets) ---------------- */

function EmployeeOverview() {
  const { navigate, openAsset, openMovement, can, refresh, meta, version } = useApp();
  const [state, setState] = useState({ loading: true, error: "", assets: [], movements: [] });
  const [qrAsset, setQrAsset] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    (async () => {
      try {
        const [assetsRes, bootRes] = await Promise.allSettled([api("/assets?page_size=100&sort=asset_tag&dir=asc"), api("/bootstrap")]);
        if (cancelled) return;
        if (assetsRes.status === "rejected") throw assetsRes.reason;
        const aVal = assetsRes.value;
        const assets = aVal?.rows || (Array.isArray(aVal) ? aVal : []);
        let movements = [];
        if (bootRes.status === "fulfilled") movements = bootRes.value?.movements || [];
        setState({ loading: false, error: "", assets, movements });
      } catch (e) {
        if (!cancelled && e?.status !== 401) setState({ loading: false, error: e?.message || "Could not load your assets.", assets: [], movements: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [version]);

  if (state.loading && !state.assets.length && !state.error) return <Loading label="Loading your assets…" />;
  if (state.error) return <PageError message={state.error} onRetry={refresh} />;

  const assets = state.assets;
  const movements = state.movements || [];
  const activeRequests = movements.filter((m) => !["CLOSED", "CANCELLED", "REJECTED"].includes(m.status));
  const expiring = assets.filter((a) => {
    const s = a.warranty_state || (a.warranty_expiry ? "dated" : "");
    if (s === "expiring") return true;
    if (!a.warranty_expiry) return false;
    const exp = new Date(String(a.warranty_expiry).slice(0, 10) + "T00:00:00Z");
    const now = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    const days = Math.round((exp - now) / 86400000);
    return days >= 0 && days <= 90;
  }).length;
  const branchName = (a) => a.branch_name || a.location_name || (meta?.branches || []).find((b) => Number(b.id) === Number(a.branch_id))?.name || "—";

  return (
    <>
      <PageHead title="My assets" sub="Assets currently assigned to you, their condition and warranty position.">
        {can("movements_request") ? (
          <button type="button" className="btn primary" onClick={() => navigate("movements", { new: "1" })}>
            <Icon name="plus" size={16} /> New movement request
          </button>
        ) : null}
        <button type="button" className="btn subtle" onClick={refresh}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      <Notice tone="info" title="Read-only view">
        You are seeing only the assets actively assigned to you. Asset details, condition and warranty are managed by your platform
        provider — contact them for changes or to return an asset.
      </Notice>

      <div className="kpi-grid four">
        <Kpi label="My assets" value={assets.length} foot="Active assignments to you" iconName="assets" />
        <Kpi label="In use" value={assets.filter((a) => (a.lifecycle_status || "In Use") === "In Use").length} foot="Assigned and in use" iconName="assign" tone="tone-green" />
        <Kpi label="In store" value={assets.filter((a) => a.lifecycle_status === "In Store").length} foot="Currently in storage" iconName="building" />
        <Kpi label="Warranty expiring" value={expiring} foot="Within the next 90 days" iconName="warning" tone="tone-amber" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>My active assignments</h3>
            <p>Tag, description, location, condition and warranty for every asset in your custody</p>
          </div>
          <span className="muted small">{assets.length} asset{assets.length === 1 ? "" : "s"}</span>
        </div>
        {assets.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Asset tag</th>
                  <th>Description</th>
                  <th>Location</th>
                  <th>Department</th>
                  <th>Condition</th>
                  <th>Warranty</th>
                  <th className="right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <button type="button" className="link-btn strong mono" onClick={() => openAsset(a.id)}>
                        {a.asset_tag}
                      </button>
                    </td>
                    <td>
                      <b>{a.name}</b>
                      {a.brand || a.model ? <div className="tiny muted">{[a.brand, a.model].filter(Boolean).join(" ")}</div> : null}
                    </td>
                    <td>{branchName(a)}</td>
                    <td>{a.department_name || a.department || "—"}</td>
                    <td>
                      <ConditionPill value={a.condition} />
                    </td>
                    <td>
                      <WarrantyCell asset={a} />
                    </td>
                    <td className="right nowrap">
                      <button type="button" className="btn sm subtle" onClick={() => openAsset(a.id)}>
                        View
                      </button>
                      <button type="button" className="btn sm ghost" onClick={() => setQrAsset(a)} title="View QR code" aria-label={`View QR code for ${a.asset_tag}`}>
                        <Icon name="tag" size={14} /> QR
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No assets are assigned to you yet" text="When your platform administrator assigns an asset to you, it will appear here with its tag, location, condition and warranty." />
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>My movement requests</h3>
            <p>Requests you have submitted and their current status</p>
          </div>
          {can("movements_view_own", "movements_view_all") ? (
            <button type="button" className="link-btn" onClick={() => navigate("movements")}>
              View all my requests <Icon name="chevron" size={12} />
            </button>
          ) : null}
        </div>
        {movements.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Destination</th>
                  <th>Expected return</th>
                  <th>Assets</th>
                  <th>Status</th>
                  <th className="right">Action</th>
                </tr>
              </thead>
              <tbody>
                {movements.slice(0, 8).map((m) => (
                  <tr key={m.id}>
                    <td>
                      <button type="button" className="link-btn strong" onClick={() => openMovement(m.id)}>
                        {m.reference || "Movement #" + m.id}
                      </button>
                      <div className="tiny muted">{fmtDate(m.created_at)}</div>
                    </td>
                    <td>
                      {m.destination || "—"}
                      {m.purpose ? <div className="tiny muted">{m.purpose}</div> : null}
                    </td>
                    <td>{fmtDate(m.expected_return)}</td>
                    <td>{m.item_count ?? "—"}</td>
                    <td>
                      <StatusPill status={m.status} />
                    </td>
                    <td className="right">
                      <button type="button" className="btn sm subtle" onClick={() => openMovement(m.id)}>
                        Open <Icon name="chevron" size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty small text="You have not submitted any movement requests yet." />
        )}
        {activeRequests.length ? (
          <p className="muted small spaced-top">
            {activeRequests.length} request{activeRequests.length === 1 ? "" : "s"} still in progress.
          </p>
        ) : null}
      </section>

      <QrModal
        open={Boolean(qrAsset)}
        title={qrAsset ? qrAsset.asset_tag : ""}
        sub={qrAsset ? qrAsset.name : ""}
        assetId={qrAsset?.id}
        onClose={() => setQrAsset(null)}
      />
    </>
  );
}

/* ---------------- tenant: auditor (Audit overview) ---------------- */

function AuditorOverview() {
  const { navigate, openMovement, refresh } = useApp();
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    api("/bootstrap")
      .then((data) => {
        if (!cancelled) setState({ loading: false, error: "", data });
      })
      .catch((e) => {
        if (!cancelled && e?.status !== 401) setState({ loading: false, error: e?.message || "Could not load the audit overview.", data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  if (state.loading && !state.data) return <Loading label="Loading audit overview…" />;
  if (state.error) return <PageError message={state.error} onRetry={() => setTick((t) => t + 1)} />;

  const d = state.data || {};
  const stats = parseStats(d.stats || {});
  const b = parseBreakdowns(d.breakdowns || {});
  const movements = d.movements || [];
  const activity = d.audit || d.recentActivity || [];

  return (
    <>
      <PageHead title="Audit overview" sub="Read-only view of the register, movements, warranty exposure and recorded activity.">
        <button type="button" className="btn subtle" onClick={refresh}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      <Notice tone="info" title="Read-only access">
        You can review the asset register, movements, reports and audit trail. Changes to assets, assignments and settings are made by the
        company administration or the platform provider.
      </Notice>

      <div className="kpi-grid">
        <Kpi label="Registered assets" value={stats.total} foot="In the company register" iconName="assets" />
        <Kpi label="In use" value={stats.inUse} foot="Assigned to custodians" iconName="assign" tone="tone-blue" />
        <Kpi label="In store" value={stats.inStore} foot="Unassigned in storage" iconName="building" />
        <Kpi label="Outside premises" value={stats.outside} foot="Beyond the gate now" iconName="movements" tone="tone-blue" />
        <Kpi label="Warranty expiring" value={stats.warrantyExpiring} foot="Within the warranty window" iconName="warning" tone="tone-amber" />
        <Kpi label="Warranty expired" value={stats.warrantyExpired} foot="Past warranty date" iconName="warning" tone="tone-red" />
        <Kpi label="Open movements" value={movements.filter((m) => !["CLOSED", "CANCELLED", "REJECTED"].includes(m.status)).length} foot="In progress" iconName="audit" tone="tone-blue" />
        <Kpi label="Overdue returns" value={stats.overdue} foot="Past expected return date" iconName="audit" tone="tone-red" />
        <Kpi label="Open cases" value={stats.openCases} foot="Discrepancies awaiting resolution" iconName="cases" tone="tone-amber" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Quick links</h3>
            <p>Jump to the read-only registers</p>
          </div>
        </div>
        <div className="quick-grid">
          <button type="button" className="quick-action" onClick={() => navigate("assets")}>
            <span className="quick-action-icon"><Icon name="assets" size={18} /></span>
            <span>
              <b>Asset register</b>
              <small>All company assets, condition and warranty</small>
            </span>
          </button>
          <button type="button" className="quick-action" onClick={() => navigate("movements")}>
            <span className="quick-action-icon"><Icon name="movements" size={18} /></span>
            <span>
              <b>Movements</b>
              <small>Requests, approvals, gate scans and returns</small>
            </span>
          </button>
          <button type="button" className="quick-action" onClick={() => navigate("reports")}>
            <span className="quick-action-icon"><Icon name="reports" size={18} /></span>
            <span>
              <b>Reports</b>
              <small>Company summary, warranty and overdue watchlists</small>
            </span>
          </button>
          <button type="button" className="quick-action" onClick={() => navigate("audit")}>
            <span className="quick-action-icon"><Icon name="audit" size={18} /></span>
            <span>
              <b>Audit log</b>
              <small>Append-only record of company activity</small>
            </span>
          </button>
        </div>
      </section>

      <div className="grid-2">
        <Bars title="Assets by lifecycle" sub="In Use, In Store, Disposed and Lost" rows={b.byLifecycle} iconName="refresh" />
        <Bars title="Assets by category" sub="Register mix by asset category" rows={b.byCategory} iconName="assets" />
      </div>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Recent movements</h3>
              <p>Latest movement records in the company</p>
            </div>
            <button type="button" className="link-btn" onClick={() => navigate("movements")}>
              View all <Icon name="chevron" size={12} />
            </button>
          </div>
          <MovementMiniTable rows={movements.slice(0, 8)} onOpen={openMovement} />
        </section>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Recent activity</h3>
              <p>Latest audited actions</p>
            </div>
            <button type="button" className="link-btn" onClick={() => navigate("audit")}>
              Full audit log <Icon name="chevron" size={12} />
            </button>
          </div>
          <Timeline items={activity} limit={8} />
        </section>
      </div>
    </>
  );
}

/* ---------------- platform staff ---------------- */

function platformTotals(d) {
  const s = d.totals || d.stats || d || {};
  const companies = d.companies || d.rows || [];
  const state = s.assets_by_state || s.assetsByState || d.assets_by_state || d.by_state || {};
  return {
    s,
    companies,
    totals: {
      companies: num(pick(s.companies_total, s.companies, s.total_companies, companies.length)),
      active: num(pick(s.companies_active, s.active_companies, companies.filter((c) => (c.status || "active") === "active").length)),
      suspended: num(pick(s.companies_suspended, s.suspended_companies, companies.filter((c) => c.status === "suspended").length)),
      users: num(pick(s.users_total, s.users, s.total_users)),
      assets: num(pick(s.assets_total, s.assets, s.total_assets)),
      assigned: pick(s.assets_assigned, s.assigned_assets, s.assigned, state.assigned, state.in_use, state.inUse),
      unassigned: pick(s.assets_unassigned, s.unassigned_assets, s.unassigned, state.unassigned, state.in_store, state.inStore),
      warrantyExpiring: pick(s.warranty_expiring, s.warrantyExpiring, d.warranty_expiring_count, Array.isArray(d.warranty_expiring) ? d.warranty_expiring.length : undefined),
      openMovements: num(pick(s.movements_open, s.open_movements, s.active_movements)),
      overdue: num(pick(s.overdue, s.overdue_returns)),
      cases: num(pick(s.open_cases, s.openCases, s.cases)),
    },
    byPlan: d.by_plan || d.byPlan || s.by_plan || [],
    attention: d.attention || d.alerts || [],
  };
}

function PlatformOwnerOverview() {
  const { navigate, refresh, can } = useApp();
  const [state, setState] = useState({ loading: true, error: "", data: null, managers: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    (async () => {
      try {
        const [ov, mgr] = await Promise.allSettled([api("/platform/overview"), can("platform_managers_manage") ? api("/platform/managers") : Promise.resolve(null)]);
        if (cancelled) return;
        if (ov.status === "rejected") throw ov.reason;
        let managers = null;
        if (mgr.status === "fulfilled" && mgr.value) {
          const rows = mgr.value.rows || (Array.isArray(mgr.value) ? mgr.value : []);
          managers = rows;
        }
        setState({ loading: false, error: "", data: ov.value, managers });
      } catch (e) {
        if (!cancelled && e?.status !== 401) setState({ loading: false, error: e?.message || "Could not load the platform overview.", data: null, managers: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick, can]);

  if (state.loading && !state.data) return <Loading label="Loading platform command centre…" />;
  if (state.error) return <PageError message={state.error} onRetry={() => setTick((t) => t + 1)} />;

  const d = state.data || {};
  const { s, companies, totals, byPlan, attention } = platformTotals(d);
  const nearLimit = attention.length
    ? attention
    : companies.filter((c) => {
        const u = num(c.user_count ?? c.users);
        const um = num(c.max_users);
        const a = num(c.asset_count ?? c.assets);
        const am = num(c.max_assets);
        return (um > 0 && u / um >= 0.9) || (am > 0 && a / am >= 0.9);
      });
  const suspended = companies.filter((c) => c.status === "suspended");
  const managersValue = state.managers ? state.managers.filter((m) => m.role_key !== "super_admin" || true).length : "—";

  return (
    <>
      <PageHead title="Platform command centre" sub="Provider-side control of client companies, plans, limits and platform managers.">
        <button type="button" className="btn subtle" onClick={refresh}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
        {can("platform_companies_manage") ? (
          <button type="button" className="btn primary" onClick={() => navigate("platform-companies", { new: "1" })}>
            <Icon name="plus" size={15} /> New company
          </button>
        ) : null}
      </PageHead>

      <div className="kpi-grid">
        <Kpi label="Client companies" value={totals.companies} foot={`${totals.active} active · ${totals.suspended} suspended`} iconName="platform" />
        <Kpi label="Platform managers" value={managersValue} foot="Operations staff accounts" iconName="users" tone="tone-blue" />
        <Kpi label="Total users" value={totals.users} foot="Across all companies" iconName="users" />
        <Kpi label="Registered assets" value={totals.assets} foot="Across all client registers" iconName="assets" tone="tone-green" />
        <Kpi label="Open movements" value={totals.openMovements} foot="In progress everywhere" iconName="movements" tone="tone-blue" />
        <Kpi label="Overdue returns" value={totals.overdue} foot="Past expected return date" iconName="audit" tone="tone-red" />
        <Kpi label="Open cases" value={totals.cases} foot="Discrepancies awaiting resolution" iconName="cases" tone="tone-amber" />
        <Kpi label="Unassigned assets" value={hasNum(totals.unassigned) ? totals.unassigned : "—"} foot="No active custodian" iconName="unassign" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Quick links</h3>
            <p>Platform owner tools</p>
          </div>
        </div>
        <div className="quick-grid">
          {can("platform_companies_manage") ? (
            <button type="button" className="quick-action" onClick={() => navigate("platform-companies")}>
              <span className="quick-action-icon"><Icon name="platform" size={18} /></span>
              <span>
                <b>Companies</b>
                <small>Provision tenants, locations, departments, categories and tag templates</small>
              </span>
            </button>
          ) : null}
          {can("platform_managers_manage") ? (
            <button type="button" className="quick-action" onClick={() => navigate("platform-managers")}>
              <span className="quick-action-icon"><Icon name="users" size={18} /></span>
              <span>
                <b>Platform managers</b>
                <small>Create and deactivate platform operations accounts</small>
              </span>
            </button>
          ) : null}
          {can("platform_audit_view") ? (
            <button type="button" className="quick-action" onClick={() => navigate("platform-audit")}>
              <span className="quick-action-icon"><Icon name="audit" size={18} /></span>
              <span>
                <b>Platform audit</b>
                <small>Company provisioning, feature changes and platform actions</small>
              </span>
            </button>
          ) : null}
          {can("platform_backup") ? (
            <button type="button" className="quick-action" onClick={() => navigate("platform-settings")}>
              <span className="quick-action-icon"><Icon name="download" size={18} /></span>
              <span>
                <b>Backup &amp; account</b>
                <small>Download the whole-database snapshot and manage your password</small>
              </span>
            </button>
          ) : null}
        </div>
      </section>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Companies needing attention</h3>
              <p>Near a limit, suspended or inactive</p>
            </div>
            <span className="muted small">
              {nearLimit.length} compan{nearLimit.length === 1 ? "y" : "ies"}
            </span>
          </div>
          {nearLimit.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Plan</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {nearLimit.slice(0, 10).map((c) => {
                    const id = c.id ?? c.company_id;
                    const st = String(c.status || "active").toLowerCase();
                    return (
                      <tr key={id}>
                        <td>
                          <button type="button" className="link-btn strong" onClick={() => navigate("platform-companies", { company: String(id) })}>
                            {c.name || c.company_name || "—"}
                          </button>
                          <div className="tiny muted mono">{c.code || ""}</div>
                        </td>
                        <td>{c.plan || "—"}</td>
                        <td>
                          <Pill tone={st === "active" ? "green" : st === "suspended" ? "amber" : "gray"}>{st.replace(/^./, (x) => x.toUpperCase())}</Pill>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty small text="No companies are near their limits or suspended." />
          )}
          {suspended.length ? (
            <div className="notice warn spaced-top">
              <b>
                {suspended.length} suspended compan{suspended.length === 1 ? "y" : "ies"}:
              </b>{" "}
              {suspended.map((c) => c.name || c.company_name || "").join(", ")}
            </div>
          ) : null}
        </section>
        <Bars title="Companies by plan" sub="Plan distribution across client companies" rows={byPlan.map((r) => ({ label: r.label ?? r.plan ?? "—", count: num(r.count ?? r.n ?? r.companies) }))} iconName="reports" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Company comparison</h3>
            <p>One row per company — assets, users, open movements and limit usage</p>
          </div>
          <button type="button" className="link-btn" onClick={() => navigate("platform-companies")}>
            Manage companies <Icon name="chevron" size={12} />
          </button>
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
                  <th>Assets</th>
                  <th>Users</th>
                  <th>Active movements</th>
                  <th>Open cases</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {companies.map((c) => {
                  const id = c.id ?? c.company_id;
                  const st = String(c.status || "active").toLowerCase();
                  const assetCount = c.asset_count ?? c.assets;
                  const userCount = c.user_count ?? c.users;
                  return (
                    <tr key={id}>
                      <td>
                        <button type="button" className="link-btn strong" onClick={() => navigate("platform-companies", { company: String(id) })}>
                          {c.name || c.company_name || "—"}
                        </button>
                      </td>
                      <td className="mono">{c.code || "—"}</td>
                      <td>{c.plan || "—"}</td>
                      <td>
                        <Pill tone={st === "active" ? "green" : st === "suspended" ? "amber" : "gray"}>{st.replace(/^./, (x) => x.toUpperCase())}</Pill>
                      </td>
                      <td>
                        {num(assetCount)}
                        {hasNum(c.max_assets) ? <span className="muted"> / {c.max_assets}</span> : null}
                      </td>
                      <td>
                        {num(userCount)}
                        {hasNum(c.max_users) ? <span className="muted"> / {c.max_users}</span> : null}
                      </td>
                      <td>{c.open_movements ?? c.active_movements ?? c.movements_open ?? "—"}</td>
                      <td>{c.open_cases ?? c.cases_open ?? "—"}</td>
                      <td className="nowrap">{c.last_activity_at || c.last_activity ? fmtDateTime(c.last_activity_at || c.last_activity) : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No client companies yet" text="Create the first company to get started." />
        )}
      </section>
    </>
  );
}

function PlatformOpsOverview() {
  const { navigate, refresh, can, openAsset } = useApp();
  const [state, setState] = useState({ loading: true, error: "", data: null, unassigned: [], expiring: [] });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    (async () => {
      try {
        const [ov, un] = await Promise.allSettled([api("/platform/overview"), api("/platform/assets?assigned=no&page_size=8&sort=asset_tag&dir=asc")]);
        if (cancelled) return;
        if (ov.status === "rejected") throw ov.reason;
        let unassigned = [];
        if (un.status === "fulfilled" && un.value) {
          const v = un.value;
          unassigned = v.rows || (Array.isArray(v) ? v : []);
        }
        const data = ov.value || {};
        setState({ loading: false, error: "", data, unassigned, expiring: data.warranty_expiring || data.warrantyExpiring || [] });
      } catch (e) {
        if (!cancelled && e?.status !== 401) setState({ loading: false, error: e?.message || "Could not load the operations workspace.", data: null, unassigned: [], expiring: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  if (state.loading && !state.data) return <Loading label="Loading operations workspace…" />;
  if (state.error) return <PageError message={state.error} onRetry={() => setTick((t) => t + 1)} />;

  const d = state.data || {};
  const { companies, totals, byPlan } = platformTotals(d);
  const { s } = platformTotals(d);
  const byStateRaw = s.assets_by_state || s.assetsByState || d.assets_by_state || d.by_state || {};
  let stateRows = Array.isArray(byStateRaw)
    ? byStateRaw
    : Object.entries(byStateRaw || {}).map(([label, count]) => ({ label: label.replaceAll("_", " "), count: num(count) }));
  if (!stateRows.length && (hasNum(totals.assigned) || hasNum(totals.unassigned))) {
    stateRows = [
      { label: "Assigned", count: num(totals.assigned) },
      { label: "Unassigned", count: num(totals.unassigned) },
    ];
  }
  const unassignedList = state.unassigned.length ? state.unassigned : d.unassigned_assets || [];

  return (
    <>
      <PageHead title="Operations workspace" sub="Client companies, assets by state, warranty exposure and unassigned assets across the platform.">
        <button type="button" className="btn subtle" onClick={refresh}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
        {can("platform_companies_manage") ? (
          <button type="button" className="btn subtle" onClick={() => navigate("platform-companies", { new: "1" })}>
            <Icon name="plus" size={15} /> New company
          </button>
        ) : null}
        {can("platform_assets_manage") ? (
          <>
            <button type="button" className="btn subtle" onClick={() => navigate("platform-assets", { new: "1" })}>
              <Icon name="assets" size={15} /> New asset
            </button>
            <button type="button" className="btn primary" onClick={() => navigate("platform-assets", { assign: "1" })}>
              <Icon name="assign" size={15} /> Assign asset
            </button>
          </>
        ) : null}
      </PageHead>

      <div className="kpi-grid">
        <Kpi label="Client companies" value={totals.companies} foot={`${totals.active} active · ${totals.suspended} suspended`} iconName="platform" />
        <Kpi label="Assigned assets" value={hasNum(totals.assigned) ? totals.assigned : "—"} foot="Active assignments across clients" iconName="assign" tone="tone-green" />
        <Kpi label="Unassigned assets" value={hasNum(totals.unassigned) ? totals.unassigned : "—"} foot="In store, no active custodian" iconName="unassign" tone="tone-blue" />
        <Kpi label="Warranty expiring" value={hasNum(totals.warrantyExpiring) ? totals.warrantyExpiring : "—"} foot="Within the warranty window" iconName="warning" tone="tone-amber" />
        <Kpi label="Registered assets" value={totals.assets} foot="Across all client registers" iconName="assets" />
        <Kpi label="Open movements" value={totals.openMovements} foot="In progress everywhere" iconName="movements" tone="tone-blue" />
        <Kpi label="Overdue returns" value={totals.overdue} foot="Past expected return date" iconName="audit" tone="tone-red" />
        <Kpi label="Open cases" value={totals.cases} foot="Discrepancies awaiting resolution" iconName="cases" tone="tone-amber" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Quick actions</h3>
            <p>Common provider operations</p>
          </div>
        </div>
        <div className="quick-grid">
          {can("platform_companies_manage") ? (
            <button type="button" className="quick-action" onClick={() => navigate("platform-companies", { new: "1" })}>
              <span className="quick-action-icon"><Icon name="plus" size={18} /></span>
              <span>
                <b>New company</b>
                <small>Provision a client with its tag template, first location and admin</small>
              </span>
            </button>
          ) : null}
          {can("platform_assets_manage") ? (
            <>
              <button type="button" className="quick-action" onClick={() => navigate("platform-assets", { new: "1" })}>
                <span className="quick-action-icon"><Icon name="assets" size={18} /></span>
                <span>
                  <b>New asset</b>
                  <small>Register an asset with auto tag preview, warranty and condition</small>
                </span>
              </button>
              <button type="button" className="quick-action" onClick={() => navigate("platform-assets", { assign: "1" })}>
                <span className="quick-action-icon"><Icon name="assign" size={18} /></span>
                <span>
                  <b>Assign asset</b>
                  <small>Hand an unassigned asset to a company user and location</small>
                </span>
              </button>
            </>
          ) : null}
          {can("platform_reports_view") ? (
            <button type="button" className="quick-action" onClick={() => navigate("platform-reports")}>
              <span className="quick-action-icon"><Icon name="reports" size={18} /></span>
              <span>
                <b>Reports</b>
                <small>Cross-company summary and per-company Excel reports</small>
              </span>
            </button>
          ) : null}
        </div>
      </section>

      <div className="grid-2">
        <Bars title="Assets by state" sub="Assigned versus unassigned across client companies" rows={stateRows} iconName="assets" />
        <Bars title="Companies by plan" sub="Plan distribution across client companies" rows={byPlan.map((r) => ({ label: r.label ?? r.plan ?? "—", count: num(r.count ?? r.n ?? r.companies) }))} iconName="platform" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Unassigned assets</h3>
            <p>Assets waiting for a custodian — assign them to a company user</p>
          </div>
          {can("platform_assets_manage") ? (
            <button type="button" className="link-btn" onClick={() => navigate("platform-assets", { assigned: "no" })}>
              View all unassigned <Icon name="chevron" size={12} />
            </button>
          ) : null}
        </div>
        {unassignedList.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Asset tag</th>
                  <th>Description</th>
                  <th>Company</th>
                  <th>Category</th>
                  <th>Lifecycle</th>
                  <th>Warranty</th>
                  <th className="right">Action</th>
                </tr>
              </thead>
              <tbody>
                {unassignedList.slice(0, 8).map((a) => (
                  <tr key={a.id}>
                    <td>
                      <button type="button" className="link-btn strong mono" onClick={() => openAsset(a.id)}>
                        {a.asset_tag}
                      </button>
                    </td>
                    <td>
                      <b>{a.name}</b>
                      {a.brand || a.model ? <div className="tiny muted">{[a.brand, a.model].filter(Boolean).join(" ")}</div> : null}
                    </td>
                    <td>{a.company_name || a.company || "—"}</td>
                    <td>{a.category || "—"}</td>
                    <td>
                      <LifecyclePill value={a.lifecycle_status} />
                    </td>
                    <td>
                      <WarrantyCell asset={a} />
                    </td>
                    <td className="right nowrap">
                      <button type="button" className="btn sm primary" onClick={() => navigate("platform-assets", { assign: String(a.id) })}>
                        Assign
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty small text="No unassigned assets right now." />
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Client companies</h3>
            <p>Portfolio snapshot across all tenants</p>
          </div>
          <button type="button" className="link-btn" onClick={() => navigate("platform-companies")}>
            Manage companies <Icon name="chevron" size={12} />
          </button>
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
                  <th>Assets</th>
                  <th>Users</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {companies.slice(0, 10).map((c) => {
                  const id = c.id ?? c.company_id;
                  const st = String(c.status || "active").toLowerCase();
                  return (
                    <tr key={id}>
                      <td>
                        <button type="button" className="link-btn strong" onClick={() => navigate("platform-companies", { company: String(id) })}>
                          {c.name || c.company_name || "—"}
                        </button>
                      </td>
                      <td className="mono">{c.code || "—"}</td>
                      <td>{c.plan || "—"}</td>
                      <td>
                        <Pill tone={st === "active" ? "green" : st === "suspended" ? "amber" : "gray"}>{st.replace(/^./, (x) => x.toUpperCase())}</Pill>
                      </td>
                      <td>{num(c.asset_count ?? c.assets)}</td>
                      <td>{num(c.user_count ?? c.users)}</td>
                      <td className="nowrap">{c.last_activity_at ? fmtDateTime(c.last_activity_at) : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty small text="No client companies yet." />
        )}
      </section>
    </>
  );
}

export default function Overview() {
  const { isPlatform, session } = useApp();
  if (isPlatform) {
    const kind = homeKind(session, session?.home);
    return kind === "platform-owner" ? <PlatformOwnerOverview /> : <PlatformOpsOverview />;
  }
  const kind = homeKind(session, session?.home);
  if (kind === "employee") return <EmployeeOverview />;
  if (kind === "auditor") return <AuditorOverview />;
  if (kind === "manager") return <ManagerOverview />;
  return <CompanyAdminOverview />;
}
