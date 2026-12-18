# Frontend Build Log — AssetFlow

Branch: `frontend` · Stack: **React 19 + Vite 7** SPA (built to `frontend/dist`, `type="module"`, strict-CSP safe: no inline scripts, handlers or `style={}`) · Service: Node.js/Express (out of scope for this branch) · Theme: navy blue, light + dark (`af_theme`, `data-theme`, `/theme.js`) · Fonts: self-hosted DM Sans + Manrope · Brand: Cyrus Information Technologies (`public/cyruslogo.png`, `public/cyrus title logo.png` favicon).

> Scope rule: frontend work only, committed step by step on `frontend`. Backend/`db/` is owned separately.

---

## Architecture

| File | Purpose |
|---|---|
| `index.html` | Vite entry shell: CSP meta, favicon, pre-paint `/theme.js`, `/src/main.jsx` module. No inline script/style. |
| `public/theme.js` | Reads `localStorage.af_theme` before paint, sets `data-theme` and `theme-color`. |
| `public/cyruslogo.png`, `public/cyrus title logo.png` | Cyrus brand logo (login, forced-password, loading and sidebar plate) and favicon. |
| `src/main.jsx` | React root; mounts `<AppProvider><App /></AppProvider>`. |
| `src/api.js` | `api()` JSON client with Bearer token (`af_token`), `ApiError`, global 401 handler, `download()` fetch→blob→objectURL, `blobUrl()` for protected images (QR). |
| `src/context.jsx` | Store/provider: `normalizeSession` (`/me` → role, scope, home, permissions, features, `is_platform`), `canonicalRoleKey` (maps backend `company_auditor` → `auditor`), `auditorLike` flag, hash routing, boot/sign-in/logout, forced-password phase, theme state, toasts, confirm/prompt dialogs, overlay state, `PageError`. |
| `src/nav.js` | Permission/feature-driven navigation per role home (D67) and `resolveHome()` landing resolution — no hard-coded role checks for routing. Auditor menu is Assets · Movements · Reports · Activity and lands on Assets; blocked routes fall back to the landing page. Adds `import` as an extra allowed page for platform staff with `platform_assets_manage`. |
| `src/ui.jsx` | Icons, pills (status/lifecycle/condition/warranty), modals, KPIs, bar breakdown (`Bars`), timeline, notices, date formatting. |
| `src/components.jsx` | Shared `Empty`, `Loading`, `QrModal`, `WarrantyCell`, `OwnCompanyNotice` ("Showing <Company> only" scope banner for auditors), `downloadWithToast`, credentials modal helper. |
| `src/App.jsx` | Boot/login/force/app phases; authenticated shell (sidebar brand + workspace card + nav, topbar breadcrumb, tenant lookup, theme toggle, avatar, mobile drawer); company name chrome (workspace card, breadcrumb prefix, top chip) shows only on company roles, while platform staff get page-only breadcrumbs; `PAGE_MODULES` router; global asset/movement detail overlays; `AccountModal` (profile, change password, sign out). |
| `src/styles.css` | Blue light/dark design system: CSS variables under `[data-theme="dark"]`, self-hosted `@font-face`, sidebar/login art, cards, tables, modals, wizard, responsive breakpoints (`1180`, `1024`, `900`, `560`) and reduced-motion support. |
| `src/pages/Login.jsx` | Company code (`PLATFORM` for platform staff) + username/email + password, theme toggle, friendly error text. |
| `src/pages/ForcePassword.jsx` | Forced password change when `must_change_password` is true (min 10 chars, confirmation, sign out). |
| `src/pages/Overview.jsx` | Role homes: company overview, company operations, employee My assets, platform command centre (owner), operations workspace (manager). Auditors have no Overview page and land on Assets. |
| `src/pages/Assets.jsx` | Asset register / platform asset console / employee My assets; auditor gets a read-only own-company register (scope notice, QR and export, no company filter/switcher, no write, label or sheet controls); filters (company, location, department, category, lifecycle, condition, warranty state, assigned), tag preview, Assign / Unassign / condition handover flows, assignments history, QR/label/sheet downloads, provider create/edit/delete, tenant read-only. |
| `src/pages/Movements.jsx` | List + create/edit request modal + detail modal (approve/reject/request changes/issue/receive/close, pass QR, scans). Auditor sees the own-company ledger read-only with no New request or workflow actions. |
| `src/pages/Gate.jsx` | Gate scan console (exit pass validation / return entry) and lookup results. |
| `src/pages/Cases.jsx` | Discrepancy case cards and resolve modal with explicit outcomes (`In Store`, `Lost`, `Disposed`). |
| `src/pages/Reports.jsx` | Company report KPIs, breakdown bars, warranty watchlist, overdue returns, Excel export. Auditor sees reports for own company only (export remains when `export` is granted). |
| `src/pages/Audit.jsx` | Server-side audit search (debounced with sequence guard), action filter, pagination. Titled **Activity** for auditors and scoped to own company only. |
| `src/pages/Import.jsx` | Platform-only asset import: template download, file picker, upload, summary. |
| `src/pages/Users.jsx` | User list and create/edit/deactivate/reset-password; role choices by caller (platform → company_admin/manager/employee/auditor; company admin → manager/employee/auditor; manager → auditor only, labelled "Auditors"). |
| `src/pages/Roles.jsx` | Permission × role matrix, tenant template (no `assets_write`/`assets_delete`/`categories_manage`/`branches_manage`/`import`; adds `assets_view_all`, `users_manage_auditors`), presets, custom role create/edit, guard rails. Auditor default set is `assets_view`, `assets_view_all`, `movements_view_all`, `export`, `reports_view`, `audit_view` (read-only, own company). |
| `src/pages/Settings.jsx` | Company settings + password only (locations/departments/categories live in platform company detail), plan/limits info, modules. |
| `src/pages/Setup.jsx` | Redirect/landing shim to company settings. |
| `src/pages/Platform.jsx` | Platform companies list, 3-step company wizard (company + tag template, first location + modules, first admin with one-time password), company detail modal with tabs. |
| `src/pages/PlatformShared.jsx` | Feature normalisation, tag presets, `validateTemplate`, `sampleTag`, temp-password helper, feature toggles, status pills. |
| `src/pages/PlatformCompanyTabs.jsx` | Company detail tabs: Profile & status, Locations, Departments, Categories, Tag template (live server preview), Users, Assets. User role keys are canonicalised (`company_auditor` ↔ `auditor`) when listing, editing and saving company users. |
| `src/pages/PlatformManagers.jsx` | Platform manager create/edit/deactivate/reset password (owner only). |
| `src/pages/PlatformReports.jsx` | Platform overview KPIs, plan bars, per-company report Excel downloads. |
| `src/pages/PlatformAudit.jsx` | Platform audit log with search/action filter/pagination. |
| `src/pages/PlatformSettings.jsx` | Backup card (only with `platform_backup`) + account password change; otherwise Account view. |

