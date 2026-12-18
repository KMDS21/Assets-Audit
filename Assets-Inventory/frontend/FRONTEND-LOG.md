# Frontend Build Log — AssetFlow

Branch: `frontend` · Stack: vanilla ES-module SPA (CSP-safe, no inline scripts/handlers/styles) · Theme: eye-catching blue, light + dark mode · Fonts: self-hosted DM Sans + Manrope · Design skills: `design-taste-frontend`, `shadcn` (design tokens/patterns only; no React runtime added).

> Working rule: every step below is completed, syntax-checked and ticked before moving on.

---

## Step 0 — Setup (done)

- [x] Folder skeleton `Assets-Inventory/frontend/` (`index.html`, `theme.js`, `app.js`, `styles.css`, `fonts/`).
- [x] Self-hosted fonts downloaded to `frontend/fonts/`: `DMSans-latin.woff2`, `DMSans-latin-ext.woff2`, `Manrope-latin.woff2`, `Manrope-latin-ext.woff2`.
- [x] Brand logo placed at `frontend/Logo.png` (referenced by `index.html`, login art and sidebar brand).
- [x] `.agents/skills` installed: `design-taste-frontend` (taste-skill 2.5.1), `shadcn`.

## Step 1 — Core frontend foundation (done)

| File | Purpose |
|---|---|
| `index.html` | Shell only (`#root`, `#modalRoot`, `#toastRoot`), loads `/theme.js` before paint and `/app.js` as module. CSP-safe: no inline script, no inline style, no inline handlers. |
| `theme.js` | Pre-paint light/dark theme switch from `localStorage.af_theme`, updates `theme-color` meta. |
| `js/api.js` | `api()` JSON client with Bearer token, `ApiError`, 401 handler, `download()` fetch→blob helper, `blobUrl()` for protected images (QR). |
| `js/store.js` | Client session state (`me`, `company`, `permissions`, `features`, `platform`, `mustChangePassword`) + `can()`, `hasFeature()`, `setSession()`. |
| `js/ui.js` | `esc`, date formatting, warranty countdown, inline SVG icon set, status pills, toast, delegated event system (`data-action`, `data-form`, `data-change`, `data-input`), modal (`openModal`, `confirmDialog`, `promptDialog`), `busy()`, `navigate()`, `refresh()`. |
| `app.js` | Boot: load `/api/me` → session; login view with **Company code + username + password**; forced password-change screen; 3-tier shell (sidebar nav built from permissions/features, topbar with company chip, global lookup box, theme toggle, profile); hash routing; platform console navigation for `super_admin`; handles `app:navigate` / `app:refresh` events. |

## Step 2 — Views (done)

