/* Shared small components used across pages. */
import { useEffect, useState } from "react";
import { blobUrl, download } from "./api.js";
import { Icon, Modal, Pill, SecretBox, fmtDate, warrantyInfo, WARRANTY_CLASS, WARRANTY_TEXT } from "./ui.jsx";

export function Loading({ label = "Loading…" }) {
  return (
    <section className="panel">
      <div className="empty">
        <div className="empty-title">{label}</div>
        <p>Fetching the latest data from the server.</p>
      </div>
    </section>
  );
}

export function Empty({ title, text, small = false }) {
  if (small) return <div className="empty small">{text || title}</div>;
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {text ? <p>{text}</p> : null}
    </div>
  );
}

/* Shown to company-scoped auditors: every list they open is limited to their
   own company, and the server rejects any cross-company filter. */
export function OwnCompanyNotice({ company }) {
  const name = company?.name || "your company";
  return (
    <div className="notice info own-company-scope" data-scope="own-company">
      <b>Own company only — {name}</b>
      <p>
        Showing {name} only. You have read-only access to this company&apos;s assets, movements, reports and activity; no other company is
        visible or accessible from this account.
      </p>
    </div>
  );
}

export function Pager({ page, pages, total, noun = "record", onPage }) {
  const safePages = Math.max(1, pages || 1);
  return (
    <div className="pager">
      <span className="muted small">
        {total} {noun}
        {total === 1 ? "" : "s"}
      </span>
      <div className="pager-btns">
        <button type="button" className="btn sm subtle" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <span className="pager-pos">
          Page {page} of {safePages}
        </span>
        <button type="button" className="btn sm subtle" disabled={page >= safePages} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}

export function WarrantyCell({ asset, windowDays = 90 }) {
  if (!asset) return <span className="muted">—</span>;
  const hasKnown = asset.has_warranty !== undefined && asset.has_warranty !== null;
  const state = asset.warranty_state || (hasKnown ? warrantyInfo(asset.warranty_expiry, windowDays, asset.has_warranty).state : asset.warranty_expiry ? warrantyInfo(asset.warranty_expiry, windowDays).state : "unknown");
  if (state === "none") return <span className="muted">—</span>;
  return (
    <>
      <Pill tone={WARRANTY_CLASS[state] || "gray"}>{WARRANTY_TEXT[state] || state}</Pill>
      {asset.warranty_expiry ? <div className="tiny muted">{fmtDate(asset.warranty_expiry)}</div> : null}
    </>
  );
}

export function CredentialsModal({ open, title, username, password, sub, companyCode, onClose }) {
  if (!open) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || "One-time credentials"}
      sub={sub || "Share this one-time password securely. It will not be shown again."}
      narrow
      foot={
        <button type="button" className="btn primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="notice info">
        <b>One-time password</b>
        <p>The account holder must change this password at first sign-in.</p>
      </div>
      <SecretBox title="Sign-in details" username={username} password={password || "—"} />
      {companyCode ? (
        <p className="muted small">
          Company code: <b className="mono">{companyCode}</b> · Username: <b className="mono">{username || "—"}</b>
        </p>
      ) : null}
    </Modal>
  );
}

export function QrModal({ open, title, sub, assetId, qrUrl, onClose }) {
  const [src, setSrc] = useState(qrUrl || "");
  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    if (!open) return undefined;
    if (qrUrl) {
      setSrc(qrUrl);
      return undefined;
    }
    setSrc("");
    (async () => {
      const url = assetId ? await blobUrl(`/assets/${assetId}/qr`) : "";
      if (cancelled) {
        if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
        return;
      }
      objectUrl = url && url.startsWith("blob:") ? url : "";
      setSrc(url || "");
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, assetId, qrUrl]);
  if (!open) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || "Asset QR code"}
      sub={sub}
      narrow
      foot={
        <button type="button" className="btn subtle" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="qr-box">
        {src ? <img className="qr-img" src={src} alt={`QR code for ${title || "asset"}`} width="200" height="200" /> : <span className="muted small">QR code is not available for this asset.</span>}
        <small>Scan to look up this asset record</small>
      </div>
    </Modal>
  );
}

export function AssignedInfo(a) {
  const active = a?.assignment || a?.active_assignment || null;
  const userId = a?.assigned_user_id ?? a?.custodian_user_id ?? a?.assignment_user_id ?? active?.user_id ?? active?.assigned_to_id ?? null;
  const name =
    a?.assigned_to_name ||
    a?.custodian_name ||
    a?.custodian_user_name ||
    a?.assigned_user_name ||
    active?.user_name ||
    active?.name ||
    (userId ? `User #${userId}` : "");
  const assigned = Boolean(userId || a?.assignment_id || a?.active_assignment_id || a?.assigned_to || active);
  const fallbackName = name || (assigned ? "" : a?.custodian || "");
  return { assigned, userId, name: fallbackName || "—" };
}

export function Qty({ value, max }) {
  const n = value === undefined || value === null || value === "" ? 0 : Number(value);
  const m = max === undefined || max === null || max === "" ? null : Number(max);
  if (m === null) {
    return (
      <span>
        {isNaN(n) ? 0 : n} <span className="muted">/ ∞</span>
      </span>
    );
  }
  const pct = m > 0 ? n / m : 0;
  return (
    <span>
      <span className={pct >= 0.9 ? "text-red" : ""}>{isNaN(n) ? 0 : n}</span> <span className="muted">/ {m}</span>
    </span>
  );
}

export async function downloadWithToast(path, fallback, toast) {
  try {
    const name = await download(path, fallback);
    toast("Downloaded " + name);
    return name;
  } catch (e) {
    toast(e.message || "Download failed", "error");
    return null;
  }
}

export function StatusPill({ value }) {
  const v = String(value || "active").toLowerCase();
  const tone = v === "active" ? "green" : v === "suspended" ? "amber" : "gray";
  return <Pill tone={tone}>{v.replace(/^./, (c) => c.toUpperCase())}</Pill>;
}

export function ParamSelect({ label, value, onChange, options, allLabel, ariaLabel }) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel || label || allLabel}>
      <option value="">{allLabel || `All ${String(label || "").toLowerCase()}`}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function RefreshButton({ onClick }) {
  return (
    <button type="button" className="btn subtle" onClick={onClick}>
      <Icon name="refresh" size={15} /> Refresh
    </button>
  );
}
