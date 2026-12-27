# AGENTS.md — HRMS frontend

Rules for anyone changing this repository: people and AI coding assistants (Claude Code reads this through `CLAUDE.md`). Read it fully before your first edit. If a request conflicts with a rule here, stop and ask the owner. Do not work around the rule.

Backend and its rules: `../hrms-backend/AGENTS.md`. Requirements: `docs/HRMS_SRS_v0.2.pdf` (links to the backend copy).

---

## 0. Required tool: graphify (mandatory)

Every contributor and every AI assistant **must** have graphify installed and **must** use it. No change is complete until the graph is updated. The graph is shared with the backend: `../hrms-backend/graphify-out/`.

**Install (once per machine):**
```
uv tool install graphifyy          # or: pipx install graphifyy
graphify install --platform claude # installs the /graphify skill for Claude Code
```

**Before you change anything:** run `graphify query "<screen or feature>" --graph ../hrms-backend/graphify-out/graph.json` and `graphify affected "<File.tsx>" --graph ../hrms-backend/graphify-out/graph.json`.

**After every change. Not optional:**
- Code changed: run `../hrms-backend/scripts/project-graph.sh`.
- This AGENTS.md or other docs changed: run `/graphify hrms-backend --update` (run from the repo root) in Claude Code, then the script.
- If the script prints `STALE`, the update is not finished.

---

## 1. Hard rules

### 1.1 Never delete working screens, components or logic to make something pass

- A failing `tsc -b` or build means the code is wrong. **Fix the cause.** Do not delete, comment out, `any`-cast or `@ts-ignore` past it.
- Before removing a page, component, helper or route, prove it is unused:
  `grep -rn "<Name>" src` and `graphify affected "<File.tsx>" --graph ../hrms-backend/graphify-out/graph.json`.
- Routes in `App.tsx` and nav items in `layout/Shell.tsx` are the only entry points to many pages. A page with no imports elsewhere is still in use.

### 1.2 The backend contract is owned by the backend

- Types declared in pages mirror API responses. Do not "fix" a type error by changing what you send or expect. Check the route in `../hrms-backend/src/modules/**/*.routes.ts`.
- If the API must change, change the backend first, following its rules, and update both in the same piece of work.
- `../hrms-backend/tests/admin-screens.test.ts` sends exactly what the Configuration screens (`pages/admin/*`) send. Change them together.

### 1.3 Security stays as built

- The access token lives **only in memory** (`lib/auth.ts`). Never put it in `localStorage`, `sessionStorage`, cookies or URLs.
- Refresh uses the httpOnly cookie plus the `X-CSRF-Token` header (`lib/api.ts`). Do not bypass `api()` with raw `fetch` to the API.
- New code calls the API with `call()` from `lib/api-client.ts` so request and response types come from the contract; reuse response types with `ApiResponse<'/path'>`. Older screens still use `api<T>()` with hand-written types. Moving one over is fine; deleting its checks is not.
- `src/lib/api-schema.ts` is generated. After a backend shape change run `npm run contract:update` in `hrms-backend`; CI runs `npm run check:api` and fails if the file is stale.
- Lists that return `{ items, page, pageSize, total }` show `<Pager>` and reset to page 1 when a filter changes.
- `can()` / `useCan()` only hide UI. The API enforces permissions. Never rely on hiding alone, and never show data the API did not return.
- Files download through `download()` or `openSigned()` (signed, expiring links from the API). Never build file URLs by hand.
- No personal data in query strings. Never log tokens or personal data to the console.
- Money-moving POSTs send an `Idempotency-Key` (`api(..., { idempotent: true })`).

### 1.3a Language and direction (FR-LOC-001)

- Every visible string goes through `tt('English text')` from `lib/i18n.ts`. Add its Arabic text to `lib/i18n-ar.ts`; a missing key shows English, it never breaks.
- Shared primitives already translate plain-string `title`, `sub`, `label`, table `head`, `Empty text`, `Status` values and `toast.ok`. Do not wrap twice.
- Layout uses logical classes only: `ms-/me-/ps-/pe-/start-/end-/text-start/text-end/border-s/border-e`. Never `ml-/mr-/pl-/pr-/left-/right-/text-left/text-right`; they break right-to-left.
- Dates use `DL` from `lib/format.ts`. Data from the API (names, leave type names) is shown as stored.

### 1.4 Design rules (agreed with the owner)