| View | File | Status | Notes |
|---|---|---|---|
| Overview dashboard | `js/views/overview.js` | ✅ Done | 8 KPI cards (registered, available, outside, pending, warranty expiring/expired, under repair, unassigned), 3 breakdown bar panels (location, category, lifecycle), wide recent-movements table (`overview-bottom` 1.45fr/0.85fr), activity timeline. Bar widths applied in `after()` via `data-width`. |
| Asset movements | `js/views/movements.js` | ✅ Done | List with search/status filter; new request modal (picks available assets); edit request modal (`PATCH`); detail modal with full workflow actions — approve / reject / request changes (mandatory note), edit items, resubmit, cancel, release item, issue (collection), receive & inspect, close; pass QR; scan history. |
| Asset register | `js/views/assets.js` | ✅ Done | Filter bar (search, location, category, lifecycle, warranty, sort + direction), pager, row selection (persists across pages via `Set`), print selected / filtered labels, exports (Excel/CSV/PDF with current filter query via `filterQuery()`), asset detail modal (QR via `blobUrl`, transfers, movements, activity), register/edit with live tag preview, safe delete (type tag to confirm). |
| Security gate | `js/views/gate.js` | ✅ Done | Gate scan console (pending exit passes / outside assets / exit / return entry) driven by `gate_scan` permission and `gate` module; pass/tag lookup with scan result panel. |
| Discrepancies | `js/views/cases.js` | ✅ Done | Open/closed case cards, resolve modal with outcome dropdown (In Store, Under Repair, Lost, Disposed) + note, audit timeline. |
| Activity log | `js/views/audit.js` | ✅ Done | Server-side search (debounced), action filter, pagination, tone-coded action pills. |
| Reports | `js/views/reports.js` | ✅ Done | Company report KPIs, breakdown bars, warranty watchlist, overdue returns, Excel download. |
| Import | `js/views/import.js` | ✅ Done | CSV template download, drag/drop file picker, skip-invalid option, multipart upload, created/failed/warnings summary table. |
| Users | `js/views/users.js` | ✅ Done | List with search/status filter, create user modal (role + location), edit, activate/deactivate, reset password → one-time password modal with Copy, usage vs limit chip. Exports `roleKeyOf`, `roleNameOf`. |
| Roles & access | `js/views/roles.js` | ✅ Done | Permission × role matrix loaded from `/permissions` + `/roles`, locked company_admin column, preset cards (Small team / Standard workflow / Audit only), custom role create modal, permission guard rails (`assets_view` dependencies, `movements_issue_receive` → `movements_view_all`, confirm when granting `roles_manage` to a non-admin), unsaved-changes sticky save bar. |
| Company setup | `js/views/setup.js` | ✅ Done | Tabs for Locations & codes, Categories & codes and Company settings (warranty window), first allowed tab auto-selected; create/edit modals. |
| Settings | `js/views/settings.js` | ✅ Done | Profile card, change password, appearance (Light / Dark choice → `app:theme` event; choice state kept in sync by `applyTheme`), company data export (`/export/company-data.xlsx`), enabled modules + plan/limits info. |
| Platform console | `js/views/platform.js` | ✅ Done | Exports `renderOverview`, `renderCompanies`, `renderAudit`, `renderSettings`. Platform KPIs & plan bars, company list with search/status/pager, 3-step create-company wizard (company → plan/limits/features → main admin) showing one-time password, edit company modal, features modal (locked modules forced on), add admin + reset admin, company detail modal (metrics, modules, admins), per-company report download, platform audit search/action filter/pager, whole-DB backup (confirmation + download) and owner password change. |

## Step 3 — Design system (done)

- `styles.css` (~2,700 lines, 58 KB) — complete blue enterprise design system:
  - Tokens for light (`#f2f6fc` canvas, white surfaces, `#1769ff` primary) and dark (`#071120` canvas, `#0d1a30` surfaces, `#4b8dff` primary) — no violet; `color-scheme` per theme.
  - Self-hosted `@font-face` rules for DM Sans + Manrope (normal + latin-ext, `font-display: swap`).
  - Gradient sidebar/login art with grid mask + glow, glass topbar, soft elevation scale (`--shadow-xs…xl`).
  - Components: buttons (primary / subtle / ghost / danger / success / icon / sm / block / busy spinner), pills (green/amber/red/blue/sky/gray), forms and validation text, notices, KPI cards with colour accent bars, bars with animated `data-width` fill, data tables + pager, empty states, modals (wide/narrow), toasts, timeline, detail grids, filter bar, pick list, pass/QR boxes, case cards, file drop, role matrix (sticky headers + permission column, lock tags, save bar), tabs, theme swatches, wizard steps, feature toggles, secret box, login split layout.
  - Responsive: `1180px`, `1024px` (off-canvas sidebar drawer + scrim), `900px`, `560px` (bottom-sheet modals, 2-col KPIs, single-column forms); `prefers-reduced-motion` disables animations.
- Bare `<input>` (no `type` attribute) is styled alongside typed inputs so every field matches.
- `ui.js`: `CHANGES_REQUESTED` pill tone changed from `purple` to `sky` (no violet tokens).

## Step 4 — Verification (done)

