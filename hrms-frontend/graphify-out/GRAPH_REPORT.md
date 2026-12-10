# Graph Report - hrms-frontend  (2026-12-10)

## Corpus Check
- 44 files · ~23,855 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 306 nodes · 871 edges · 16 communities (15 shown, 1 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 11 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 15|Community 15]]

## God Nodes (most connected - your core abstractions)
1. `api()` - 29 edges
2. `useCan()` - 28 edges
3. `Button()` - 26 edges
4. `toast` - 24 edges
5. `Card()` - 23 edges
6. `cx` - 23 edges
7. `Field()` - 22 edges
8. `Input()` - 20 edges
9. `ErrorText()` - 20 edges
10. `Modal()` - 18 edges

## Surprising Connections (you probably didn't know these)
- `Boot()` --calls--> `useAuth`  [EXTRACTED]
  src/App.tsx → src/lib/auth.ts
- `RequireAuth()` --calls--> `useAuth`  [EXTRACTED]
  src/App.tsx → src/lib/auth.ts
- `Guest()` --calls--> `useAuth`  [EXTRACTED]
  src/App.tsx → src/lib/auth.ts
- `Shell()` --calls--> `cx`  [EXTRACTED]
  src/layout/Shell.tsx → src/components/ui.tsx
- `Shell()` --calls--> `useAuth`  [EXTRACTED]
  src/layout/Shell.tsx → src/lib/auth.ts

## Import Cycles
- None detected.

## Communities (16 total, 1 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.08
Nodes (40): Flow, RULE, Step, TYPES, blank, LT, Comp, SalaryRevision() (+32 more)

### Community 1 - "Community 1"
Cohesion: 0.06
Nodes (33): dependencies, clsx, @fontsource-variable/manrope, @fontsource-variable/space-grotesk, @hookform/resolvers, lucide-react, qrcode.react, react (+25 more)

### Community 2 - "Community 2"
Cohesion: 0.11
Nodes (22): GmLogo(), PasswordInput(), api(), ApiError, csrf(), Opts, refreshSession(), uploadFile() (+14 more)

### Community 3 - "Community 3"
Cohesion: 0.08
Nodes (33): ConfigIndex(), Configuration(), TABS, Perm, Role, Roles(), SCOPES, User (+25 more)

### Community 4 - "Community 4"
Cohesion: 0.10
Nodes (19): compilerOptions, allowArbitraryExtensions, allowImportingTsExtensions, erasableSyntaxOnly, jsx, lib, module, moduleDetection (+11 more)

### Community 5 - "Community 5"
Cohesion: 0.16
Nodes (16): PageHeader(), Spinner(), download(), qs(), inr(), monthLabel(), FILES, PayrollRun() (+8 more)

### Community 6 - "Community 6"
Cohesion: 0.12
Nodes (25): ErrorText(), Pager(), Status(), Textarea(), hm(), time(), today(), Attendance() (+17 more)

### Community 7 - "Community 7"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, erasableSyntaxOnly, lib, module, moduleDetection, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 8 - "Community 8"
Cohesion: 0.14
Nodes (12): EXAMPLE, LABEL, Setting, SettingCard(), T, Toasts(), useToasts, openSigned() (+4 more)

### Community 9 - "Community 9"
Cohesion: 0.33
Nodes (5): plugins, rules, react/only-export-components, react/rules-of-hooks, $schema

### Community 10 - "Community 10"
Cohesion: 0.33
Nodes (5): AGENTS.md — HRMS frontend, Commands, Hard rules, Layout, Project graph

### Community 11 - "Community 11"
Cohesion: 0.50
Nodes (3): Expanding the Oxlint configuration, React Compiler, React + TypeScript + Vite

### Community 15 - "Community 15"
Cohesion: 0.20
Nodes (10): Flows(), titleCase(), Anom, Anomalies(), Audit(), Kind, KINDS, Log (+2 more)

## Knowledge Gaps
- **145 isolated node(s):** `$schema`, `plugins`, `react/rules-of-hooks`, `react/only-export-components`, `name` (+140 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `useCan()` connect `Community 3` to `Community 0`, `Community 2`, `Community 5`, `Community 6`, `Community 8`, `Community 15`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Why does `api()` connect `Community 2` to `Community 0`, `Community 3`, `Community 5`, `Community 6`, `Community 8`, `Community 15`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Why does `Button()` connect `Community 0` to `Community 2`, `Community 3`, `Community 5`, `Community 6`, `Community 8`, `Community 15`?**
  _High betweenness centrality (0.013) - this node is a cross-community bridge._
- **What connects `$schema`, `plugins`, `react/rules-of-hooks` to the rest of the system?**
  _145 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.08333333333333333 - nodes in this community are weakly interconnected._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.058823529411764705 - nodes in this community are weakly interconnected._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.11051693404634581 - nodes in this community are weakly interconnected._