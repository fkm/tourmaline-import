# Import

How the catalog is filled: two parts, each a check that writes a report and
an apply that applies one report as a whole.

| Part | Scripts | Source | Result |
|---|---|---|---|
| **Archive sync** | `sync-check`, `sync-apply` | the two official GitHub archives | what it takes is `verified` |
| **Legacy import** ([below](#legacy-import)) | `legacy-check`, `legacy-apply` | the legacy `assets.json` and a local download of the legacy server | fills the fields the archives leave empty and adds the assets they do not hold; nothing it adds is `verified` |

The sync runs first, the legacy import after it. The catalog is a mirror of
the archives ([source-data.md](source-data.md),
[overview.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/overview.md#a-mirror-not-a-competitor)). The archives keep
changing, so the sync is run again from time to time and replaces more of
what came from the legacy server each time. These scripts are the only way
into the catalog. The sources the sync does not read are in
[source-data.md](source-data.md#not-synced).

The planning, comparing and reporting code is this package (`src/`); the
scripts that read and write Memgraph and the bucket are in
[tourmaline-backend](https://github.com/fkm/tourmaline-backend/tree/master/scripts).
The contract between them is [interface.md](interface.md).

The sections up to [Roles](#roles) describe the sync. The legacy import has
its own at the end. Keys, write order and merge rules in code:
[the backend's database.md](https://github.com/fkm/tourmaline-backend/blob/master/docs/database.md#sync-scripts).

## Review flow

Two scripts in the backend repository. Their options are the backend's to
document.

1. **`sync-check`** fetches both archives' catalogs and release listings from
   GitHub. It downloads the zips that changed, extracts them, plans the
   catalog from them and compares the plan with the database. It writes
   nothing to the database or the bucket. It writes a report:
   * a **Markdown summary** to read: the blockers first, then what the sync
     would take away, then the counts, the warnings and every change;
   * a **JSON detail** for `sync-apply`: per entity the database's values,
     the archives' and the file operations, with the SHA-256 of every zip and
     a digest of the database;
   * the **open legacy matches**, a table to hand to the community
     ([Legacy matches](#legacy-matches)).
2. **Someone reads the summary.** It exists so that a problem with the
   archives or the script does not destroy the library unnoticed.
3. **`sync-apply`** applies every row of one report. It refuses the whole
   report when:
   * it has blockers;
   * a zip is no longer the one the check read;
   * the database is no longer the one the check compared.

   Then check again.

Why the whole report or nothing: the archives are the source of truth, so
there is no reason to take part of what they say. A half sync would match
neither the archives nor the last sync. The review is a safety check, not a
selection.

Why not the GraphQL API: synced data needs what no mutation sets, such as the
legacy `nid`, and authors and sets that belong to nobody. The API would need
mutations only the scripts use, the opposite of a read-only catalog.

The scripts write to Memgraph and the bucket directly. Run them by hand
against the local deployment first, and against an environment only once a
local run looks right. The cluster databases are reached through a
`kubectl port-forward`, RustFS through its public host
([README](https://github.com/fkm/tourmaline-devops/blob/master/README.md#import)).

### Safety

* **Blockers stop the sync.** A blocker is a source that could not be read
  as it should: a catalog that is not valid JSON, a catalog URL whose zip the
  release lacks, a URL off GitHub or to another release, a zip without a
  SHA-256, a failed download, a zip the extraction rejects, a mapping entry
  that points to nothing. The check lists them all. A pack that failed is
  never read as "removed".
* **What could hurt comes first** in the summary:
  * what is gone from the archives
    ([Overwrite, never delete](#overwrite-never-delete)), with stars and user
    sets;
  * the files an asset loses;
  * per field, how many assets a change touches, so a broken manifest that
    renames hundreds of assets shows at a glance;
  * assets that keep their id under a new key.
* **Only GitHub is contacted.** Every URL, and every redirect, has to be
  https on a GitHub host, so a catalog entry that points to the legacy server
  cannot reach it. Tourmaline was asked not to load it. `assets.json` is a
  local file.
* **A zip is extracted whole or not at all.** It is rejected when it holds
  an absolute or climbing path, a symlink or another special entry, an
  encrypted entry or a name twice, or when it passes the limits on entries,
  bytes per file, bytes in all or compression ratio, counted on the inflated
  bytes. Someone may hold a grudge. The limits were set from the real packs,
  with room: the largest pack has 904 entries and inflates to 789 MB, the
  largest file is 30 MB, the highest ratio 176 (a mostly empty picture).
* **Every file the sync would store is checked first**, as an upload is
  ([files.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/files.md#validation)). A failing file is left out and listed,
  so it does not fail every apply. Bytes already stored passed when they were
  stored and are not checked again.
* **A changed zip is known by its SHA-256**, which GitHub's release listing
  gives. The releases are overwritten in place, so a URL is no version.

### Mapping

What the archives cannot say themselves lives in the backend's tracked file
[`scripts/sync/mapping.json`](https://github.com/fkm/tourmaline-backend/blob/master/scripts/sync/mapping.json), each entry with its reason. It wins over what
the scripts derive:

* **Renamed packs.** A catalog URL whose zip the release lacks, with the zip
  it means. Some are certain, because the catalog key is the zip's name, some
  only likely by name.
* **Unlisted zips.** Zips in a release that no catalog entry lists, taken
  anyway. They were never listed, yet the catalog holds assets from them,
  such as the Scuba Diver set and the MakeHuman 2 copies of Tigra and Horse
  Riding. A new unlisted zip is only noted, never taken unasked, so a stray
  upload does not reach the catalog.
* **Legacy nids**, by the asset's archive path, or `null` for an asset with
  no legacy entry, each with its reason
  ([Legacy matches](#legacy-matches)).
* **Withheld authors and nids**, left out until an open question is answered
  ([Withdrawn assets](#withdrawn-assets)).

An entry that upstream has made unneeded (a URL was fixed, a zip listed) is
noted, so the file can be cleaned up. The maintainers are asked about all of
these ([open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md)).

### Legacy matches

An asset's `nid` is confirmed only by the mapping, by its manifest, or by the
one `assets.json` entry with its main file and type
([source-data.md](source-data.md#matching)). The rest:

* **No candidate.** The asset is taken as new. `assets.json` is no longer
  kept up to date and the archives hold newer assets.
  * Each stays in [gaps.md](gaps.md) until someone checks it: the legacy
    server may have it under other files.
  * Where the legacy check finds an entry with the asset's files, the list
    names it apart: a match the sync's rule by file name missed.
* **Several candidates**, or copies that point to different entries. The
  asset is taken without a `nid` and listed in the check's legacy table, with
  a suggestion:
  * the one candidate with the asset's title, else
  * the one by its author that shares the most files, else
  * "none", when no candidate has the title or the author.

  The table is meant for the community. Their answers go into the mapping and
  the next check takes them.

Taking these assets, instead of stopping the sync, keeps the catalog current
while the answers come in. An answer that gives an asset a `nid` changes its
key; it keeps its id ([Identity](#identity)).

**Decided without the community.** The maintainers keep working on the
archives but will not go through the table line by line. So the suggestions
by title went into the mapping as they were. The exceptions got `null`, being
core assets with no legacy entry: "Eyes blue" and "Eyes green" (all
candidates are superhero materials) and "Eyes brown" (its one candidate,
confirmed by file name alone, was "Hair 4 brown", 2429).

If the maintainers disagree, the mapping changes again; the assets keep their
ids, only keys and legacy fields change. A future open match waits in the
table until someone decides it, and the legacy import skips its candidates
meanwhile.

### Withdrawn assets

The author `123guzhanhong123` withdrew assets from the legacy server by
replacing their files with the word `sorry`. The CC-BY archive's
`legacy-costume_pack` and `legacy-Accessories_pack` hold copies of them: 14
with the `sorry` files and intact meshes and textures, 8 intact.

Until the maintainers answer ([open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md)), the
sync leaves out:

* everything by this author, as it did their six intact skins;
* every asset holding a `sorry` file, whoever made it.

Republishing what an author withdrew is not Tourmaline's call to make. A
`sorry` file's bytes also join no assets: the 13 identical ones had made one
asset of 13.

### Identity

| Entity | Key |
|---|---|
| Asset | its `nid` where one is confirmed (`nid:2459`), else its pack and folder (`CC-BY/costume_pack/spider_legs`) |
| Set | its pack (`pack:CC-BY/costume_pack`) |
| Author | its name |

The two copies of a pack share a set. Their assets join by `nid`, by the same
name in both copies, or by an identical main file.

A key can change: a pack is renamed, or an asset gains or loses a confirmed
`nid`. An asset whose key the archives no longer have and a new one with
identical main files and the same type are the same asset. It keeps its id,
its stars and its set memberships, which a URL or a bookmark points to. A
file that moved within the archives with the same bytes is relabelled, not
stored again. The manifests' `id` is no key: it
recurs across sets ([source-data.md](source-data.md#manifests)).

An asset of the legacy import is treated the same. When the archives bring
it, by its `nid` or by identical main files, the sync takes it over: it keeps
its id, stars and set memberships, becomes `verified`, and gets the archive's
files.

### Overwrite, never delete

A sync writes what the archives say and takes nothing away. A rename
upstream, a failed pack, a broken manifest: none can delete assets. The worst
a source error can do is overwrite, and the summary shows that by field
before anything is applied.

* **A field the archives give** replaces the stored value. **A field they
  leave empty** keeps it, so what the legacy import filled in stays until the
  archives have their own value.
* **Placeholders.** Where the archives give nothing, the sync still needs a
  title and an author: the folder's name and MakeHuman. They are written only
  over nothing better. The asset records which fields hold one, so the legacy
  import may replace them ([What counts as empty](#what-counts-as-empty)).
* **Tags and set members are added, never removed.** The archives give no
  tags but `MakeHuman core`.
* **An asset's files follow the archive.** An asset is what its archive
  folder holds, and a taken-over legacy asset has to drop its legacy-server
  files. This is the one place a sync still removes something, and the
  summary lists every file an asset loses.
* **What the archives no longer hold** (an asset, a synced set, an author)
  stays, with its files, stars and set memberships, and loses `verified`. The
  summary lists it first. An asset that has to go, for example over its
  licence, is deleted on purpose, by hand. No script does that yet.

Why no longer delete: a deletion is far more likely to be a mistake upstream
than a wish, and the legacy import's assets, which the archives do not hold,
must survive every sync.

### A fresh start

A fresh environment is `sync-check` against an empty database, then
`sync-apply`. Accounts are not part of the catalog: an environment deleted
and deployed again loses them, and the administrator is set up by hand
([README](https://github.com/fkm/tourmaline-devops/blob/master/README.md#a-fresh-environment)).

### Staging

Staging holds the whole catalog, like production, and is the dress
rehearsal: every sync is checked and applied there first. A share of the
catalog cannot rehearse what production gets.

## What it reads

1. **Assets**, found from the folder layout, because manifests list too
   little or the other copy's paths
   ([source-data.md](source-data.md#manifests)):
   * an asset folder is one asset (clothes, hair, skins, proxies, rigs,
     skyboxes), with its sub-folders;
   * a target, pose, expression or model file is one asset with the files of
     its name, also where a folder holds many (the system poses are 23
     assets, not the one "Animations Pack" the manifest lists);
   * a floor or litsphere image is one asset;
   * a community material in a sub-folder of the asset it was made for, or in
     its `materials/` folder, is an asset of its own when a manifest lists it
     as a material;
   * each material in a type's shared `materials/` folder (MakeHuman's eye
     colours) is an asset of its own.

   Type, title, description, license and author come from the manifest entry
   that matches the folder or file name, or that has at least half of its
   files in the asset. Else they come from the folder and the archive.
   Nothing comes from `assets.json` but the `nid`, so the catalog is what the
   archives say, and the [legacy import](#legacy-import) can fill in what
   they leave empty. Only CC0 and CC-BY assets come in
   ([source-data.md](source-data.md#licenses)).
2. **Files**, with roles and a format ([Roles](#roles)). Each is validated,
   hashed and stored under the asset ([files.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/files.md#validation)).
3. **Authors**, one per author name, trimmed.
   * A combined name (`core-assets, MargaretToigo`) is not an author. The
     asset goes to the first name. The materials of the others come from the
     `legacy-` copy, where they have their own entries
     ([source-data.md](source-data.md#authors)).
   * `core-assets` and `MakeHuman Community` are both the **MakeHuman**
     author. So is an asset with no author anywhere (the litspheres, a few
     floors and rigs); the check lists those. For those it is a placeholder,
     which the legacy import may replace.
   * The scripts do not create the MakeHuman author. The backend creates it at
     every startup, with a fixed id, so every environment has the same one
     before any sync ([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#core-assets)).
4. **Sets**, one per distinct pack, twins merged
   ([source-data.md](source-data.md#twins)), as long as it holds an asset
   that is kept.
   * **Title:** the pack's name without prefix and license, with the license
     added where two packs would share a title (`Footwear (CC0)`,
     `Footwear (CC-BY)`).
   * **Description:** its README. **Picture:** its `*demo*.png`.
   * **Author:** the author of all its assets if they share one (the kits),
     else MakeHuman. A README names its pack's maker in prose at best, too
     loose to read an author from.
   * Synced sets have no tags: the archives give them none.
   * The scripts never touch a user set
     ([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#sets)).
5. **Links**, in passes after all assets exist, so the order of the packs does
   not matter:
   * `BELONGS_TO` for materials, from the folder the material lies in;
   * `USES` for models, with target weights and the list of unresolved names
     ([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#assembly)), resolved against the whole
     catalog ([Resolving models](#resolving-models));
   * the `MakeHuman core` tag on the assets by `core-assets` and
     `MakeHuman Community` in the system packs
     ([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#core-assets)). It is their only tag,
     since `assets.json` gives them no category.
6. **Fitting files** are checked without a database. Every base vertex a
   `.mhclo` or `.proxy` names has to lie within its base mesh (hm08: 19158),
   and the file needs one vertex line per vertex of its OBJ. A failure is a
   warning, never a reason to leave the file out: the archive is the source
   of truth.

Descriptions are stored as plain text, titles and author names trimmed.
Manifest titles are used as they are. An asset without a manifest entry gets
its folder's name as title, a placeholder.

### Roles

The archives list files, not roles
([source-data.md](source-data.md#files)). The scripts derive them:

| File | Role |
|---|---|
| `.mhclo`, `.obj`, `.mhmat`, `.mhm`, `.mhskel`, `.mhw`, `.bvh`, `.meta`, `.mhpose`, `.thumb` | the extension |
| `.target`, `.proxy` | `target`, `proxy` |
| an image a `.mhmat` names | by its key: `diffuse`, `normals` (`normalmap`), `bump` (`bump`, `bumpmap`), `glossy` (`specular`, `specularmap`), `ao`, `metalrough` (`metallicRoughness`), `roughness`, `metallic`, `transmission`, `displacement`, `emissive`, `litsphere` |
| the image of a floor, skybox or litsphere | `image` |
| the image beside an asset's folder with its name, as in the system pack | `render` |
| any other image | `texture`, a map no material names |
| `*demo*.png` at a pack's root | the set's picture, not a file of an asset |

`ao`, `metalrough`, `emissive`, `texture` and `image` are new roles (roles
are short lowercase words, hence `metalrough` for MakeHuman 2's packed
metallic-roughness map). The other names are those of the phase 1 import, so
the viewer and the role table in [files.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/files.md#roles-per-type) carry
on. A file of no known kind is left out and listed.

## Legacy import

`legacy-check` and `legacy-apply` add to the catalog what only the legacy
server has:

* the fields the archives leave empty;
* the assets the archives do not hold.

One pair of scripts does both, because both read the same entries and follow
one rule: **add only where nothing is there.** The archives always win. The
import never replaces a value they gave, and the sync replaces what the
import added as soon as the archives give their own.

It has the sync's [review flow](#review-flow): a summary and a JSON detail,
and an apply that takes one report whole or refuses when the database or an
input changed. It only adds, but about 2000 assets, so a mistake should show
in a summary first, not in the catalog.

Why apart from the sync: the sync stays a mirror of the archives that can run
alone. The legacy import stops mattering once the archives hold everything.
Since `assets.json` does not change, a second run finds nothing new, unless a
sync brought a new `nid` or a mapping decision freed an entry.

### What it reads

* **`assets.json`**, the same local file as the sync's.
* **A local download of the legacy server**, made in December 2026 one
  request at a time: one folder per `nid` with the entry's files, 3403 of
  3406 entries complete.
  * Its `mirror_discrepancies.json` lists the 32 entries whose files differ
    from the URLs:
    * duplicate names within an entry;
    * files the server had stored with a `_0` suffix;
    * names whose non-ASCII letters `assets.json` lost (`Mtze2.png` is
      `Mütze2.png`, the name the `.mhmat` uses);
    * 6 missing files.
  * The check refuses a download made against another `assets.json`, by the
    SHA-256 the file records.
  * It is 12 GB and read where it lies, not copied into `temp/`. So the
    scripts run on the host, not in the backend's container, which sees only
    the checkout.
* **The mapping** ([Mapping](#mapping)): withheld authors and `nid`s stay out
  here too, and an asset mapped to `null` has no legacy entry.
* **Never the legacy server.** It is slow and unreliable, and Tourmaline was
  asked not to load it.

### What counts as empty

A field is empty when it has no value, or when it holds a placeholder the
sync wrote because the archives gave nothing
([Overwrite, never delete](#overwrite-never-delete)):

* **a title made from the folder's name**;
* **MakeHuman as the author** where no manifest names one. The core assets'
  MakeHuman is no placeholder: it is their author.

Both count as empty, so the legacy title and author replace them. A legacy name is closer to the truth than a folder name or MakeHuman.
The sync puts the archives' own in its place once they give one.

**A known casualty, accepted.** The core expression "Laugh02"
took the title "Test" from its legacy entry (`nid` 648), which Joel Palmius
uploaded as "Just a test upload". Its title in the archives is a placeholder,
so the rule applies. A mapping entry with `null` would drop the `nid`, but
not the title: the sync keeps a stored title that is no placeholder. The
title would have to be reset by hand as well.

A legacy title equal to the placeholder is no fill. The mark stays, or the
sync would set it again on every run while the import took it away.

### Filling

Every asset with a confirmed `nid`, whether the sync or the import brought
it, gets from its entry what it lacks:

| Field | From the entry | When |
|---|---|---|
| title | `title`, trimmed | the title is a placeholder |
| author | `username`, as an author of that name | the author is a placeholder |
| description | `description`, as plain text | there is none |
| `legacyCreated`, `legacyChanged` | `created`, `changed` | there is none |
| `legacyCompatibility` | `compatibility` | there is none |
| a tag | `category` | the asset does not have it |
| `BELONGS_TO` | `belongs_to`, the asset with that `nid` | the asset belongs to none |
| `coreAsset` | `belongs_to_core_asset` | there is none |
| the author's `uid` | `uid` | the author has none |

The type, licence and files of an asset the archives hold are never touched:
they are the archives'. An author named in `assets.json` is the same author
as one of that name in the archives. One the archives do not name is new and
not `verified`.

### Adding

An entry becomes an asset of its own, not `verified`, keyed by its `nid`,
when all of these hold:

* **Licence:** CC0 or CC-BY (3340 of 3406; the 5 AGPL entries and the 61
  Blender node setups without a licence stay out).
* **No asset has its `nid`**, and it is not withheld.
* **Its download is complete** (all but `nid` 2022, 2933 and 2956).
* **The archives do not seem to hold it already.** No asset of the catalog
  holds the bytes of all its files but the pictures, and it is not a
  candidate of an asset whose legacy match is still open. Either means the
  archives probably hold it under another name, and a second, unverified copy
  would only confuse. Such entries are listed in the summary, not added.
  * The main file alone is not enough: a material's `.mhmat` often only names
    its texture, so the colours of one garment share it byte for byte. A
    rule by main file would wrongly leave out materials such as "Hero suit 1
    blue" (a copy of "Hero gem").
* **Its main file passes validation.** The legacy server holds all-zero,
  empty and mislabelled files (ten "wesnoth" clothes of zeros, a beard whose `.mhclo` is an FBX file). See
  [open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md), "Unusable assets".

What the new asset gets:

* **Fields:** those of [Filling](#filling). The licence comes from the entry,
  because nothing else gives one.
* **Type:** the entry's, except that `assets.json` calls everything worn
  `clothes`. The category `Hair`, `Eyebrows`, `Eyelashes`, `Eyes` or `Teeth`
  makes it that type, anything else stays `clothes`.
* **Files:** from the download, with the roles the entry names them by
  (`render`, `thumb`, `diffuse`, `normals`, …). They pass the same validation
  as an upload ([files.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/files.md#validation)); a file that fails is left
  out and listed.
* **Sets:** none, since `assets.json` has none.
* **Models** get their `USES` links and their unresolved names like a synced
  one ([Resolving models](#resolving-models)).

When the archives bring one of these assets, the sync takes it over
([Identity](#identity)).

### Resolving models

A model's `.mhm` names other assets by:

* the UUID of their `.mhclo` or `.proxy`;
* the stem of a target;
* the name of a skin's `.mhmat`, a skeleton or a material
  ([source-data.md](source-data.md#models)).

Both scripts resolve them against the **whole catalog**, not only what they
bring. A model of the archives may use a legacy asset the archives do not
hold (the legacy import keeps those, unverified). A legacy model uses synced
assets as often as legacy ones.

**The UUID is stored.** Every `.mhclo` and `.proxy` file gets a `uuid`
property, lowercased as the `.mhm` is read. Without it a legacy file's UUID
could only be had by reading the file again, and the sync would have to
re-read every stored fitting file whenever a model changes.

* The sync writes it for the files it stores, and on first sight of a stored
  file whose bytes are the archive's.
* The legacy import writes it for the files it adds, and fills it in on the
  legacy files already stored, read from the local download.
* Neither stores the file again: only the property changes.

**Several matches.** A reference may match several assets: the same fitting
file twice in the legacy data, a target name two authors used, a legacy copy
of an asset the archives now hold. The rule, for both scripts, with the model
itself never a match:

| Matches | Result |
|---|---|
| exactly one verified | linked, whatever unverified ones also match |
| none verified, exactly one unverified | linked |
| several verified, or none verified and several unverified | not linked; the name stays in `missingReferences` and the report lists it as ambiguous, with the candidates |

Why: a verified asset is what the archives hold, and a legacy copy of it is
the same thing, so the archives' wins. Between two assets of the same
standing nothing says which the author meant. A wrong link shows as a wrong
asset on the model's page, worse than a name listed as missing. A person
decides, by fixing the data or the mapping. This replaces "the last one found
wins", which hid the choice.

In the sync's resolution an asset the plan lacks counts as unverified, even
where it is stored as verified: it is no longer in the archives, and the sync
is about to say so.

**Who writes what.**

* The sync owns the `USES` of every verified model, as it owns their files.
* The legacy import resolves only the models that are not verified. Their
  `uses` and `missingReferences` are empty until the import fills them, so
  this only adds. It resolves them anew on every run, as the catalog changes,
  and leaves a model alone whose `.mhm` is not in the download.
* Once the sync takes a model over ([Identity](#identity)), it is the sync's
  and the import never touches it again.

**Run order.** The UUIDs of the legacy files exist only once the legacy
import has written them. So a synced model that names a legacy asset finds
it only on a sync run after the legacy import. Later runs keep it all
current. The legacy import's summary and the sync's warnings list the
ambiguous references.

## Lists

Two files in this folder say where the catalog falls short of the sources.
`npm run lists` writes both from one `sync-check` and one `legacy-check`
report of production. They are never edited by hand, so each says which
reports it comes from ([README](https://github.com/fkm/tourmaline-devops/blob/master/README.md#lists)).

* [gaps.md](gaps.md): what is still open, grouped by cause, to plan the next
  fixes. It lists an incomplete download, open legacy matches, assets taken
  as new and the legacy entries found by their files, mapping entries
  without a use, missing and ambiguous references, fitting files without a
  UUID, a UUID that changed, and the reports' blockers.
* [decisions.md](decisions.md): every asset a decision of ours affected,
  grouped by the decision, with its reason: left out for its licence or its
  files, withheld, a pack or nid mapped, a placeholder, added unverified. The
  sync does not wait for the maintainers to confirm a decision. This list is
  where they can look over what was decided and correct it.

A gap that gets decided moves from one file to the other with the next run.
Each report states the whole state on every run, not only what changed, so
the lists are complete from a single pair of reports.