- [x] Syntax check every JS module (`node --check` on `.mjs` copies) — 17/17 files pass (app.js + js/\*.js + 13 views).
- [x] Import/export cross-check between `app.js` and views — fixed view import paths (`./js/views/...`); all named imports resolve.
- [x] API contract checklist against `plan.md` + addendum (company code login, permissions/features driven nav, no Security/Stores roles) — nav built from `/api/me` permissions + features; global lookup hidden for platform/asset-less users; boot 401 now renders the login view instead of a blank screen; platform search/report download wired.
- [x] CSP audit: no inline `onclick`, `on*=` attributes, inline `<script>` or `style=` attributes in generated markup — grep across `index.html`, `app.js`, `theme.js`, all view modules returns zero matches; only JS-set widths (`bar-fill[data-width]`) and `data-*` delegation. No external URLs (fonts self-hosted, SVG namespace excepted). No network calls outside `/api` and local assets.
- [x] Class audit: every static class used in markup is defined in `styles.css` (221 used / 231 defined).
- [x] Headless Chrome visual + functional smoke test against a temporary mock API (outside the repo) — no console errors, warnings, exceptions or CSP violations:
  - Login screen light + dark, sign-in flow → shell mounted, token stored, 12 nav items (company mode).
  - All 12 company views render without error panels (overview, movements, assets, gate, cases, import, audit, reports, users, roles, setup, settings).
  - All 4 platform views render (overview, companies, audit, backup & account).
  - Modals open with content: asset detail, new movement request, create user, new custom role, create-company wizard (3 steps, 9 feature toggles).
  - Theme toggle switches light/dark instantly and the Settings appearance card stays in sync.
  - Mobile (390×844) drawer layout checked.
  - Screenshots reviewed: blue palette, contrast, spacing and dark mode look consistent; overview recent-movements table widened so references and status pills no longer wrap/clip.
- [x] Git commit on `frontend` branch — committed in eight logical steps (see Commit sequence below).

---

## Commit sequence (`frontend` branch)

| # | Commit | Scope |
|---|---|---|
| 1 | `ae73ba5` chore(frontend): add self-hosted fonts and brand logo | `fonts/*.woff2`, `Logo.png` |
| 2 | `8be3916` feat(frontend): add theme bootstrap, API client, session store and UI kit | `theme.js`, `js/api.js`, `js/store.js`, `js/ui.js` |
| 3 | `1b16ddb` feat(frontend): add blue light/dark design system | `styles.css` |
| 4 | `05718cb` feat(frontend): add overview, register, movements, gate and case views | six company views |
| 5 | `0544270` feat(frontend): add import, reports, users, roles, setup and settings views | six admin views |
| 6 | `479d477` feat(frontend): add platform console views | `js/views/platform.js` |
| 7 | `e25266c` feat(frontend): add SPA shell with login, routing and permission-driven navigation | `index.html`, `app.js` |
| 8 | this commit — docs(frontend): add step-by-step build log | `FRONTEND-LOG.md` |

## API contract used by the frontend

- `POST /api/auth/login` `{company_code, username, password}` → `{token, user, must_change_password}`
- `GET /api/me` → `{user, company, permissions[], features[], must_change_password}`
- `GET /api/meta` → `{branches[], categories[], lifecycle[], statuses[]}`
- `GET /api/bootstrap` → `{stats, breakdowns:{byBranch,byCategory,byLifecycle}, movements, audit, cases, ...}`
- `GET/POST/PUT/DELETE /api/assets`, `GET /api/assets/next-tag`, `GET /api/assets/:id/{qr,label,sheet}`, `GET /api/assets/labels`
- `GET /api/movements`, `POST /api/movements`, `PATCH /api/movements/:id`, `GET /api/movements/:id`, `GET /api/movements/:id/pass`, `POST /api/movements/:id/{decision,resubmit,cancel,release,issue,gate,receive,close}`
- `POST /api/cases/:id/resolve` `{resolution, outcome}`
- `GET /api/audit`, `GET /api/export/assets.{xlsx,csv,pdf}`, `GET /api/import/template`, `POST /api/import`, `GET /api/lookup`
- `GET/POST/PATCH /api/users`, `GET /api/roles`, `POST /api/roles`, `PATCH/DELETE /api/roles/:id`, `PUT /api/roles/:id/permissions`, `GET /api/permissions`
- `GET/POST/PATCH /api/branches`, `GET/POST/PATCH /api/categories`, `GET/PATCH /api/settings/company`, `POST /api/settings/password`, `GET /api/settings/info`, `GET /api/export/company-data.xlsx`
- Platform: `GET/POST /api/platform/companies`, `GET/PATCH /api/platform/companies/:id`, `POST /api/platform/companies/:id/admin`, `GET/PUT /api/platform/companies/:id/features`, `GET /api/platform/overview`, `GET /api/platform/companies/:id/report.xlsx`, `GET /api/platform/audit`, `GET /api/platform/backup`, `GET /api/platform/features`

