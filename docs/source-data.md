# Source data

Where the catalog comes from: the two official community archives on GitHub.
The legacy `assets.json` gives their assets' old node ids
([assets.json](#assetsjson-a-mapping)). `sync-check` recomputes the figures on every run
([import.md](import.md)) and wins where they differ.

## Why the archives

* The community members behind most of MakeHuman and its assets put the
  archives together, and one of them pointed Tourmaline to them. The
  community therefore considers them official.
* `assets.json` is an uncurated dump of the old repository.
* The catalog is exactly what the archives contain. About 2350 assets of
  `assets.json` are not in them ([Not in the archives](#not-in-the-archives)).

The archives come from the MakeHuman 2 community repository,
`Makehuman-2/MH2_Creator_Portal`. Its README calls it "a community asset
repository for future uploading and sharing of Makehuman 2 Content", with
moderation. New assets are maintained there and Tourmaline mirrors it
([overview.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/overview.md#a-mirror-not-a-competitor)). Syncing it is open
([open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md#for-the-community-and-maintainer)).

## The archives

Two GitHub repositories of the `Makehuman-2` organisation, one per license:

| Repository | Release | License | Catalog entries | Zips in the release |
|---|---|---|---|---|
| `MH2_Asset_Repository_CCO` | `CC0` | CC0 | 48 | 51 |
| `MH2_Asset_Repository_CC-By` | `CC-by` | CC-BY | 44 | 51 |

Each has two parts:

* **The catalog**, `community_packs.json` on `main`, read by MakeHuman 2's
  downloader. A hand-written list of packs keyed by zip name, each with
  `descr`, the base mesh (`base`), the type(s), a size in MB, a picture
  (`thumb`) and the zip's URL.
  * `type` is a string, a list or a comma-separated string.
  * `size` is a rounded number, sometimes a string, for display only.
  * `thumb` is a github.com page. The picture is on
    `raw.githubusercontent.com`.
  * `license` and `author` are missing.
* **The release**: the zips. GitHub's API lists each with size and SHA-256, so
  a changed zip is known without downloading it. Releases are overwritten in
  place: a URL is no version, the SHA-256 is.

Catalog and release disagree:

* Some catalog URLs name a zip the release does not hold, mostly a typo
  (`hm08_litspheres_CC0.zip` for `hm08-litspheres_CC0.zip`).
* Some zips in the releases have never been in a catalog.
* The sync takes them all through a hand-kept mapping and asks the
  maintainers ([open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md),
  [import.md](import.md#mapping)).

The 102 zips:

| Prefix | CC0 | CC-BY | What it is |
|---|---|---|---|
| `legacy-` | 25 | 28 | MakeHuman 1 layout: one folder per asset, mostly the original files |
| `hm08-` | 24 | 23 | MakeHuman 2 layout on the hm08 base mesh: `assets/<type>/<asset>/` |
| `common-` | 2 | | floors and skyboxes, tied to no mesh |

Zip names are not uniform (`legacy-Glasses_CC0._pk1`, `hm08-CC0_Footwear_pk`).

### Twins

Most packs exist twice, as `legacy-` and `hm08-`. They are twins when their
names match within the same license folder, once prefix and license are
removed. Spelling differs (`Triathalon` and `Triathlon`, `CC0_Footwear_pk1` and
`CC0_Footwear_pk`).

The 102 zips form **62 distinct packs**:

* 40 twin pairs
* 13 only as `legacy-`
* 7 only as `hm08-`
* 2 `common-`

Across the 27 pairs analysed:

* 1746 files are identical, 494 differ: 438 `.mhmat`, the rest images, fitting
  files, poses and models.
* 178 files exist only in `legacy-`, 127 only in `hm08-`.
* The `hm08-` materials are rewritten for MakeHuman 2 (`shader pbr`,
  `metallicFactor`, `roughnessFactor`). Whether MakeHuman 1 and MPFB read them
  is unknown.
* Some `legacy-` copies are edited too: the AGPL hair README says its hair "was
  updated to pbr".

Both copies are kept, as two file sets on one asset
([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#file-formats)): a MakeHuman 1 user needs the
first, a MakeHuman 2 user the second, and neither is better for everyone.

### Packs

The packs become sets ([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#sets)). The data does
not tell the two kinds apart:

* **Kits**: one author, mixed types, made to be used together. Examples:
  Grump (a model, a skin, hair and clothes), Viking, Tigra, Tennis.
* **Collections**: many authors, gathered by someone. Examples: hair pack 1,
  the footwear packs, the 224 human targets.

An asset can be in several packs. Of the assets `assets.json` also has, 8 are
in more than one distinct pack: the knee boots (the CC-BY footwear pack and
Poison Ivy) and two elf ear targets (the CC-BY and the CC0 fantasy targets).

## Manifests

Most packs have a manifest, in one of four formats:

| Format | Where | Per asset |
|---|---|---|
| `{"assets": [...]}` | the `hm08-` and `common-` packs, some `legacy-` | `id`, `name`, `type`, `license`, `author`, `files` (paths), optional `description` |
| keyed by `nid` | most `legacy-` packs | an `assets.json` entry, `nid` included |
| keyed by slug | `legacy-mh_system` | `author`, `type`, `license`, `description`, dates, `source` (`…/node/<nid>`) |

* Six manifests are broken JSON (`hm08-PD_Tennis_Set`,
  `legacy-Elvs_Lara_croft_set`, ...) and are salvaged entry by
  entry.
* The litspheres and the system poses have none. For these and the broken
  ones, the folder layout and file names stand in: the folder gives the type
  and the asset.
* The `id` of the first format is no identity. 38 ids recur in packs of
  different sets, because some packs repackage others (`Unified_Superheroes`
  holds `M_Superhero`'s assets under the same ids). Within the two copies of a
  pack it is consistent, but the identical main file already joins those.
* No manifest or README contains a character above ASCII, so the archives do
  not recover what `assets.json` lost ([Data quality](#data-quality)).

## Types

Tourmaline adopts MakeHuman 2's types, which split clothes up by where they
are installed. Folder names and manifest values map as follows:

| Archive | Type |
|---|---|
| `clothes` | `clothes` |
| `hair`, `eyebrows`, `eyelashes`, `eyes`, `teeth`, `tongue` | the same, each its own type |
| `skin`, `skins` | `skin` |
| `material` | `material` |
| `target` | `target` |
| `pose`, `poses`, `animations` | `pose` |
| `expressions` | `expression` |
| `proxy`, `proxymeshes` | `proxy` |
| `model`, `models` | `model` |
| `rig` (`.mhskel`) | `rig` |
| `floor`, `skybox`, litspheres | `floor`, `skybox`, `litsphere` |

`assets.json` knows hair, eyebrows and the like only as clothes with a category
([assets.json](#categories)).

## Files

The manifests list file paths, not roles. The sync derives the roles
([import.md](import.md#roles)):

* **Main files** by extension: `.mhclo`, `.obj`, `.mhmat`, `.proxy`,
  `.target`, `.bvh`, `.meta`, `.mhpose`, `.mhskel`, `.mhw`, `.mhm` and
  `.thumb`.
* **Textures** by the `.mhmat` that names them. Counts in the archives:

  | Key | Count |
  |---|---|
  | `diffuseTexture` | 1078 |
  | `normalmapTexture` | 389 |
  | `aomapTexture` | 75 |
  | `specularTexture`, `specularmapTexture` | 63 |
  | `metallicRoughnessTexture` (role `metalrough`) | 23 |
  | `bumpTexture`, `bumpmapTexture` | 19 |
  | transmission, displacement, roughness, metallic, emissive, litsphere | a few each |

* **Pictures**: 352 of the 1816 images are named by no `.mhmat`.
  * A `*demo*.png` at the root of a pack pictures the pack.
  * Floors, skyboxes and litspheres are images by nature.
  * Real renders are rare: the system pack has one beside each asset folder
    (`hair/short02.png`, the community hair colours'
    `hair/bogdan666_short_02_brown.png`), and a few archive images carry the
    name of the legacy render.
  * Every other unnamed image is a texture no material uses (an unwired
    normal, alpha or AO map). As a render, it would picture a UV map.
* **Thumbnails** are small: of the 1317 `.thumb` files, 641 are 128 × 128 and
  274 are 256 × 256. 640 assets have only a thumb to picture them, and the 384
  targets have no picture at all. The demo archive has the
  authors' renders but is not synced ([Not synced](#not-synced)).

## Licenses

Each archive has one license, and its assets mostly carry it. A manifest entry
may say otherwise: the CC0 pole pose pack lists 4 of its entries as CC-BY.

* The sync takes an asset's license from its manifest entry, else from its
  archive, never from `assets.json`.
* It takes CC0 and CC-BY assets only ([overview.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/overview.md#scope)).
* A set is kept while it holds an asset that is kept, whatever license its
  pack's name or README states. The README of `hm08-Grins_Vader_pk_cc-by` calls
  it "AGPL as per license" and "also CC-by", and all 12 of its entries are
  CC-BY.

## Authors

A manifest entry names its author as a string. It mostly equals the legacy
`username` (`Elvaerwyn`, `punkduck`, `Mindfront`), not always
(`black-punkduck`). Two names are not people:

* `core-assets` in `hm08-mh_system` marks MakeHuman's own assets. Where it is
  combined with others (`core-assets, MargaretToigo`), the `hm08-` copy has
  merged community materials into the core asset's folder. The `legacy-` copy
  lists those materials separately, with their `nid` and their own author.
* `MakeHuman Community` signs the system poses and expressions.

## READMEs and demo pictures

Most packs have a README (74 of 77 in the analysed download). It describes the
pack as a whole:

* who made it
* the attribution the license needs
* what it contains
* how to use it (the Grump README lists the targets and their weights)
* calls for contributions (the crude kit)

It becomes the set's description. What a README says about a single asset, that
asset's manifest entry says too: the Grump model's description holds the same
target list.

The `*_demo.png` at a pack's root, such as `grumkit_demo.png`, becomes the
set's picture.

## Models

Five `.mhm` files exist, in three kits: Grump, Viking and Tigra, each in both
copies. They are the recipe of the assembled character. They reference other
assets in three ways:

* **By UUID**: `clothes`, `hair`, `eyebrows`, `eyelashes`, `eyes`, `teeth`,
  `tongue` and `proxy` lines carry the UUID that the asset's `.mhclo` or
  `.proxy` declares.
* **By path**: `modifier custom/...` lines name a custom target and its weight.
  `skinMaterial` names the skin's `.mhmat`.
* **By file name**: `skeleton default.mhskel`.

Resolved against the whole archive:

| Model | Unresolved |
|---|---|
| Viking | `PantsViking`: ambiguous, see Data quality |
| Tigra (`hm08-`) | none |
| Tigra (`legacy-`) | `fangs` |
| Grump (both) | 5 of 31 custom targets: `bulbousnose1`, `heabulge_elv1`, `heabulge_elv2`, `elvschinreboot`, `elvslipreboot1` |

* `default.mhskel` is MakeHuman's default skeleton, a core asset that is not in
  the archives.
* References cross packs: Grump uses Mindfront's eyebrows and eyelashes, the
  CC0 target packs and the system eyes.
* The Grump README also lists a suit and shoes that its `.mhm` does not
  reference.
* The other kits have a demo picture but no `.mhm`, so nothing says how they
  are put together.

## Not in the archives

* **About 2350 assets of `assets.json`.** 993 of its 3340 CC0 and CC-BY assets
  are in the archives. The rest are not in the catalog. They are
  still on the legacy server and in `assets.json`. The legacy import adds them
  from a local download, not `verified` ([import.md](import.md#adding),
  fkm/jasper-pilot#429).
* **The Blender node setups.** Two manifests list 7 of them by `nid`, but no
  `.blend` file is in the archives.
* **MakeHuman's base meshes and default skeleton.** They come with MakeHuman.
  The viewer ships its own base mesh ([pages.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/pages.md#viewer)).

## Not synced

Sources that were looked at and are not part of the sync, with the reason:

| Source | Why not |
|---|---|
| `MH2_Asset_Repository_AGPL` (release `AGPL`) | Not asked for, and whether its assets are AGPL is open ([open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md)). Its manifests list its entries as CC0 or CC-BY. |
| `MH2_Creator_Portal` (`manifest.json`) | Later work (fkm/jasper-pilot#344). Its catalog has the same shape, so it would be one more source. |
| The demo archive (`MH2_Asset_Repository_General`, release `Assets`, `asset_repo_demos.zip`) | Dropped. It holds the authors' renders and thumbnails, named `<nid>_<name>`. Its pictures can be tied to the archives' assets only through `assets.json`, and its `pack_extra/` only by name, which pairs wrongly. It also fixed only part of the missing pictures. To be taken up again if the maintainers provide a mapping. |

## `assets.json`: a mapping

The legacy repository's metadata, at
`https://files.makehumancommunity.org/sites/default/files/assets.json`. The
sync never downloads it; it is a local file.

* 3.8 MB.
* An object keyed by `nid`, with 3406 entries by 217 authors, created between
  2015-07-08 and 2025-10-07.
* Each entry has `title`, `description`, `type`, `uid`, `username`, `created`,
  `changed`, and mostly `license`, `files` (role → URL), `compatibility` and
  `category`. Materials also have `belongs_to`.
* It is not kept up to date: the archives hold newer assets it lacks.

The sync takes only the `nid`. It keeps an asset's identity, joins the two
copies of a pack where their names differ, and lets the legacy-only assets be
taken over later. The other fields are for the legacy import to fill in where
the archives leave a field empty ([import.md](import.md#filling),
fkm/jasper-pilot#428), so a pure mirror stays possible.

### Matching

An archive asset's `nid` is confirmed, in this order:

1. By the mapping file, which a person keeps
   ([import.md](import.md#mapping)).
2. By its manifest entry, where the manifest gives one (the `nid`-keyed
   manifests, and `source: …/node/<nid>` in `mh_system.json`).
3. By the one entry that lists the asset's main file among its own main files
   and whose type agrees (`assets.json`'s `clothes` covers hair, eyebrows,
   eyelashes, eyes, teeth and tongue).

Anything looser matched wrongly: the first entry sharing half the files matched
MakeHuman's "Eyes blue" to "Heroine suit 2 blue" (2318), because both have a
`blue.mhmat`.

* Where several entries remain, the asset is an open question for the
  community ([import.md](import.md#legacy-matches)).
* Where none does, the asset is taken as new.

### Categories

Every clothes, target and proxy entry has exactly one `category`. No other type
has one. There are 41 distinct values, none shared between types:

* **Clothes (23):** `Unsorted/other`, `Gown/Robe`, `Shoes/Boots/Socks`,
  `Hair`, `Hat/Helmet`, `Underwear`, `Shirt/T-shirt/Sweater`, `Uniform/Armor`,
  `Accessory`, `Pants`, `Jewelry`, `Weapon/Tool/Carried`, `Bodyparts`, `Skirt`,
  `Gloves`, `Facialhair`, `Eyebrows`, `Nails`, `Genitalia`, `Teeth`,
  `Eyelashes`, `Eyes`, `Bodyhair`.
* **Targets (13):** `Gender-specific (female)`, `Facial detail`,
  `Head shape`, `Large modification`, `Head detail`, `Feet`, `Torso`,
  `Unsorted`, `Legs`, `Arms`, `Gender-specific (male)`, `Hips`, `Hands`.
* **Proxies (5):** `General/Unsorted`, `Partial body`, `Specific morph`,
  `Low-poly proxy`, `High-poly topology`.

* Three values mean "unsorted".
* Compound values such as `Shoes/Boots/Socks` name alternatives, not a
  combination. A mechanical split would tag a sock as a boot.
* Some values repeat a type (`Hair`, `Eyebrows`, `Teeth`). The legacy import
  brings them in as tags ([import.md](import.md#filling)).
* How to reorganise them is for the community
  ([open-questions.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/open-questions.md)).

### Compatibility

The values are `1.0.x` (6), `1.1.x` (2074) and `1.2.x` (242), MakeHuman 1.x
versions. They are missing for all materials, proxies and expressions. They
describe the files the old repository held, which are the MakeHuman 1 copy at
best. The filterable compatibility is therefore the file formats an asset has
([domain-model.md](https://github.com/fkm/tourmaline-devops/blob/master/docs/domain-model.md#file-formats)). The label is shown on the
detail page only.

### Materials

`belongs_to` links a material to the asset it was made for, by
`belongs_to_id`, or to a MakeHuman core asset by path in
`belongs_to_core_asset` (for example `hair/long01`).

* In the archives, the `hm08-` copies keep a material in its parent's folder.
  The `legacy-` copies give it a folder of its own.
* The sync links a material to its parent from the folder it lies in.
* The legacy import adds `belongs_to` where that gives none
  ([import.md](import.md#filling)).

### Data quality

* **Lost characters.** `assets.json` has no character above ASCII: every
  non-ASCII character became `?` before export, and Chinese descriptions are
  reduced to question marks. The archives have no non-ASCII text either, so
  they do not help.
* **Markup.** One description contains a Drupal `<!--break-->` comment. Other
  angle brackets are text (`<<Tip>>`, `<path to folder>`).
* **Duplicate titles.** 12 pairs share type and title. Anything that derives a
  folder or file name from the title needs more than the title.
* **Duplicate UUIDs.** 5 UUIDs are declared by more than one asset (fkm/jasper-pilot#481). Viking's `PantsViking` names
  `f1ea1784-35f2-41e9-ae8f-e9f2bafcbb60`, declared by the Pants Viking
  `.mhclo` (`nid:2618`) and by the legacy copy of "Eye light blue, small pupil"
  (`nid:2620`). Both are verified, so Viking links neither
  ([import.md](import.md#resolving-models)).
* **Unusable entries.** 13 CC0 and CC-BY entries have no usable main file in
  the local download of the legacy server. The download
  took the files as the server gave them, so the server holds them broken too.
  The legacy import leaves them out ([import.md](import.md#adding)):

  | nid | Title | Author | License | Files |
  |---|---|---|---|---|
  | 2608 | tongueCC0 | RgNtnStudioTR_NC | CC0 | all four empty (`tongue2b.001.mhclo`, `.mhmat`, `.obj`, `askin.png`) |
  | 3125 | BTH_Full_Brown_Beard | jwoodwor | CC0 | the `.mhclo` is an FBX model, the `.mhmat` a JPEG image; the `.obj` and pictures are fine |
  | 3215 | Clothes | stanwalker | CC0 | all four empty (`myclothes.mhclo`, `.mhmat`, `.obj`, `.thumb`) |
  | 3496 | wesnoth brasalets | JALdMIC | CC-BY | all zero bytes, at their full sizes |
  | 3497 | wesnoth brasalets | JALdMIC | CC-BY | all zero bytes |
  | 3498 | wesnoth chainmail hood2 | JALdMIC | CC-BY | all zero bytes |
  | 3499 | wesnoth gloves | JALdMIC | CC-BY | all zero bytes |
  | 3500 | wesnoth helmet2 | JALdMIC | CC-BY | all zero bytes |
  | 3501 | wesnoth helmet3 | JALdMIC | CC-BY | all zero bytes |
  | 3502 | wesnoth helmet4 | JALdMIC | CC-BY | all zero bytes |
  | 3503 | wesnoth leather armour | JALdMIC | CC0 | all zero bytes |
  | 3504 | wesnoth leather armour2 | JALdMIC | CC-BY | all zero bytes |
  | 3505 | wesnoth leather armour3 | JALdMIC | CC-BY | all zero bytes |

  Three more entries were never complete in the download: 2022 "neightboor"
  (`assets.json` lost its file names to `?`), and 2933 "toriel_mout" and 2956
  "Clothe de Benote" (the server no longer has their files).
