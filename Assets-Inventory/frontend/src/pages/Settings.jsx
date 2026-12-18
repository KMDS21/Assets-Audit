/* Settings: profile, change password, appearance (light/dark), company data export, system info. */
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { PLATFORM_FEATURE_LABELS } from "../nav.js";
import { Icon, PageHead, initials } from "../ui.jsx";
import { downloadWithToast } from "../components.jsx";

const EXTRA_FEATURE_LABELS = {
  cases: "Discrepancy cases",
  notifications: "Notifications",
  depreciation: "Depreciation",
  api_access: "API access",
  branding: "Branding",
  custom_fields: "Custom fields",
  mobile_scanner: "Mobile scanner",
};

const FEATURE_LABELS = { ...PLATFORM_FEATURE_LABELS, ...EXTRA_FEATURE_LABELS };

export default function Settings() {
  const app = useApp();
  const { me, company, isPlatform, can, hasFeature, theme, setTheme, toast, updateCompany } = app;
  const [info, setInfo] = useState(null);
  const [infoLoading, setInfoLoading] = useState(true);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwError, setPwError] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Company display settings (tenant admin)
  const [companyForm, setCompanyForm] = useState(null);
  const [companyError, setCompanyError] = useState("");
  const [companyBusy, setCompanyBusy] = useState(false);
  const [companySaved, setCompanySaved] = useState("");

  const loadInfo = useCallback(async () => {
    setInfoLoading(true);
    try {
      const d = await api("/settings/info");
      setInfo(d);
      const c = d?.company || {};
      setCompanyForm({
        name: c.name || company?.name || "",
        warranty_window_days: String(d?.settings?.warranty_window_days ?? d?.warranty_window_days ?? c.warranty_window_days ?? 90),
      });
    } catch {
      setInfo(null);
      setCompanyForm({
        name: company?.name || "",
        warranty_window_days: String(company?.warranty_window_days ?? 90),
      });
    } finally {
      setInfoLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  const c = info?.company || company || {};
  const features = [...(app.session?.featureSet || [])];
  const limits = info?.limits || {};
  const version = info?.version || info?.app_version || "—";
  const dbSize = info?.db_size ?? info?.database_size ?? info?.db_size_bytes ?? null;
  const dbSizeText = dbSize === null ? "—" : typeof dbSize === "number" ? `${(dbSize / 1024).toFixed(1)} KB` : String(dbSize);
  const roleLabel = me?.role_name || app.roleLabel;

  const submitPassword = async (e) => {
    e.preventDefault();
    setPwError("");
    if (!pw.current || !pw.next) {
      setPwError("All password fields are required.");
      return;
    }
    if (pw.next.length < 10) {
      setPwError("New password must be at least 10 characters.");
      return;
    }
    if (pw.next !== pw.confirm) {
      setPwError("New passwords do not match.");
      return;
    }
    if (pw.next === pw.current) {
      setPwError("Choose a password different from your current one.");
      return;
    }
    setPwBusy(true);
    try {
      await api("/settings/password", { method: "POST", body: { current_password: pw.current, new_password: pw.next } });
      setPw({ current: "", next: "", confirm: "" });
      toast("Password updated");
    } catch (err) {
      if (err?.status === 401) return;
      setPwError(err?.message || "Password could not be updated.");
    } finally {
      setPwBusy(false);
    }
  };

  const submitCompany = async (e) => {
    e.preventDefault();
    if (!companyForm || companyBusy) return;
    if (!companyForm.name.trim()) {
      setCompanyError("Company name is required.");
      return;
    }
    const days = Number(companyForm.warranty_window_days);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      setCompanyError("Warranty window must be between 1 and 3650 days.");
      return;
    }
    setCompanyBusy(true);
    setCompanyError("");
    setCompanySaved("");
    try {
      await api("/settings/company", {
        method: "PATCH",
        body: { name: companyForm.name.trim(), warranty_window_days: Math.round(days) },
      });
      updateCompany({ name: companyForm.name.trim(), warranty_window_days: Math.round(days) });
      setCompanySaved("Company settings saved");
      toast("Company settings saved");
    } catch (err) {
      if (err?.status === 401) return;
      setCompanyError(err?.message || "Company settings could not be saved.");
    } finally {
      setCompanyBusy(false);
    }
  };

  const exportCompany = async () => {
    setExporting(true);
    try {
      await downloadWithToast("/export/company-data.xlsx", "company-data.xlsx", toast);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHead title="Settings" sub="Your account, password, appearance and company data." />

      <div className="grid-2 settings-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Your profile</h3>
              <p>Account details from your sign-in session</p>
            </div>
            <span className="panel-icon">
              <Icon name="users" size={18} />
            </span>
          </div>
          <div className="profile-card">
            <span className="avatar large">{initials(me?.name || "AF")}</span>
            <div>
              <b>{me?.name || "—"}</b>
              <div className="muted small">{roleLabel || "User"}</div>
            </div>
          </div>
          <div className="detail-grid two">
            <div className="detail-item">
              <small>Username</small>
              <b className="mono">{me?.username || me?.email || "—"}</b>
            </div>
            <div className="detail-item">
              <small>Company</small>
              <b>{isPlatform ? "Platform console" : c.name || "—"}</b>
            </div>
            <div className="detail-item">
              <small>Company code</small>
              <b className="mono">{isPlatform ? "PLATFORM" : c.code || me?.company_code || "—"}</b>
            </div>
            <div className="detail-item">
              <small>Role</small>
              <b>{roleLabel || "—"}</b>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Change password</h3>
              <p>Use at least 10 characters. You stay signed in after changing it.</p>
            </div>
            <span className="panel-icon">
              <Icon name="roles" size={18} />
            </span>
          </div>
          <form className="form-stack" onSubmit={submitPassword} noValidate>
            <div className="field">
              <label htmlFor="spCurrent">
                Current password <span className="req">*</span>
              </label>
              <input id="spCurrent" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} required />
            </div>
            <div className="form-grid two">
              <div className="field">
                <label htmlFor="spNew">
                  New password <span className="req">*</span>
                </label>
                <input id="spNew" type="password" autoComplete="new-password" minLength={10} value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="spConfirm">
                  Confirm new password <span className="req">*</span>
                </label>
                <input id="spConfirm" type="password" autoComplete="new-password" minLength={10} value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} required />
              </div>
            </div>
            <div className="error-text" role="alert">
              {pwError}
            </div>
            <div className="form-actions">
              <button type="submit" className="btn primary" disabled={pwBusy}>
                {pwBusy ? "Updating…" : "Update password"}
              </button>
            </div>
          </form>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Appearance</h3>
              <p>Switch between bright and dark workspace themes</p>
            </div>
            <span className="panel-icon">
              <Icon name={theme === "dark" ? "moon" : "sun"} size={18} />
            </span>
          </div>
          <div className="theme-choices">
            <button type="button" className={`theme-choice ${theme === "light" ? "active" : ""}`} aria-pressed={theme === "light"} onClick={() => setTheme("light")}>
              <span className="theme-swatch light">
                <span />
                <span />
                <span />
              </span>
              <span>
                <b>Light</b>
                <small>Bright blue on white</small>
              </span>
            </button>
            <button type="button" className={`theme-choice ${theme === "dark" ? "active" : ""}`} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
              <span className="theme-swatch dark">
                <span />
                <span />
                <span />
              </span>
              <span>
                <b>Dark</b>
                <small>Deep navy with electric blue</small>
              </span>
            </button>
          </div>
          <p className="muted small">Saved on this device. The theme toggle in the top bar does the same thing.</p>
        </section>

        {!isPlatform && can("settings_admin") ? (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>Company settings</h3>
                <p>Location, department and category master data is managed by your platform provider.</p>
              </div>
              <span className="panel-icon">
                <Icon name="building" size={18} />
              </span>
            </div>
            <form className="form-stack" onSubmit={submitCompany} noValidate>
              <div className="field">
                <label htmlFor="csName">
                  Company name <span className="req">*</span>
                </label>
                <input id="csName" value={companyForm?.name || ""} onChange={(e) => setCompanyForm((f) => ({ ...f, name: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="csWarranty">Warranty expiring window (days)</label>
                <input
                  id="csWarranty"
                  type="number"
                  min="1"
                  max="3650"
                  value={companyForm?.warranty_window_days || ""}
                  onChange={(e) => setCompanyForm((f) => ({ ...f, warranty_window_days: e.target.value }))}
                />
                <small>Assets expiring within this many days are flagged as “Expiring soon”. Default 90 days.</small>
              </div>
              <div className="error-text" role="alert">
                {companyError}
              </div>
              {companySaved ? <div className="notice success small">{companySaved}</div> : null}
              <div className="form-actions">
                <button type="submit" className="btn primary" disabled={companyBusy || !companyForm}>
                  {companyBusy ? "Saving…" : "Save company settings"}
                </button>
              </div>
            </form>
          </section>
        ) : null}

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Company data</h3>
              <p>Take a copy of your company's records</p>
            </div>
            <span className="panel-icon">
              <Icon name="download" size={18} />
            </span>
          </div>
          {!isPlatform && can("settings_admin") ? (
            <>
              <p className="small">Download an Excel workbook containing this company's assets, transfers, movements, users and audit log. Platform-wide database backups are handled by the platform owner.</p>
              <button type="button" className="btn primary" onClick={exportCompany} disabled={exporting}>
                <Icon name="download" size={15} /> {exporting ? "Exporting…" : "Export my company data (.xlsx)"}
              </button>
            </>
          ) : (
            <p className="muted small">
              {isPlatform
                ? "Platform-wide backups are available from Backup & account for the platform owner."
                : "Exporting all company data requires the company settings permission."}
            </p>
          )}
          <div className="detail-grid two spaced-top">
            <div className="detail-item">
              <small>Plan</small>
              <b>{info?.plan || c.plan || "standard"}</b>
            </div>
            <div className="detail-item">
              <small>Warranty window</small>
              <b>{info?.settings?.warranty_window_days ?? info?.warranty_window_days ?? c.warranty_window_days ?? app.meta?.warranty_window_days ?? 90} days</b>
            </div>
            <div className="detail-item">
              <small>User limit</small>
              <b>{limits.max_users ?? "Unlimited"}</b>
            </div>
            <div className="detail-item">
              <small>Asset limit</small>
              <b>{limits.max_assets ?? "Unlimited"}</b>
            </div>
          </div>
        </section>

        <section className="panel span-2">
          <div className="panel-head">
            <div>
              <h3>System &amp; enabled modules</h3>
              <p>
                {isPlatform ? "Platform modules and service information" : `Modules switched on for ${c.name || "this company"} by the platform owner`}
              </p>
            </div>
            <span className="panel-icon">
              <Icon name="overview" size={18} />
            </span>
          </div>
          <div className="chip-row">
            {isPlatform ? (
              <span className="pill blue">
                <Icon name="check" size={12} /> Platform provider console
              </span>
            ) : features.length ? (
              features.map((f) => (
                <span className="pill blue" key={f}>
                  <Icon name="check" size={12} /> {FEATURE_LABELS[f] || String(f).replaceAll("_", " ")}
                </span>
              ))
            ) : (
              <span className="muted small">Module list unavailable.</span>
            )}
          </div>
          <div className="detail-grid two spaced-top">
            <div className="detail-item">
              <small>Application version</small>
              <b>{infoLoading ? "…" : version}</b>
            </div>
            <div className="detail-item">
              <small>Database size</small>
              <b>{infoLoading ? "…" : dbSizeText}</b>
            </div>
            <div className="detail-item">
              <small>Session security</small>
              <b>Bearer token · 401 auto sign-out</b>
            </div>
            <div className="detail-item">
              <small>Design</small>
              <b>Blue enterprise console · light &amp; dark</b>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
