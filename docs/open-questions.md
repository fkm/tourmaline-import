# Open questions

Questions about the import that its documentation cannot answer on its own,
mostly for the MakeHuman community and maintainer on Discord. They are not
decided here.

## For the community and maintainer

* **Syncing the Creator Portal.** New assets are maintained in
  `Makehuman-2/MH2_Creator_Portal`, a moderated "community asset repository for
  future uploading and sharing of Makehuman 2 Content". Its catalog is its
  `manifest.json` ([source-data.md](source-data.md#why-the-archives)).
  Tourmaline does not compete with it (`docs/overview.md` in
  tourmaline-devops) and does not import from it yet. That waits until the
  official asset repository is cleaned up; at the end of 2026 the portal is in
  its early days and holds little. How the portal's pull requests reach the
  catalog, and the community's wishes for it, are open.
  * Is the maintainer's announced replacement for the asset repository this
    portal?
* **The demo archive.** A further archive holds the authors' renders and
  thumbnails. The sync
  leaves it out ([source-data.md](source-data.md#not-synced)):
  * Its pictures are named by legacy `nid`, and its `pack_extra/` thumbs by
    `<author>_<asset>`.
  * They can be tied to the archives' assets only through `assets.json` or by
    name, which pairs wrongly.
  * Many archive assets have a 128-pixel thumb at best, and the targets none.

  Could the maintainers give the pictures the archives' paths, or a list that
  ties them to the archives' assets?
* **AGPL in the archives.** The READMEs of the AGPL packs say their assets
  are AGPL ("These items are all listed AGPL"). Their manifests, like
  `assets.json`, list every asset as CC0 or CC-BY
  ([source-data.md](source-data.md#licenses)). The import follows the
  per-asset licenses and keeps the READMEs as the sets' descriptions. Did the
  packs' makers mean to relicense the assets as AGPL, and could they, or are
  the READMEs wrong?
* **Catalogs and releases that disagree.** Each archive's `community_packs.json`
  links to zips in its GitHub release, and the two still disagree:
  * 4 catalog URLs name a file the release does not hold, so they answer 404,
    in MakeHuman 2's downloader too. The right zip is only likely by name:
    `hm08-Glasses_CC0._pk1`, `hm08-CC0_Footwear_pk1`,
    `hm08-cat_eyes_collection` and `legacy-Dress_pack_CC-by`.
  * 4 zips are in the CC-BY release but in no catalog:
    `hm08-CC-by_footwear_pk1`, `hm08-PD_Horse_Riding_set`, `legacy-` and
    `hm08-Grin_PD_Scuba_Diver_set`.

  The sync takes all of them, through the hand-kept
  `scripts/sync/mapping.json` in tourmaline-backend,
  and notes when upstream makes an entry unneeded. Are these zips waiting to be
  listed, or held back on purpose? Can the 4 catalog URLs be corrected, and are
  the likely matches right?
* **Non-permissive and unlicensed assets.** Can AGPL assets and the Blender
  node setups (no license in `assets.json`, no files in the archives) be
  included, and with whose permission?
* **Withdrawn assets in the archives.** On the legacy server, 28 assets by
  `123guzhanhong123` had their files replaced by 5-byte files saying `sorry`.
  One title asks to send the asset to culturalibre instead.
  * The archives hold intact copies of 6 skins by the same author (legacy nids
    2507, 2818, 2819, 2821, 2826 and 2835). Are those among the withdrawn ones?
    Importing them would then undo the author's withdrawal. The re-hosting log
    on staging and production tells which nids were withdrawn.
  * The CC-BY archive's `legacy-costume_pack` and
    `legacy-Accessories_pack` hold 22 assets by the same author. For 14 of them
    the `.mhclo` and `.mhmat` are the `sorry` files, while their meshes and
    textures are intact. They match 26 legacy entries whose main file is
    `sorry.mhclo`. The other 8 are intact.

  Did the maintainers mean to publish them again, and does the author agree?

  Until this is answered, the sync leaves out everything by this author and
  every asset holding a `sorry` file. The held-back authors and nids are
  listed with their reasons in
  `scripts/sync/mapping.json` in tourmaline-backend.
* **Incomplete kits.** Grump's `.mhm` uses 5 custom targets the archives do not
  hold (`bulbousnose1`, `heabulge_elv1`, `heabulge_elv2`, `elvschinreboot`,
  `elvslipreboot1`), and its README lists a suit and shoes the `.mhm` does not
  reference. The `legacy-` Tigra uses `fangs`, which is not in the archives
  either ([source-data.md](source-data.md#models)). Can their makers supply
  them?
* **Unusable assets.** Assets whose main files are missing or broken: should
  they only be listed, or deleted?
  * The legacy cases (all-zero, empty and mislabelled files, files gone from
    the legacy server) left the catalog with `assets.json`, apart from the
    target 214 (Orkifyhead), whose file the archives still have.
  * The sync leaves out every file that fails validation and lists it
    ([import.md](import.md#safety)). An asset left without a main file that
    way raises the same question.
  * The legacy import leaves out 13 entries whose main files are empty, all
    zeros or another format, listed in
    [source-data.md](source-data.md#data-quality).

  Can their authors or the maintainers supply working files?
* **Lost characters.** `assets.json` replaced every non-ASCII character with
  `?`. Can the original titles and descriptions be exported again from the
  legacy database? See [source-data.md](source-data.md#data-quality).
* **Tag vocabulary.** The legacy categories are imported as tags under their
  original names ([source-data.md](source-data.md#categories)). Users pick
  their sets' tags from this list, so it also sets their vocabulary.
  * Some tags now repeat a type (`Hair`, `Eyebrows`, `Teeth`).
  * Compounds such as `Shoes/Boots/Socks` name alternatives, so splitting one
    means re-tagging its assets one by one.

  Which tags should be merged (the three unsorted values), split, renamed or
  dropped?

## Unknowns on our side

* **Deleting on purpose.** No script deletes: an asset the archives no longer
  hold stays and loses `verified`
  ([import.md](import.md#overwrite-never-delete)). An asset that has to go
  (over its licence, say) needs a deliberate way out. None exists yet.
