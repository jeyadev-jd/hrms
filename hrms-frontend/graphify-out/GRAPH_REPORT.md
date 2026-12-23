# Graph Report - hrms-frontend  (2026-12-23)

## Corpus Check
- 47 files · ~28,527 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 1 file(s) not represented in the graph (top: (none) 1)

## Summary
- 452 nodes · 1819 edges · 20 communities (18 shown, 2 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 38 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Button
- Card
- Employees.tsx
- api
- App.tsx
- ui.tsx
- package.json
- Status
- compilerOptions
- Claims.tsx
- compilerOptions
- AGENTS.md — HRMS frontend
- toast.tsx
- devDependencies
- @tailwindcss/vite
- .oxlintrc.json
- scripts
- React + TypeScript + Vite
- tsconfig.json

## God Nodes (most connected - your core abstractions)
1. `api()` - 118 edges
2. `Button()` - 77 edges
3. `Card()` - 57 edges
4. `Field()` - 55 edges
5. `Input()` - 54 edges
6. `ErrorText()` - 48 edges
7. `Modal()` - 47 edges
8. `Select()` - 46 edges
9. `Table()` - 42 edges
10. `useCan()` - 37 edges

## Surprising Connections (you probably didn't know these)
- `1.4 Design rules (agreed with the owner)` --references--> `PasswordInput()`  [INFERRED]
  AGENTS.md → src/components/ui.tsx
- `1.3 Security stays as built` --references--> `api()`  [INFERRED]
  AGENTS.md → src/lib/api.ts
- `1.3 Security stays as built` --references--> `download()`  [INFERRED]
  AGENTS.md → src/lib/api.ts
- `1.3 Security stays as built` --references--> `openSigned()`  [INFERRED]
  AGENTS.md → src/lib/api.ts
- `1.3 Security stays as built` --references--> `can()`  [INFERRED]
  AGENTS.md → src/lib/auth.ts

## Import Cycles
- None detected.

## Communities (20 total, 2 thin omitted)

### Community 0 - "Button"
Cohesion: 0.09
Nodes (52): Button(), ErrorText(), Field(), Input(), Modal(), Select(), sized(), Textarea() (+44 more)

### Community 1 - "Card"
Cohesion: 0.09
Nodes (58): 1.3 Security stays as built, Card(), PageHeader(), Pager(), Table(), Toolbar(), openSigned(), qs() (+50 more)

### Community 2 - "Employees.tsx"
Cohesion: 0.11
Nodes (36): router, toast, Empty(), PageLoader(), Skeleton(), Stat(), download(), inr() (+28 more)

### Community 3 - "api"
Cohesion: 0.06
Nodes (39): Tabs(), api(), save(), save(), save(), go(), save(), save() (+31 more)

### Community 4 - "App.tsx"
Cohesion: 0.11
Nodes (30): react@^19.3.1, react-router@^8.5.4, react, react-router, App(), Boot(), Guest(), qc (+22 more)

### Community 5 - "ui.tsx"
Cohesion: 0.14
Nodes (21): cx, DOT, SIZE, SkeletonRows(), Spinner(), STATUS_TONE, TONE, Tone (+13 more)

### Community 6 - "package.json"
Cohesion: 0.13
Nodes (21): dependencies, clsx@^2.1.1, @fontsource-variable/manrope@^5.3.2, @fontsource-variable/space-grotesk@^5.3.1, @hookform/resolvers@^7.0.13, qrcode.react@^4.2.0, react-dom@^19.3.1, react-hook-form@^7.93.0 (+13 more)

### Community 7 - "Status"
Cohesion: 0.17
Nodes (17): Badge(), Status(), hm(), time(), Attendance(), deviceId(), PunchButton(), punch() (+9 more)

### Community 8 - "compilerOptions"
Cohesion: 0.10
Nodes (19): compilerOptions, allowArbitraryExtensions, allowImportingTsExtensions, erasableSyntaxOnly, jsx, lib, module, moduleDetection (+11 more)

### Community 9 - "Claims.tsx"
Cohesion: 0.12
Nodes (14): @tanstack/react-query@^5.108.7, @tanstack/react-query, Opt, DAYS, NTH, Off, Shift, CATS (+6 more)

### Community 10 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, erasableSyntaxOnly, lib, module, moduleDetection, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 11 - "AGENTS.md — HRMS frontend"
Cohesion: 0.14
Nodes (13): 0. Required tool: graphify (mandatory), 1.1 Never delete working screens, components or logic to make something pass, 1.2 The backend contract is owned by the backend, 1.4 Design rules (agreed with the owner), 1.5 Data and secrets, 1. Hard rules, 2. Stack, 3. Layout (+5 more)

### Community 12 - "toast.tsx"
Cohesion: 0.16
Nodes (12): lucide-react@^1.89.0, zustand@^5.1.0, lucide-react, zustand, T, Toasts(), useToasts, Data (+4 more)

### Community 13 - "devDependencies"
Cohesion: 0.15
Nodes (13): devDependencies, oxlint@^1.94.0, tailwindcss@^4.3.5, @types/node@^26.6.6, @types/react@^19.3.0, @types/react-dom@^19.3.0, typescript@~7.0.2, oxlint (+5 more)

### Community 14 - "@tailwindcss/vite"
Cohesion: 0.29
Nodes (6): @tailwindcss/vite@^4.3.5, vite@^8.4.0, @vitejs/plugin-react@^6.3.0, @tailwindcss/vite, vite, @vitejs/plugin-react

### Community 15 - ".oxlintrc.json"
Cohesion: 0.33
Nodes (5): plugins, rules, react/only-export-components, react/rules-of-hooks, $schema

### Community 16 - "scripts"
Cohesion: 0.40
Nodes (5): scripts, build, dev, lint, preview

### Community 17 - "React + TypeScript + Vite"
Cohesion: 0.50
Nodes (3): Expanding the Oxlint configuration, React Compiler, React + TypeScript + Vite

## Knowledge Gaps
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `api()` connect `api` to `Button`, `Card`, `Employees.tsx`, `App.tsx`, `ui.tsx`, `Status`, `Claims.tsx`, `toast.tsx`?**
  _High betweenness centrality (0.196) - this node is a cross-community bridge._
- **Should `Button` be split into smaller, more focused modules?**
  _Cohesion score 0.08561643835616438 - nodes in this community are weakly interconnected._
- **Why does `react` connect `App.tsx` to `Button`, `Card`, `Employees.tsx`, `api`, `ui.tsx`, `package.json`, `Status`, `Claims.tsx`, `toast.tsx`?**
  _High betweenness centrality (0.053) - this node is a cross-community bridge._
- **Should `Card` be split into smaller, more focused modules?**
  _Cohesion score 0.0886615515771526 - nodes in this community are weakly interconnected._
- **Why does `@tanstack/react-query` connect `Claims.tsx` to `Button`, `Card`, `Employees.tsx`, `api`, `App.tsx`, `ui.tsx`, `package.json`, `Status`, `toast.tsx`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **Should `Employees.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.10520487264673312 - nodes in this community are weakly interconnected._
- **Should `api` be split into smaller, more focused modules?**
  _Cohesion score 0.06097560975609756 - nodes in this community are weakly interconnected._
