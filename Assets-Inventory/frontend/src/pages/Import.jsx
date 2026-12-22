import { useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Notice, PageHead } from "../ui.jsx";
import { DownloadButton, EmptyPanel, Pager } from "../backend-ui.jsx";

export default function ImportPage() {
  const { activeCompany, can, toast, navigate } = useApp();
  const [file, setFile] = useState(null);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [page, setPage] = useState(1);

  if (!activeCompany) return (<><PageHead title="Import assets" /><div className="panel"><EmptyPanel title="No company selected" /></div></>);
  if (!can("import")) return (<><PageHead title="Import assets" /><div className="panel"><EmptyPanel title="Not available" text="Import is restricted to the provider team." /></div></>);

  const upload = (mode) => async (e) => {
    e.preventDefault();
    if (!file) return setError("Choose a CSV file first.");
    setBusy(mode);
    setError("");
    try {
      const fd = new FormData();
      fd.append("companyId", activeCompany.id);
      fd.append("file", file);
      if (skipInvalid) fd.append("skipInvalid", "true");
      const endpoint = mode === "preview" ? "/assets/import/preview" : "/assets/import";
      const r = await api(endpoint, { method: "POST", formData: fd });
      if (mode === "preview") {
        setPreview(r);
        setResult(null);
        setPage(1);
      } else {
        setResult(r);
        setPreview(null);
        toast(`Imported ${r.imported} asset${r.imported === 1 ? "" : "s"}`);
      }
    } catch (err) {
      setError(err?.message || "The import failed.");
    } finally {
      setBusy("");
    }
  };

  const rows = preview?.rows || [];
  const pageSize = 25;
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);

  return (
    <>
      <PageHead title="Import assets" sub={`CSV import into ${activeCompany.name}`} />

      <section className="panel">
        <div className="panel-head"><div><h3>Upload CSV</h3><p>Preview first. Nothing is written until you commit.</p></div></div>
        <div className="import-template-bar">
          <div>
            <b>Import template</b>
            <p>Download the CSV template with every supported column and this company&apos;s custom fields.</p>
          </div>
          <DownloadButton
            path={`/assets/import/template.csv${qs({ companyId: activeCompany.id })}`}
            filename="asset-import-template.csv"
            label="Download template file"
            className="btn subtle"
            icon="template"
          />
        </div>
        <form className="form-stack" onSubmit={upload("preview")}>
          <div className="form-grid two">
            <div className="field full">
              <label htmlFor="importFile">CSV file</label>
              <input id="importFile" type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); setResult(null); }} />
              <small>Use the template file above so column names match. Extra fields defined for asset types are included automatically.</small>
            </div>
            <label className="check-line">
              <input type="checkbox" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} />
              <span>Skip invalid rows on commit</span>
            </label>
          </div>
          <div className="error-text" role="alert">{error}</div>
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={!file || busy !== ""}>{busy === "preview" ? "Checking…" : "Preview import"}</button>
            <button type="button" className="btn subtle" disabled={!file || busy !== ""} onClick={upload("commit")}>{busy === "commit" ? "Importing…" : "Commit import"}</button>
          </div>
        </form>
      </section>

      {result ? (
        <Notice tone="success" title="Import complete">
          <p>{result.imported} asset{result.imported === 1 ? "" : "s"} imported{result.skipped ? ` · ${result.skipped} row${result.skipped === 1 ? "" : "s"} skipped` : ""}.</p>
          <button type="button" className="btn subtle sm" onClick={() => navigate("assets")}>Open asset register</button>
        </Notice>
      ) : null}

      {preview ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Preview</h3>
              <p>{preview.summary.total} rows · {preview.summary.valid} valid · {preview.summary.invalid} invalid</p>
            </div>
            <span className={`pill ${preview.summary.canImport ? "green" : "amber"}`}>{preview.summary.canImport ? "Ready to import" : "Needs attention"}</span>
          </div>
          {preview.globalErrors?.length ? <Notice tone="danger" title="Company limit">{preview.globalErrors.map((e, i) => <p key={i}>{e.message}</p>)}</Notice> : null}
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Row</th><th>Asset</th><th>Type / location</th><th>Holder</th><th>Status</th><th>Problems</th></tr></thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td><b>{r.normalized?.name || "—"}</b><div className="muted tiny mono">{r.normalized?.assetNumber || "(generated)"}</div></td>
                    <td>{r.normalized?.categoryCode || "—"} / {r.normalized?.typeCode || "—"}<div className="muted tiny">{r.normalized?.locationCode || "—"}</div></td>
                    <td>{r.normalized?.holderName || "—"}</td>
                    <td><span className={`pill ${r.valid ? "green" : "red"}`}>{r.valid ? "Valid" : "Invalid"}</span></td>
                    <td>
                      {r.errors?.length ? <ul className="error-list">{r.errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul> : null}
                      {r.warnings?.length ? <ul className="warn-list">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> : null}
                      {!r.errors?.length && !r.warnings?.length ? <span className="muted">—</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > pageSize ? <Pager page={page} pages={Math.ceil(rows.length / pageSize)} total={rows.length} noun="row" onPage={setPage} /> : null}
          <div className="form-actions">
            <button type="button" className="btn primary" disabled={busy !== "" || !preview.summary.valid} onClick={upload("commit")}>
              <Icon name="import" size={15} /> {busy === "commit" ? "Importing…" : skipInvalid ? "Import valid rows" : "Commit import"}
            </button>
          </div>
        </section>
      ) : null}
    </>
  );
}