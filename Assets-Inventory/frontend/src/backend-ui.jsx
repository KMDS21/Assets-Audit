/* Shared UI helpers for the Blueprint v3 backend shapes. */
import { useEffect, useState } from "react";
import { blobUrl, download, isAbortError } from "./api.js";
import { useApp } from "./context.jsx";
import { Icon, Modal, Pill, SecretBox, fmtDate, fmtDateTime, humanize } from "./ui.jsx";

export { fmtDate, fmtDateTime, humanize };

/** Debounce a fast-changing value (typically a search box) by `delay` ms. */
export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function useApi(loader, deps = []) {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    // Keep the previous data visible while a refresh runs.
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve()
      .then(() => loader(controller.signal))
      .then((data) => {
        if (alive && !controller.signal.aborted) setState({ loading: false, data, error: null });
      })
      .catch((error) => {
        if (!alive || controller.signal.aborted || isAbortError(error)) return;
        // Preserve stale data so a failed background refresh does not blank the view.
        setState((s) => ({ loading: false, data: s.data, error }));
      });
    return () => {
      alive = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { ...state, reload: () => setNonce((n) => n + 1) };
}

/** Inline status for background refreshes and stale-data errors. */
export function RefreshIndicator({ loading, error, onRetry }) {
  if (!loading && !error) return null;
  return (
    <div className={`refresh-indicator ${error ? "is-error" : ""}`} role="status">
      {loading ? (
        <span>Refreshing...</span>
      ) : (
        <>
          <span>{error?.message || "Could not refresh this view."}</span>
          {onRetry ? (
            <button type="button" className="btn sm subtle" onClick={onRetry}>
              Retry
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

export function SearchClear({ value, onClear }) {
  if (!value) return null;
  return (
    <button
      type="button"
      className="search-clear"
      aria-label="Clear search"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClear();
      }}
    >
      <Icon name="close" size={13} />
    </button>
  );
}

export function LoadingPanel({ label = "Loading…" }) {
  return (
    <section className="panel">
      <div className="empty">
        <div className="empty-title">{label}</div>
        <p>Fetching the latest data from the server.</p>
      </div>
    </section>
  );
}

export function EmptyPanel({ title, text }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {text ? <p>{text}</p> : null}
    </div>
  );
}

export function ErrorPanel({ error, onRetry }) {
  return (
    <div className="notice danger">
      <b>Could not load this view</b>
      <p>{error?.message || "The server rejected the request."}</p>
      {onRetry ? (
        <button type="button" className="btn subtle sm" onClick={onRetry}>
          Try again
        </button>
      ) : null}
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

const ASSET_TONES = { IN_USE: "green", IN_STORE: "amber", DISPOSED: "gray", LOST: "red" };
const CONDITION_TONES = { NEW: "green", GOOD: "green", FAIR: "amber", POOR: "red", DAMAGED: "red" };
const WARRANTY_TONES = { none: "gray", unknown: "sky", active: "green", expiring_soon: "amber", expired: "red" };
const WARRANTY_LABELS = { none: "No warranty", unknown: "Unknown", active: "Active", expiring_soon: "Expiring soon", expired: "Expired" };
const MOVEMENT_TONES = { REGISTERED: "blue", LOCATION_TRANSFER: "sky", ASSIGNED: "green", UNASSIGNED: "amber" };
const COMPANY_TONES = { ACTIVE: "green", SUSPENDED: "amber", ARCHIVED: "gray" };
const ROLE_TONES = { SUPER_ADMIN: "blue", PROVIDER_MANAGER: "sky", COMPANY_MANAGER: "green", COMPANY_AUDITOR: "amber" };

export function AssetStatusPill({ value, label }) {
  return <Pill tone={ASSET_TONES[value] || "gray"}>{label || humanize(value)}</Pill>;
}

export function ConditionPill({ value, label }) {
  return <Pill tone={CONDITION_TONES[value] || "gray"}>{label || humanize(value)}</Pill>;
}

export function WarrantyPill({ state, label, days }) {
  const text = label || WARRANTY_LABELS[state] || humanize(state || "unknown");
  return (
    <span className="inline-pill">
      <Pill tone={WARRANTY_TONES[state] || "gray"}>{text}</Pill>
      {state === "active" && days !== null && days !== undefined ? <small className="muted tiny">{days}d left</small> : null}
    </span>
  );
}

export function MovementPill({ value, label }) {
  return <Pill tone={MOVEMENT_TONES[value] || "gray"}>{label || humanize(value)}</Pill>;
}

export function CompanyStatusPill({ value }) {
  return <Pill tone={COMPANY_TONES[value] || "gray"}>{humanize(value)}</Pill>;
}

export function RolePill({ value, label }) {
  return <Pill tone={ROLE_TONES[value] || "gray"}>{label || humanize(value)}</Pill>;
}

export function UserStatusPill({ active }) {
  return <Pill tone={active ? "green" : "red"}>{active ? "Active" : "Inactive"}</Pill>;
}

export function CredentialsModal({ open, title, username, password, companyCode, onClose }) {
  if (!open) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={title || "One-time credentials"}
      sub="Share this password securely. It is shown only once."
      narrow
      foot={
        <button type="button" className="btn primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <SecretBox title="Sign-in details" username={username} password={password || "—"} sub={companyCode ? `Company code: ${companyCode}` : undefined} />
    </Modal>
  );
}

export function QrModal({ open, asset, onClose }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    if (!open || !asset?.id) return undefined;
    setSrc("");
    setError("");
    blobUrl(`/assets/${asset.id}/qr.png?size=480`).then((url) => {
      if (cancelled) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      objectUrl = url;
      if (url) setSrc(url);
      else setError("The QR image could not be loaded.");
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, asset?.id]);
  if (!open) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={asset?.assetNumber || "Asset QR code"}
      sub={asset?.name}
      narrow
      foot={
        <button type="button" className="btn subtle" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="qr-box">
        {src ? <img className="qr-img" src={src} alt={`QR code for ${asset?.assetNumber || "asset"}`} width="220" height="220" /> : <span className="muted small">{error || "Loading QR image…"}</span>}
        {asset ? (
          <>
            <b className="mono">{asset.assetNumber}</b>
          </>
        ) : null}
        <small>Scan to open this asset record</small>
      </div>
    </Modal>
  );
}

export function DownloadButton({ path, filename, label, className = "btn subtle", icon = "download", disabled }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const name = await download(path, filename);
      toast(`Downloaded ${name}`);
    } catch (err) {
      toast(err?.message || "Download failed", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={className} onClick={run} disabled={busy || disabled}>
      {icon ? <Icon name={icon} size={15} /> : null} {busy ? "Preparing…" : label}
    </button>
  );
}

export function Th({ children, style }) {
  return <th style={style}>{children}</th>;
}