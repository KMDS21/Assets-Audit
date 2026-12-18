# Frontend Build Log — AssetFlow (Blueprint v3)

Stack: **React 19 + Vite 7** SPA (built to `frontend/dist`, module scripts, strict-CSP safe) served by the Blueprint v3 API (Express + TypeScript + Prisma + PostgreSQL/Neon) under `/api/v1`.

> The frontend was rewritten in place to match the v3 backend contract. Legacy screens that no longer exist in v3 (gate console, discrepancy cases, movement requests/approval, old platform tabs, roles/settings/users/overview) were deleted rather than kept.

---

## Architecture

| File | Purpose |
|---|---|
| `index.html` | Vite entry shell. |
| `public/cyruslogo.png`, `public/cyrus title logo.png` | Cyrus brand logo and favicon. |
| `src/main.jsx` | React root; mounts `<AppProvider><App /></AppProvider>`. |
| `src/api.js` | `api()` client for `/api/v1`: Bearer access token, one refresh retry on 401 via `POST /auth/refresh` (HttpOnly refresh cookie, `credentials: "include"`), `ApiError`, `download()` blob helper for exports/labels/passes. |
| `src/context.jsx` | Session provider: `/me` normalization (role, permissions, features, `is_platform`), company switching for provider roles, hash routing, boot/sign-in/logout, forced-password phase, toasts, confirm/prompt dialogs, theme. Anonymous first visits go straight to sign-in without calling `/auth/refresh`. |
| `src/nav.js` | Permission-driven navigation and landing rules for the four v3 roles. |
| `src/ui.jsx` | Icons, pills, modals, KPIs, bars, timeline, notices, date formatting. |
| `src/backend-ui.jsx` | Shared v3 helpers: pills, pager, `useApi`, `QrModal`, `DownloadButton`, credentials modal. |
| `src/styles.css` | Existing blue light/dark design system. |
| `src/backend.css` | Layout and component additions for the v3 workspace screens. |
| `src/App.jsx` | Phase router (loading/login/force-password/app), authenticated shell, account modal, company switcher, public QR landing route `/q/:publicId`. |
| `src/pages/Login.jsx` | Username + password sign-in (company code optional: only requested when a username exists in more than one company). |
| `src/pages/ForcePassword.jsx` | Forced password change when `must_change_password` is true. |
| `src/pages/Companies.jsx` | Provider company list, create company wizard, company detail / workspace entry. |
| `src/pages/ProviderTeam.jsx` | Super admin provider-manager accounts (create, edit, deactivate, reset password, assignments). |
| `src/pages/Assets.jsx` | Workspace asset register: filters, provider create/edit/delete, holder set/remove, transfer, condition, warranty, status transitions, QR, label sheets, XLSX/CSV export, detail modal with history. Auditors get a read-only own-company view with no write controls. |
| `src/pages/Movements.jsx` | Append-only movement ledger with filters, detail modal and PDF pass download. |
| `src/pages/Holders.jsx` | Provider holder directory per company (create, edit, deactivate). |
| `src/pages/People.jsx` | Account management. Provider sees company managers/auditors; company manager sees Auditors only and can create only auditor accounts. One-time credentials modal. |
| `src/pages/Setup.jsx` | Set-up tabs: locations, catalogue (categories/types), numbering pattern preview/settings, role permissions, company features. |
| `src/pages/Reports.jsx` | Company summary, warranty watch, XLSX exports (auditor can export when granted). |
| `src/pages/Activity.jsx` | Company-scoped audit log with filters and pagination. |
| `src/pages/PlatformActivity.jsx` | Platform audit view for super admin when no company is active. |
| `src/pages/PlatformReports.jsx` | Portfolio summary and per-company report exports. |
| `src/pages/Import.jsx` | Provider CSV import: template download, preview, commit. |

## Role and navigation model (Blueprint v3)

- **SUPER_ADMIN** (platform): Companies · Provider team · platform Reports · platform Activity when no company is active; opening a company adds workspace tabs (Assets · Movements · Holders · People · Set-up · Import · Reports · Activity).
- **PROVIDER_MANAGER** (platform): Companies, then workspace tabs for assigned companies only; workspace is scoped to the selected company.
- **COMPANY_MANAGER**: Assets · Movements · People (Auditors only) · Reports · Activity — own company only.
- **COMPANY_AUDITOR**: Assets · Movements · Reports · Activity — lands on Assets, read-only, own company only; no create/edit/assign/unassign/holder/import/label/QR-set-up controls; cross-company IDs return 404 from the API.
- Provider-only actions (register/edit/delete asset, holders, import, set-up) are gated on `isPlatform && can(...)`.

## API contract used by the frontend (`/api/v1`)

- Auth/session: `POST /auth/login {companyCode?, username, password}`, `POST /auth/refresh`, `POST /auth/logout`, `GET /me`, `POST /auth/change-password`.
- Provider: `GET/POST/PATCH /provider/managers`, assignments.
- Companies/workspace: `GET/POST /companies`, `GET/PATCH/DELETE /companies/:id`, set-up endpoints (locations, categories/types, numbering, roles/permissions, features).
- Accounts: `GET/POST/PATCH /companies/:companyId/users` (permission-scoped).
- Holders: `GET/POST/PATCH /companies/:companyId/holders`.
- Assets: `GET/POST /companies/:companyId/assets`, `GET/PATCH/DELETE /assets/:id`, holder/transfer/condition/warranty/status actions, QR and label endpoints.
- Movements: `GET /companies/:companyId/movements`, `GET /movements/:id`, `GET /movements/:id/pass`.
- Import/export/reports/audit: `GET /assets/import/template`, `POST /assets/import/preview|commit`, exports, `GET /companies/:companyId/reports/summary`, `GET /companies/:companyId/audit`, `GET /platform/...`.
- Public QR: `GET /public/q/:publicId` (anonymous scan redirects to sign-in; signed-in view shows company + provider contact).

## Verification

- [x] `npm run build:web` (Vite 7) succeeds.
- [x] Backend `tsc --noEmit` passes.
- [x] Browser-tested with Playwright against the seeded database:
  - Super admin: login → forced password change → Companies → open workspace → all nav pages, asset detail modal, movement modal, Set-up tabs.
  - Company manager: restricted nav (Assets · Movements · People · Reports), People = Auditors only, only auditor role offered.
  - Auditor: four-item nav, lands on Assets, no create button, no Manage panel, asset detail read-only, exports present.
  - Mobile 390 px: no horizontal overflow.
  - No console errors or failed API calls.
- [x] Verified against live Neon with the non-owner `assetflow_app` role so forced row-level security is enforced.

## Notes

- Refresh token lives in an HttpOnly cookie; the access token is held in memory/storage by `api.js`. Reuse of a rotated refresh token revokes the session before the 401 is returned.
- The API connects as the owner role on local test DBs and as `assetflow_app` (non-owner, NOBYPASSRLS) on Neon to exercise RLS.
