# Decisions

Every decision not covered by `docs/SPEC.md`. One entry per decision: problem, options, choice, reason.

## 2026-10-17 — Repository root is this directory (`farol`), package name is `revscope`

- **Problem:** the spec shows a `revscope/` root, but the workspace handed over is an empty directory called `farol`.
- **Options:** create a nested `revscope/` folder; use the current directory as the root.
- **Choice:** the current directory is the repository root; the npm package and binary are named `revscope`.
- **Reason:** a nested folder would make the action path (`$GITHUB_ACTION_PATH/../dist/cli.js`) and CI awkward; the directory name does not leak into any output.

## 2026-10-17 — Pin TypeScript 6.0.x instead of the latest 7.x

- **Problem:** `npm view typescript` returns 7.0.2, the native (Go) port. Its npm package only exposes `unstable/*` entry points and no classic `ts.createProgram`/`ts.createSourceFile` API. typescript-eslint also requires `typescript <6.1`.
- **Options:** TS 7 unstable API; TS 6.0.x classic API.
- **Choice:** `typescript@6.0.3`, exact version, as a runtime dependency.
- **Reason:** the spec relies on the compiler API (program, module resolution, scanner, checker). 6.0 is the latest release with that API.

## 2026-10-17 — Bundle every dependency (including TypeScript) into `dist/cli.js`

- **Problem:** the action runs `node dist/cli.js` from a checkout of this repository, without `npm install`.
- **Options:** commit `node_modules`; bundle everything.
- **Choice:** tsup bundles all dependencies; a banner defines `require`, `__filename` and `__dirname` for the CommonJS parts of TypeScript.
- **Reason:** a single self-contained file is the only way the composite action can run without installing. The file is large (~10 MB) because of TypeScript; that is accepted.

## 2026-10-17 — The analysis never loads TypeScript lib files (`noLib`, `types: []`)

- **Problem:** building a full program loads `lib.*.d.ts` and every `@types` package, which is slow and, once bundled, the lib files are not shipped.
- **Options:** keep the project's options untouched; override `noLib`/`types`.
- **Choice:** after parsing the project tsconfig, override `noLib: true`, `types: []`, `noEmit: true`. Module resolution options (`paths`, `baseUrl`, `moduleResolution`, `customConditions`, …) are kept exactly as configured.
- **Reason:** the analysis needs syntax, module resolution and alias symbol resolution only; none of them depend on lib files or ambient `@types`.

## 2026-10-17 — Line normalization: trim, drop one trailing comma, collapse whitespace runs

- **Problem:** the spec says removed/added pairs that differ "only by trailing comma or spaces" are unchanged, without defining "spaces".
- **Options:** remove all whitespace; collapse runs of whitespace to one space and trim.
- **Choice:** trim, drop one trailing comma, collapse internal whitespace runs to one space. Pairs are matched greedily in order inside each hunk.
- **Reason:** removing all whitespace would equate `return x` with `returnx`; collapsing is the conservative reading (fewer lines treated as unchanged).

## 2026-10-17 — git output is made independent of user configuration

- **Problem:** user/system git config (`diff.noprefix`, `diff.algorithm`, `core.quotePath`, colors) changes diff output and would make results machine-dependent.
- **Choice:** every call passes `-c core.quotePath=false -c diff.noprefix=false -c color.ui=false`, and diffs use `--no-ext-diff --no-textconv --diff-algorithm=myers --src-prefix=a/ --dst-prefix=b/ -M`. `LC_ALL=C` keeps messages in English.
- **Reason:** deterministic output is a spec requirement.

## 2026-10-17 — Scenario fixtures share a base app

- **Problem:** the spec wants `fixtures/<scenario>/{base,head}` and also one minimal base app reused by scenarios.
- **Choice:** `test/fixtures/_base-app/` is committed first in every scenario, then `<scenario>/base/` (optional overlay), then `<scenario>/head/` plus `deleted.txt` on a `feature` branch. Commits use fixed identity and dates, so SHAs in golden files are stable.
- **Reason:** avoids 20 copies of the same app while keeping the base/head layout of the spec.

## 2026-10-17 — `git log --first-parent` commits as an opt-in for `history`

- **Problem:** a real frontend merges PRs by squash: `git log --merges --first-parent master` returns nothing in the last 90 days, so `history` as specified would analyze zero PRs.
- **Options:** keep merge commits only; detect squash commits by message; opt-in flag.
- **Choice:** default stays merge commits (spec). `history --first-parent` analyzes every first-parent commit against its first parent, which is exactly one squashed PR per commit.
- **Reason:** keeps the specified default and makes the command useful on squash-merge repositories without guessing from commit messages.

## 2026-10-17 — Configuration semantics

- **Problem:** the spec gives an example configuration but not the defaults, the base directory of paths, or how `--config` is resolved.
- **Choice:**
  - Unknown keys are errors (catches typos). `tsconfig` defaults to `tsconfig.json`, `routes.adapter` to `react-router`, `exclude` to `[]`, each role to the example's globs (without the project-specific `src/styles/global.css` in `global`). `routes.file` is required.
  - Every path in the configuration is relative to the project directory (`--cwd`, default: process cwd). `--config` is also resolved against it when relative.
  - `exclude` only removes files whose role would be barrel, i18n or source. Globals and the routes file are never excluded (fail closed); tests and stories keep their role.
- **Reason:** a monorepo app (like a real frontend we tested) has its project directory below the git root, and an external config file must still describe paths inside the project.

## 2026-10-17 — Paths: repo-relative in output, project-relative for configuration globs

- **Problem:** git reports paths relative to the repository root; config globs are written relative to the project. In a monorepo they differ.
- **Choice:** every path in the output is repo-relative (what reviewers see in the PR). Roles are computed on the project-relative path. Changed files outside the project directory are analyzed as `source` when they are part of the project's import graph (e.g. a workspace package resolved through `node_modules` symlinks) and otherwise listed as `excluded` with reason `outside-project`.
- **Reason:** a PR that only touches another app of the monorepo must not make this project `touches-existing`, while shared packages the app imports must still count.

## 2026-10-17 — Type-only imports are excluded from the reach graph (spec requirement, recorded as asked)

- **Problem:** the spec asks to record this decision explicitly.
- **Choice:** `import type …`, `import { type A } …` when every specifier is type-only, `export type … from` and `export { type A } from` create no edge. An `import { A }` without the `type` keyword always creates an edge, even if `A` turns out to be an interface.
- **Reason:** type-only imports are erased by every TypeScript emitter and bundler, so they cannot change runtime behavior. Detecting semantically type-only imports (no `type` keyword) would remove more edges; that is the less conservative direction, so revscope sticks to the syntax.

## 2026-10-17 — Barrel precision through the type checker, with "barrel" edges

- **Problem:** a named import through a barrel must point at the declaring module (scenario 14), but a change to the barrel itself must still reach its importers.
- **Choice:** for each value binding, `checker.getAliasedSymbol` follows every alias (`export { x } from`, `export *`, `import x; export { x }`, default re-exports) to the declaration; the edge goes to the declaring file. The importer also gets a `barrel` edge to the module it imported through. During reach, `barrel` edges are followed only from the changed barrel itself (or from barrels re-exporting a changed re-export-only module). `import * as ns` and `import "./barrel"` keep a normal edge to the barrel, which reaches everything it re-exports. When the checker cannot follow a binding, the edge goes to the imported module (conservative).
- **Reason:** uses the compiler's own alias resolution instead of reimplementing export tables, and keeps changed barrels visible.

## 2026-10-17 — Resolution details not covered by the spec

- **Choice:**
  - Specifiers resolved by the compiler to a file inside the repository and outside `node_modules` are project modules (workspace packages included, through real paths). Everything else the compiler resolves is an external package.
  - Non-TS files (CSS, SVG, images…) are not resolved by the compiler; revscope looks them up relative to the importer, through `paths` and through `baseUrl`. Query suffixes (`?react`, `?raw`) are stripped.
  - An unresolved specifier is a diagnostic only when it points into the project (relative, absolute, `paths` alias, or the first segment exists under `baseUrl`); unresolved bare specifiers are packages without types.
  - `require("x")` and `import x = require("x")` with a literal create edges. `import.meta.glob(...)` is reported as a non-literal import.
  - Module resolution uses the head tsconfig; for a solution-style tsconfig (`files: []` + `references`), the referenced config that includes the routes file is used.
  - tsconfig `include` globs are expanded with the compiler's internal `ts.matchFiles` (TypeScript's exact semantics, over the git tree). TypeScript is pinned, so the internal API cannot change under us; a missing function fails with a clear message.
- **Reason:** follow the compiler wherever it has an answer; fail closed where it has none.

## 2026-10-17 — The react-router adapter is written in M3, the `routes` command in M4

- **Problem:** the M3 acceptance criterion (scenarios 14–16 via `impact`) needs the route table, which is M4.
- **Choice:** M3 includes the adapter (object and JSX forms) because `impact` cannot exist without it; M4 adds the `routes` command, dynamic-route diagnostics tests and the expected base table.
- **Reason:** the milestone order is kept for acceptance; only the code dependency moved earlier.

## 2026-10-17 — The project is read from git objects, not from the working tree

- **Problem:** `history` analyzes old commits and `analyze` receives refs; the working tree may be at another commit.
- **Choice:** the head program is built over an in-memory file system of the head tree (one `git ls-tree` plus one `git cat-file --batch` for every TS/JS/JSON file). Paths inside `node_modules` (never committed) fall back to the disk. `routes`/`impact` without `--ref` read the working tree.
- **Reason:** results depend only on the refs, which is what makes `history` correct and outputs reproducible.

## 2026-10-17 — Route table details not covered by the spec

- **Choice:**
  - A route records `modules`: every project module or package its own definition references (`element` tree, `Component`, `lazy` imports, `errorElement`, `ErrorBoundary`, `HydrateFallback`). `entry` is the innermost component of `element` (children before the wrapper tag and its attributes), so `<Suspense fallback={<Spinner/>}><Page/></Suspense>` has entry `Page`; `Component` wins over `element`, which wins over `lazy`. Reach anchors are `modules` plus `layouts`; additivity compares key, entry, layouts and modules.
  - Components from packages (e.g. `<Navigate/>`) are recorded as `package:<specifier>`; they are not dynamic.
  - Supported beyond the spec, because they are statically decidable in the routes file: local `const` arrays/objects/strings, `React.lazy(() => import("…"))` constants (any call wrapping a function with one literal `import()`), `lazy` methods and RR7 `lazy` objects, `useRoutes`, `createStaticRouter`, `createRoutesFromChildren`, JSX fragments among routes.
  - Unsupported (dynamic): imported route arrays, spreads, computed paths/index flags/keys, components declared in the routes file, computed element content, non-literal lazy imports, routes inside `.map`, files without any route table, syntax errors. Routes that can still be read are kept in the table so reviewers see them; the PR is `unknown` anyway.
  - Exported arrays are route tables only when every object has a route key (`path`, `index`, `element`, `Component`, `lazy`, `children`), so `export const NAV = [{ label }]` is ignored.
  - Index routes use the `(index)` key segment; pathless routes without a component use `(layout)`.
- **Reason:** cover the common centralized-routes idioms without guessing; everything else fails closed.

## 2026-10-17 — Classification details not covered by the spec

- **Choice:**
  - "Existing routes" are head routes whose key exists in the base table (the head table itself when the routes file did not change). `routes.affected` only lists existing routes: new routes cannot have existing behavior.
  - Affected entries group, per route, one shortest chain per non-additive file (`via: [{ file, chain }]`). Base routes removed or changed by a non-additive routes file are affected with the chain `[routesFile]`.
  - A dynamic route makes the PR `unknown` even when the routes file did not change (the spec says any dynamic construct does): without a complete table, no file can be called unreachable.
  - "Unresolved import involving a changed file": the importer is a changed file, or the specifier points (relative or `paths` alias, without extension probing) at a path the PR deleted or renamed away. Pre-existing unresolved imports elsewhere are listed in diagnostics but do not change the class.
  - Parse errors: syntax diagnostics of changed files in the head program, plus invalid JSON in changed i18n files. All head parse errors go to `diagnostics.parseErrors`.
  - An i18n file that is not JSON cannot satisfy the i18n rule (non-additive). A routes file that is renamed is a renamed existing file (non-additive).
  - The base route table is extracted with the head compiler options over the base tree (a tsconfig change is global anyway).
  - `files[].additive` is present only for modified routes, barrel and i18n files.
  - `timingsMs` comes from an injected monotonic clock; it is the only machine-dependent field in production. Golden tests inject a constant clock (all timings 0) and replace SHAs by `<base>`/`<head>` placeholders; determinism is tested byte for byte by running the same analysis twice.
  - Paths given with `--coverage`, `--eslint` and `--out` are relative to the current directory; `signals.*` in the configuration are relative to the project directory.
- **Reason:** fail closed, keep the output explainable, and keep golden files stable when unrelated fixture details change.

## 2026-10-17 — Signal details not covered by the spec

- **Choice:**
  - Coverage only looks at code files (`.ts/.tsx/.js/.jsx/.mts/.cts/.mjs/.cjs`, not `.d.ts`) with role `source` and status added or modified (as the spec says; renamed files are left out). A CSS or SVG source file would otherwise count every line as uncovered.
  - Uncovered ranges group strictly consecutive line numbers.
  - Report paths: absolute paths are canonicalized with `realpath` when the file exists (macOS `/var` vs `/private/var`, symlinked checkouts) and made relative to the repository root; paths outside the repository are ignored; relative paths are relative to the project directory.
  - Lint counts findings on added lines of every changed file (any role); messages without a line, or on other lines or files, are context. ESLint `severity: 0` is ignored; fatal parse errors get the rule name `(fatal)`. Findings are sorted error first, then path, line, rule; at most 50, with `omittedFindings`.
  - Suppressions: every changed code file is scanned (tests included). Comments are found with the TypeScript scanner's comment-trivia functions (`getLeadingCommentRanges`/`getTrailingCommentRanges`) applied to every token of the parsed file, skipping string, template, regex and JSX-text tokens; `as any` and `: any` are found on the AST (`AsExpression` with an `any` type; an `any` type that is the direct annotation of a declaration). A raw token-by-token scan cannot tell regex, template continuation and JSX text apart without the parser, which the parser-driven scan does.
  - A missing report is `not-provided` with a message saying where it was looked for; an unreadable or malformed one is `error`.
- **Reason:** precise numbers where the format allows, never a false "approved".

## 2026-10-17 — Report layout and language

- **Choice:**
  - Signals are top-level list items with nested lists (a bold line right after a list item would be swallowed by the item in GitHub markdown).
  - Labels, class descriptions and reason names are Portuguese (`src/report/strings.ts`); reason details stay in English because they are data of the JSON output (and the tool is open source). The reason code is shown next to its Portuguese name so the JSON and the comment can be matched.
  - Text from the JSON is HTML-escaped and backticks are replaced, so JSX in a detail cannot break the comment.
  - Truncation: lists are rendered with at most 50 items each; if the comment exceeds 60,000 characters the limit drops (20, 10, 5, 2, 1, 0) and a note says the full list is in the JSON. A final hard cut keeps the marker if even that is too long.
  - The commit in the footer is the first 12 characters of the head SHA.
- **Reason:** readable on GitHub, safe to embed, always under the API limit.

## 2026-10-17 — `history` output and signals

- **Choice:** one `<sha>.json` per analyzed commit plus `summary.json` (`branch`, `since`, `mode`, `total`, `failed`, `byClass`, and per commit `sha`, `firstParent`, `date`, `subject`, `classification`, `file`, `error`), oldest first. History never passes coverage or ESLint reports (the configured report files describe the working tree, not old commits), so those signals are `not-provided`; suppressions and modified tests are computed from each diff. A failed analysis is counted as `unknown` (and in `failed`) and does not stop the run. Progress goes to stderr.
- **Reason:** history is for measuring the classifier over time; mixing in reports of another commit would be wrong.

## 2026-10-17 — GitHub comment, action and example workflow

- **Choice:**
  - `comment` finds the first PR comment whose body starts with `<!-- revscope -->`, PATCHes it (or POSTs a new one), follows `Link: rel="next"` pagination with `per_page=100`, honors `GITHUB_API_URL` (GitHub Enterprise), and adds a hint to every HTTP error (401 token, 403 permission/forks, 404 repo/PR, 422 content). Ticked feedback boxes are copied by label into the new body, always (not only when the commit changed, since copying is harmless when it did not); when the merged body equals the current one, no request is sent. Missing token/repo or a bad `--pr` are usage errors (exit 1); HTTP failures exit 2.
  - The composite action passes inputs through environment variables (never `${{ }}` inside the script) and builds an argument array for `node $GITHUB_ACTION_PATH/../dist/cli.js`.
  - Fixes to the example workflow so it works and never blocks: `persist-credentials: false`; `npm ci`, tests, ESLint and analyze are `continue-on-error`; Vitest flags `--coverage.enabled --coverage.reporter=json --coverage.reportsDirectory=coverage`; ESLint runs once on all changed files (`mapfile` instead of `xargs`, which can split the list and overwrite the report) with `--no-error-on-unmatched-pattern`; the base SHA goes through `env`; the analyze step passes `coverage`/`eslint` explicitly; upload with `if: !cancelled()`, `overwrite: true` (re-runs); the comment job runs `if: !cancelled()`, is `continue-on-error` (fork PRs get a read-only token), and sets up Node 22 without the npm cache (it has no checkout, hence no lockfile); a `concurrency` group per PR avoids racing comment updates.
  - The tool's own CI (`.github/workflows/ci.yml`) builds and fails when `git diff dist/` is not empty, then runs typecheck, lint and tests on Node 22 and 24.
- **Reason:** the spec asks to correct the example so it actually works, keeping the two-job security model.

## 2026-10-17 — Route trees split across modules (found on a real frontend)

- **Problem:** a real-world frontend builds its router from a route array imported from another module (and spread), whose routes use paths from an `as const` object in a constants module, template paths built from those constants and lazy functions from a third module, some memoized (`() => (cache ??= load())`). With a single-file adapter every PR would be `unknown`.
- **Options:** document it as unsupported (always `unknown`); follow imports inside the adapter.
- **Choice:** the adapter input gets `read(file)` and `resolve(specifier, fromFile)`. The adapter follows, through imports and re-exports (`export const`, `export { a as b }`, `export { x } from`, `export *`, `export default`), constant strings, template literals with constant parts, properties of constant objects, imported route arrays (also when spread) and imported lazy functions, following calls to helpers when a lazy function has no `import()` itself. Anything else stays dynamic. `RouteTable.sources` lists the files read, the base table is recomputed when any of them changed, and the base tree is fully prefetched for that.
- **Choice (roles):** only `routes.file` gets the routes rule by default; other source modules of the table stay `source` (a change there is `touches-existing`). The optional `routes.extraFiles` globs let a team declare modules that only define routes; they then get the routes rule. Opt-in because a constants module may also feed existing code (navigation built from the same object), where a pure addition can change behavior.
- **Choice (imports in routes files):** the routes rule ignores removed lines of an import declaration when the head still imports the same module with every binding of the base declaration (`import { a }` → `import { a, b }`). Table changes are reported once, against `routes.file`.
- **Choice (monorepo globals):** `roles.global` globs may name files above the project directory (`../../pnpm-lock.yaml`).
- **Reason:** "add support if small" (M10); the extension stays inside the adapter, the only extension point, and every default remains fail-closed.

## 2026-10-17 — HTML report and key findings (request after v0)