## Provider-platform scope implemented (D57–D72)

- Provider company model: platform staff operate all tenants; platform manager sees all companies and manages companies/assets/assignments/company users but has no platform-manager management, features/plan editing or backup (hidden by permissions).
- Asset master data is provider-only: tenant roles see a read-only register (no create/edit/delete/import); handover is only **Assign / Unassign** plus condition update.
- Lifecycle: `In Use | In Store | Disposed | Lost`; conditions: `New | Good | Fair | Poor | Damaged`; repair/maintenance completely removed.
- Per-company tag templates with live preview (`GET /api/assets/next-tag`, `POST /api/platform/companies/:id/tag-template/preview`), presets including legacy format, manual tag option. Template validation accepts case-insensitive placeholders while literals stay uppercase.
- Platform company detail tabs include master data + tag template + users + assets; company wizard captures template, first location, modules and first admin (one-time temp password shown once).
- Role homes/navs match D67: super_admin (Overview · Companies · Platform managers · Platform audit · Backup & account), platform_manager (Overview · Companies · Assets · Reports · Platform audit · Account), company_admin (Overview · Assets · Movements · Gate · Cases · Reports · Users · Roles · Audit · Settings), manager (Overview · Assets · Movements · Cases · Reports · Auditors · Audit), employee (My assets · My requests), auditor (Assets · Movements · Reports · Activity — own company only, read-only, lands on Assets).
- Company-scoped auditor: the auditor account is fixed to its own company — no company list/switcher/filter, no `company_id`/`owner_company_id` sent, blocked routes (`overview`, `platform-*`, `users`, `roles`, `settings`, `gate`, `cases`, `import`) fall back to Assets, and each of the four screens shows "Showing <Company> only". No write, assign/unassign, request, gate, case, user, role, settings, label or sheet controls are rendered; QR viewing and export/reports stay available.
- Top chrome: company name (sidebar workspace card, breadcrumb prefix and top company chip) is shown only on company-role sessions; platform staff (`super_admin`, `platform_manager`) show page-only breadcrumbs, no workspace card and no company chip.
- Default tag template `{company}/{dept}/{category}{seq:3}`, legacy `{company}-{site}-{category}-{seq:4}`, placeholders `{company}`, `{site}`/`{siteCode}`, `{dept}`, `{category}`, `{seq}`/`{seq:N}` (1–6 digits), uppercase literals `A-Z 0-9 - _ / .`, max 64 chars.