## Deferred / notes

- Backend (`backend/`, `db/`) is not built yet; frontend targets the above contract and shows friendly errors when the API is unavailable. Smoke tests were run against a temporary Node mock server (`%TEMP%\af-check\`) that is not part of the repo.
- Smoke test exposed one real boot bug and it was fixed: a 401 from `/api/me` on first load previously returned without rendering the login view; `boot()` now calls `renderLogin()` when no session exists.
- Other fixes from review: renamed `cyrus_logo.png` → `Logo.png` (matches all `/Logo.png` references), styled bare `<input>` elements, widened the overview recent-movements panel, made search/filter toolbar sit on one row in panel headers, and synced the theme-choice buttons with the topbar theme toggle.
- `shadcn/ui` components are React-based; this vanilla SPA adopts its design principles (tokens, accessible primitives, consistent components) without adding a framework, per `plan.md` "no new framework".
- Roles: only `company_admin`, `manager`, `employee`, `auditor` (+ platform `super_admin`) — Security and Stores/IT roles removed (D56). Gate/issue actions appear from permissions, not role names.

## Provider-platform follow-up (pending — not yet implemented in frontend)

The operating model changed after this frontend was built (see repo root `PROVIDER-PLATFORM-PLAN.md`, decisions D57–D72, and `FRONTEND-REDESIGN.md` §16). The current frontend must be updated in a follow-up changeset (plan step M6):

- [ ] Add **Platform Manager** (`platform_manager`) platform console experience: nav filtered by platform permissions, no backup card, all client companies visible.
- [ ] Role-based landing views and navigation for all six roles (platform command centre, operations workspace, company overview, company operations home, My assets, audit overview).
- [ ] Platform company detail tabs: Locations, Departments, Categories, Tag template (live preview), Users, Assets; update create-company wizard with tag template, first location and first company admin.
- [ ] Assets view: Owner, Company, Assigned user, Department, Condition, Warranty state columns/filters; provider create/edit fields (company, owner, department, warranty yes/no + dates, condition); tag template preview + optional manual tag; **Assign** and **Unassign** actions; hide create/edit/delete/import for tenant roles; employee sees "My assets" scoped to active assignments.
- [ ] Users view: role choices per caller (platform → all; company admin → manager/employee/auditor; company manager → auditor only).
- [ ] Roles view: tenant template drops `assets_write`, `assets_delete`, `categories_manage`, `branches_manage`, `import`; adds `assets_view_all` and `users_manage_auditors`; provider-only keys hidden/rejected; presets and guard rails updated.
- [ ] Setup/settings: tenant sees company settings + password only; locations/departments/categories move to platform company detail.
- [ ] API additions: `/api/me` scope/home fields, `/api/assets/:id/assign`, `/api/assets/:id/unassign`, `/api/assets/:id/condition`, `/api/assets/:id/assignments`, `/api/departments`, platform company sub-resources, updated `/api/assets/next-tag`.
- **Not wanted:** repair / maintenance screens, ticket statuses, timelines, costs or analysis — do not add them. Handover is only Assign and Unassign.
