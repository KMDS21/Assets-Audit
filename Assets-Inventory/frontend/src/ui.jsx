import { useEffect, useRef, useState as useStateSafe } from "react";

/* ---------------- formatting ---------------- */

export function fmtDate(s) {
  if (!s) return "—";
  const d = new Date(String(s).length <= 10 ? s + "T00:00:00" : s);
  if (isNaN(d)) return String(s);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtDateTime(s) {
  if (!s) return "—";
  const raw = String(s);
  const normalized = raw.includes("T") || raw.includes(" ") ? raw.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? "" : "Z") : raw;
  const d = new Date(normalized);
  if (isNaN(d)) return raw;
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const todayISO = () => new Date().toISOString().slice(0, 10);

export const initials = (s) =>
  (s || "AF")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join("")
    .toUpperCase();

export const humanize = (s) =>
  String(s ?? "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

/* ---------------- warranty & statuses (D64) ---------------- */

export function warrantyInfo(dateStr, windowDays = 90, hasWarranty) {
  const has = hasWarranty === undefined || hasWarranty === null ? undefined : Boolean(Number(hasWarranty) || hasWarranty === true);
  if (has === false) return { state: "none", label: "No warranty", days: null };
  if (!dateStr) {
    return has === true ? { state: "unknown", label: "Warranty · no expiry", days: null } : { state: "none", label: "No warranty date", days: null };
  }
  const exp = new Date(String(dateStr).slice(0, 10) + "T00:00:00Z");
  if (isNaN(exp)) return has === true ? { state: "unknown", label: "Warranty · no expiry", days: null } : { state: "none", label: "No warranty date", days: null };
  const now = new Date(todayISO() + "T00:00:00Z");
  const days = Math.round((exp - now) / 86400000);
  if (days < 0) return { state: "expired", label: `Expired ${Math.abs(days)}d ago`, days };
  if (days <= windowDays) return { state: "expiring", label: days === 0 ? "Expires today" : `Expires in ${days}d`, days };
  return { state: "active", label: `In warranty · ${days}d left`, days };
}

export const WARRANTY_CLASS = { none: "gray", unknown: "sky", expired: "red", expiring: "amber", active: "green" };
export const WARRANTY_TEXT = { none: "No warranty", unknown: "Unknown", expired: "Expired", expiring: "Expiring", active: "Active" };

export function warrantyOf(a, windowDays = 90) {
  if (a?.warranty_state) return a.warranty_state;
  return warrantyInfo(a?.warranty_expiry, windowDays, a?.has_warranty).state;
}

/* ---------------- movement labels ---------------- */

export const MOVEMENT_LABELS = {
  PENDING_APPROVAL: "Pending approval",
  CHANGES_REQUESTED: "Changes requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  ISSUED: "Issued",
  PARTIALLY_ISSUED: "Partially issued",
  OUTSIDE: "Outside premises",
  AWAITING_RECEIPT: "Awaiting receipt",
  PARTIAL_RETURN: "Partial return",
  RECEIVED_PENDING_CLOSE: "Received · pending close",
  CLOSED: "Closed",
};

export const ITEM_LABELS = {
  REQUESTED: "Requested",
  ISSUED: "Issued",
  OUTSIDE: "Outside",
  ENTERED: "Entered · gate",
  RECEIVED: "Received",
  DISCREPANCY_OPEN: "Discrepancy open",
  RESOLVED: "Resolved",
  RELEASED: "Released",
};

const PILL_CLASS = {
  APPROVED: "green", ISSUED: "green", CLOSED: "green", RECEIVED_PENDING_CLOSE: "green", RECEIVED: "green", RESOLVED: "green",
  ACTIVE: "green", PASS: "green", "In Use": "green", AVAILABLE: "green", OK: "green",
  PENDING_APPROVAL: "amber", AWAITING_RECEIPT: "amber", PARTIAL_RETURN: "amber", PASSED: "amber", "In Store": "amber", PENDING: "amber", SUSPENDED: "amber", ENTERED: "amber",
  REJECTED: "red", DISCREPANCY_OPEN: "red", BLOCKED: "red", FAIL: "red", OPEN: "red", QUARANTINE: "red", Lost: "red", Disposed: "red", ARCHIVED: "gray",
  OUTSIDE: "blue", PARTIALLY_ISSUED: "blue", ALLOCATED: "blue", ISSUED_ITEM: "blue",
  CHANGES_REQUESTED: "sky", CANCELLED: "gray", RELEASED: "gray",
};

export function pillTone(status) {
  return PILL_CLASS[status] || "gray";
}

/* ---------------- icons ---------------- */

const ICONS = {
  overview: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  movements: <><path d="M4 7h13" /><path d="M14 4l3 3-3 3" /><path d="M20 17H7" /><path d="M10 14l-3 3 3 3" /></>,
  assets: <><path d="M3 7.5 12 3l9 4.5-9 4.5-9-4.5Z" /><path d="M3 7.5v9L12 21l9-4.5v-9" /><path d="M12 12v9" /></>,
  gate: <><path d="M12 3 4.5 6v5.5c0 4.4 3 8.2 7.5 9.5 4.5-1.3 7.5-5.1 7.5-9.5V6L12 3Z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  cases: <><path d="M5 21V4" /><path d="M5 4h11l-2.5 4L16 12H5" /></>,
  audit: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.2 2" /></>,
  reports: <><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></>,
  import: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M4 20h16" /></>,
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 5.2a3 3 0 0 1 0 5.6" /><path d="M18 14.7c1.9.8 3 2.4 3 5.3" /></>,
  roles: <><path d="M12 3 4 6v6c0 4.5 3.3 7.7 8 9 4.7-1.3 8-4.5 8-9V6l-8-3Z" /><path d="M9 12.5 11 14.5 15 10" /></>,
  setup: <><path d="M4 7h10" /><path d="M18 7h2" /><circle cx="16" cy="7" r="2" /><path d="M4 17h2" /><path d="M10 17h10" /><circle cx="8" cy="17" r="2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1Z" /></>,
  platform: <><path d="M3 21h18" /><path d="M5 21V8l7-5 7 5v13" /><path d="M9 21v-6h6v6" /><path d="M9 10h.01M15 10h.01" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  download: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M4 20h16" /></>,
  print: <><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M6 17h12v4H6z" /></>,
  edit: <><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" /><path d="m13.5 6.5 3 3" /></>,
  trash: <><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></>,
  close: <><path d="M6 6l12 12" /><path d="M18 6 6 18" /></>,
  chevron: <path d="m9 6 6 6-6 6" />,
  logout: <><path d="M10 4H5v16h5" /><path d="m14 8 4 4-4 4" /><path d="M18 12H9" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />,
  refresh: <><path d="M20 11A8 8 0 0 0 5.6 6.5L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.4 4.5L20 16" /><path d="M20 20v-4h-4" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  warning: <><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 9v5" /><path d="M12 17h.01" /></>,
  tag: <><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" /><circle cx="7.5" cy="7.5" r="1.3" /></>,
  assign: <><path d="M4 7h11" /><path d="m12 4 3 3-3 3" /><circle cx="18" cy="17" r="3" /><path d="M18 15.5V17l1 1" /></>,
  unassign: <><path d="M20 17H9" /><path d="m12 14-3 3 3 3" /><circle cx="6" cy="7" r="3" /><path d="M6 5.5V7l1 1" /></>,
  template: <><path d="M4 5h16" /><path d="M4 12h10" /><path d="M4 19h7" /><path d="M17 14v6" /><path d="M14 17h6" /></>,
  building: <><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" /><path d="M15 9h3a2 2 0 0 1 2 2v10" /><path d="M2 21h20" /><path d="M8 7h3M8 11h3M8 15h3" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>,
  menu: <><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></>,
  swap: <><path d="m7 4 0 14" /><path d="m3 14 4 4 4-4" /><path d="M17 20V6" /><path d="m13 10 4-4 4 4" /></>,
  location: <><path d="M12 21s7-5.7 7-11a7 7 0 1 0-14 0c0 5.3 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" /></>,
};

export function Icon({ name, size = 18 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name] || ICONS.overview}
    </svg>
  );
}