- **Problem:** the JSON is hard to read by people; the user asked for a readable HTML that points out the main issues programmatically.
- **Choice:** `revscope html --in <json> [--out <file>]` renders a self-contained page (inline CSS, no scripts, no network). `src/report/findings.ts` derives ranked findings (alta/média/baixa) from the JSON only; thresholds are constants (`COVERAGE_HIGH` 50%, `COVERAGE_MEDIUM` 80%, `WIDE_IMPACT_ROUTES` 10). Wide-impact files are grouped in one finding. The coverage finding uses the files present in the coverage report, and files missing from it are a separate finding, because on the real frontend 56 missing files (types/consts/i18n excluded by the Vitest preset) turned 99.4% into 64.7%. The JSON and its totals are unchanged (the spec's rule still counts missing files as uncovered). Paths are shortened with the dominant app directory of the monorepo. Texts live in `src/report/strings.ts`.
- **Reason:** a reviewer must see the real problems first; a number driven by deliberately excluded files would hide them.

## 2026-10-17 — Outputs in English (overrides the spec)

- **Problem:** the spec asked for the PR comment in Portuguese; the user then asked for code and every output, HTML included, to be in English.
- **Choice:** all user-facing text (PR comment, HTML report, key findings, reason labels) is English, still centralized in `src/report/strings.ts`. The feedback checkbox labels changed accordingly, so comments created before this change are not matched by label when preserving ticks.
- **Reason:** explicit request of the user; the project will be open source.

## 2026-10-17 — Dependencies are a category of their own

- **Problem:** the user asked for dependency changes to be treated specially: list changed packages with the bump, added and removed ones, in the JSON and in a dedicated HTML tab; a major bump or a removal is critical, patch/minor/added are not.
- **Choice:**
  - New roles `manifest` and `lockfile`, assigned before the configured globs: a `package.json` of the project, of a directory above it, or of a workspace package that contains import-graph nodes; a known lockfile in the project or above it. This replaces "package.json / lockfiles are global" from the example configuration.
  - New `dependencies` block in the output (`manifests`, `lockfiles`, `changes`, `summary`) and reason codes `dependency-critical`, `manifest-changed`, `lockfile-only-change` (effect `global`) and `dependency-changed`, `lockfile-changed` (`info`).
  - Critical: removed; major; 0.x minor and 0.0.x patch (caret ranges treat them as breaking); versions that cannot be compared; moved out of `dependencies`/`peerDependencies`. Not critical: added, minor, patch, downgrades within a major (flagged), range-only and `workspace:`/`catalog:` changes, moves into runtime sections.
  - Fail closed around the manifest: any other field change (`exports`, `scripts`, `overrides`, `engines`…), an added/deleted manifest, or a lockfile change with no manifest dependency change stays `global`.
  - Versions are compared with a small dependency-free parser (lowest version of a range). Lockfiles are not parsed (no YAML dependency).
- **Reason:** dependency changes are the riskiest kind of "global" change, and the most common harmless one; separating them keeps patch/minor bumps from drowning the signal while major bumps and removals stand out.

## 2026-10-17 — `ignore` globs

- **Problem:** the user asked for a way to suppress some files from the analyses, with glob patterns.
- **Choice:** `ignore` in the configuration and `--ignore <glob...>` (analyze, history). Matched against the project-relative and the repo-relative path; matching changed files are removed right after the diff, before roles, classification, dependencies and signals, and are listed in the new `ignoredFiles` output field. They remain part of the import graph (they still exist in the code). `exclude` keeps its narrower meaning.
- **Reason:** generated files, lockfiles of unrelated tools or vendored code should be silenced explicitly and visibly.

## 2026-10-17 — `.footprint.json` for every CLI parameter

- **Problem:** the user asked for every CLI parameter to be settable in a `.footprint.json` at the root.
- **Choice:** looked up from the current directory up to the repository root (first directory with `.git`), or given with `--footprint <file>`. Top-level keys are the global flags, one object per command (camelCase). Validated with zod, unknown keys rejected. Command-line flags win (commander's option value source), footprint values replace defaults, paths are relative to the file, and without `cwd` the project directory is the footprint's directory. Required flags (`--base`, `--head`, `--in`, `--pr`, `--since`, impact's file) are validated after merging, with an error that names the footprint key. It holds CLI parameters only; the analysis configuration stays in `revscope.config.json` (referenced by `config`).
- **Reason:** one place for team defaults; explicit flags still override for one-off runs.

## 2026-10-17 — Single-page HTML and links to the GitHub diff

- **Problem:** tabs read as several pages; the user wants one page that works as a single downloaded file, and every file cited to link to its diff on GitHub, with line ranges when possible.
- **Choice:** the report is one scrolling page with a sticky bar of section anchors (still no external resources). Links (HTML and PR comment): changed files (including ignored ones, which are still in the PR diff) → `pull/<n>/files#diff-<sha256(path)>`, ranges → `…R<start>-R<end>` (`L` for deleted files); files outside the diff → `blob/<head>/<path>#L<a>-L<b>`. The PR number is a new nullable `pr` output field (`--pr`, or the GitHub Actions event file); without it, the compare view `compare/<merge-base>...<head>` is used (same anchors). Without `repo`, no links. `GITHUB_SERVER_URL` supports GitHub Enterprise.
- **Reason:** reviewers jump from a finding straight to the lines in the PR.

## 2026-10-17 — Route graphs in the HTML report (Mermaid from a CDN)

- **Problem:** the user wants the Routes section to list every changed route and, on click, show a graph of the changes (Mermaid or similar). External dependencies are acceptable as long as the report stays a single file.
- **Choice:** one collapsible row per changed route (affected and new). Its diagram is a Mermaid flowchart generated from the `via` chains of the JSON (`src/report/route-graph.ts`, pure): route → modules → changed files, new files and modified files colored, `click` links to GitHub, at most 30 chains drawn. Mermaid `11.4.1` (exact version) is imported from jsDelivr by a module script only when a row is opened; the text chains below each diagram keep the page usable offline. This is the only script and the only external resource of the report.
- **Reason:** a graph explains "why is this route affected" at a glance; lazy loading keeps a 40-route report fast.

## 2026-10-17 — Routes section: pages first, layouts grouped

- **Problem:** pathless wrapper routes (providers, layouts, error boundaries) share the URL of their parent, so the same path (`/org/:orgId`) appeared many times.
- **Choice:** affected and added routes carry `hasChildren` in the output (a route whose key prefixes another route key). The HTML lists pages (routes without children) first and groups layouts in a collapsed "Affected layouts and wrappers" block; the key is shown only when two listed routes share a path (always on hover).
- **Reason:** the list should match the screens someone has to test; wrappers already appear in their pages' graphs.

## 2026-10-17 — Risk from centrality (overrides "no numeric scores" of the spec)

- **Problem:** the user asked to compute the risk of each change from the centrality of each item in the graph (who uses it). The original spec excluded numeric scores from v0.
- **Choice:** `src/classify/risk.ts` (pure) computes, for each changed code file, direct importers, transitive dependents (reverse reach, with the same barrel rule as the affected routes), centrality (dependents / (nodes − 1)), existing pages and routes reached, and a level: high (≥ 50% of the pages or ≥ 10 pages), medium (some page, ≥ 10 dependents, new code in existing pages, deleted files), low (additive, unused). The numbers are explainable counts, not an opaque weighted score; the level never changes the classification. Output: `risk` block; HTML: Risk section and stat; PR comment: risk summary with the non-low files; key findings: high/medium risk replace the earlier "wide impact" finding.
- **Reason:** explicit request; counts keep the risk explainable and testable.

## 2026-10-17 — Coverage-only ignore

- **Problem:** teams do not want to test constants or types, but still want to see those files in routes and risk.
- **Choice:** `signals.coverageIgnore` (configuration), `--coverage-ignore` (CLI) and `analyze.coverageIgnore` (footprint), matched like `ignore`. Matching files are skipped by diff coverage only and listed in `signals.coverage.ignoredFiles`.
- **Reason:** distinct from `ignore`, which removes a file from every analysis.

## 2026-10-17 — Security signals: static analysis and vulnerable dependencies

- **Problem:** the user asked for static security analysis and for CVEs in added or changed dependencies; between reading an audit report and querying OSV.dev from the analysis, they chose the report.
- **Choice:**
  - `signals.security` (`src/signals/security.ts`): AST rules on added lines of changed code files, tests/stories/excluded skipped — XSS sinks, `eval`/`Function`, string timers, `document.write`, `postMessage` to `*`, known credential formats and high-entropy strings assigned to secret-like names, `javascript:` URLs, `target="_blank"` without `rel`, plain-HTTP URLs (localhost, w3.org namespaces and example domains allowed). Regular expressions are used only on string literal values (token formats), never to understand code.
  - `signals.vulnerabilities` (`src/signals/audit.ts`): reads `npm audit --json` (npm 7+) or `pnpm audit --json` (`--audit`, `signals.audit`, `analyze.audit`, action input `audit`). Advisories are kept when they affect a package the PR added, updated or moved (direct) or a package reachable from it (npm `via` links, pnpm finding paths); the whole report is summarized by severity. `analyze` stays offline: the workflow runs the audit in the job that already installs dependencies.
  - Signals never change the class; key findings: critical/high vulnerabilities and high SAST findings are high, the rest medium/low; a missing audit report is "not verified".
- **Reason:** keeps the analysis deterministic and offline while covering the two risks the user named.

## 2026-10-17 — Module tree of pages; pages instead of routes in counts

- **Problem:** the user wants a tree view of the routes to see modules, and only cares about the number of pages, not of routes.
- **Choice:** the Routes section offers a List / Tree switch (CSS only). The tree groups pages by URL segments; a segment without a page of its own and with a single child is merged with it (`org/:orgId`); each module shows its number of changed pages and the highest risk below it; top-level modules start open. Hero stat, section badge and the Risk table count pages only (`routesReached` stays in the JSON for compatibility). Route rendering moved to `src/report/html-routes.ts`.
- **Reason:** modules are how the team thinks about the app; pages are what someone has to test.

## 2026-10-17 — Light/dark switch in the HTML report

- **Choice:** colors are tokens; the dark set applies when the system prefers dark unless `<html data-theme="light">`, or when `data-theme="dark"`. A header button switches theme, remembers the choice per viewer in localStorage (wrapped in try/catch; the page works without it) and redraws open Mermaid diagrams with the matching theme.
- **Reason:** user request; the system theme stays the default.

## 2026-10-17 — Backend surface: GraphQL operations and REST endpoints as entry points

- **Problem:** the user asked to apply the same concept and the same JSON protocol to backends (GraphQL and REST), first on graphql-api.
- **Choice:**
  - `surface: "backend"` in the configuration and in the output (`surface` field). Entry points are GraphQL root fields and REST endpoints, stored in `routes` as `RouteEntry` (key = `Query.brand` / `GET /ping`, `modules` = what their resolvers use, `entry` null so the resolver file itself is never an anchor: a resolver file usually serves many operations).
  - New top-level module `src/backend/` and runtime dependency `graphql` (16.11, the official parser: SDL must be parsed with a real parser, as TypeScript is for code).
  - Operation → resolver keys: its own resolver plus the resolvers of every type reachable from its return type (fields, unions, interfaces). Resolver maps are recognized by type names and real field names of the schema.
  - Resolver anchors: identifiers resolved with the type checker to project declarations (type-only declarations, JS expando assignments ignored), same-file helpers followed, `global.X = …` globals mapped to their module (and added as import-graph edges), and `backend.context` for runtime context injection (dependency injection is invisible statically; the mapping is explicit and falls back to every provider).
  - New roles `schema` and `resolvers` with additive rules (member-level SDL diff ignoring descriptions; resolver-level code comparison plus "rest of the file" as items, ignoring comments and added imports). New reason codes `schema-not-additive`, `resolvers-not-additive`, `schema-additive`, `resolvers-additive`, and `type-only-change` (both surfaces).
  - Risk of schema/resolver files uses the number of operations their change affects (nothing imports them).
  - Reports use "operations" instead of "pages" for a backend.
- **Reason:** same protocol and report for both sides of the product; precision comes from the schema and the resolver code instead of file-level imports.

## 2026-10-17 — Imports of types never create edges (supersedes "syntactic type-only only")

- **Problem:** on graphql-api, `import { IGraphqlContext } from '@shared/interfaces'` (no `type` keyword) made an interfaces-only file "affect" 132 operations.
- **Choice:** a named/default import whose symbol is only a type (no value meaning; const enums still count) creates no edge, in both surfaces. This is what TypeScript, swc and esbuild emit: such imports are erased.
- **Reason:** follows the real compiler output; the earlier syntactic rule was a stricter-than-necessary reading.

## 2026-10-17 — "Reviewed files" filter; Signals section renamed Coverage

- **Choice:** the pages/operations section has a "Mark files as reviewed" panel listing the changed files behind the listed pages/operations (with how many each affects), checkboxes and a regular expression. A page/operation disappears when every changed file behind it is reviewed; row labels show "N of M changed files left", module counts and the title follow, empty modules hide. The selection is kept per commit in localStorage (try/catch; works without it). Rows carry `data-files`. The "Signals" section is labeled "Coverage".
- **Reason:** user request: see what is left to review after reviewing some files.

## 2026-10-17 — Merge risk score (0–100) in the overview, recomputed as files are reviewed

- **Choice:** `src/report/merge-score.ts` derives weighted items from the analyze JSON (change reach and centrality per file, coverage gaps, security findings, lint errors, suppressions, removed tests, dependency changes, vulnerabilities, global and unknown reasons) and combines them as `100 × (1 − Π(1 − w))`. High from 60, medium from 30. The HTML embeds each file's weights in the contributors list. The reviewed-files panel now also lists files that add to the score without reaching a page, and it emits a `revscope-reviewed` event. The score script drops reviewed files' items, recomputes, and shows "% of reviewable risk already reviewed" (linear in the weights). Contributors show each file's own risk, which is stable, instead of its marginal share, which rounds to 0 when the score saturates. The score is computed at report time, not stored in the JSON (old JSONs still render; no schema change). The PR comment shows it.
- **Reason:** user request: a prominent score, higher = riskier, that follows the review. The product form is bounded and monotone: adding a risk never lowers it, and reviewing never raises it. It saturates for big PRs on purpose (many unreviewed risky files are still risky), so the linear "reviewed share" is shown next to it. The weights are heuristic and listed in one place to tune.
- **Supersedes:** in part, "no numeric scores", already relaxed for per-file risk levels.

## 2026-10-17 — Reviewed-files panel at the top, with search

- **Choice:** the "Mark files as reviewed" panel moved from the pages/operations section to the overview, right under the merge risk score, open by default (the routes section keeps a link to it). It gained a search box (case-insensitive, space-separated words that must all match the path) that only narrows the list. "Mark shown" / "Unmark shown" act on the files the search shows, and "hide reviewed" hides ticked files. The regular expression still marks files directly.
- **Reason:** user request. The panel drives the score and the remaining pages, so it belongs next to them, and PRs can have well over 100 files to tick.

## 2026-10-17 — `.farol.json` replaces `.footprint.json`; reviewed-files panel above the overview

- **Choice:** the parameters file is `.farol.json` (flag `--farol-file <file>`; module `src/cli/farol-file.ts`). `.footprint.json` is no longer read, and the entries above that mention it refer to the same file under its old name. The "Mark files as reviewed" panel sits between the section bar and the Overview, collapsed by default.
- **Reason:** user correction (the file was meant to be named after the project) and request.

## 2026-10-17 — Go projects: a Go helper (go-helper/) plus src/golang/, same JSON and reports

- **Problem:** the user asked for the same analysis on Go backends (first target: go-service, chi routes). The spec forbids regex, Babel or tree-sitter for code understanding and forbids executing the analyzed code. There is no mature Go parser or type checker in JavaScript.
- **Choice:**
  - **New top-level module `go-helper/`.** A Go program using the standard library only (`go list -deps`, `go/parser`, `go/types`, `go/scanner`). It is built on first use with the local toolchain into the temp directory and cached by source hash. It never runs code of the analyzed module.
  - **What the helper reads.** It exports the base and head trees (`git archive`) and type-checks them offline (`GOPROXY=off`, `CGO_ENABLED=0`, `GOWORK=off`). It prints:
    - **Top-level declarations** with a hash of their tokens. Comments and formatting do not count. A `core` hash leaves out route registration calls.
    - **Reference edges** between declarations. Interface method calls go to every project type implementing the interface. A type depends on its methods. A method reading its own receiver's fields is not a use of its type.
    - **Entry points:** chi routes (with `Route`, `Group`, `Mount`, `With`, `Use`, prefixes, and router-taking functions followed from their callers) and net/http `Handle`/`HandleFunc`. Each `main` package that registers no route becomes `RUN <dir>`.
  - **New module `src/golang/` (pure).** It computes the impact of each changed Go file declaration by declaration, with the existing `BackendFileImpact` (plus file chains). The classifier uses that impact for `source` files.
  - **Reused unchanged:** the risk, the score, the reports and the JSON (`surface: "backend"`).
  - **Config:** `language: "go"` switches the pipeline, the default roles (`**/*_test.go` are tests) and the default excludes (generated mocks).
  - **Dependencies.** `go.mod` and `go.sum` are the manifest and the lockfile. Their sections are `require` and `indirect`. The npm critical rules apply to direct requirements; indirect ones are critical only on a major bump. Pseudo-version changes are `unknown` (critical). Other directives (`go`, `toolchain`, `replace`…) are manifest changes (global).
  - **Signals.** The coverage, lint and audit flags accept the Go formats: a coverprofile, golangci-lint JSON (gosec issues become security findings) and govulncheck JSON. Called code is rated high, an imported package moderate, a required-only module low. Suppressions are `//nolint`, `//lint:ignore` and `#nosec`.
  - **New reason `declarations-additive` (info).**
  - **Not supported yet for Go:** `routes`, `impact` and `history` give a usage error.
- **Reason:**
  - The Go toolchain is the only reliable reader of Go, and the standard library avoids downloads.
  - Declaration-level reach is more precise than the module-level reach of TypeScript. On a real Go PR, a changed helper function reached exactly the 3 routes of its 3 callers.
  - Inline handler literals are hashed per route instead of anchoring the function that registers routes; anchoring it would reach everything.
- **Requirement:** the analyzed module's dependencies (and its toolchain, if `go.mod` asks for a newer one) must already be in the module cache (`go mod download`). Otherwise the analysis fails with that hint (fail closed).

## 2026-10-17 — Python projects: a Python helper (py-helper/), same pipeline as Go

- **Problem:** the user asked for Python backends; the first target is python-services (three FastAPI services and scripts).
- **Choice:**
  - **New top-level module `py-helper/`.** A package that uses only the Python standard library (`ast`, `tokenize`, `tomllib`). It runs with `python3 -I` (no PYTHONPATH, no user site, no current directory on the path) on each exported tree. It only parses files: nothing of the project is imported or executed.
  - **What the helper prints:** the same JSON shape as the Go helper, now `src/decls/` (shared by both languages).
    - **Declarations:** functions, classes (header and attributes; methods are their own declarations), methods, module variables, import-time module code, and the `if __name__ == "__main__"` block.
    - **Hashes:** of the AST dump, so comments and formatting do not count. Docstrings are dropped. The core hash also drops route decorators and `include_router`/`add_api_route` calls.
    - **Reference edges:**
      - names go through imports, relative imports and re-exports, and `self.`/`cls.` go through the class and its bases;
      - an attribute on a value of unknown type goes to every project method with that name (conservative);
      - a class depends only on its dunder methods (Python calls those implicitly);
      - every declaration depends on its module's import-time code.
    - **Entry points:**
      - FastAPI routes (`@app.get`, `@router.post`, `api_route`, `websocket`, `add_api_route`), with `APIRouter(prefix=…)` and `include_router(…, prefix=…)`. With several apps, keys are labeled with the service (`api GET /items`) and the tree groups by service. The app object, router objects and the app module's import-time code are anchors too (lifespan, middlewares).
      - Scripts with a `__main__` guard become `RUN <file>`.
  - **Config:** `language: "python"`, with `python.roots` (import roots, default `["src", "."]`) and Python default test roles.
  - **Dependencies.** `pyproject.toml` (PEP 621, extras, PEP 735 groups, uv, Poetry, read with `tomllib` through the helper) and `requirements.txt` are manifests. `uv.lock`, `poetry.lock`, `Pipfile.lock` and `pdm.lock` are lockfiles.
    - Requirements carry their extra or group (`group`).
    - Bumps compare specifier lower bounds; the npm critical rules apply.
    - Dev-tool settings (ruff, pytest, coverage, mypy…) and project metadata are not manifest changes; other settings (`requires-python`, `tool.uv.sources`, `build-system`…) are.
  - **Signals.** The report flags accept coverage.py JSON, ruff JSON (flake8-bandit `S` rules become security findings) and pip-audit JSON. Suppressions are `# noqa`, `# type: ignore`, `# nosec`, `# pragma: no cover`, `# pyright: ignore` and `# pylint: disable`.
  - **Removed routes.** A route that disappears because a registration elsewhere changed (an `include_router` removed, a prefix changed) is reported as `routes-not-additive` on the files whose registration calls changed. The same applies to Go.
- **Reason:**
  - Python has no static types to resolve every call. Name-based method resolution over-reports (never under-reports), in line with failing closed.
  - On a real Python PR the reported chains were checked by hand. For example, every route of one service was affected because its `lifespan` hook now created a table at startup.
- **Limits:** dynamic constructs (`getattr`, `importlib`, registries built at runtime) are invisible. Routes whose path is not a constant are `dynamic-route` (unknown). Django, Flask and MCP tools are not read yet.

## 2026-10-17 — File risk weighted by diff coverage; a review plan at the top of the report

- **Coverage in the score.** Each changed code file's weight (reach and centrality) is multiplied by what its diff coverage leaves: `1 − 0.7 × covered share`. 100% covered keeps 30% of the risk, 0% all of it.
  - Without a coverage report the risk stays whole (fail closed).
  - A change made only of declarations (no executable line: types, struct fields, constants) keeps 50%. That is known, not missing data; such lines cannot be tested and rarely break alone.
  - New code reached by existing pages weighs 0.15 before coverage, instead of 0.08.
  - The separate "untested lines" item is gone; coverage is part of the file's weight. The Risk table now shows reach, diff coverage, findings and risk points per file, sorted by points. Importers, dependents and centrality moved to a tooltip.
  - **Reason:** user request. A file at 0% and one at 100% had the same risk.
- **Review plan (`src/report/verdict.ts`, `html-verdict.ts`)** replaces the hero:
  - **Verdict:** *Fast track* / *Quick review* / *Careful review*, with its reasons and the compact score.
  - **Careful when:** global or unknown class, score ≥ 60, high-severity security findings, serious vulnerabilities in changed dependencies, or a central file with measured diff coverage below 50%.
  - **Quick when:** score ≥ 25, existing code changed, low diff coverage, lint errors, trimmed tests, or new suppressions.
  - **Facts strip:** the classification and one-line facts, each linking to its section.
  - **"Start here":** up to 7 code files with at least 5 risk points, riskiest first, with reach, coverage and findings pills and a "reviewed" checkbox bound to the reviewed-files panel. Then "skim" (other code) and "probably no review needed" (not code, manifests/lockfiles, tests).
  - Key findings are one line each, with files and details on demand. The PR comment starts with the verdict and the top files.
  - **Reason:** user request. The page must answer "can this pass, quick look (at what), or careful review" before anything else.

## 2026-10-18 — HTML report as a workflow artifact, linked from the comment

- **Choice:** the action gains `command: html` (`in`, `html-out`, `pr`, `repo`). `report` and `comment` take `--report-url` (also in `.farol.json`): an https link shown at the top of the comment; anything else is rejected. The example workflows (TypeScript, plus new Go and Python variants) render the HTML, upload it with the JSON (`actions/upload-artifact` `artifact-url` output as a job output) and pass the URL to the comment job.
- **Reason:** user request. One click from the PR to the full report. GitHub serves artifacts as zip files, so the link opens the artifact page. A Pages deployment would show the page directly, but needs repository settings and write permissions this shadow-mode workflow avoids.

## 2026-10-18 — Manual test checklist; strings split

- **Choice:** `src/report/test-plan.ts` lists every new and affected page/operation (layouts excluded), grouped by module. A page's module is its first URL segment; a backend's is service plus method, or `RUN`, or the GraphQL root type. New entries come first, then affected ones by the risk points of the riskiest changed file behind them.
  - **HTML:** a "Test plan" section with checkboxes kept per commit in localStorage, and progress per group and in total.
  - **PR comment:** a collapsed GitHub task list (at most 30 items), after the classification block.
- **Strings:** `src/report/strings.ts` neared the 400-line limit, so the review plan and test texts moved to `strings-review.ts`, re-exported by `strings.ts`. The rule is now "user-facing text only in `src/report/strings*.ts`".
- **Reason:** user request (item 10 of the improvement list).

## 2026-10-18 — Incremental mode (--since) and suggested reviewers (--reviewers), both opt-in

- **Incremental.**
  - `--since <ref>` replaces the merge-base with that commit when it is an ancestor of the head; otherwise (a rebased PR) it uses their merge-base, logged.
  - The output gets an optional `incremental: { since }`. The report shows a banner, and file links use the compare view of the new commits instead of the PR page.
  - Everything else (classification, risk, signals) applies to the new commits only.
- **Reviewers (`--reviewers`).**
  - **Sources:** CODEOWNERS at the head (GitHub syntax, last rule wins, gitignore-like patterns) and the authors of the last 30 commits from the past year of each changed code file before the PR. New files use their directory. At most 80 files are read.
  - **Excluded:** the PR's own authors and bots.
  - **Output:** an optional `reviewers` (names and kind only, no e-mails), shown in the review plan and the comment.
- **Reason:** user request (items 8 and 9, as parameters). Optional fields keep existing JSON files and golden outputs unchanged.

## 2026-10-18 — routes, impact and history for Go and Python

- **Choice:**
  - `routes` prints the entry points the language helper finds, from a ref (exported tree) or the working tree.
  - `impact <file>` lists the entry points whose code reaches any declaration of the file, with the file chain.
  - `history` already goes through `analyze`, so it works for every language. It was checked on 40 commits of python-services.
- **Reason:** user request (item 13).

## 2026-10-18 — Inline diffs in the review plan

- **Choice:**
  - **What `analyze` stores:** the diffs of the changed code files, with 3 context lines (`git diff --unified=3`, paths in batches), as an optional `diffs` field. Files are ordered riskiest first.
  - **Size limits:** whole hunks up to 400 lines per file and 8,000 in total. A cut file is marked `truncated` and links to the full diff on GitHub.
  - **In the report:** every "Start here" and "skim" row gets a collapsed "Show diff (+a −r)". It shows old and new line numbers. Added lines that tests do not run get an amber bar and ○; lines with security, lint or suppression findings get a red bar and a ⚠ with the messages. The block scrolls inside a fixed height.
  - Golden outputs leave `diffs` out (it repeats the fixtures); it has its own tests.
- **Reason:** user request (item 6). The HTML report renders from the JSON only, so the hunks have to be in it. A real PR with 39 files and 3,664 diff lines gives a 1 MB HTML.

## 2026-10-18 — Cache of Go/Python helper outputs, keyed by git tree

- **Choice:**
  - **What is cached:** each helper output (base and head), in `$REVSCOPE_CACHE_DIR`, else `$XDG_CACHE_HOME/revscope`, else `~/.cache/revscope`. Settable with `--cache-dir` or `analyze.cacheDir`, off with `--no-cache` or `analyze.cache: false`.
  - **Key:** revscope version, helper language and source hash, the commit's tree SHA, the project directory, the Python roots, and the files whose comments were asked for. The same files and contents give the same output, whatever the commit.
  - **Size:** the newest 200 entries are kept.
  - **CI:** the Go and Python example workflows restore the directory with `actions/cache`, keyed by the PR base SHA.
  - **Tests:** they use a cache in the temp directory, never `~/.cache`.
- **Reason:** user request (item 16). The base tree of every PR is read on every push.
  - Go: 7.5 s → 0.8 s, and Python: 3.0 s → 0.6 s, on a warm cache.
  - TypeScript reads only the head program; the base only when the routes file changed. Its time is almost all head, which changes on every push, so it is not cached.

## 2026-10-18 — Go: gin, echo and gRPC entry points; methods only called implicitly depend on their type

- **gin and echo** are read by package path and method name.
  - **Routes:** the verbs (`GET`…`Any`), gin `Handle`, echo `Add`/`Match`.
  - **Groups:** `r.Group(prefix, mw...)` assigned to a variable or chained. A group passed to a function binds the function's parameter while it is walked.
  - **Middlewares:** `Use` adds them to its router or group. A route's handlers and middlewares are its anchors.
- **gRPC:** a call to a `Register<X>Server(registrar, impl)` function makes every exported method of the `<X>Server` interface an entry point, `RPC <pkg>.<X>/<Method>`, anchored on the implementation's method.
- **Tests:** they use local stub modules with the real import paths (`replace` in go.mod), so they stay offline.
- **Type-to-method edges.** A type used to depend on all of its methods, so constructing a value (`store.New()`) reached every method. Now a method the project calls anywhere is resolved at its call sites, directly or through an interface. The type depends only on methods nothing in the project calls (only a library or reflection can) and on methods named like common implicit interfaces (`String`, `Error`, `MarshalJSON`, `ServeHTTP`, `Read`, `Write`, `Scan`, `Value`…).
  - The Go goldens g1–g7 and a real Go PR are unchanged; in g8 the gin route no longer reaches `store.Find`.
- **Reason:** user request (item 12), and precision.

## 2026-10-18 — Python: Flask, Django, MCP, Celery and Temporal entry points; module variable types

- **Flask:** `Flask`/`Blueprint` objects join the FastAPI machinery: `@x.route(path, methods=…)`, verbs, `url_prefix`, and `register_blueprint(bp, url_prefix=…)`, which replaces the blueprint's own prefix.
- **MCP:** `FastMCP` objects (fastmcp, mcp.server.fastmcp). `@mcp.tool` becomes `TOOL <name>`, `@mcp.resource(uri)` becomes `RESOURCE <uri>`, `@mcp.prompt` becomes `PROMPT <name>`, and `mcp.add_tool(fn)` is read too.
- **Celery:** `@app.task` on a `Celery` object and `@shared_task` become `TASK <name or module.function>`.
- **Temporal:** `@activity.defn` becomes `ACTIVITY <name>`. `@workflow.defn` on a class becomes `WORKFLOW <name>`, anchored on the class and all its methods (run, signals, queries).
- **Django:**
  - `ROOT_URLCONF` names the root URLconf. `urlpatterns` entries (`path`, `re_path`, `url`) and `include()` (by module name or imported module) are followed, giving `ANY /<prefix+route>`.
  - Class-based views (`View.as_view()`) are anchored on the class and its dispatch/HTTP-verb/generic-view methods.
  - `urlpatterns` counts as registrations, left out of the core hash and compared route by route.
- **Module variables assigned from a call.**
  - `x = ProjectClass(…)`: `x.attr` resolves through the class.
  - `x = ExternalThing(…)` (`FastAPI()`, `Celery()`, `logging.getLogger()`): `x.attr` reaches nothing in the project.
  - Before, both went to every project method with that name, so `@app.get(...)` linked routes to any method called `get`.
- **Reason:** user request (item 11), and precision. A real Python PR now also shows the Temporal workflow and activities it affects.

## 2026-10-18 — TypeScript frontends: declaration-level reach (supersedes "modifying an existing file is touches-existing")

- **Choice:** `src/project/decls.ts` builds, from the head program, the same declaration graph the Go and Python helpers print.
  - **Declarations:** functions, classes (header and fields), methods, variables, enums, types, and module-level code.
  - **Hashes:** of their tokens without comments or whitespace.
  - **References:** resolved with the type checker through imports, re-exports, property accesses, shorthand properties and JSX. Type positions and type declarations never create edges.
  - **Entry points:** the routes, anchored on the declarations of their modules plus everything those modules export (barrels and re-exports have no declarations of their own).
  - **Methods:** a method nothing in the project calls depends on its class (React lifecycle, libraries).
- **The base** is parsed per changed file only, for hashes (no second type check). Changed `source` TypeScript files get `declImpacts`, as in Go and Python. Only declarations whose code changed count, with the routes that reach them. New declarations, comments and formatting are additive (`declarations-additive`). Changed types are erased at runtime, listed as "types changed (erased at runtime)" and are not problems.
- **Kept on the file graph:**
  - Renamed files: declaration ids include the path.
  - JavaScript files: CommonJS and globals are only followed there.
  - Type-only files: their own rule.
  - Backends: TypeScript/JavaScript GraphQL/REST code often sets globals in bootstrap code, which the declaration graph would merge into "everything". On a real GraphQL PR that went from 73 to 148 operations, wrongly. Backends keep the file graph and the resolver-level impacts.
- **Effect on the scenarios:**
  - A file that only gains exports is now additive (16, split-routes modules, signals fixtures).
  - A change to one function of a shared file reaches only the pages that use it (new scenario 21).
  - A real frontend PR is unchanged (42 affected), after anchoring routes on exported declarations. Before that fix, the layout view looked unreachable.
- **Reason:** user request (item 4). File-level import centrality overstated the reach of changes to shared modules.

## 2026-10-18 — Python: local type inference instead of pyright

- **Choice:** `py-helper/revscope_py/typing_infer.py` (standard library only) infers which project class a name holds.
  - **Parameters:** annotations, including `Optional[X]`, `X | None`, `Annotated[X, Depends()]` and string annotations.
  - **Locals:** `x = X(…)` and `x: X = …`.
  - **Attributes of self:** class-level annotations (dataclasses, pydantic), `self.a = X(…)`, `self.a: X = …`, and `self.a = param` with `param: X`.
  - `x.method()` and `self.a.method()` then resolve through that class (and its bases). Unknown receivers keep the name-based resolution (conservative).
  - New scenario p8: a typed call no longer reaches an unrelated `find`.
- **Why not pyright:**
  - Pyright has no public API for references or a call graph. It would mean driving its language server per file (slow on 300+ files).
  - It is a large dependency, and its value here comes mostly from the cases above. Local inference covers them in under a second, with nothing to install.
- **Reason:** user request (item 4).

## 2026-10-18 — calibrate: score and verdict against what followed each commit

- **Choice:** `revscope calibrate --history <dir…>` reads `history` outputs and recomputes each commit's merge risk score and verdict. Each commit gets a label:
  - **Reverted:** a later `Revert …` naming its subject or SHA.
  - **Fixed:** within `--window` days (default 14), a commit whose subject is a fix (`fix:`/`fix(scope):`, hotfix, bugfix, "fixes") changes at least one of the same code files.
- **Output:**
  - **Rates:** the problem rate per verdict, per score range (20-point buckets) and per class.
  - **AUC:** of the score.
  - **Suggested thresholds:** below `quick` the rate is at most half the base rate; from `careful` it is at least 1.5 times.
  - Printed per repository and combined, and written as JSON with `--out`.
- **Limits:**
  - The label is a proxy: a fix may target older code, and a defect may be fixed without a "fix" subject.
  - History runs have no coverage or lint reports.
  - The weights stay hand-set; the report is the evidence to tune them.
- **Reason:** user request (item 1).

## 2026-10-18 — First calibration: global changes weigh less; the review verdict thresholds stay

- **Data:**
  - 528 first-parent commits from the past 180 days: python-services (Python, 264), go-service (Go, 106) and frontend-app (TypeScript, 158 readable; older commits used another routes file).
  - Labeled with `calibrate` at 14-, 7- and 3-day windows.
  - Before the change, at 14 days:

    | | python-services | frontend-app | go-service |
    |---|---|---|---|
    | AUC of the score | 0.81 | 0.83 | 0.57 |
    | Fast track | 2/12 | 0/46 | 0/2 |
    | Quick | 67% | 36% | 30% |
    | Careful | 94% | 49% | 32% |

  - "Fast track" had 2 problems in 60 commits (3%), against a 31–51% base rate, at every window.
  - In frontend-app, `global` PRs had 24% problems against 34% for `touches-existing`, and `isolated` had 0 of 52.
  - graphql-api (TypeScript backend) was still running; it is not part of this decision.
- **Change:**
  - A `global` class alone makes a quick review, not a careful one.
  - Global reasons weigh 0.3 instead of 0.6, and critical dependency changes 0.25 instead of 0.35.
  - Effect in frontend-app at 14 days: careful 55% vs quick 29% (was 49% vs 36%). At 7 days: 34% vs 18% (was 29% vs 28%). The AUC went from 0.83 to 0.835.
- **Kept:**
  - The careful threshold of 60. 75 sharpened frontend-app (59% vs 26%) but moved risky python-services commits into quick (quick 69%). 50 diluted it.
  - The quick threshold of 25.
- **Caveats:**
  - The label is a proxy and python-services's base rate is high (an active repository where fixes often follow features). Go's signal is weak on 106 commits.
  - Re-run `calibrate` as history grows.
- **Addendum (graphql-api, 134 commits, after the change):**
  - AUC 0.69. Careful 46% vs quick 19% at 14 days, and 28% vs 13% at 7 days. Fast track 0/4.
  - `global` 6/19 (32%) vs `touches-existing` 37/107 (35%): the lower global weight holds.
  - All 4 repositories (662 commits): fast track 2/64 (3%); careful 57% vs quick 49% at 14 days, dominated by python-services's noisy labels.

## 2026-10-18 — Environment, infrastructure and CI files have a role and a section; low-risk files stop adding up

- **Problem:** on a real Python PR, after reviewing every high- and medium-risk file, the merge risk score stayed at 67 (shown as 62 in the user's browser). About 12 helm/env/CI files were weighed as "modified code nothing reaches" at about 5 points each, plus tests with a few removed lines.
- **Choice:**
  - **New role `infra`** (`roles.infra`, defaults in `DEFAULT_INFRA`): env files, Dockerfiles, compose, CI pipelines, helm, k8s, terraform, Procfile…
    - Matched on repo-relative paths, also outside the project directory, and never for source code files.
    - Reason `infra-file-changed` (touches-existing, as before: deployments run these files).
    - Its own section in the review plan, with diffs and "reviewed" boxes.
  - **Score:**
    - All infra files of a PR together weigh 0.12, shared by file so each stays reviewable.
    - Files that are not code (docs, templates) weigh nothing.
    - A changed code file no entry point reaches weighs 0.03 + 0.1 × centrality (was 0.05 + 0.15 × centrality), and new code no entry point reaches 0.02 (was 0.05).
    - Tests with fewer than 10 removed lines weigh 0.02 (was 0.05).
  - **Verdict:** "existing code changed" counts code reasons only; infra changes are their own quick-review reason.
- **Effect:** that PR goes from 91 to 26 once its high- and medium-risk files are reviewed (was 96 to 67).
- **Calibration after the infra role** (all 4 histories regenerated, so infra files are no longer code; 662 commits, 14-day window):

  | | python-services | go-service | frontend-app | graphql-api |
  |---|---|---|---|---|
  | AUC | 0.75 | 0.82 (was 0.57) | 0.83 | 0.72 |
  | Quick | 57% | 8% | 27% | 16% |
  | Careful | 94% | 33% | 55% | 47% |

  - Fast track: 0 problems in 56 commits.
  - Fixes that only touched infra no longer count against code, which cleaned the Go labels most.

## 2026-10-18 — The project is named farol everywhere (was revscope)

- **Choice (user decision, for the open-source release):** the repository is `winnin/farol` and the parameters file `.farol.json`, so everything else follows:
  - the CLI and npm package `farol`, and the action `winnin/farol/action@main`;
  - the default configuration `farol.config.json`, and the report texts and titles;
  - the PR comment marker `<!-- farol -->`;
  - the cache `~/.cache/farol` (`FAROL_CACHE_DIR`) and the Python helper package `farol_py`;
  - the example files `farol.json` and `farol.html`.
- **Compatibility:**
  - Results with `tool.name: "revscope"` are still read.
  - A PR comment with `<!-- revscope -->` is updated, not duplicated.
  - `revscope.config.json` is read when `farol.config.json` does not exist.
  - `REVSCOPE_CACHE_DIR` is still honored.
- Earlier entries of this file keep the old name: they record what was decided then. `docs/SPEC.md` is the original specification and keeps it too.

## 2026-10-18 — Open-source release preparation

- **Choice:**
  - MIT license (© 2026 Winnin, user decision).
  - README rewritten for users: a 5-minute quick start, support matrix, installation, usage, configuration, reports per language, GitHub Actions, reading the report, limitations, FAQ.
  - `docs/how-it-works.md` holds the analysis details per language, the dependency rules, the signals and every score weight.
  - New `CONTRIBUTING.md` (setup, architecture, the rules every change follows, how to add frameworks, languages and report formats, golden scenarios), `SECURITY.md` (private reporting, the guarantees that make up the security model) and `CHANGELOG.md`.
  - `package.json` metadata (description, keywords, repository, homepage, bugs, author).
  - The repository's CI also sets up Go and Python, since the helper scenario tests need both.
- **Internal references removed** from the docs and examples: the private repositories the analysis was validated on are named by role (`frontend-app`, `graphql-api`, `python-services`, `go-service`), and personal paths are gone. Git history still contains the earlier text: publish from a fresh history if that matters.

## 2026-10-18 — Python: Prefect flows are entry points

- **Choice:** a function decorated with `prefect.flow` (`@flow`, `@flow(name=…)`) is an entry point `FLOW <name>`, using Prefect's default name when none is given (the function name with underscores as hyphens). Tasks (`@task`) are not entry points: they run inside flows, and the reference graph reaches them through the flows that call them. New scenario p9.
- **Reason:** user request. Prefect projects schedule and deploy flows, which play the role routes play for an API.

## 2026-10-18 — Report: highlighted diffs, full screen, filtering "Start here" by entry point

- **Syntax highlighting:**
  - highlight.js (common build, `@highlightjs/cdn-assets@11.9.0`, ES module from jsDelivr, exact version) is loaded the first time an inline diff opens, like Mermaid.
  - Each line is highlighted on its own, in the language of the file extension (Dockerfiles and env files as shell). Multi-line strings and comments are colored on their first line only.
  - The colors are tokens of the report's own stylesheet, light and dark. Without network the diff stays plain.
- **Full screen:** a button on every inline diff and route graph uses the Fullscreen API (Esc leaves). The graph fills the screen.
- **Entry filter:**
  - "Start here" gets a filter: typing part of a page/operation path (suggestions list the affected and new ones) shows only the files that reach a match. Collapsed lists with matches open.
  - Each row carries the entry points it reaches. New Go/Python entry points now record the file that registers them as their entry (the handler module for decorators, the router setup for Go), so they can be found too.
- **Reason:** user request.

## 2026-10-18 — Docs: SPEC in English, validation notes without internal names

- **Choice:** `docs/SPEC.md` is now an English translation of the original v0 prompt, with a note that the project was renamed and grew past v0 (deviations live in this file). DECISIONS and PROGRESS describe the real repositories used for validation by kind ("a real Python PR") instead of PR numbers, module names and domain terms; test fixtures and code comments use generic names.
- **Reason:** user request, before open-sourcing. Git history still contains the earlier text.

## 2026-10-18 — Traffic from Datadog (RUM, APM): `farol usage` and `analyze --usage`

- **Problem:** the user wants each affected page/operation weighed by how much it is used: RUM page views for pages, APM requests for operations. `analyze` must never use the network.
- **Options:** query Datadog inside `analyze`; a separate command writing a file that `analyze` reads, like coverage reports. Traffic in the score now, or information only.
- **Choice:**
  - A new command, `farol usage`, is the only network user besides `comment`. It writes `usage.json`, and `analyze --usage` (or `signals.usage`) only reads it.
  - New top-level module `src/datadog/` (native `fetch`, like `src/github/`). It makes two calls: RUM aggregation (`/api/v2/rum/analytics/aggregate`, count by `@view.url_path_group`) and the metric query (`/api/v1/query`, `sum:trace.<op>.hits{service,env} by {resource_name}.as_count()`).
  - Metrics over indexed spans: trace metrics count every request, not a sample, and keep 15 months.
  - `datadog.site` is a closed list of Datadog sites and the names in queries are restricted to `[A-Za-z0-9_.:-/]`, so a changed configuration cannot send the keys to another host or reshape the query. The example job checks out the base branch, never the PR.
  - **Information only:** the output gets an optional `usage` section; class, score and verdict are unchanged. The report shows the share of all traffic going to the affected entry points, the traffic of each, busiest first, and per file the traffic of the entry points it reaches. Weighing the score waits for calibration on real data (user choice).
  - Matching Datadog names to entry points normalizes strings (Datadog tag rules, path segments). This is not code understanding, so the no-regex rule does not apply. A row goes to the most literal match, and ties count for each. GraphQL root fields match `graphql.resolve` resources (`field:type`, verified on real data); nested fields with a root field's name count for it too.
- **Checked on real data:** RUM `@view.url_path_group` values look like `/org/?/brands`, and `trace.fastapi.request.hits` resources look like `get_/carts/_cart_id_/items`. Both are covered by the unit tests.
- **Reason:** user request; keeps the network and secret boundaries of the security model.

## 2026-10-18 — Production errors per entry point and per changed file

- **Problem:** the user wants Datadog errors in the report, and how many errors each changed file has thrown.
- **Choice:**
  - **Per entry point:** the same traffic rows carry errors. These are RUM `@type:error` events grouped by the same facet, and the APM metric `trace.<op>.errors` by `resource_name`.
  - **Per file:** Error Tracking issues (`/api/v2/error-tracking/issues/search`, `track` rum/trace, ordered by count, at most 100 per call), filtered by the RUM application or the APM service. Each issue's `file_path` (top stack frame) is matched to a changed file by the longest shared path suffix, comparing file names without extensions. This holds because compiled `dist/x.service.js` frames are `src/x.service.ts`.
  - The match needs three segments, or two that are a whole path; ties and dependency frames (node_modules, site-packages, .venv, the Go root) match nothing. Verified on real issues: browser paths after source maps look like `../../../apps/<app>/src/…/index.jsx`, and Node backends report `/home/dist/modules/…/x.service.js`.
  - Only error types go into the report, never messages (they may carry user data). `datadog.errors: false` turns it off.
  - Information only, like traffic.
- **Reason:** user request.

## 2026-10-18 — Traffic matching tuned on real data

- **Problem:** the first real runs, on 4 repositories, distorted the shares.
  - In a repository with three FastAPI services, `/healthz` of each service went to every service's `/healthz` key, and probes were 83% of all requests.
  - In a GraphQL API, `graphql.resolve` also counts nested fields (`title:string`), so the total was 1.1M against 4k for root fields.
- **Choice:**
  - With several `apm.service` values, rows keep their service. A row then goes only to keys whose service label (letters and digits) is part of the service name (`orders_api` in `shop-orders-api`), when there are such keys.
  - Ties are split evenly instead of counted for each.
  - Health checks and metrics scrapes (last segment `health`, `healthz`, `healthcheck`, `ping`, `readiness`, `liveness`, `ready`, `live`, `metrics`…, paths of at most two segments) are dropped.
  - Shares use the traffic that matched some entry point (`matched`, `matchedErrors`), not every row.
- **Observed:** `graphql.resolve` metrics of the API carried `synthetics:true` only. Resolver spans may cover part of the traffic, so GraphQL numbers are documented as relative.
- **Reason:** results of the user's real PRs.

## 2026-10-18 — Distinct errors per entry point; added declaration-only files weigh almost nothing

- **Distinct errors:** the user wants the number of *distinct* errors per page/operation, as Datadog shows them, not totals.
  - `farol usage` groups RUM error events (`/api/v2/rum/analytics/aggregate`) and APM error spans (`/api/v2/spans/analytics/aggregate`, `status:error`) by page/resource and `@issue.id`. Rows carry the issue ids.
  - Distinct counts per entry point and for all affected ones are exact unions, so an error seen on two pages counts once. Ties between entry points do not split issues.
  - Error spans are the indexed ones, so the count of distinct errors survives sampling better than totals would.
  - Total error counts (`trace.<op>.errors`, RUM error counts) were removed.
- **Declaration-only added files:** a new TS/JS file whose statements are all types, interfaces, enums, imports/re-exports or `const`s with static values (literals, objects/arrays of them, references, `as const`) gets `declarationsOnly` in the output. It weighs 0.01 in the merge score, and all such files together at most 0.05 (raised from 0.03 at the user's request), shared like infra.
  - Detected with the TypeScript parser, not coverage: coverage reports leave statement-less files out.
  - Also accepted: a call of a named function whose arguments are all static (`defineTranslateKeys({ … })`), and arrow functions that only return a static value (`(p) => ({ key, parameters: p })`). Translation key modules are written that way.
  - Any other call, function body, class, JSX, `let` or side-effect import disqualifies a file. Files named `index.ts` that hold an implementation stay code.
- **Reason:** user request; the chance that such a file breaks something is very low.

## 2026-10-18 — Contract changes of backend endpoints

- **Problem:** the user wants breaking changes of endpoints flagged: what an endpoint receives and returns, not only whether its code changed.
- **Options:** text diffs of models; OpenAPI generation (would run the app); reading the contract with each language's parser and comparing structured shapes.
- **Choice:**
  - A shared shape format (`src/contracts/types.ts`), one direction-aware comparison, and readers per stack:
    - GraphQL: graphql-js `findBreakingChanges`/`findDangerousChanges` on base and head schemas built from SDL;
    - FastAPI: Python helper, `ast` only;
    - Go handlers and gRPC: Go helper, `go/types`.
  - Entries carry an optional `contract` in the helper JSON. The output gets a `contracts` section with each entry's changes, worst first, and a readable count.
  - Unreadable contracts are never "safe": losing one is dangerous, and endpoints without one are not compared.
  - Breaking changes make the verdict careful and share a weight of 0.4 in the score (dangerous: 0.1), not tied to a file: reviewing the code does not tell whether clients were updated.
  - Callers of each changed endpoint come from Datadog client spans (`peer.service`) in `farol usage`.
  - graphql-js change descriptions are matched with regular expressions to find the type/field they name. This parses tool output, not code.
  - Path parameters of FastAPI routes are read by splitting on braces.
- **Not covered yet:** TypeScript REST handlers, OpenAPI files, Flask (no types), and Go handlers that encode through interfaces or third-party helpers.
- **Reason:** user request.

## 2026-10-18 — HTML report: links to Datadog and a modern visual layer

- **Datadog links:** usage reports keep the Datadog site and, per entry point and per file, the ids of the distinct errors. Error counts link to the APM traces explorer (operations) or the RUM sessions explorer (pages), with the query `@issue.id:(…)` and the analyzed period. These are URL formats Datadog itself returns. The site must be one of the known Datadog sites, otherwise there is no link.
- **Visual layer** (`src/report/html-style-theme.ts`, on top of the layout rules): slate/indigo tokens for light and dark; cards with soft shadows and 12–16px radii; a sticky translucent section bar; a review plan tinted by verdict with an accent stripe; soft-filled chips, pills and facts; hover and focus-visible states. No external fonts: the system stack, with Inter when installed.
- New output fields default to empty, so reports written by earlier versions still render.
- **Reason:** user request ("the UX is good, the UI is not").

## 2026-10-18 — Pages behind a feature flag

- **Problem:** a page, route or operation can be entirely behind a feature flag. Its risk is then irrelevant to the reviewer, but its files still weigh in the review.
- **Choice:**
  - Each page/operation row of the HTML report gets a "🚩 Behind a feature flag" toggle. Layouts get none: they wrap other pages.
  - A changed file whose every page/operation is flagged leaves the review like a reviewed one (score, Start here, remaining entry points, the reviewed panel), labeled "behind a flag" and not ticked. Files that an unflagged entry point also uses still count.
  - Which files a page uses comes from the same data as the rows (`data-files`, the changed files on the way to it), so a file reaching no page is never covered by a flag.
  - Flagged rows stay visible (dashed) so the flag can be undone. The state is saved with the ticks, per commit, in the browser.
  - The toggle is a button inside the row's summary that cancels the click, so flagging does not expand the row.
  - The review script moved to `src/report/html-review-script.ts` to keep files under 400 lines.
- **Term:** "behind a feature flag" instead of "skip", at the user's request, so it is clear why the risk is left out.
- **Reason:** user request.

## 2026-10-18 — Reviewers by authorship: `farol reviewers`

- **Problem:** the user wants reviewers suggested by who wrote the code a PR changes, from a separate run that reads the analysis, added to the HTML like the Datadog usage.
- **Choice:**
  - `farol reviewers --in farol.json` reads the analyze JSON and runs git only: blame at the merge-base of the 40 riskiest changed code files (the whole file, then the removed and context lines of the diff), and lines added to the directory in the past 12 months for new files.
  - Each person's share of a file is half the whole file and half the touched lines. Files weigh by their risk points (at least 1).
  - PR authors and bots are left out. People with no commit in 6 months keep their score but rank at a quarter of it, labeled inactive.
  - CODEOWNERS are listed apart.
  - Output: `reviewers.json` (names only, no e-mails), checked against the analysis head when added with `--reviewers` to html/report/comment. It is merged at render time as `ownership`.
  - `analyze --reviewers` (recent committers) stays for compatibility. The authorship file wins when both are present.
  - Git authorship helpers are in `src/git/authors.ts`. A missing file at the base is checked with `ls-tree`, not caught.
  - Identities (`name`, `email`) of one person are merged before ranking (`src/review/identities.ts`): the same e-mail, a GitHub noreply login matching a name, or names where one holds all the words of the other (two at least) or that are equal without spaces. On real repositories the PR author's other identities (a full name, a GitHub login, a longer name) were otherwise suggested as reviewers. A `.mailmap` covers the rest (git applies it).
- **Reason:** user request; blame tells who knows the code better than commit counts do.

## 2026-10-18 — Result tab, checks, flag panel, Reviewers tab

- **Problem:** the reviewer wants to record what they did (flags, reviewed files, checked security findings and contract changes) and paste it in the PR, with the initial and final risk. They also want flags at the top and reviewers out of the overview.
- **Choice:**
  - A collapsed panel below "Mark files as reviewed" lists every page/operation with changed files, each with a 🚩 toggle and a search box. It shares one state with the row toggles.
  - Security findings, vulnerable dependencies and breaking/dangerous contract changes get a *checked* box. The checks are saved with the review state per commit, but **do not change the score**: a verified break or finding is still there. They are a record.
  - A **Result** tab renders Markdown from the review state and the score card: the initial verdict and score, the score now, files reviewed out of the review panel's files, entry points left, flags (with the files they took out), reviewed files, and checks as task lists (`- [x]`). *Copy as Markdown* uses the clipboard API, or selects the text when the page has no permission (file://).
  - The review script exposes its state as `window.farolState` before it announces a change, and the Result script renders on that event. Static data (initial risk, findings, contracts, texts) is a JSON script element with `<` escaped.
  - Suggested reviewers move to a **Reviewers** tab.
- **Reason:** user request.

## 2026-10-18 — One comment per push, with the commits since the last push

- **Problem:** the user's workflow posts a new PR comment on every push, with the full report and the report of the commits since the previous push.
- **Choice:** `comment --new` always creates a comment (no lookup of the marker). `--since-in <json>` (an `analyze --since` result) adds a block on top with its verdict, score and file count, and `--since-report-url` links its HTML report. The action exposes `new-comment`, `since-in` and `since-report-url`.
- **Reason:** user request.

## 2026-10-18 — Speed: parallel Go type-checking, cached helper binary, concurrent Datadog and blame calls

- **Measured** on a real Go PR in CI: farol took about 10 s of a 10+ minute job. The rest was the repository's own tests, lint and govulncheck, which the workflow ran a second time next to the existing Tests workflow. Inside farol: 6.5 s reading base and head with the Go helper, 1.2 s building the helper, 0.7 s signals.
- **Choice:**
  - The Go helper parses and type-checks packages in parallel. Each package waits for its imports (from `go list -deps`), and at most GOMAXPROCS run at once. On that repository: 5.3 s → 2.7 s, with byte-identical output, also under `-race`.
  - The helper binary is built into the cache directory, keyed by helper source, Go version and platform, so CI caches of `~/.cache/farol` skip the build.
  - `farol usage` runs its Datadog queries six at a time and sorts the rows afterwards. `farol reviewers` runs eight `git blame` processes at a time.
  - The CI integration advice: run farol right after the repository's existing test and lint jobs, reusing their coverage and lint reports instead of running them again.
- **Reason:** user request ("it took more than 10 minutes").

## 2026-10-20 — Logo in the HTML report

- **Choice:**
  - The logo files of `assets/` (horizontal logo and square icon, light and dark) are copied into `src/report/html-assets.ts` by `scripts/embed-assets.mjs`, which `npm run build` runs. A test fails when the module and the files differ.
  - The report stays one self-contained file. The header inlines the horizontal logo, cropped to its content and without its background rectangle. It shows the light or dark variant with the theme tokens (system preference or the page's toggle).
  - The favicon is the square icon as a data URI, one per color scheme.
  - Comments of the SVGs are dropped when inlining. The files were checked to hold no scripts or external references.
  - The README shows the logo with a `<picture>` for dark mode.
- **Reason:** user request.

## 2026-10-21 — Next.js and TanStack Router adapters

- **Choice:**
  - Two route adapters next to `react-router`: `next` (Pages Router and App Router) and `tanstack-router` (file-based routing). The adapter interface gains `source: 'file' | 'directory'` and a `files` list: a directory adapter receives the repo-relative files under `routes.dir` (from the git tree of the commit) and reads them through `read`, so it never touches the disk.
  - Configuration: `routes.adapter` takes the three names; `routes.file` stays required for `react-router` and is rejected for the directory adapters, which take `routes.dir` (Next.js: the directory holding `pages/`/`app/`, default the project or its `src/`; TanStack Router: default `src/routes`).
  - Next.js routes come from file names alone (the framework's contract). TanStack Router routes come from the literal id of `createFileRoute('<id>')`, parsed with the compiler API, not from file names: flat and nested file layouts give the same table, and a non-literal id is a dynamic route (fail closed).
  - `_app`/`_document`, App Router `layout`/`template` and middleware (`middleware`/`proxy`) are layouts of the routes they render, so a change there reaches every route under them; TanStack Router parent and pathless routes are layouts of their children and are not listed as pages.
  - Any change under the routes directory (added files included) makes analyze read the base route table; route changes are reported against the route's own module instead of a routes file.
- **Reason:** user request: analyze Supabase Studio (Next.js pages, migrating to TanStack Start).

## 2026-10-21 — Go: non-constant paths, library methods through interfaces, constants by value

- **Choice:**
  - **Non-constant route paths** no longer make a PR `unknown`. A local variable takes the constant last assigned to it before the registration; any other expression is kept as the path in braces (`POST {path + "*"}`). The handler (what the route runs) is still read, so reach stays complete; only the URL is unknown. Non-constant HTTP methods stay dynamic routes.
  - **Library methods through interfaces:** a call of an implicit method (`String`, `Error`, `MarshalJSON`…) through an interface outside the project (`fmt.Stringer`, `json.Marshaler`) no longer reaches every implementation in the project. The value's own type already depends on its implicit methods, so code that uses a type still reaches them. Project interfaces keep class hierarchy analysis.
  - **Constants** are hashed by type and value instead of the text of their group: appending to an `iota` group changes no other constant.
  - **Not supported:** project types that wrap chi with their own registration API (Gitea's `web.Router`, with `Group` keeping the prefix in a field and `Combo`). The pattern is rare outside the Gitea family; reading it means guessing a project's own conventions. Their routes stay unread and PRs that need them are `unknown`.
- **Reason:** analyzing a Gitea PR showed each of these on generic Go code; farol stays free of project-specific conventions (open source, many projects).

## 2026-10-21 — Inline diffs: cut hunks, 1,000 lines per file

- **Choice:** a hunk over the remaining room is cut to its first lines instead of dropped, and the per-file limit goes from 400 to 1,000 lines (8,000 in total, unchanged). The cut file stays `truncated`, with the link to the full diff on GitHub.
- **Reason:** user report: a new file is one hunk, so a 714-line new file (the riskiest of the PR) had no inline diff at all while smaller, less risky files had theirs.

## 2026-10-21 — Python: settings prefixes and non-literal paths

- **Choice:** a route path or router prefix that is not a literal no longer drops the routes (which made the PR `unknown`). It is read from a module constant, or from the string default declared on the class of a module-level settings instance (`settings = Settings()`, `API_V1_STR: str = "/api/v1"`: the pydantic-settings pattern FastAPI documents); any other expression becomes the path in braces. The handlers are still read, so reach is complete; only the URL may be unknown. Same rule as Go.
- **Reason:** the official FastAPI full-stack template (`include_router(api_router, prefix=settings.API_V1_STR)`) showed one entry point out of 24.

## 2026-10-21 — Barrels compared by binding, not by text

- **Choice:** the barrel rule compares what each export declaration exports (module, name, alias, type-only flag) instead of its text: `export { A, Z } from './a'` keeps `export { A } from './a'`. Removing, renaming, retargeting or turning a binding type-only is still a change. SPEC.md is updated.
- **Reason:** adding a name to an existing list has the same runtime effect as adding a declaration, which the rule already accepted. Generated clients (openapi-ts, graphql-codegen) add names that way: one new type in `client/index.ts` made every page that imports the client "affected" (seen on the FastAPI full-stack template).

## 2026-10-21 — FastAPI contracts: dependencies through project aliases

- **Choice:** a parameter annotated with a project alias of `Annotated[T, Depends(…)]` (`CurrentUser = Annotated[User, Depends(get_current_user)]`) is injected, like `Annotated[T, Depends(…)]` written in place: it is not part of the request. Query, Path, Header and Body markers are read through aliases the same way.
- **Reason:** that alias is the style the FastAPI docs recommend; on the FastAPI full-stack template every endpoint with `current_user: CurrentUser` showed the User model as its request body, so a change to Item reported a body change on every endpoint.

## 2026-10-21 — Monorepos: only the project's own ecosystem above it

- **Choice:** a manifest or lockfile above the project directory counts for the project only when it belongs to the project's language (`package.json` and npm/pnpm/yarn/bun lockfiles for TypeScript, `go.mod`/`go.sum` for Go, `pyproject.toml`, `requirements.txt` and uv/Poetry/Pipenv/PDM lockfiles for Python). Inside the project directory every manifest and lockfile still counts.
- **Reason:** in the FastAPI full-stack template, the root `bun.lock` (the frontend's) made a change to the Python backend `global`.

## 2026-10-21 — Test plan follows the review

- **Choice:** each test plan item carries the changed files behind it (every file of its chains for an affected entry point, the module a new one renders). When all of them are marked as reviewed, the item looks like a reviewed file (✓ files reviewed); when they are out of the review because of feature flags, or the entry point itself is flagged, it shows 🚩 behind a flag. The progress line counts them. The manual-test checkbox is not ticked: reviewing the code is not testing the page.
- **Reason:** user request.

## 2026-10-21 — Role defaults per language, key by key

- **Choice:** each `roles` key left out of the configuration takes the default of the project's language. Before, the Go and Python defaults applied only when `roles` was left out entirely: setting `roles.global` in a Python project brought back the TypeScript test globs, so Python tests were read as code.
- **Reason:** found while writing examples/README.md; user request to fix it.

## 2026-10-22 — npm package `@winninjs/farol`, no runtime dependencies

- **Choice:** the package is published publicly on npm as `@winninjs/farol` (scope of the publishing organization; the binary stays `farol`). Runtime libraries move to `devDependencies`: tsup already bundles all of them into `dist/cli.js`, so the published package has no dependencies to install. The tarball holds `dist/`, `go-helper/`, `py-helper/`, the README and the license. Version 0.1.1, since the git tag v0.1.0 predates the package name.
- **Reason:** user request.

## 2026-10-24 — The action at the repository root, for the GitHub Marketplace

- **Choice:** `action.yml` at the root is the Marketplace entry ("farol PR risk review"); `action/action.yml` stays for `uses: winnin/farol/action@…`, which repositories already use. Both have the same inputs and steps and call the same `dist/cli.js`; only the name, the description and the path to `dist/` differ, and `test/e2e/action.test.ts` fails when they drift.
- **Reason:** the Marketplace only lists an action whose `action.yml` is at the repository root; moving it would break the existing `action/` references.

## 2026-10-26 — The HTML report becomes a review workbench; score weights revised

- **Choice:** the HTML report is rebuilt around the review: a side rail with the live merge risk, *Must check* (breaking contract changes, security findings, lint errors, vulnerable dependencies, each confirmed on its own: reviewing the file no longer clears them) and the files in tiers by their own risk (High ≥ 20 points, Medium ≥ 5, Skim, Test files), each with a "reviewed" box; a main area with the summary (the two largest parts of the risk in one sentence, the parts of the score with shares that add up to it, diff coverage collapsed), one file at a time (diff with untested lines marked, links to comment on any line in GitHub, a note that goes into the results), a dependency view (the bump, what it means, how to check it), *Can affect* (pages/operations to try by hand, feature flags) and *Results* (Markdown for the PR comment). Every part of the score tied to a file is reviewable: manifests and trimmed tests join the file list. Below 30 points with nothing left in Must check, the report says the merge is likely safe to approve. The former tabs (reach table, security, dependencies, signals, contracts, reviewers, routes with their graphs, files, reasons, diagnostics) stay as the *Details* page, shown in a frame; the review plan, test plan, reviewed-files and flag panels and the Result tab are replaced by the workbench.
- **How:** the page is rendered in the browser from one JSON view model (`src/report/workbench-model.ts`) and texts (`src/report/strings-workbench.ts`). The stylesheet and browser scripts are real files in `assets/report/`, embedded into `src/report/html-assets.ts` by `scripts/embed-assets.mjs` like the logo (a test fails when they drift). No new runtime dependency.
- **Score:** a dependency bump weighs by how much it can break (major or removed 0.15, versions that cannot be compared 0.10, a 0.x minor or 0.0.x patch 0.08, compatible 0.02) instead of 0.25 for any "critical" one; a lint error on the line of a security finding is counted once; security findings, lint errors and suppressions in files outside the project (`excluded`) no longer count.
- **Reason:** user request after the first public feedback: the report was not clear about how much of the new code is tested and the score counted some things too much (a minor bump of a design-system package was a quarter of a 31-file PR; on the demo backend, two files and the contract left 42 points).

## 2026-10-26 — Monorepos: a shared lockfile changed by another project's dependencies

- **Problem:** in a pnpm monorepo every project shares the root `pnpm-lock.yaml`, which has the `lockfile` role in every project. The `package.json` of a sibling project is outside the project. A PR that adds a dependency to one app changes the lockfile too, so every other app's run saw "lockfile changed without any manifest change" (`lockfile-only-change`) and was `global`: most dependency PRs were `global` everywhere.
- **Options:** (a) count a manifest change anywhere in the repository as the lockfile's explanation (info only); (b) a new reason with class `touches-existing`; (c) keep `global`; (d) read the pnpm lockfile's `importers:` entry of the project (needs a YAML parser, a new dependency, and covers pnpm only).
- **Choice:** (b). The changed manifests of the project's ecosystem outside the project are diffed like the project's own; only those in the lockfile's directory or below count (a lockfile inside the project covers this project only), and only for a modified lockfile (a deleted, added or renamed one changes every pinned version); only JavaScript lockfiles (npm, pnpm, yarn, bun) take part, since workspaces share them; `go.sum` and the Python lockfiles keep `lockfile-only-change` (a nested Go module or Python project has its own lockfile; a local `replace` or path dependency is the rare exception, and failing closed wins). Workspace membership is not checked (a project outside the workspace below the lockfile still counts): it needs the workspace globs, decided with the user to leave as a documented limit; when only they have dependency changes, the lockfile gets `lockfile-changed-elsewhere` (class `touches-existing`, weight 0.05 in the merge risk score, the first weight tied to a `touches-existing` reason), naming those manifests. Without dependency changes anywhere, or when one of the project's own manifests cannot be read, it stays `lockfile-only-change`; other manifests that cannot be read are named in the reason (a parse error there would make this project `unknown` for another project's file). The verdict asks for a look at the lockfile, not at existing code. `pnpm-workspace.yaml` gets no role: its `overrides` are written into the lockfile, so their changes already reach this rule.
- **Reason:** with `nodeLinker: hoisted` or deduplication, another project's new dependency can change the transitive versions this project loads, so (a) fails open; (c) makes the class meaningless in monorepos. The weight is a heuristic, to check with `farol calibrate` on monorepo history. Decided with the user (CHA-14804).

## 2026-10-26 — Workspace packages come from the commit; build outputs map to sources

- **Problem:** in a pnpm monorepo, a workspace package that exports only its build output (`exports` → `./dist/index.mjs`, `dist/` git-ignored) was read through the symlink in `node_modules` on the disk. With a local build, the program held the stale `dist/` and a change in the package's `src/` reached no page; in CI, with nothing built, the import was `external`, so the change was `outside-project` and the PR could be `isolated`. The result depended on what was built and installed on the machine.
- **Options:** links from (a) the symlinks on the disk, or (b) the committed `workspace:` dependencies plus the package `name` fields. Outputs mapped by (c) the package tsconfig (`getOutputFileNames`; with TypeScript 6 `rootDir` defaults to the tsconfig folder, so `src/index.ts` maps to `dist/src/index.js` and tsup builds are not described at all), or (d) a `dist/` → `src/` name swap.
- **Choice:** (b) and (d). `<dir>/node_modules/<name>` is the folder of the package named `<name>` when the committed `<dir>/package.json` declares it with `workspace:` (any dependency section); a name two folders share links nowhere. Inside a linked package, a missing `dist/<path>` with an output extension (`.d.mts`, `.d.cts`, `.d.ts`, `.mjs`, `.cjs`, `.js`, `.jsx`) is the committed `src/<path>` with the first of `.ts`, `.tsx`, `.mts`, `.cts`, and its realpath; a missing `dist/` folder exists when its `src/` folder does (TypeScript skips file lookups in folders that do not exist). A committed `dist/` is used as it is. TypeScript then loads the package sources into the program itself. This changes 2026-10-17 ("The project is read from git objects"): only third-party packages in `node_modules` still come from the disk.
- **Fail closed:** a bare import of a package in the repository that does not resolve (another layout than `src` → `dist`, a `workspace:` dependency no folder provides, or `preserveSymlinks`, under which the program would hold the package under its `node_modules` path) is unresolved: the importer gets `unresolved-import` when it changed, as before, and so does every changed file of that package. This holds in working-tree mode too, for npm workspaces linked on the disk as well.
- **Limits:** the package sources are compiled with the importing project's compiler options; npm and yarn v1 workspaces (plain versions, no `workspace:`) keep the disk links; the links and the mapping apply to git refs only (`analyze`, `history`, `--ref`), while `routes`/`impact` on the working tree follow the links on the disk (an unresolved package import is unresolved there too, but no package folder is named, since only `analyze`, on refs, classifies changed files); packages written in JavaScript (`src/x.js`) do not map, so they fail closed. A name two folders share, or an invalid `package.json` of the importer or of the package, links nowhere: the import is unresolved and every changed file under a folder with that name, or with an invalid manifest, is `unresolved-import`.
- **Reason:** results depend only on the commits, so `history`, CI and local runs agree. Decided with the user (CHA-14803).

## 2026-10-26 — Biome lint reports: the GitLab reporter

- **Problem:** the empwr-platform TypeScript projects lint with Biome (2.3.14), not ESLint, so their lint signal was `not-provided`. farol must read a Biome report given as the lint report (`--eslint` / `signals.eslint`).
- **Options (Biome 2.3.14 reporters):** `json` (experimental, "may change in patch releases", byte offsets only: needs the source text to find the line); `rdjson` (no severity: errors and warnings look the same); `checkstyle` (XML: needs an XML parser, a new dependency); `github` (workflow-command text, not data); SARIF (only from Biome 2.4.0); `gitlab` (GitLab Code Quality JSON: line numbers and severity, not marked experimental).
- **Choice:** `biome lint --reporter=gitlab`, read by `src/signals/biome.ts`. Detection: a JSON array with `"check_name"` and `"fingerprint"` (in none of the ESLint, golangci-lint and ruff formats); it is tried before ruff, since a GitLab report also has `"location"`. An empty report (`[]`, a clean project) goes through the ESLint reader and gives the same result. Other GitLab Code Quality producers are read the same way.
- **Severity:** from the Biome source (`crates/biome_cli/src/reporter/gitlab.rs`): Fatal → `blocker`, Error → `critical`, Warning → `major`, Information → `minor`, Hint → `info`. `blocker` and `critical` are lint errors; `major`, `minor` and `info` are warnings (decided with the user: a rule set to `info` in `biome.json` is still a finding). `blocker` and `info` were not seen in real output, only in the source. A parse error is `check_name: "parse"`, `critical`: an error. An unknown severity makes the lint status `error`. The rule is `check_name` as written (`lint/suspicious/noDoubleEquals`, the text `biome-ignore` uses), the message is `description`; only `location.lines.begin` counts.
- **Security:** Biome's security rules (`noBlankTarget`, `noDangerouslySetInnerHtml`, `noDangerouslySetInnerHtmlWithChildren`, `noGlobalEval`, `noSecrets`) stay lint findings and do not go into the security signal. farol's built-in TypeScript rules already report the same patterns on every added line, with or without a report, so mapping them would count one line twice. The secret detectors are not the same. ESLint security plugins are not mapped either.
- **Paths:** Biome writes paths relative to the folder it runs in; farol reads relative report paths from the project directory, so CI must run Biome there (`(cd <project> && biome lint --reporter=gitlab .) > reports/biome.json`; the redirect is outside the subshell, so the file lands outside the project and Biome 2.3.14 does not lint its own report, which it does even with `vcs.useIgnoreFile` when `reports/` is not ignored). A path that is not a file of the head commit when read from the project directory, but names a changed file of the project when read from another folder (the repository root, a parent or a child folder), means Biome ran in the wrong folder: the lint status is `error`, naming the path and the project directory to run Biome in (decided with the user), instead of those findings silently becoming context. Checking the head tree and the changed files, not only the prefix, keeps a project folder named like the project (`app/app/page.tsx` written as `app/page.tsx`) valid; a wrong path on an unchanged file is context either way. Whether a path is a head file comes from the head tree's file list, never its contents (any file type Biome lints, such as CSS, can be named). Go and Python projects first knew only the changed files here, so a finding on an unchanged file whose name ended a changed file's path also gave `error`; they read the full head tree since 2026-10-28 ("golangci-lint reports from another folder"). A report with an unknown shape names the first field that failed. Only stdout is the report (the summary goes to stderr); `--verbose` keeps only verbose diagnostics, so CI must not pass it; `biome ci` adds formatter diagnostics, so the docs say `biome lint`.
- **Test report:** `test/fixtures/signals-biome/reports/biome.json` was captured with Biome 2.3.14 and empwr-platform's `biome.json` (`biome lint --reporter=gitlab .` inside `services/assess`, on seeded files), with the parse-error entry removed.
- **Limits:** `biome-ignore` comments became suppressions later (2026-10-27, "Biome suppression comments").
- **Reason:** the GitLab format is the only stable 2.3.14 output with both line numbers and severity, readable without a new dependency. Decided with the user (CHA-14802).

## 2026-10-27 — Biome suppression comments

- **Problem:** the suppressions signal lists the comments a PR adds to switch checks off (`eslint-disable*`, `@ts-ignore`…), but not Biome's, so Biome projects showed too few suppressions.
- **Forms (Biome docs, tried on 2.3.14):** `biome-ignore <category>[/group[/rule]]: <reason>` covers the next line; `biome-ignore-all` at the top of a file covers the file; `biome-ignore-start` … `biome-ignore-end` covers a range. Categories are `lint`, `assist`, `syntax` and, for the formatter, `format`.
- **Choice:** three kinds, `biome-ignore`, `biome-ignore-all` and `biome-ignore-start`, found like the ESLint and TypeScript directives (comment trivia from the TypeScript scanner, so the same text in strings, templates and JSX text is ignored). As in Biome, a Biome directive also counts at the start of any later line of a block comment (after spaces and `*`), so a JSDoc that starts with text or with a `format` ignore still reports a `lint` ignore below. The kinds keep the scope visible because the scope sets the key finding: `biome-ignore-all` and `biome-ignore-start` make the "added suppressions" finding `high`, like `ts-nocheck` and `eslint-disable`; plain `biome-ignore` (next line, named rules) keeps it `medium`, like `eslint-disable-next-line` (decided with the user). Python's `type-ignore` and `pyright-ignore` (every type error of a line, like `ts-ignore`) are `high` too (decided with the user in the final review; file-wide Go and Python forms are CHA-14880).
- **Not reported:** `biome-ignore-end` (it closes a range, so a range counts once); comments whose categories are all `format` or `assist` (one that also names `lint` or `syntax` is reported, since Biome then switches that check off; decided with the user: the formatter leaving a statement as written, or imports not sorted, switches no check off, like `prettier-ignore`).
- **Reported although Biome rejects them:** a comment without a reason (Biome reports `suppressions/parse`), one at the end of the line it should cover, or `biome-ignore-all` below the top (Biome reports `suppressions/unused`): the PR added them to switch a check off, and telling them apart would mean rebuilding Biome's placement rules.
- **Limits:** only code files are read, so Biome comments in CSS, JSON or GraphQL files are not found. The new kinds are additive enum values; `schemaVersion` stays 1.
- **Reason:** CHA-14847, after CHA-14802 (Biome lint reports).

## 2026-10-28 — golangci-lint reports from another folder

- **Problem:** golangci-lint v2 writes relative report paths from the folder of its configuration file by default (`run.relative-path-mode: cfg`). With one `.golangci.yml` at the repository root and the project in `services/api`, a finding on `internal/a.go` is written `services/api/internal/a.go`; farol read it as `services/api/services/api/internal/a.go`, so every finding became context: lint `ok`, gosec findings lost. It failed open.
- **Tried on golangci-lint v2.13.2** (project in `services/api`, run there): root configuration → `services/api/internal/a.go`; same with `--path-mode=abs` → absolute path; `run.relative-path-mode: wd` or `gomod`, a configuration in the project folder, or none → `internal/a.go`. `relative-path-mode` has no command-line flag (configuration file only); `--output.path-mode` is not a flag.
- **Choice:** both docs and code (decided with the user). The README and `docs/reference.md` pass `--path-mode=abs`: one flag, whatever the configuration. `parseGolangciReport` gets the Biome wrong-folder check, moved to `firstPathFromOtherFolder` in `src/signals/paths.ts`: a report path that names no head file from the project directory but names a changed project file from another folder gives lint status `error`: `the golangci-lint report path <path> is not relative to the project directory: run golangci-lint with --path-mode=abs` (running in another folder does not help, since the paths follow the configuration file).
- **Head tree:** Go and Python projects now know every file of the head commit (`git ls-tree`), not only the changed files. Go needs it: with only the changed files, a correct report naming an unchanged `main.go` while `cmd/x/main.go` changed gave `error`. Python gets it from the shared Go/Python code path; ruff writes absolute paths, so its reader has no folder check.
- **Failed runs:** a run that cannot load the packages (tried on v2.13.2 with a pattern naming no folder) writes `"Issues": []` and the reason in `Report.Error`; farol read it as clean. It now gives lint `error`: `golangci-lint did not finish: <reason>`. Type errors in the code are `typecheck` issues, not `Report.Error`, and read as findings as before.
- **Limits:** an absolute path outside the repository (the linter ran in another checkout, such as a container) stayed context in every reader; a report with no path in the repository is now an error (2026-10-29, CHA-14882); the docs point such setups to `run.relative-path-mode: gomod`. A root-relative path that, read from the project directory, also names a head file (project `api` with a package folder `api/`) is read as that file, as for Biome: the check only fails closed when some wrong path names no head file. A wrong path that names only unchanged files is context, which is correct: no finding falls on a changed line. A configuration file in a child folder of the project (passed with `-c`) gives paths that start with `../`; they name no changed file, so they stay context (rare: golangci-lint looks for its configuration upward from where it runs).
- **Reason:** CHA-14863, found in the final review of CHA-14802.

## 2026-10-29 — reports written in another checkout

- **Problem:** every lint and coverage reader maps an absolute report path outside the repository root to nothing. When the tool ran in another checkout (a container at `/src`, another runner folder), no path matched a changed file: lint read `ok` with 0 findings on changed lines (gosec and flake8-bandit findings were lost), and coverage showed every changed file as missing from the report. This failed open.
- **Choice (decided with the user):** a report that names files but none in the repository gives that signal status `error`: `the <label> report names no file in the repository <root> (first path: <path>): write the report in the same checkout as farol`. "In the repository": an absolute path under the root after symlinks are resolved, or a relative path (read from the project directory) that does not climb above the root. One check (`firstPathFromOtherCheckout` in `src/signals/paths.ts`, thrown by `assertSameCheckout` in `src/signals/coverage.ts`) runs in all six readers (ESLint, Biome, golangci-lint, ruff, Istanbul, coverage.py) before paths are mapped. An empty report, and empty paths in a report, do not count. Resolving symlinks now fails only on a missing path (`ENOENT`, `ENOTDIR`: the path is kept); any other error (a symlink loop, no permission) gives that signal status `error` naming the path, instead of being hidden.
- **Not chosen:** any outside path → error (coverage.py `source` and Istanbul `allowExternal` can list files outside the repository on purpose); an outside path that ends with a changed file (a changed `services/api/__init__.py` read from the project folder shrinks to `__init__.py`, which every installed package has); mapping foreign paths back to this checkout (a guess; a `--report-root` flag can follow if a real setup needs it).
- **Limits:** a report that mixes paths of this checkout and of another one still reads the foreign ones as context. coverage.py run only on an installed copy (tox or nox without `[paths]`) now gives `error` instead of "missing from the report": the checkout was not measured. macOS paths that differ from the root only in case give `error` (`realpathSync` keeps the case it was given). The Go coverprofile uses module paths, not file paths; a profile with no line of the module is CHA-14900.
- **Reason:** CHA-14882, found while planning CHA-14863 (which tells users to pass `--path-mode=abs`).

## 2026-10-29 — git-ignored generated code (`generated`)

- **Problem:** empwr-platform assess git-ignores `src/generated/{prisma,proto}` (Prisma client, protobuf types). farol reads git objects only, so the 11 committed files with value imports from there (database repositories, `map-prisma-error.ts`, `models.routes.ts`, `proto-codec.ts`) had an unresolved import: every PR that touched one was `unknown`. Type-only imports were already ignored.
- **Choice (ticket option 2):** a config key `generated` (project-relative globs, matched against the import target as written). In `classify`, an unresolved import whose target is generated no longer raises `unresolved-import` because its importer changed; it still does when the PR deleted or renamed the target. A target is generated when it is inside the project, its project-relative path matches a glob, and its folder holds no file of the head commit (`createGeneratedMatcher`, `src/classify/roles.ts`): a typo in an import of committed code, or a target outside the project, stays `unknown` even under `**`. So committed files under a too-wide glob still resolve, and deleting one that is still imported stays `unknown`. The imports stay in `diagnostics.unresolvedImports`. Tried on two assess commits (6749de91a, 2cb4219c2): `unknown` → `touches-existing`.
- **Not chosen:** reading the generated files from disk after the generators ran (ticket option 1: generators before farol, working-tree reads, a large Prisma client); auto-detection from the committed `.gitignore` (a parser, and it would silence imports into any ignored path such as `dist/`); reusing `exclude` or `ignore` (they leave files out, which is not the same meaning).
- **Generator inputs (decided with the user):** a change to `prisma/schema.prisma` stays `touches-existing` with no endpoint listed (not part of the import graph); `roles.global` is the documented option. Linking inputs to the importers of the generated code: see 2026-11-24 (CHA-14905).
- **Limits:** a `baseUrl` specifier has no target path, so it stays `unknown` (fail closed). A React Router route bound to generated code still fails in the adapter. In working-tree mode (no git ref) generated files that exist on disk resolve, so a local result can differ from CI. A typo in an import inside a generated folder itself (`client.js` misspelled) is not caught; the TypeScript build of the PR fails on it. Generated code outside the project folder is not supported. Go and Python projects reject the key (they do not read it).
- **Reason:** CHA-14807 (A3 of the assess support).

## 2026-10-29 — Hono mount prefixes, one entry per mount

- **Problem:** empwr-platform assess mounts Hono sub-apps with `app.route(prefix, factory(…))`; each factory returns a `new Hono()`. farol ignored `route()` and keyed endpoints by `METHOD path` as written, merging the same key across files: 45 real endpoints became 31 keys (`GET /` of 5 files was one entry, `GET /whoami` instead of `GET /admin/api/whoami`), and a change to one factory's `GET /` hit all of them.
- **Choice:** `src/backend/hono.ts` builds a graph of Hono apps with the checker: apps are `new Hono()` expressions and parameters typed `Hono` (`Hono` imported from `hono`, `hono/*` or `@hono/*`, also through project re-exports such as `export { Hono } from 'hono'`; read on the imports, so it works without `node_modules`). Edges: mounts (`X.route(literal, target)`), and arguments passed to a `Hono` parameter. Expressions are followed through variables, imports (aliased symbols), `export default`, chained app methods (`route`, `get`, `use`…), and factories with one returned app (returns of nested functions are not counted). Roots (no incoming edge) have base `/`; each path from a root gives one base, joined with `mergePath` of hono 4.13.13. REST handlers are anchored by file and path as written; their endpoints are the path under each base (Express and Fastify: as written, unchanged). A change to a handler hits only that handler's endpoints; problem texts name the full keys.
- **Mounts in diffs (decided with the user):** mount calls are diff items like handlers (id: file, normalized text and, for repeated texts, the occurrence), blanked out of the module code. A new mount is additive and its endpoints are new, unless (all checked in modified and added files):
  - its sub-app, or an app mounted or passed under it, registers middleware (`use()`, a handler that takes `next` — inline, or a named handler on `all` or a `*` path whose function takes two parameters or cannot be found — or Hono `on()` with three arguments or more, whose paths farol does not read) and one request can reach both the mount's full path and an existing endpoint (segments compared one by one; `:param` and `*` match any segment and a `{…}` pattern or a final `*` the rest, so `/orgs/:id` covers `/orgs/:orgId/x` and `/admin/api/x` reaches `GET /admin/*`): the middleware runs for those endpoints, which are touched. Without middleware a mount only adds routes, like a new handler: a parameter or wildcard route that shadows an existing route is additive (decided with the user in the final review: otherwise the assess `GET /admin/*` catch-all made every new admin module `touches-existing`);
  - it serves a route with the full key of an existing endpoint, `ALL` matching every method (that endpoint changes). Route order is not compared: a route that only shadows an existing pattern is additive;
  - its receiver or target runs code (a call that is not a named factory with static arguments, `x.use(mw).route(…)`, `other.use(…)` as target);
  - farol cannot compute its full paths.
  A removed or changed mount is a problem (`mount '/x' was removed`). Mounts are read in the files the table marks as Hono (an import or re-export of hono, or a mount the checker resolves, also in a file without a hono import); elsewhere a `route(a, b)` call is module code as before. In every REST or resolver file, new top-level code runs when the file loads and is a problem, like Go and Python "runs at startup": a statement runs code when, outside function bodies and instance fields, it has a call, `new`, a tagged template, `await`, a decorator, an assignment (except to `module.exports`/`exports`), static class code or a class built from an expression. `require('x')`, `gql` templates and `new Hono()` of a hono package do not count. Handlers and mounts are compared on their own. `app.use(mw)`, `const db = connect()`, `const { a = boot() } = c`, `globalThis.x = 1` and a new side-effect import are problems. A new handler whose registration runs code (`app.use(mw).get(…)`, `get('/x', rateLimit(), h)`) is a problem, and so is a new handler that can call `next` (it runs for other endpoints). New `require()` and `export … from` of other modules are not problems, like new named imports. A changed resolver file with no entries left is still compared. The base endpoint list is the head graph without the PR's added mounts and handlers, so a new factory's `GET /` no longer hides an existing `GET /`. Files with mounts are resolver files.
- **Fail closed:** in a file that imports `hono`, what farol cannot follow is a `dynamic-route` (class `unknown`), never a path as written: a prefix that is not a string literal, a mount target or Hono argument that does not resolve (`basePath()`, several returned apps), a mount target that is a parameter (its apps come from the callers), a receiver that does not resolve (`this.app`, `deps.app`, type aliases of `Hono`, `OpenAPIHono`), a `use()` on an app that does not resolve, spread `route(...args)`, an app reached only through a cycle. A mount on a parent that does not resolve is also a dynamic route in a file without a hono import when its target is a Hono app. Like route files, a dynamic route makes every PR `unknown` (decided with the user); assess has none.
- **Not chosen:** every `Hono` parameter as a root (the ticket's text: a wrong silent prefix when a helper adds routes to an app it receives); building the base Hono graph to name the endpoints under a removed mount (a second program for a rare case that is already `touches-existing`); following mounts through parameters; Express `use('/api')`, Fastify `prefix`, `OpenAPIHono` as an app, `app.on()`, `app.mount()` (not in assess); route shadowing by a new route (a new handler or mount without middleware that serves a URL an existing catch-all served is additive, as for handlers).
- **Limits:** registration order is ignored (a handler added after its app is mounted is listed under the mount: more endpoints, never fewer). An app nothing mounts is a root, also a factory only called from tests. Two apps in one file with the same path as written share an anchor (changing one lists both). When a mount line is added before an identical one, the added one is the later occurrence (its coverage is checked on that line's app). A `use()` call on a non-Hono object in a Hono file is a dynamic route. Re-exports are followed one module deep for files farol cannot resolve. Files with only argument edges (`main.ts`) stay `source`. Handlers that call injected use cases reach no use-case file (CHA-14809).
- **Tests (decided with the user):** a small assess-shaped fixture (`b11-hono`: parameter root, `route('/')`, nested `/admin/api`, a factory mounted 3 times, middleware arguments) and unit tests on an in-memory program; on the real assess code (3afdc1db3) `farol routes` gives 45 distinct keys and no `dynamic-route`, and commit 6749de91a lists its 8 new model endpoints under `/admin/api/models`.
- **Reason:** CHA-14806 (A1 of the assess support).

## 2026-10-30 — Hono middleware and error handlers on their routes (CHA-14808)

- **One placement rule:** `use()`, `on()`, `onError()` and handlers that can call `next` run for Hono endpoints whose path overlaps their full path (`underPath`, `src/backend/hono-paths.ts`, new file because `hono.ts` was near the 400-line limit). The path is the literal, else `*`. Their argument modules join the `modules` of those endpoints. Fastify and Express endpoints in the same program are never placed under a Hono app.
- **Guards:** the arguments between the path and the last handler, and the options of `route({ … })`, are modules of that route, for every REST style. A same-file variable that holds a handler or a guard is followed. So Express and Fastify gain reach for these; their other results do not change.
- **One comparison rule, decided after plan review:** registration lines are not compared on their own (a separate diff had numbering that could disagree between syntax and checker, and could list nothing). A modified file that holds an app in the base or the head is compared, also with no handlers (`server.ts`, `admin-errors.ts`, `main.ts`). "Holds" means `new Hono()`, a parameter typed `Hono`, a variable set to an app from a factory, a mount on an app, or a `use`, `onError` or `on` call. The line-by-line comparison treats moved statements and new object properties as additive, which is wrong for code that installs middleware (final review): in a source file that holds an app, any change beyond comments and formatting is not additive, and in a handler file that holds an app, statements that changed order and new properties of top-level objects are not additive. When its module code changes, new load code appears, or a chain or a handler that can call `next` changes, every endpoint under its apps is hit, plus the endpoints that have the file in `modules`. With no app left in the head, every Hono endpoint is hit: a removal must never list zero. A plain handler's own body change still lists only that handler, also when it has a guard.
- **Handlers that can call next are registrations (reversed in plan review):** the first plan left them out because of registration order, which farol ignores anyway; `app.all('/api/*', auth)` is a real way to install auth.
- **A registration's own file does not join `modules` (changed during implementation):** the file comparison catches its edits, and its imports would otherwise reach every endpoint (`main.ts` imports everything).
- **`resolverAnchors` is unchanged:** variables are followed only at REST handlers and middleware arguments. A global change would alter GraphQL, Express and Fastify reach.
- **A source file with a non-additive impact keeps its graph reach:** a helper's importers are still listed.
- **Fail closed:** `onError` on an app that does not resolve is a `dynamic-route`. So is a middleware argument or guard whose code comes from the callers: a parameter, also through a property, a destructuring, a spread, a call or a variable, `this`, or a variable with no value. An app passed to a project function whose parameter is not typed `Hono` is one too, because what the function installs cannot be placed; library functions (`serve(app)`) are not. A function called on a namespace or an object (`routes.register(api)`) is now followed. `onError` does not mark a new mount as having middleware: it adds no code to other endpoints' requests.
- **Limits that list more:** order is ignored; a sub-app's `onError` does not shield it from its parent's; `onError` is placed like `use('*')`; methods are ignored for handlers that can call `next`; a helper edit in a file with apps lists the whole app, and for an app mounted at `/` that is every Hono endpoint; a `get` guard also lists `POST` routes under its path.
- **Limits that list fewer (the class stays `touches-existing`):** a module is compared by file, so `parseBody` and `bodyLimitGuard` in `parse-body.ts` give the same routes; a transitive user of a helper exported by a handler file is not reached (direct users are). `notFound` is left out: not in assess.
- **Tests:** fixture `b12-hono-middleware`. On assess (08274c246, scratch clone): 45 keys, 0 dynamic routes; `admin-auth.ts`, `admin-errors.ts` and `admin.routes.ts` list 44 (43 under `/admin/api` plus `GET /admin/*`, the ticket's number); `request-logger.ts`, `error-handler.ts` and `server.ts` list 45; `parse-body.ts` lists 13; `health.routes.ts` lists 1.
- **Not chosen in the final review:** one helper for the `Hono` import names (the two loops differ: one keeps any module, for project re-exports); dropping the removed-call and removed-`onError` test rows (each is a different user-visible edit).
- **Layout:** `hono.ts` was at 388 lines, so the app resolver moved to `hono-resolver.ts` and the reading of registrations to `hono-registrations.ts`.
- **Code is compared by its parsed tokens (final review pass 3):** `codeTokens` (`src/project/parse.ts`) is the one reading of code for handlers, module code, mount ids, source files with an app and frontend declaration hashes. Text comparisons hid real edits: `//` in a template string or JSX text looked like a comment, and whitespace and comma cleanup also rewrote strings. Strings, templates and regular expressions are one token each. Comments, formatting, a missing `;` and a trailing comma in `{}` or `()` do not count, so a formatter run on an app file is additive. Every statement ends with `;`, so `return\n1` differs from `return 1`. Text the parser skipped is kept. The barrel rule keeps its own text: it is only a message there.
- **Order of what stays (final review pass 3):** in a file with an app, statements and calls that stayed must keep their order; new ones may appear between them. Moving `use()` past a handler or a mount, swapping two handlers (the first match serves the request) and swapping two mounts are changes. Inline function arguments are left out of the call order: a new handler with the same inner `c.text('x')` as another stays additive. The `Limits` line above about order concerns which endpoints are listed, not this check.
- **Same key in one file:** the handlers with one path as written are compared together, so an edit of any of them lists all their endpoints.
- **Other fail-closed gaps closed in pass 3:** a new `require('x')` that keeps no value is load code, like a side-effect import. A handler on an imported app makes the file hold that app. A two-argument `route()` makes a file version hold an app also with no hono import, so removing the only mount lists endpoints. A rest parameter can be `next`, and a `{…}` path is wide like `*`.
- **Spreads:** an app spread into a function with a `Hono` parameter is a dynamic route, and a parameter held in an array that is spread into `use()` is one too.
- **Schema files with module code (found in pass 3, older than this ticket):** a code file with the role `schema` is compared like a resolver file, with `gql` templates blanked out: the SDL has its own comparison. An edit of its module code was `isolated`; a new SDL field stays additive.
- **Not changed in pass 3:** `export … from` stays additive: a named import runs its module too, and the earlier decision stands. A new named handler on a `:param` path is not treated as middleware by the file comparison, which has no checker: most new endpoints look like that. The program table does treat it as middleware when its resolved function takes `next`, so an edit of its module lists the endpoints under its path. A parameter passed inside a middleware call (`use(wrap(mw))`) is not a dynamic route: `use(cors(options))` would make every PR `unknown`; the class stays `touches-existing`. Express and Fastify inline handlers with two parameters still read as middleware when added (older, lists more): follow-up.
- **Final review pass 4, place of a call:** registrations are blanked out of module code, so a handler or mount moved to another function left the same tokens. Each call now records where it runs (`src/backend/call-order.ts`): its top-level statement, by the code of that statement without registrations, and its block inside it (a block, a `case`, a branch of `if`, a loop body). A call the head still has, but not in that place, is a change. Function arguments are read too, except the arguments of a handler call, which are compared with the handler.
- **Pass 4, order outside Hono (older than this ticket):** the order, place and new-property checks run for every file with REST handlers, so swapping `app.use(auth)` and a handler in Express or `register` in Fastify is a change.
- **Pass 4, other gaps closed:** a copy of top-level code is new load code (`app.use(mw)` added again above a handler); a top-level `throw` is load code; the code inside `${…}` of a `gql` template is module code, and only the literal parts are SDL; JSX text is read as React reads it, so `{a} items` and `{a}items` differ while line breaks and indent do not; a routes file must keep every token of the base outside its imports, because the line comparison ignores spaces inside a string (older than this ticket).
- **Pass 4, dynamic routes:** the check follows conditionals, binary operands and object values, and any variable that is not `const` counts as code that can change. The last argument of a handler call is checked too: `app.get('/x', h)` with a parameter `h` is a dynamic route. A call stays followed by its callee only, so `use(cors(options))` with a parameter is not one. Assess has none.
- **Corrects the 2026-10-29 entry:** a named handler counts as middleware on any path when its function takes `next`; only one farol cannot find needs `all` or a wide path.
- **Not changed in pass 4:** `namedNext` on a `:param` path with a function farol cannot find (`createMiddleware(…)`) lists fewer endpoints, and the class stays `touches-existing`; widening it would list every endpoint for most factory handlers. A Hono endpoint whose last argument is a spread of an imported array or a call (`app.get('/x', serveStatic(…))`) is not in the endpoint table: an edit of its module gives `touches-existing` with no endpoint listed; this needs a change to the REST reader, so it is left as a follow-up. In a file that imports apps from other files, removing the last registration of one app leaves that app out of the list, because the app graph is read only from the head; the class stays `touches-existing`. A `var` declared twice at the top level is not load code, because a linter or the type checker rejects it. A `/** @jsx */` pragma is a comment to the parser, so an edit of it is not seen.
- **Final review pass 5:** code tokens collapse repeated `;` (a blanked handler left its `;`, so a new handler in a function read as a change in code with semicolons) and ignore a trailing comma in `[]`. A new top-level object is additive: only a new property of an object the base has is a change. Copies of a call count one by one when a call moved. A new handler with the full key of an endpoint in another file changes that endpoint, like a new mount. `functionOf` also follows shorthand properties and names held in properties or variables.
- **Handlers from parameters stay dynamic routes (pass 4, confirmed in pass 5):** `routes.get('/items', ctrl.list)` with a parameter `ctrl` makes every PR of that repository `unknown`, because farol cannot find that code and it can call `next`. A repository that injects controllers this way gets no other class until farol can follow them.
- **Routes files, not changed in pass 5:** the spec's routes rule compares key, entry module and layouts, and it does not read other attributes or new statements. So a new `loader:` line, or a new top-level `throw`, gives `isolated`. This is older than this ticket and the spec allows it; changing it needs a spec decision.
- **Binding elements:** `const { reg } = fns` with `reg` passed an app still loses the mount above it (the path is the one written, the class is unchanged).
- **Copilot on pass 5:** a comma after a last hole of an array counts (`[,]` is not `[]`). Only spaces and tabs are JSX indent: compilers differ on a non-breaking space at the end of a line, so removing one is a change. A property of an imported module that can change (`export let`) is a dynamic route. A guard in a shorthand property reaches what its variable uses. `/files/:name?` covers `/files`.
- **Reason:** CHA-14808 (A2 of the assess support).

## 2026-11-02 — Non-HTTP entry points of TypeScript backends come from the configuration

- **Problem:** assess runs code from Kafka handlers, cron jobs, gRPC services and scripts. A change to code only these run gave `touches-existing` and listed no entry point.
- **Options:** detect `addService`, topic maps and schedulers in the code; or name the files in the configuration.
- **Choice:** the configuration: `backend.entries`, kind (`JOB`, `CONSUMER`, `RPC`, `RUN`) → globs. Each matching program file is one entry point. Detection can come later. Other languages and frontends reject the key, because they would ignore it.
- **Reach:** an entry point runs the modules its file names, found with the type checker as for REST handlers, then value imports from there. The import graph alone is not enough: assess handlers `import type` their use case and call its method. Measured on assess: of 145 source files with no entry point, the graph connects 15 and these anchors 24 (56 with experiment scripts).
- **Names (differs from the ticket):** keys use the repo-relative file (`CONSUMER src/a.handler.ts`), not `CONSUMER <topic>` or `RPC <svc>/<method>`. Topics are runtime values in assess, one handler serves many, and a name in the configuration can go stale. `RUN <file>` in Python already works this way.
- **New or existing:** an entry point is new only when the PR adds its file. A renamed file stays an existing entry point, so the code it reaches is never read as "reached only by a new route".
- **A glob that matches nothing is not an error:** with no entry point, a changed file still gets `touches-existing`, so no class is wrong and only the list is empty, as before. A check would make a PR that deletes the last job, or an old commit, `unknown` or a failure. `farol routes` shows the list.
- **The file of an entry point is never additive (final review):** barrels, files with handlers and files that hold an app can have additive edits. For a named file that is wrong: a new `export … from` runs when the entry point starts. Any edit of the file lists the entry point, also beside the endpoints of the same file.
- **What counts as a use (final review):** import and re-export statements do not. A class named only as a type is not run, and a method call through it still anchors its file. The risk of a named file counts its entry point, also when other endpoints live in that file. A file of types only, also a barrel, is not an edited entry point: it runs nothing. Under `verbatimModuleSyntax`, a statement counts as types only when it is written `import type` or `export type`: the compiler keeps `export { type A } from './a'`, and `./a` runs. This also applies to files with the role `source`. Barrels get this check only when named as an entry point, so a repository without `backend.entries` keeps its risk list. A call by string key (`useCase['execute']()`) does not anchor: assess has none, and the class stays right.
- **Globs:** `!`, `./`, `../` and a leading `/` are rejected, also inside braces. A leading `/` matched nothing, because files are matched by their repo-relative path. `./` only matched at the repository root, not in a monorepo; `../` gave no entry point or also listed other files; `!` made every program file one. `!(a).ts` is a positive glob and is allowed. `exclude` wins over a glob, as it does for every other rule, and the file shows as `file-excluded`.
- **Limits, not changed:** one hop through a class imported as a type. Interfaces and inline types stop reach (since 2026-11-19, `implements` of a project interface is followed; since 2026-11-24, an inline parameter type of a Hono factory gets the classes of each mount's arguments; other inline types still stop reach). A file with the role `resolvers` or `schema` skips reach, so an entry point that reaches one is not listed for its changes, and the class stays right. A deleted entry file gives `existing-file-deleted`, and no reason names the entry point. Topics and `.proto` files are not read. A matching file outside the TypeScript program gives no entry point. Usage reports match no span to a file-named key (as with Python `RUN`), so the traffic share leaves these entry points out.
- **Reason:** CHA-14810 (A5 of the assess support).

## 2026-11-03 — Statements that name only inline types, and rooted globs (final review of PR #13)

- **Problem:** with `verbatimModuleSyntax`, the compiler keeps `import { type A } from './a'` and `export { type A } from './a'`, so `./a` runs. The import graph dropped both statements, so a change in `./a` did not list the entry points that load it.
- **Decision:** when the project keeps such statements, the graph gives a `side-effect` edge to the module, and the types-only check of a file counts only `import type` and `export type` statements. A local `export { type A }` (no `from`) loads no module and stays types only. A declaration file (`.d.ts`) emits nothing, so its imports never count. The project keeps them with `verbatimModuleSyntax`, `preserveValueImports` or `importsNotUsedAsValues` `preserve` or `error`. TypeScript 6 ignores the last two in its own emit, but a project can build with an older compiler, so farol reads them and fails closed.
- **Globs:** every path glob of the configuration (`roles.*`, `exclude`, `ignore`, `generated`, `extraFiles`, `context`, `coverageIgnore`) rejects a leading `/`, also as an alternative of a leading brace group (`{a,/b}`, `{,x}/b`). Changed files have relative paths, so a rooted glob matched nothing. In `roles.global` that silently lost the class `global`. Text before a brace is a prefix, so `src{/,/jobs/}*.ts` is accepted. An escaped `\/` counts as a `/`. A group with one alternative (`{/a}`, `{}`) is literal text, as picomatch reads it. A glob of thousands of nested braces fails with a stack overflow: it fails loudly, and no real glob nests that deep. Extglobs such as `@(/src)/a.ts` are not checked: an unlikely typo that also matches nothing.

## 2026-11-03 — A rename out of production code is a change (CHA-15044)

- **Problem:** a file's role came from its new path only. A job renamed to `*.job.test.ts` gave `isolated` with `tests-modified`, though its code was gone. The same held for a story, excluded or outside path, and the `ignore` filter dropped a rename to an ignored path before classification. In assess, the import left behind (`export … from './drain-eval-runs.job.js'`) was not seen as broken either: the target keeps `.js`, and only `a.ts` and `a` were compared.
- **Decision:** a renamed file whose old path counts as production code and whose new path does not (test, story, excluded, outside) gets `existing-file-renamed`, so `touches-existing`, and no `tests-modified`. The check lists the roles that do not count, so a new role counts. A rename stays in the classification unless both of its paths are ignored. Its ignored new path reads as not production code, so a rename from production code gives `existing-file-renamed`; it gets no role rule (a `package.json` moved there is not `global`), no dependency diff, no parse errors or unresolved imports of its own, and no signals (coverage, lint, tests modified), and `ignoredFiles` lists it. The tests-modified signal leaves out a rename out of production code too. An unresolved import matches a removed file through the extensions TypeScript tries: `.js` → `.ts`, `.tsx`, `.d.ts`, `.jsx`; `.jsx` → `.ts`, `.tsx`, `.d.ts`, `.js`; `.mjs` → `.mts`; `.cjs` → `.cts`. It gives `unresolved-import` (`unknown`), as a stale import without an extension already did. A removed declaration file matches too (`./a` and `./a.js` → `a.d.ts`, `./a.mjs` → `a.d.mts`). A folder index matches only the raw target (`./lib`, not `./lib.js`).
- **An old global, manifest, lockfile or infrastructure path does not force its own class** (decided with Ethan): `touches-existing` meets "never `isolated`". A global file renamed to a source path stays `touches-existing`, as before.
- **Limits, not changed:** a rename out lists no affected entry points, and the file leaves the risk list, so risk can read low. In Go and Python a delete lists its entry points, and this rename does not. A source file renamed to a lockfile path, with real dependency changes in the same PR, stays `isolated` (read in the code, not run). An old path outside the project counts as not production code: treating it as production would make every rename inside another package of a monorepo `touches-existing`. A stale import of it still gives `unknown`. A manifest renamed to a test, excluded or ignored path gets no dependency diff, so its removed dependencies are not listed (a delete of it gives `manifest-changed`). An ignored old path counts as production code: a rename from it to a test path gives `touches-existing`, as a rename from it to a source path already did. Reviewer suggestions leave out an ignored new path, as the signals do.
- **Reason:** CHA-15044.

## 2026-11-05 — Ruby support classifies PRs and lists no endpoints (R0 spike, CHA-14816)

- **Question:** can a parse-only Ruby helper give useful classes and endpoint lists for empwr `api/` (Rails 8.1, Ruby 3.3)?
- **Method:** a throwaway helper (Prism, `ruby --disable-gems`, never loads the app) ran on 50 PRs: every 8th of the 399 `api/` PRs in the 90 days up to empwr `9093adae5`, without release and revert PRs. Three strategies for a call on a receiver: every method with that name; a type guessed from a constant or a variable name, else by name; a receiver of unknown type reaches nothing. 10 PRs were checked by hand. The results were the same on Ruby 3.3.13 (Prism 0.19) and Ruby 4.0.9 (Prism 1.8).
- **Criteria (fixed before measuring):** a strategy counts only with 100% recall on the hand checks. Go if at most 30% of PRs where code changed reach more than 20% of the routes, the median of `touches-existing` PRs is at most 50 endpoints, and `unknown` covers at most 20%.
- **Result: no-go on endpoints.**

  | Strategy | Over 20% of routes | Median endpoints | Recall |
  |---|---|---|---|
  | By name | 83% | 1,562 | below 100% on 5 PRs |
  | Typed | 86% | 1,562 | below 100% on 5 PRs |
  | Strict | 42% | 6 | 47–91% on 5 PRs |

  A typed call falls back to by name when the type is unknown, and one `@block.call` then reaches every endpoint. Strict reach misses MCP tools, view components and callback chains. Classes such as `Issue` are used in most of `api/v2`: the hand checks found more than 40 affected endpoints on half of the PRs. A complete list is nearly every endpoint; a short list misses callers.
- **The class works:** 31 `touches-existing`, 9 `global`, 5 `unknown`, 5 `isolated`. `unknown` is 14% of PRs where code changed. Migrations changed in 10 PRs.
- **Decision (Ethan):** Ruby support is class only. It keeps roles, change detection by method and class-body statement, `unknown` for code that cannot be read statically (computed `send`, `define_method`, `method_missing`, a removed class still named, an unreadable `routes.rb`), the `Gemfile` diff and the migration signal. It lists no endpoints: R2 (`routes.rb` entry points) and the reach part of R1 are dropped.
- **Draft roles (from the spike):** `global`: `Gemfile`, `Gemfile.lock`, `config/application.rb`, `config/environments/**`, `config/initializers/**`, `db/schema.rb`, `ApplicationController`, `ApplicationRecord`, `ApplicationJob`, `ability.rb`. Migrations (`db/migrate/**`, `db/structure.sql`) are their own signal and do not set the class. A `.md` file is documentation.
- **Change detection (from the spike):** adding a statement to a class body is additive, except a hook (callback, validation, `include`/`extend`/`prepend`, `default_scope`, `rescue_from`, `skip_*`, `included`) or a new superclass: these change what existing code does. Removing a statement is a change.
- **Ruby version:** Prism 0.19 from the Ruby 3.3 stdlib is enough. One difference was found: Prism 1.x rejects a top-level `yield` (ERB layouts), so ERB code is parsed inside a method. Helper tests run on Ruby 3.3 and on 3.4 or later.
- **No coverage signal for `api/`:** CI already blocks on undercover, and farol-style diff coverage agreed with it on the PR checked (179/179 lines). R4 keeps RuboCop and Brakeman only.
- **Reason:** CHA-14816. The spike code, hand checks and results are attached to the ticket.

## 2026-11-19 — TypeScript backends reach through `implements` of project interfaces (A4, CHA-14809)

- **Problem:** assess holds its repositories as interfaces (`deps.repo: IItemRepository`) and wires the classes (`PgItemRepository implements IItemRepository`) only in `main.ts`. A use case imports the port as a type and calls `this.repo.find()`, so the graph had no edge to the class. A change to a repository gave `touches-existing` with no endpoint.
- **Options:** match each class against each interface by shape (`isTypeAssignableTo`); follow explicit `implements` only; a configuration map from ports to classes.
- **Choice:** explicit `implements`, of ports declared in a project file (decided with Ethan). A port is an interface or a named object type (`type IRepo = { find(): … }`, final review). A lookup goes from each interface member declaration to the files of the classes whose `implements` types have that member. Keying by member declaration covers aliases (`implements Store`), interfaces that extend the port, `Pick<…>`, intersections and generics with no extra code. Two uses:
  - **Anchors:** when the code of a handler, resolver or `backend.entries` file uses such a member, the implementing files become modules of that entry point. A handler file is never an anchor of its own endpoint, so a graph edge alone would miss a route that calls the port directly. This keeps the list per endpoint: in the same file, `GET /ping` does not get the modules of `GET /models`.
  - **Graph edges:** a production file (not test, story, excluded or outside) that uses such a member gets a `static` edge to each implementing file, as globals do. A use is the same for anchors and edges: an identifier outside types whose symbol is the member (`x.find`, `const { find: f } = x`). Edges that already exist and edges to the same file are not added. The backend table returns these edges with the global edges, and one graph helper merges them.
- **Utility types (changes the 2026-10-17 entry):** the program has `noLib`, so `Pick`, `Omit`, `Partial`, `Required` and `Readonly` did not exist, and a field typed `Pick<IRepo, 'find'>` had no members. 13 assess use cases use `Pick`. The program now gets one virtual declaration file with these five types (and `Exclude`, which `Omit` needs), copied from `lib.es5.d.ts`. Its path is outside the project, so no file count, centrality or golden changes. Other lib files stay out: `Record`, `NonNullable` and other helpers still give no members. A project that declares its own global `Pick` (a script `.d.ts`) gets two declarations, and reach through `Pick` can stop there: rare, and `types: []` already leaves out the usual sources.
- **Why not by shape:** slow (every class against every interface), and small ports match unrelated classes: any class with `execute(params)` matches a one-method port. All 23 adapters in assess say `implements`.
- **Why project interfaces only:** as in Go (2026-10-21), `class Lru implements Map` must not link every `Map.get` call of the program.
- **Side effect:** implementing files get more dependents, so their risk level, merge score and route diagrams can change. Only edges and anchors are added: a PR can gain endpoints and never loses one, and no class changes.
- **Limits, not changed:** a class that matches a port without `implements`; shorthand destructuring (`const { find } = repo` resolves to the local variable); element access (`repo['find']`); classes and callers in files with the role `outside` (another package of a monorepo); `global.X` edges still start from every project file, tests included (unchanged); a subclass of an implementing class with no `implements` of its own; ports written as abstract classes (reach stops at the abstract class); interfaces that are only a call signature; mixins; key remaps with `as` in mapped types; interfaces in declaration files; inline object types (`read-resource.routes.ts` takes `{ list: { execute(…) } }`: since 2026-11-24 the argument types at each Hono mount are read, A8); frontends keep their behavior.
- **Reason:** CHA-14809 (A4 of the assess support).

## 2026-11-24 — Hono mounts reach the classes passed to an inline parameter type (A8, CHA-15672)

- **Problem:** in assess, `createReadResourceRoutes` serves 10 endpoints (list and get for issues, signals, evidence, tasks and escalations). Its parameter `ReadResourceUseCases<TList, TDetail>` has inline member types (`list: { execute(…) }`). No class implements them, so A4 does not apply, and a change to `ListIssuesUseCase` or `IssueReadRepository` listed no endpoint.
- **Options:** a configuration map from factories to classes (the ticket rules it out: it goes stale); per handler, map `useCases.list.execute` to a parameter path and resolve it at each mount; per mount, read the argument types at each mount.
- **Choice:** per mount (decided with Ethan). At each Hono mount whose target is a call, the checker compares each argument's type with the factory's declared parameter type. A project class is added where the parameter side is an inline object type (a type literal): the parameter itself, or one of its direct properties. The class files become modules of the endpoints that this mount serves (`mountKeys`), and only of those: the other mounts of the same factory do not get them. Reach from a use case to its repository uses the A4 edges.
- **Only inline parameter types (plan review):** with every class of every mount argument, assess endpoints that already reach one use case each (eval, prompts, models: parameters typed with classes) would list every use case of their mount. A parameter typed with a class or a port already reaches the class per handler or through `implements`, so it is left out.
- **Rules:** the argument's own type is read, so generic factories need nothing more; a class argument is not expanded into its fields; an optional property counts (`getNonNullableType`); the class file must be a production file of the program (not test, excluded or outside); `typeof C` counts as `C`. A named object type (`type Port = { execute(…) }`) is not inline: it is a port, and A4 follows it per handler (final review).
- **Precision:** per mount, not per handler: `GET /issues` and `GET /issues/:id` both get both issue use cases. The rule applies at every mount, also an outer one: a class passed where an outer factory's parameter has an inline member goes to every endpoint under that outer mount.
- **Side effect:** only modules are added, so a PR can gain endpoints and never loses one, and no class changes. A reason chain starts at the class file and does not name the mount.
- **Limits, not changed:** a factory call held in a variable before the mount; an argument whose type is a type parameter; `Pick<C, …>`, `Partial<C>` and other mapped types of a class; `C[]`, `Map<K, C>`; `new Router(deps).app`; curried calls `f(a)(b)`; spread arguments; two levels of properties; interface-typed members (out of scope, decided with Ethan); classes from packages. A PR that changes only the wiring of a mount argument (the type of `AdminUseCases.issues.list`, or `main.ts`) and not the mount line is read on the head only: a change to the old class lists no endpoint and stays `touches-existing`. Each of these lists no endpoint, as before.
- **Reason:** CHA-15672 (A8 of the assess support).

## 2026-11-24 — Review tooling for Claude Code: `/final-review` and `/xreview` (from empwr-platform)

- **Problem:** the review steps used on farol PRs (`/final-review`, `/xreview`) lived only in ChargerHelp/empwr-platform, so a session in farol could not run them.
- **Choice:** copy `.claude/skills/final-review/SKILL.md`, `.claude/commands/xreview.md` and `bin/xreview` (decided with Ethan). In `final-review`, Step 4 uses farol's npm scripts, golden updates and the committed `dist/`, in place of the Rails and Turborepo steps. `bin/xreview` is unchanged, except that its pointers to `docs/xreview.md` now name ChargerHelp/empwr-platform, where the setup is.
- **Not copied:** `docs/xreview.md` and `bin/test-xreview`, which refer to empwr-platform infrastructure.
- **Limits:** `bin/xreview` needs the Codex CLI, the AWS CLI, and the ChargerHelp `bedrock-review` profile signed in as the `BedrockCodeReview` role; without them it stops with a message. It holds ChargerHelp AWS names: review it before farol becomes public. It is development tooling, not part of the CLI or of `dist/`.

## 2026-11-24 — Refine admin UIs with the route table in `src/App.tsx` stay `global` (A7, CHA-14812)

- **Check:** empwr-platform `services/assess/admin-ui` (Vite, React Router 7, Refine) works with the `react-router` adapter and `routes.file: "src/App.tsx"`. `farol routes` gives 35 routes, no `dynamic-route`, and every page file is an entry. The `<Refine resources>` array only feeds the menu and is not read as routes, which is correct for this app.
- **Problem:** `src/App.tsx` is in the default `roles.global`, and `global` comes before `routes` in the role order. Each page PR edits `App.tsx` (a resource and a `<Route>`), so it is `global`. In a replay of all 13 commits that change `admin-ui/src` up to empwr-platform `bf927a616`, 11 were `global` and 8 of them only because of `App.tsx`. With `App.tsx` taken out of `roles.global`, the result was 3 `global`, 6 `touches-existing` and 4 `isolated`.
- **Rejected: remove `App.tsx` from `roles.global` in the project configuration.** The routes rule is additive when no line is removed and the route table does not change. A new prop on `<Refine>` (for example `accessControlProvider`) only adds lines, so a change to every page could be `isolated`. A new provider around `<Routes>` usually re-indents the children, which removes lines and gives `routes-not-additive`. This breaks "fail closed". The same gap applies to any routes file that holds code other than routes. CHA-15676 (A9) fixes the routes rule first. CHA-15677 (A10) then handles a routes file that is also a global file.
- **For now:** admin-ui keeps the default `roles.global`. Its page PRs are `global`, which is too strict. Under the 2026-10-18 "First calibration" entry, `global` alone gives a quick review. Leave admin-ui out of `calibrate` until CHA-15677 ships.
- **Reason:** CHA-14812 (A7 of the assess support).

## 2026-11-24 — Generator inputs (`generated[].from`, CHA-14905)

- **Problem:** after CHA-14807, a change to `services/assess/prisma/schema.prisma` was `existing-file-unreachable` with no endpoint ("not part of the import graph"), although a schema change can affect every endpoint that uses the database. A `.proto` input above the project (`schemas/protobuf/`) had the role `outside`: the file was `excluded` (`outside-project`, information only) and the PR could stay `isolated` (fail open).
- **Choice:** a `generated` entry can be `{ "files": <glob>, "from": [<globs>] }`; a plain glob is `{ files, from: [] }` (the schema normalizes it). A changed file that matches `from` gets the role `source`, also above the project (`createRepoRoleOf`; `global` comes first, `ignore` still leaves it out). In `classify`, an input that is not an import-graph node is reached through its generated code: from the files with an unresolved import of git-ignored code that `files` matches (type-only imports and re-exports too, also `import type X = require(…)` and `import('…').T` in a type: the graph records them in `typeImports`, resolved or not, when an entry has inputs; a file that type-imports a user of the code is a user too), and from graph nodes that `files` matches (committed output, or working-tree mode). Chains end at the input. Added, modified, deleted and renamed inputs (old or new path; a rename between two entries' inputs reads both entries, and a rename to any other path counts too, an excluded or test path included, but not a global one: `global` wins) list those routes with reason `generator-input-changed` (`touches-existing`); a deleted input also keeps `existing-file-deleted`. No user of the generated code, or no route to it: the same code, and the detail says so; never `isolated` (`src/classify/generated.ts`).
- **Decided with the user:** `from` is project-relative and `../` climbs above the project, like `roles.global`, so one entry has one anchor (the ticket proposed repo-relative paths). A new reason code instead of `existing-file-modified`, so the report says that the reach comes through generated code. A deleted input is `touches-existing` like any deleted file: farol knows the importers, so `unknown` is not needed. One frontend scenario (GraphQL codegen) besides the backend ones. In the final review: type-only importers count. On empwr-platform assess every import of `src/generated/proto` is `import type` (the `.proto` files are read at runtime by `protoLoader.loadSync`), so without them a `.proto` change listed no endpoint. This lists slightly more endpoints, never fewer. One reason code for every outcome of an input (an added or deleted input is not an "existing file modified").
- **Not chosen:** inputs in `roles.global` (every schema PR `global`; still possible); files that call `loadSync` with a literal `.proto` path as importers (a new rule that reads string literals; the type-only importers already reach the endpoints in assess); a risk level from the importers' reach.
- **Limits:** imports of a package (`@prisma/client`) do not count. Type-only imports stay out of the reach graph (2026-10-17 stays): they are followed only from the generated code and its direct users, so a type-only import of a file that uses the code through a value import of another file is not followed. The risk table rates the input by its own place in the graph ("nothing imports it"). Importers get file-graph reach (frontends: not the declaration level; backends: every endpoint anchored at the importer), which lists more endpoints, never fewer. An input that is a graph node (a `.ts` file in `from`) or a backend schema or resolver file keeps its own rule.
- **Reason:** CHA-14905.

## 2026-11-25 — One PR comment per project (CHA-15688)

- **Problem:** `comment` found its PR comment by one fixed marker, `<!-- farol -->`. When two projects of one repository run on the same PR, each run overwrote the other project's comment.
- **Choice:**
  - The output has a new field `project`: the project directory relative to the repository root (`projectPrefix`), or `null` for the root project. `analyze` always writes it, also in a failure output. The field is optional in the schema (`schemaVersion` stays 1): a result written before this change reads as `project: null`.
  - The marker of a subproject is `<!-- farol:<project> -->`, with the raw path. The root project keeps `<!-- farol -->`. The comment title of a subproject names it: `### farol · apps/dispatch-ai · PR reading (shadow mode)`. The root title does not change.
  - The marker comes from the output (`project`), not from a flag. `--new` uses the same marker through the rendered body.
  - The first line of a comment must be the whole marker (surrounding whitespace and a CRLF line end are ignored). A prefix match is not enough: the marker of `apps/x` is a prefix of the marker of a directory named `apps/x -->y`. Found by `/xreview` (GPT-6.2 Sol).
  - Only the root project also takes a comment with an old marker (`<!-- farol -->` written before this change, `<!-- revscope -->`). Otherwise the first run of a subproject would take over the root project's comment.
  - `comment --since-in` refuses a result of another project (`UsageError`): the incremental block of one project must not show in the comment of another.
- **Decided with the user:** always write `project` (`null` for root), so 62 golden files got one new line. The subproject title format.
- **Not chosen:**
  - Escape or refuse `-->` in a project path. With the whole-line match, such a path cannot take another project's comment; it only shows stray text after the hidden marker, and no real directory has that name.
  - A fallback from a subproject to a `<!-- farol -->` comment when it is the only farol comment on the PR. It is a guess, and it can take the root project's comment.
- **Effect on open PRs:** a subproject that commented before this change wrote `<!-- farol -->`. After the change, that comment belongs to the root project. The subproject posts a new comment, and its old comment is not updated again.
- **Workflows:** parallel jobs of several projects on one PR need the project in `concurrency.group`; the example workflows are single-project and group by PR only. The empwr-platform workflow change is CHA-14805.
- **Reason:** CHA-15688 (S4a, blocks the second project of CHA-14805).

## 2026-11-30 — Ruby: no language server, Brakeman report only, no Packwerk

- **Question:** can a Ruby language server or another Ruby static analysis tool give farol better information than the Prism helper of the R0 spike (2026-11-05)?
- **Language servers (Ruby LSP, Solargraph, Sorbet, Steep): not used.**
  - The R0 no-go on endpoints did not come from missing types. The typed strategy still reached more than 20% of routes on 86% of PRs: classes such as `Issue` are used in most of `api/v2`, so a correct list is nearly every endpoint. Better types do not change that.
  - The Rails parts that strict reach missed (callbacks, MCP tools, view components) need the app booted. The `ruby-lsp-rails` add-on boots the app, and Tapioca and `rbs_rails` load it to make type files. Farol never executes code of the analyzed repo.
  - The Language Server Protocol answers one editor question at a time. Farol runs as a batch job.
  - Not checked against vendor docs: the claims on Ruby LSP, Solargraph, Sorbet, Tapioca and `rbs_rails`.
- **Brakeman (checked in `presidentbeef/brakeman` on 2026-11-30):**
  - It does not run the app. It parses source with Prism or RubyParser (`lib/brakeman/file_parser.rb`) and reads `config/environment.rb` as source (`lib/brakeman/scanner.rb`).
  - It writes `json`, `sarif` and `codeclimate` reports. `--compare old.json` lists new and fixed warnings (`README.md`).
  - It does not use `routes.rb` by default: it treats every controller method as an action, and its docs send users to `rake routes` for the real list (`OPTIONS.md`). It gives no endpoint list for farol.
  - **Decision:** R4 keeps Brakeman as a report reader. Farol reads the JSON report of the repo's own CI run and does not run Brakeman. The same goes for RuboCop: `.rubocop.yml` can `require:` gems and local files, so running it executes code of the repo.
- **Packwerk (checked in `Shopify/packwerk` on 2026-11-30): not used.**
  - It boots the app: `lib/packwerk/rails_load_paths.rb` runs `require "#{root}/config/environment"` to get the autoload paths, and `USAGE.md` says "`packwerk` loads `Rails`".
  - It tracks constant references only. Method calls and objects passed around are ignored. Custom Zeitwerk inflections and collapsed directories give wrong results (`README.md`, Limitations).
  - If farol needs a file-to-class graph later, build it in the Ruby helper from Prism and the Zeitwerk file-naming rule, with the same limits. Only do this if `touches-existing` results show that a graph would turn many of them into `isolated` (baseline: 31 of 50 R0 PRs).
- **Not used:** SimpleCov and undercover (CI already blocks on undercover, 2026-11-05), Reek, Flog, Flay and Debride (farol does not report code smells or complexity).
- **Result:** the 2026-11-05 class-only decision stands. Nothing here brings back the endpoint list.
- **Decided with:** Ethan.

## 2026-11-30 — Lint "not linted" for imported files outside the project (CHA-15694)

- **Problem:** with `--cwd apps/dispatch-ai`, the farol workflow runs Biome only in `apps/dispatch-ai`. A changed line in a workspace package that the app imports (`packages/**`) is never linted. Biome's GitLab report lists only files with findings, so farol read such a file as clean and the PR comment said "0 errors on changed lines". The ticket said farol rejects package paths; a probe showed that it does not: a finding at `../../packages/...` or at an absolute path (Biome 2.3.14 writes package files linted from an app folder as absolute paths) counts. A root-relative path (`packages/...`, Biome run from the repository root) was read as `apps/a/packages/...` and quietly became context: the wrong-folder check looked only at changed files inside the project.
- **Choice:**
  - New output field `signals.lint.notLinted`: changed files with added lines that are code files (`isCodeFile`), outside the project directory, in the project's import graph (whatever their role: a package file that `roles.global` names counts too), and that the lint report does not name. A file counts as named when one of its findings maps to it; ESLint also names files without messages, so `parseEslintReport` returns the listed files too, except files ESLint ignored (their only message is a warning with no rule, no line and no `fatal`: "File ignored because outside of base path.", ESLint's `createIgnoreResult`). The ignore notice is not a finding: it adds no lint message, so it does not count as a warning on other lines (found by the cross-model review). Only a warning (`severity: 1`) can be an ignore notice: a lineless error without a rule still counts. `isCodeFile` rejects `.d.mts` and `.d.cts` like `.d.ts`, so these declaration files are not listed; coverage and suppressions, which share `isCodeFile`, now skip them too. Final review pass 2 (2026-12-02): an ESLint ignore notice is dropped only for files outside the project; a project file ESLint ignored keeps its notice as a warning on other lines, as before this change, so the gap stays visible. The field defaults to `[]`, so result files written before it parse; `schemaVersion` stays 1. Sorted, no cap (like `coverage.files`; the comment shows at most the usual limit).
  - The PR comment appends "not linted: N files outside the project" to the lint line and lists the files. The HTML report adds one sentence with the count.
  - `firstPathFromOtherFolder` also checks changed files that the project imports outside its directory, so a Biome or golangci-lint report written from the repository root gives lint status `error` for them too, instead of silent context.
- **Decided with the user:** farol only; the empwr-platform workflow keeps linting only the app (option "also lint the changed packages" rejected: Biome's report still cannot show that a clean package file was linted, and the repo-wide `pnpm biome:ci` already gates package lines).
- **Not changed:** the class, the merge score (a not-linted line adds no risk, as when lint is not provided), the verdict, reason codes and key findings. Files outside the project that it does not import keep today's behavior (another project's review, as in the merge score). Manifests, lockfiles and other non-code files outside the project are never listed.
- **Limits:** with Biome, golangci-lint or ruff, a package file the linter read and found clean still shows "not linted". Inside the project directory farol still trusts that the linter read every changed file (a Biome `files.includes` exclusion reads as clean). Go and Python projects import nothing outside their directory, so the list is always empty there.
- **Final review (2026-11-30):** the "imported" test moved from the classified role `source` to import-graph membership (a `global` package file was missed); ESLint ignore results no longer count as linted; the predicate is required everywhere (`ReportHead.importedOutside`, `notLintedFiles`), so a caller cannot drop it silently. Not changed: the field name (`notLinted`, decided with the user); the interactive workbench file table, which shows lint findings per file and does not mark not-linted files; diff coverage, which leaves imported package files out without a note (its own gap).
- **Reason:** CHA-15694, found by the cross-model review of CHA-14805.

## 2026-12-08 — Routes rule: added lines must be new routes (A9, CHA-15676)

- **Problem:** the routes rule was additive when no line was removed and the route table did not change. It did not check the added lines. A routes file that also holds other code could gain a line that changes every page, such as a router option (`future: {…}` in `createBrowserRouter(routes, {…})`) or a prop on a provider around `<Routes>`. The PR was then `isolated`. Two scenario tests reproduced it before the fix.
- **Choice:**
  - The react-router adapter returns `RouteTable.spans`: for each route, its file and the character offsets of its declaration (object literal or `<Route>` element), children included. The field is required; the file-system adapters (Next.js, TanStack Router) and backend tables give `[]`, because they have no routes file.
  - The check works on tokens, not lines: an added line of a routes file (the routes file and `routes.extraFiles`) is unexplained when it holds a token, separators (`,` `;`) aside, outside these:
    - an inert import: a type-only import, or bindings that the base already imported from the same module or names the base file never writes. A side-effect import (`import './x'`) is not inert: it runs the module for every page;
    - a new route (a key the base table does not have) whose code runs nothing when the module loads: no call, `new`, assignment, update, `await`, `delete`, class or spread outside a function body (`loader: makeLoader(client)` is not inert);
    - a new inert top-level declaration, with every line of the statement added: a `type` or `interface`, or a function declaration or `const`/`let` of functions or literals (signed numbers and `as const` included) whose names the base file never writes. `var` is out (it can assign an existing name again), and so is a new name the base uses (a new `function fetch()` replaces the global `fetch` an existing loader calls).
  - Blank lines and comments hold no token. Any other added line gives `routes-not-additive` with the line numbers. When the head does not parse, the reason says so and no line is explained; when the base does not parse, no line is explained.
  - When the base table is not read (the head table is also the base), `classify` passes the head table as the base, so no route is new.
- **Decided with the user:** comment-only lines stay additive. New inert declarations stay additive (option A), so `routes.extraFiles` with a new lazy loader (`export const ordersPage = () => import(…)`) stays `isolated`. Existing code cannot use a new name without a changed line, and a changed line is already `routes-not-additive`. Rejected: count every new declaration as not additive (option B), which made split route trees `touches-existing` for every new loader.
- **Not explained (fail closed):** `const x = setup()` (also `const Page = lazy(() => import(…))`, a common React pattern: a call runs on load), object and array values and property reads in a new declaration (a getter can run), classes and enums, a new route constant referenced from an existing array (the reference is outside any new route), and an existing route that gains a non-route property (`loader`): it belongs to an existing key.
- **Final review (2026-12-08), fail-open holes fixed:** a side-effect import; code after an explained statement on the same line (`const X = 1; setup()`, a new route followed by `; setup()`); a new name that replaces one the base uses (`var` again, a new `fetch`); a new route whose properties run code on load. Rejected: reusing `isStaticValue`/`plainArgument` for inert values, because they accept property reads and object spreads, which can run getters.
- **Final review pass 2 (2026-12-08), fail-open holes fixed:** a line that holds only `;` or `,` (it can join or split the code around it; a comma counts only after an explained token); a getter or a computed method name in a new route (React Router copies each route object when the router is made, which calls getters); an import that binds no value (`import {} from`, `import { type T } from`: the module can still run); `await using` (its flags hold the `Const` bit); a comment that changes the build (`@jsx…`, `webpack…:`, `@vite-ignore`), matched by text in the comment. `runsCode` (`src/backend/resolvers.ts`) is not reused: it does not count spreads, every class or getters as code.
- **Cross-model review (2026-12-09), fail-open holes fixed:** a route object that an existing route and a new route both use (`children: [shared]`) has one code range under 2 keys; the range is not new, so code added to it is unexplained. An import or declaration added above a directive (`'use client'`) leaves every base token in place but turns the directive into a plain string; the directives at the top of the base and the head must be the same.
- **Delegated review (2026-12-10), fail-open holes fixed:** an import runs its module even when it binds a value that no code uses, so a new value import of an unchanged module that the base file does not import (with a value binding) runs that module's top-level code on every page; it is accepted only when the module is a file the PR adds (resolved in the head by `cli/analyze.ts`). Cost: a new route that renders an existing page module is `touches-existing`. A pure annotation (`/* @__PURE__ */`, `/* #__NO_SIDE_EFFECTS__ */`) on an added line lets Rollup and esbuild drop an existing call on the next line, so it counts as a comment that changes the build.
- **Final review pass 3 (2026-12-10):** the base runs a module only when it imports a value from it and reads that value outside types, property names and property accesses: the build drops an import whose names are only types (without `verbatimModuleSyntax`). Only a new script file counts as a module the PR adds: a new style sheet (`import theme from './theme.css'`) styles every page. **Known gaps, accepted:** a new script module runs its own top-level code on every page when the routes file imports it (`isDeclarationsOnlyModule` rejects functions, so it would reject every new page component), and the check does not follow its imports; the spec already accepts a new page module under a new route. The barrel rule (`checkBarrelAdditive`) accepts a new re-export of an unchanged module, the same hole for barrels: follow-up, not CHA-15676.
- **Known gaps, accepted:** a new route may read properties (`Component: pages.Orders`, `element: <A x={cfg.v} />`): this is the common form with namespace imports, and a getter must already exist in the base. A new route that React Router rejects (a duplicate `id`, `index` with `children`) is explained: it makes the router throw at start, which every test run shows. When the routes file is new in the PR, the base table is empty and every route is new: this is correct, the routes did not exist.
- **Not changed, found by the review:** a new top-level route with the same full path as an existing nested route (`/products` next to `/ > products`) is `isolated`; React Router may match the new one first. The route keys differ, so the table comparison does not see it. This predates CHA-15676.
- **Code:** the check is in `src/classify/routes-file.ts` (`routesFileProblems`); `classify.ts` was at 399 of 400 lines and `additive.ts` near 300.
- **Replay:** goldens: no class change (only the text of `routes-additive`). empwr-platform (2026-12-08): the only React Router routes file is `services/assess/admin-ui/src/App.tsx`, which is `global` by default, so no project config changes class today. With a temporary config that takes `App.tsx` out of `roles.global` (as in the A7 check), 9 commits that change `App.tsx`: 3 `isolated` → `touches-existing`, 5 unchanged `touches-existing` (4 gain the new reason), 1 unchanged `global`. In all 3 changed commits, the added lines that are not routes are a new entry of `<Refine resources>`: the sider menu of every page. `touches-existing` is the fail-closed answer; CHA-15677 (A10) decides how a Refine routes file is classified.
- **Reason:** CHA-15676, found by the plan review of CHA-14812.


## 2026-12-19 — Ruby: RubyDex not used

- **Question:** can RubyDex (`Shopify/rubydex`) give farol risk information for Ruby that the Prism helper of the R0 spike (2026-11-05) cannot?
- **What it is (read in `Shopify/rubydex` `97c7308`, v0.4.4, on 2026-12-19; not built or run):** a Rust core with a Ruby gem that parses with Prism and resolves the result into a graph: fully qualified names, constant references resolved by lexical scope and ancestors, ancestor chains, descendants and owners (`docs/architecture.md`). Tools on top (Cypher-style query, linter, dead code, MCP server) are "experimental" and "can change without deprecation warnings" (`README.md`).
- **No endpoint list.** A method reference holds only the method name and, at most, a constant receiver (`MethodRef` in `rust/rubydex/src/model/references.rs`). Resolution does not resolve method calls. That is the R0 "by name" strategy, which reached more than 20% of routes on 83% of PRs. The indexer handles `attr_*`, `alias_method` and `private_constant`. No handling of Rails DSL or metaprogramming (callbacks, associations, `delegate`, `define_method`, concerns) was found, so the parts that strict reach missed stay missed.
- **Fit with the farol rules:**
  - Code of the repo: `index_source(uri, source, language_id)` and the Rust core only parse, and they take source from memory, so base and head blobs can be fed from git objects. `index_workspace` uses Bundler and the installed gems (`lib/rubydex/graph.rb`), and the linter loads rule files of the project (`lib/rubydex/linter/rule_loader.rb`): farol must use neither.
  - Dependencies: a native gem with a Rust extension, Ruby 3.2 or later. The Go and Python helpers use the standard library only, so RubyDex would be a new runtime dependency and a CI install step.
  - Deterministic output: IDs are deterministic hashes; indexing runs in parallel. Not checked.
  - Maturity: v0.4.x, 124 open issues on 2026-12-19.
- **What it could give:** the file-to-class graph that the 2026-11-30 entry names. Resolved constant references and `descendants` ("which classes include this concern", "which classes inherit from `ApplicationRecord`") come without booting the app, which Packwerk cannot do, and with better resolution than a graph from Prism and the Zeitwerk file-naming rule.
- **Decision:** not used. The 2026-11-05 class-only decision stands. A constant graph does not turn `touches-existing` PRs into `isolated`: a changed method is still called by name from places that static reading cannot see, so farol must still fail closed.
- **Revisit when:** the 2026-11-30 condition is met (a graph would turn many `touches-existing` PRs into `isolated`; baseline 31 of 50 R0 PRs). Then measure RubyDex first, with `index_source` on the 31 `touches-existing` R0 PRs, before building a graph by hand.
- **Decided with:** Ethan.
