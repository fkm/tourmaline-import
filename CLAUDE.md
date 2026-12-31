# Instructions

`@fkm/tourmaline-import`: plans, compares and reports the sync of Tourmaline's
catalog with the official archives, and the legacy import. With the scripts in
`tourmaline-backend` that run it (`sync-check`, `sync-apply`, `legacy-check`,
`legacy-apply`) it is the Tourmaline Archive Connector. Raw ESM with no build
step: `exports` points straight at `src/`, and the package is published to
GitHub Packages.

## Layout

```
src/
├── sources.js    catalogs + releases from GitHub, zip cache by SHA-256
├── unzip.js      safe extraction (yauzl), LIMITS measured on the packs
├── compare.js    snapshots, moves, merge, diff (pure but for hashing)
├── report.js     classify, summary, JSON, community list; REPORT_VERSION
├── plan/         packs, units, assets, roles, links, sets, legacy, fitting;
│                 index.js is planArchives()
├── legacy/       mirror.js (the download), plan.js (planLegacy()),
│                 report.js (LEGACY_REPORT_VERSION)
└── lists/
    └── render.js   gaps.md and decisions.md (pure)
tests/              vitest, mirroring src/ (`<module>.test.js`); not published
docs/               import, interface, source-data, open questions, and the
                    generated gaps and decisions
```

Exports:
`./*.js`, `./plan/*.js`, `./legacy/*.js` and `./lists/*.js`; a file outside
these patterns is not importable.

## Gotchas

* **Nothing from tourmaline-backend.** This package imports nothing from it.
  What it needs from Tourmaline comes in as arguments (`rolesFor`, `validate`,
  the hasher, `mapping`), see `docs/interface.md`. A snapshot field the
  planner adds must also go into the backend's `stateOfDatabase()`.
* **The planner never deletes.** What the archives no longer hold loses
  `verified`; what they leave empty keeps its stored value. Never add a delete
  row: the legacy import's unverified assets must survive every sync.
* **The legacy import adds only where nothing is there** and never contacts the
  legacy server: its files come from a local download, read in place. A field
  it fills must be one the sync keeps when the archives give none.
* **The sync contacts GitHub only.** `allowedUrl()` in `sources.js` refuses any
  other host, redirects included. Never add a request to
  `*.makehumancommunity.org`.
* **No database.** Nothing here needs Memgraph; the Cypher is the backend's.
* **Decisions go into the caller's `mapping.json`, never into code**, each with
  its reason. Open questions for the community go into
  `docs/open-questions.md`, not decided here.
* A change to a report's shape or meaning raises `REPORT_VERSION` or
  `LEGACY_REPORT_VERSION`.
* `docs/gaps.md` and `docs/decisions.md` are written by the backend's
  `npm run lists`, never by hand.
* **Releases:** Conventional Commits drive semantic-release. The backend bumps
  the dependency afterwards.
* **`release.yml` is a copy** of `jasper-pilot`'s reusable one in library
  mode, since a public repository cannot call a private one's workflow. Keep
  it in step with that file.

## Verification

```sh
npm ci --ignore-scripts
find src tests -name '*.js' -exec node --check {} \;
npm run lint
npm test
```

Planner changes: compare the plan of all packs before and after (it is
deterministic), and say what changed. Run the backend's checks too, with this
package linked into it.