/* ---------------- pills ---------------- */

export function Pill({ tone = "gray", children }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function StatusPill({ status, label }) {
  return <Pill tone={pillTone(status)}>{label || MOVEMENT_LABELS[status] || humanize(status || "—")}</Pill>;
}

export function LifecyclePill({ value }) {
  const v = value || "In Store";
  return <Pill tone={pillTone(v)}>{v}</Pill>;
}

export function AssetStatusPill({ value }) {
  const labels = { AVAILABLE: "Available", ALLOCATED: "Allocated", OUTSIDE: "Outside", QUARANTINE: "Quarantine" };
  return <Pill tone={pillTone(value)}>{labels[value] || humanize(value)}</Pill>;
}

export function WarrantyPill({ asset, windowDays = 90, detail = false }) {
  if (!asset) return null;
  const hasKnown = asset.has_warranty !== undefined && asset.has_warranty !== null;
  const w = hasKnown ? warrantyInfo(asset.warranty_expiry, windowDays, asset.has_warranty) : { state: "unknown", label: "Unknown" };
  const state = hasKnown ? w.state : "unknown";
  return <Pill tone={WARRANTY_CLASS[state] || "gray"}>{detail ? w.label : WARRANTY_TEXT[state] || w.label}</Pill>;
}

export function ConditionPill({ value }) {
  const v = value || "Good";
  const tone = v === "New" || v === "Good" ? "green" : v === "Damaged" || v === "Poor" ? "red" : "amber";
  return <Pill tone={tone}>{v}</Pill>;
}

/* ---------------- modal ---------------- */

export function Modal({ open, onClose, title, sub, wide, narrow, foot, children, labelledBy }) {
  const ref = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    document.body.classList.add("modal-open");
    const onKey = (e) => {
      if (e.key === "Escape") onCloseRef.current?.();
    };
    document.addEventListener("keydown", onKey);
    const t = setTimeout(() => {
      const el = ref.current?.querySelector(
        ".modal-body input:not([type=hidden]):not([readonly]), .modal-body select, .modal-body textarea, .modal-body button",
      );
      if (el) el.focus();
    }, 30);
    return () => {
      document.body.classList.remove("modal-open");
      document.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} className={`modal ${wide ? "wide" : ""} ${narrow ? "narrow" : ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : labelledBy || "Dialog"}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {sub ? <p>{sub}</p> : null}
          </div>
          <button type="button" className="btn icon ghost" onClick={onClose} aria-label="Close dialog">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {foot ? <div className="modal-foot">{foot}</div> : null}
      </div>
    </div>
  );
}

/* ---------------- shared presentational components ---------------- */

function barWidth(ratio) {
  return Math.max(4, Math.min(100, ratio * 100)).toFixed(1) + "%";
}

function BarRow({ label, count, max }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.style.width = barWidth(max > 0 ? count / max : 0);
  }, [count, max]);
  return (
    <div className="bar-row">
      <span className="bar-label" title={label}>{label}</span>
      <div className="bar-track">
        <div className="bar-fill" ref={ref} />
      </div>
      <strong className="bar-value">{count}</strong>
    </div>
  );
}

export function Bars({ title, sub, rows, iconName = "reports" }) {
  const data = Array.isArray(rows)
    ? rows.map((r) => (typeof r === "number" ? { label: "—", count: r } : { label: r.label ?? r.name ?? r.status ?? r.category ?? r.site ?? "—", count: Number(r.count ?? r.n ?? r.total ?? 0) }))
    : [];
  const max = Math.max(...data.map((d) => d.count), 1);
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>{title}</h3>
          <p>{sub}</p>
        </div>
        <span className="panel-icon"><Icon name={iconName} /></span>
      </div>
      <div className="bars">
        {data.length ? data.map((d, i) => <BarRow key={i} label={String(d.label)} count={d.count} max={max} />) : <div className="empty small">No data recorded yet.</div>}
      </div>
    </section>
  );
}

export function Kpi({ label, value, foot, iconName = "assets", tone = "" }) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        <span className="kpi-icon"><Icon name={iconName} /></span>
      </div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-foot">{foot}</div>
    </div>
  );
}

export function Timeline({ items, renderTitle, renderSub, limit = 8 }) {
  const rows = (items || []).slice(0, limit);
  if (!rows.length) return <div className="empty small">No activity recorded yet.</div>;
  return (
    <div className="timeline">
      {rows.map((a, i) => (
        <div className="timeline-item" key={a.id || i}>
          <span className={`timeline-dot ${a.result === "BLOCKED" ? "red" : ""}`} />
          <div>
            <b>{renderTitle ? renderTitle(a) : humanize(a.action || "")}</b>
            <p>{renderSub ? renderSub(a) : `${a.user_name || a.operator_name || "System"}${a.reference ? " · " + a.reference : ""}${a.asset_tag ? " · " + a.asset_tag : ""}`}</p>
          </div>
          <time>{fmtDateTime(a.created_at)}</time>
        </div>
      ))}
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tab-bar" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={active === t.key} className={`tab-btn ${active === t.key ? "active" : ""}`} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count !== undefined ? <span className="muted small"> · {t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Notice({ tone = "info", children, title }) {
  return (
    <div className={`notice ${tone}`}>
      {title ? <b>{title}</b> : null}
      {children}
    </div>
  );
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {children ? <div className="page-actions">{children}</div> : null}
    </div>
  );
}

export function SecretBox({ title, username, password, sub }) {
  const [copied, setCopied] = useStateSafe(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <div className="secret-box stack">
      <div className="notice warn">
        <b>{title || "One-time credentials"}</b>
        {sub ? <p>{sub}</p> : null}
      </div>
      <div className="detail-grid two">
        <div className="detail-item"><small>Username</small><b className="mono">{username || "—"}</b></div>
        <div className="detail-item"><small>Temporary password</small><b className="mono mono-strong">{password || "—"}</b></div>
      </div>
      <button type="button" className="btn subtle spaced-top" onClick={copy}>
        <Icon name={copied ? "check" : "copy"} size={15} /> {copied ? "Copied" : "Copy password"}
      </button>
    </div>
  );
}
