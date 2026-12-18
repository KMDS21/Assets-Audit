/* CSV import: template download, upload with skip-invalid option, row-level result report.
   Import is provider-only (platform asset master data). */
import { useRef, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Notice, PageHead } from "../ui.jsx";
import { downloadWithToast } from "../components.jsx";

const COLUMNS = [
  ["name", "Asset description", "Required"],
  ["category", "Category name", "Required — must match a company category or be created first"],
  ["branch_code", "Site / branch code", "Optional — defaults to the first branch"],
  ["brand", "Brand", "Optional"],
  ["model", "Model", "Optional"],
  ["serial_no", "Serial number", "Optional — duplicates produce a warning"],
  ["custodian", "Custodian", "Optional"],
  ["department", "Department", "Optional"],
  ["condition", "Condition", "Optional — New / Good / Fair / Poor / Damaged"],
  ["lifecycle_status", "Lifecycle status", "Optional — In Use / In Store / Disposed / Lost"],
  ["purchase_date", "Purchase date", "Optional — YYYY-MM-DD"],
  ["warranty_expiry", "Warranty expiry", "Optional — YYYY-MM-DD"],
  ["notes", "Notes", "Optional"],
  ["asset_tag", "Asset tag", "Optional — leave blank to auto-generate from the company tag template"],
];

function ImportResult({ result }) {
  if (!result) return null;
  const imported = Number(result.imported ?? result.inserted ?? result.created ?? result.imported_count ?? 0);
  const skipped = Number(result.skipped ?? result.skipped_count ?? 0);
  const total = Number(result.total ?? result.total_rows ?? imported + skipped);
  const errors = result.errors || result.error_rows || [];
  const warnings = result.warnings || result.warning_rows || [];
  const ok = imported > 0 && skipped === 0;
  return (
    <div className="import-result" role="status">
      <div className={`notice ${ok ? "success" : imported > 0 ? "warn" : "danger"}`}>
        <b>{ok ? "Import complete" : imported > 0 ? "Import completed with issues" : "Nothing was imported"}</b>
        <div className="import-summary">
          <span>
            <b>{imported}</b> imported
          </span>
          <span>
            <b>{skipped}</b> skipped
          </span>
          <span>
            <b>{total}</b> rows processed
          </span>
          {result.import_id ? <span className="muted">Batch #{result.import_id}</span> : null}
        </div>
      </div>

      {errors.length ? (
        <>
          <div className="section-head">
            <h3>Rejected rows</h3>
            <span className="muted small">
              {errors.length} error{errors.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Asset / tag</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {errors.slice(0, 200).map((e, i) => (
                  <tr key={i}>
                    <td>{e.row ?? e.line ?? "—"}</td>
                    <td>{e.asset_tag || e.name || e.value || "—"}</td>
                    <td className="text-red">{e.message || e.error || String(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {errors.length > 200 ? <p className="muted small">Showing the first 200 errors.</p> : null}
        </>
      ) : null}

      {warnings.length ? (
        <>
          <div className="section-head">
            <h3>Warnings</h3>
            <span className="muted small">{warnings.length}</span>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Asset / tag</th>
                  <th>Warning</th>
                </tr>
              </thead>
              <tbody>
                {warnings.slice(0, 100).map((w, i) => (
                  <tr key={i}>
                    <td>{w.row ?? w.line ?? "—"}</td>
                    <td>{w.asset_tag || w.name || w.value || "—"}</td>
                    <td>{w.message || w.warning || String(w)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

export default function Import() {
  const { can, hasFeature, toast } = useApp();
  const allowed = can("platform_assets_manage", "import") && hasFeature("import_export");
  const [file, setFile] = useState(null);
  const [fileName, setFileName] = useState("");
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [exporting, setExporting] = useState(false);
  const inputRef = useRef(null);

  if (!allowed) {
    return (
      <>
        <PageHead title="Import assets" sub="Bulk-register assets from a CSV file." />
        <section className="panel">
          <div className="empty">
            <div className="empty-title">Import is not available</div>
            <p>Asset import is handled by the platform provider. Your role does not include asset master data management.</p>
          </div>
        </section>
      </>
    );
  }

  const chooseFile = (f) => {
    setFile(f || null);
    setFileName(f?.name || "");
    setError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setResult(null);
    if (!file) {
      setError("Choose a CSV file to import.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("The file is larger than 5 MB. Split it into smaller files.");
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("skip_invalid", skipInvalid ? "true" : "false");
    try {
      const r = await api("/import", { method: "POST", formData: fd });
      setResult(r || {});
      toast("Import finished");
      setFile(null);
      setFileName("");
      setSkipInvalid(true);
      if (inputRef.current) inputRef.current.value = "";
    } catch (err) {
      if (err?.status === 401) return;
      setError(err?.message || "The file could not be imported.");
      toast(err?.message || "Import failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setFile(null);
    setFileName("");
    setSkipInvalid(true);
    setError("");
    setResult(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const downloadTemplate = async () => {
    setExporting(true);
    try {
      await downloadWithToast("/import/template", "asset-import-template.csv", toast);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHead
        title="Import assets"
        sub="Bulk-register assets from a CSV file. Invalid rows can be skipped so valid rows still import; every skipped row is listed with its reason."
      >
        <button type="button" className="btn subtle" onClick={downloadTemplate} disabled={exporting}>
          <Icon name="download" size={15} /> Download CSV template
        </button>
      </PageHead>

      <div className="grid-2 import-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Upload CSV</h3>
              <p>One asset per row · maximum file size 5 MB</p>
            </div>
            <span className="panel-icon">
              <Icon name="import" size={18} />
            </span>
          </div>
          <form className="form-stack" onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="importFile">
                CSV file <span className="req">*</span>
              </label>
              <label
                className={`file-drop ${dragging ? "dragging" : ""}`}
                htmlFor="importFile"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer?.files?.[0];
                  if (f) {
                    try {
                      const dt = new DataTransfer();
                      dt.items.add(f);
                      if (inputRef.current) inputRef.current.files = dt.files;
                    } catch {
                      /* input keeps only the state file */
                    }
                    chooseFile(f);
                  }
                }}
              >
                <span className="file-drop-icon">
                  <Icon name="import" size={22} />
                </span>
                <span className="file-drop-text">
                  <b>{fileName || "Choose a CSV file"}</b>
                  <small className="muted">or drop it here — first row must contain column headers</small>
                </span>
                <input
                  ref={inputRef}
                  id="importFile"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => chooseFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} />
              <span>
                <b>Skip invalid rows</b>
                <small className="muted">Valid rows still import; invalid rows are reported with the reason.</small>
              </span>
            </label>
            <Notice tone="info" title="Before you import">
              Create any missing categories, locations and departments first. Asset tags are optional; blank tags are generated from the company tag template, and generated numbers are never reused.
            </Notice>
            <div className="error-text" role="alert">
              {error}
            </div>
            <div className="form-actions">
              <button type="submit" className="btn primary" disabled={busy}>
                <Icon name="import" size={15} /> {busy ? "Importing…" : "Start import"}
              </button>
              <button type="button" className="btn ghost" onClick={reset} disabled={busy}>
                Clear
              </button>
            </div>
          </form>
          <ImportResult result={result} />
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Expected columns</h3>
              <p>Header names are case-insensitive</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Meaning</th>
                  <th>Rules</th>
                </tr>
              </thead>
              <tbody>
                {COLUMNS.map(([key, label, rule]) => (
                  <tr key={key}>
                    <td className="mono">
                      <b>{key}</b>
                    </td>
                    <td>{label}</td>
                    <td className="muted">{rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