- Bright theme from the GM IT Solutions logo: mint `#7DBF78` (`brand`) on white, black sidebar (`ink`). Tokens are in `src/index.css` (`@theme`). Use them, not new hex values.
- No gradients everywhere, glow effects, emoji or decorative icons.
- Text is short and plain: "Sign in", "Nothing pending." No long AI-style descriptions or marketing copy. One-line subtitles at most.
- Keep `components/GmLogo.tsx`, the vector redraw of the logo. Do not replace it with the blurry JPEG.
- Login page: dark logo panel on the left (about 42% width, soft blurred glow), form on the right, show/hide toggle on every password field (`PasswordInput`).
- Build from the primitives in `components/ui.tsx` (Button, Card, Table, Modal, Field, Input, Select, Badge, Status, Pager…). Do not add a component library.

### 1.5 Data and secrets

- No real personal data in code or fixtures. Demo logins are synthetic (`*@example.com`).
- No secrets in the frontend. Anything in `src/` ships to the browser.

---

## 2. Stack

Vite 8 · React 19 · TypeScript (strict, `erasableSyntaxOnly`) · Tailwind CSS v4 · react-router 8 (data mode) · TanStack Query 5 · zustand · lucide-react · oxlint.

## 3. Layout

```
src/
  main.tsx, App.tsx      router, auth bootstrap, route guards
  index.css              Tailwind v4 theme tokens (@theme)
  lib/
    api.ts               api(), download(), uploadFile(), openSigned(), qs(), Paged<T>; token refresh + CSRF
    api-client.ts        call(path, method, { path, query, body }): typed calls over api()
    api-schema.ts        GENERATED from ../docs/api/openapi.json (npm run gen:api). Never edit by hand
    auth.ts              session store (zustand, memory only), useCan()
    format.ts            date, time, inr, titleCase, DL (date locale)
    i18n.ts, i18n-ar.ts  tt(), language switch, Arabic dictionary
    org.ts               cached org lookups (departments, designations, locations)
  components/            ui.tsx primitives, toast.tsx, GmLogo.tsx
  layout/Shell.tsx       sidebar, search, notifications, user menu
  pages/                 one file per area: Dashboard, Attendance (+ Overtime), Leave, Approvals,
                         Payslips (+ Form 16), Claims, Payroll, Employees (+ Documents, salary),
                         Announcements, Reports, Imports, Privacy, Admin (org, anomalies, audit), Login, ChangePassword
                         HrExtras (team attendance, HR requests, contacts, change requests, sessions, shifts,
                         leave ledger/year-end/calendar, salary preview, LOP override, GST summary, anomaly rules,
                         letter templates), Delegations, LeaveEncash, Overtime
  pages/admin/           Configuration tabs: LeaveTypes, Shifts (+ weekly offs, holidays), Flows,
                         Components (salary components + formulas), Statutory (India pack: PF/ESI, PT, tax slabs), Roles (+ users), Settings, SalaryEditor
```

## 4. Patterns

- Data loading: `useQuery({ queryKey, queryFn: () => api<T>(path) })`. After a write, call `qc.invalidateQueries`.
- Errors: show them with `<ErrorText error={err} />` or `toast.err(e)`. API field errors come back in `fields`.
- New page:
  1. add the file in `pages/`;
  2. add the route in `App.tsx`;
  3. add the nav item in `Shell.tsx`, guarded with `can('<resource>:<action>', '<scope>')`.
- Cite the SRS requirement ID in a comment on the component (`/** FR-LEV-004: … */`). The project graph links requirements to files through it.

## 5. Project graph

The combined graph (backend, this frontend, SRS) lives in `../hrms-backend/graphify-out/`:
- `graph.html` — open in a browser;
- `GRAPH_REPORT.md` — the written report;
- `graph.json` — data for queries.

Frontend nodes are prefixed `fe_`. Refresh it with `../hrms-backend/scripts/project-graph.sh`. See the backend AGENTS.md §5 for when `/graphify --update` is also needed.

## 6. Commands

```
npm run dev        # http://localhost:5173, proxies /api to :4000 (start the backend first)
npx tsc -b         # must stay clean
npm run build      # must succeed
npm run lint       # oxlint
```

## 7. Done means

- [ ] `npx tsc -b` clean and `npm run build` succeeds
- [ ] every screen you touched opened in a browser against the running API, with no console errors
- [ ] no screen, route or component removed without proof it is unused
- [ ] design rules followed (tokens, short labels, no decoration)
- [ ] backend contract unchanged, or changed together with the backend and its tests
- [ ] graph updated with graphify (no `STALE` output) (`../hrms-backend/scripts/project-graph.sh`)
