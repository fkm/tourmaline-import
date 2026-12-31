# Interface

The contract inside the Tourmaline Archive Connector: what this package and the
application that uses it agree on. The package
plans, compares and reports; it reads files and talks to GitHub, and nothing
else. Reading and writing the database and the bucket is the caller's, which
for Tourmaline is tourmaline-backend
(`scripts/`: `database.js`, `apply.js` and the entry scripts). The package imports
nothing from the caller: what it needs comes in as arguments.

## Flow

| Step | Package | Caller |
|---|---|---|
| Read the sources | `readSources()`, `extractOnce()` | passes `mapping` |
| Read the database | | builds a state, `stateOfDatabase()` |
| Plan | `planArchives()` or `planLegacy()` | passes `rolesFor`, `mapping`, `catalog`, `legacyEntries` |
| Compare | `stateOfPlan()`, `compareStates()` | passes the hasher and `validate` |
| Report | `classify()`, `buildReport()` or `buildLegacyReport()` | writes the files |
| Apply | | reads the JSON report, checks `version` and `database.sha256`, applies `rows` |

## Snapshots

A state is `{ author, tag, asset, set, sources }`: the four entities are Maps
from key to snapshot, `sources` is `{ files, pictures }` and says where the
archive's files lie on disk. `emptyState()` makes one. `stateOfPlan()` adds
`invalid` (the planned files that failed `validate`). The caller's
`stateOfDatabase()` must build the same shapes from the database; a field
missing on one side shows up as a change in every row. Keys: an author's is
`makehuman` (`MAKEHUMAN`), `name:<name>` or `id:<id>`; an asset's or a set's
is its archive key, else `nid:<nid>` or `id:<id>`; a tag's is its label.

| Entity | Fields |
|---|---|
| author | `name`, `uid`, `verified` |
| tag | `label` |
| asset | `title`, `description`, `type`, `license`, `nid`, `verified`, `authorKey`, `legacyCompatibility`, `legacyCreated`, `legacyChanged` (the dates as `YYYY-MM-DD`), `coreAsset`, `missingReferences`, `placeholders` (sorted), `tags` (sorted), `belongsTo` (the archive keys of the assets a material belongs to, sorted, `[]` for none), `uses` (`{ key, weight }`, sorted by key), `files` |
| file | `path` (the archive path, or `id:<id>` for an upload), `name`, `role`, `format`, `hash` (SHA-256), `uuid` |
| set | `title`, `description`, `authorKey`, `members` (sorted keys), `tags` (sorted), `picture` (boolean), `verified` |

An absent value is `null`, never `undefined`. `digestState()` hashes the
snapshots, so the report can tell whether the database changed since the
check. `stateOfPlan()` marks everything `verified`.

A new snapshot field goes into `stateOfPlan()` and the caller's
`stateOfDatabase()`, and into the lists of `mergeSnapshot()` if a stored value
should survive an archive that gives none.

## Reports

`compareStates()` returns `{ rows, moves }`. A row is a whole entity:
`{ row, entity, key, from?, gone?, title, action, db, archive, ops }`.

* `action` is `create` or `update`; a row that changes nothing is not there.
* `archive` is the snapshot to write, `db` the stored one or `null`.
* `from` is the stored key of an asset that moved to `key`; `gone` marks a
  verified entity the archives no longer hold, which only loses `verified`.
* A set row has `picture`: `{ source, hash }` or `null`.
* An asset row's `ops` are the file operations, in the order to apply them:
  `relabel` (`path`, `to`), `remove` (`path`), `add` (`file`, `source`),
  `replace` (`file`, `source`) and `uuid` (`path`, `uuid`). `source` is a
  path on disk.

The sync's JSON report, `buildReport()`: `version`, `name`, `created`,
`sources` (`archives`, `packs` with their `sha256`), `database.sha256`,
`blockers`, `warnings`, `usage` (the stars and user sets, as the caller read
them) and `rows`. The legacy report, `buildLegacyReport()`: `version`,
`kind: 'legacy'`, `name`, `created`, `inputs`, `database.sha256`, `blockers`,
`filled`, `skipped`, `files`, `ambiguous`, `unverified` and `rows`, with the
same rows.

`REPORT_VERSION` and `LEGACY_REPORT_VERSION` change whenever a report's
shape or meaning does. The applying side compares them with the report's
`version` and refuses a report of another one. A change that alters what a
row means raises the number, with a line in the comment above it.

## Injected

| Argument | Used by | Caller supplies |
|---|---|---|
| `rolesFor(type)` | `planArchives()`, `planLegacy()` | the roles an asset type allows, as a `Set` |
| `validate(file, hash)` | `stateOfPlan()`, `planLegacy()` | `null` if the file passes, else the problem as a string; the file is left out and listed. Optional |
| `hash(path)` | `stateOfPlan()`, `planLegacy()` | `createHasher()`, or any function giving the SHA-256 of a file |
| `makehuman` | `stateOfPlan()` | the key of the author the application always creates, `MAKEHUMAN` |
| `mapping` | `readSources()`, `planArchives()`, `planLegacy()`, `renderDecisions()` | the parsed `mapping.json`, the decisions with their reasons ([import.md](import.md#mapping)). It stays with the caller |
| `catalog` | `planArchives()` | the stored assets (`{ key, type, verified, files }`), which a model may use besides the planned ones |
| `legacyEntries` | `planArchives()` | the parsed legacy `assets.json` |
| `state` | `planLegacy()` | the database's state |
| `fetch`, `token`, `cacheDir` | `readSources()` | the HTTP client (default `fetch`), a GitHub token and the zip cache |

`allowedUrl()` refuses every host but GitHub's, redirects included. The
package never contacts the legacy server.