## Verification

- [x] `npm run build` (Vite 7) succeeds: `frontend/dist/index.html`, CSS ~47 kB, JS ~552 kB (single-chunk size warning only). `dist/` is ignored via `frontend/.gitignore`.
- [x] Static CSP audit: no `style={{`, `dangerouslySetInnerHTML`, inline handlers or `http(s)://` URLs in `frontend/src`; all `<Icon name>` values exist in the `ui.jsx` icon map.
- [x] Headless Chrome (CDP) smoke test against a temporary mock API + strict CSP header (`%TEMP%\af-check\`, not in repo) — **zero console errors, warnings, exceptions or CSP violations** across all modes:
  - Login light/dark, theme toggle persists (`af_theme`), real company-code sign-in stores Bearer token and mounts shell.
  - Forced password change screen appears and continues to the app after submit.
  - `company_admin`: all 10 pages render without error panels; asset detail modal, new movement request modal, create user modal (role options Manager / Employee / Auditor, no Company Admin) and account modal open with content; top chrome shows the company name.
  - `manager`: nav shows 7 items, Users page labelled "Auditors" with the own-company notice; "New auditor" opens a "Create auditor" modal with only the Auditor role; all pages render.
  - `employee`: nav shows My assets / My requests; all pages render; top chrome shows the company name.
  - `auditor`: nav shows exactly Assets · Movements · Reports · Activity; lands on Assets with the "Showing Benina Trading PLC only" scope notice on all four pages; no company filter/switcher; QR modal and read-only asset/movement modals open with close only; no register/import/new-request/label/assign/unassign/delete controls; reports export works; Activity title is "Activity" and excludes platform/other-company rows; blocked hashes (`overview`, `platform-companies`, `users`, `roles`, `settings`, `gate`, `cases`, `import`) fall back to Assets; `#/assets?company=2` leaks no other-company row; mock logged zero auditor violations (no cross-company ids, no writes, no forbidden endpoints).
  - `platform_manager`: nav shows 6 items (no Platform managers, Account label, no Backup); no company chip, workspace card or company name in the breadcrumb at top; company detail modal opens all 7 tabs; company wizard opens with 3 steps; all pages render.
  - `super_admin`: nav shows 7 items (Platform managers and Backup & account); no company chrome at top; company detail/wizard; platform managers page renders.
  - Navy-blue palette verified in light and dark screenshots across all roles; `company_auditor` backend role keys are canonicalised to the auditor view.
  - Mobile (390×844): no horizontal overflow on checked pages; drawer layout works.
  - Screenshots reviewed: brand logo plate, light/dark contrast, sparse empty states and modal layouts look consistent.
- [x] Bug fixed during smoke: `validateTemplate` rejected valid uppercase placeholders (`{SEQ:3}`) with a "Template issue" warning; now accepts both cases.
- [x] Frontend committed in logical steps on `frontend` (below); backend/db files untouched.

---

## Commit sequence (`frontend` branch)

| # | Commit | Scope |
|---|---|---|
| 1 | `d9456dc` chore(frontend): update Cyrus brand assets and ignore build output | `public/cyruslogo.png`, `public/cyrus title logo.png`, remove `Logo.png`, `.gitignore` |
| 2 | `dd05715` feat(frontend): add React foundation with API client, session store, navigation and UI kit | `api.js`, `ui.jsx`, `components.jsx`, `context.jsx`, `nav.js` |
| 3 | `cdb3a7a` style(frontend): update blue light and dark design system for React screens | `styles.css` |
| 4 | `87678c8` feat(frontend): add company asset, movement, gate, case and report views | `Assets.jsx`, `Movements.jsx`, `Gate.jsx`, `Cases.jsx`, `Reports.jsx` |
| 5 | `ec7841d` feat(frontend): add admin views for users, roles, audit, import, settings and setup | `Users.jsx`, `Roles.jsx`, `Audit.jsx`, `Import.jsx`, `Settings.jsx`, `Setup.jsx` |
| 6 | `ed21b97` feat(frontend): add role-based overview dashboards | `Overview.jsx` |
| 7 | `bdedb5a` feat(frontend): add platform console with companies, tag templates, managers, reports, audit and backup | `Platform*.jsx` |
| 8 | `9b4bfdd` feat(frontend): wire app shell, login, forced password change and role routing | `index.html`, `main.jsx`, `App.jsx`, `Login.jsx`, `ForcePassword.jsx` |
| 9 | `63b57f2` docs(frontend): rewrite build log for the React stack | `FRONTEND-LOG.md` |
| 10 | `51d6857` chore(frontend): add npm run dev alias for the Vite dev server | `package.json` |
| 11 | `dc78476` style(frontend): shift theme palette to navy blue in light and dark | `styles.css` |
| 12 | `0e0deb9` feat(frontend): scope auditor to own company with read-only assets, movements, reports and activity | `App.jsx`, `context.jsx`, `nav.js`, `components.jsx`, `Overview.jsx`, `Assets.jsx`, `Movements.jsx`, `Reports.jsx`, `Audit.jsx`, `Roles.jsx`, `Users.jsx`, `PlatformCompanyTabs.jsx` |
| 13 | this commit — docs(frontend): update build log for navy palette and company-scoped auditor | `FRONTEND-LOG.md` |

## API contract used by the frontend

- Auth/session: `POST /api/auth/login` `{company_code, username, password}` → `{token, ...}`; `GET /api/me` → `{user, company, role_key, is_platform, home, scope, permissions[], features[], must_change_password}`; `GET /api/meta`; `GET /api/bootstrap`.
- Assets: `GET/POST /api/assets`, `GET/PATCH/DELETE /api/assets/:id`, `GET /api/assets/next-tag`, `GET /api/assets/:id/assignments`, `POST /api/assets/:id/assign`, `POST /api/assets/:id/unassign`, `POST /api/assets/:id/condition`, `GET /api/assets/:id/{qr,sheet,label}`, `GET /api/assets/labels`.
- Movements/cases/gate: `GET/POST/PATCH /api/movements`, `GET /api/movements/:id`, `GET /api/movements/:id/pass`, workflow action endpoints, `POST /api/cases/:id/resolve`, `GET /api/lookup`.
- Reporting/admin: `GET /api/audit`, `GET /api/reports/company`, `GET /api/export/assets.{xlsx,csv,pdf}`, `GET /api/import/template`, `POST /api/import`, `GET/POST/PATCH /api/users`, `GET/POST/PATCH/DELETE /api/roles`, `PUT /api/roles/:id/permissions`, `GET /api/permissions`, `GET /api/branches`, `GET /api/categories`, `GET /api/departments`, `GET/PATCH /api/settings/company`, `POST /api/settings/password`, `GET /api/settings/info`.
- Platform: `GET /api/platform/overview`, `GET/POST /api/platform/companies`, `GET/PATCH /api/platform/companies/:id`, company sub-resources (locations/departments/categories/users/features), `POST /api/platform/companies/:id/tag-template/preview`, `GET /api/platform/companies/:id/report.xlsx`, `GET/POST/PATCH /api/platform/managers`, `/api/platform/users/:id`, `GET /api/platform/assets`, `GET /api/platform/audit`, `GET /api/platform/backup`.

## Notes

- Backend (`backend/`, `db/`) is out of scope for this branch; frontend targets the contract above and shows friendly errors if an endpoint is unavailable.
- Smoke harness (`%TEMP%\af-check\{mock.mjs,smoke.mjs,run-smoke.ps1}`) is temporary and not part of the repository.
- No external network requests: fonts and logo are self-hosted; all icons are inline SVG; CSP allows only `'self'`, `data:`/`blob:` images.
