// Node Dependencies
import { extname } from 'node:path';

// Local Dependencies
import { CORE_TAG, MAKEHUMAN, archivePathOf, findRecord, groupUnits, hashFile, isPlaceholder, mainFileOf, planAsset } from './assets.js';
import { checkFittings } from './fitting.js';
import { confirmNid, indexLegacy } from './legacy.js';
import { linkMaterials, resolveModels } from './links.js';
import { copiesOf, readManifests } from './packs.js';
import { fileNameOf, guessType, lower } from './roles.js';
import { planSets } from './sets.js';
import { findUnits, splitMaterials } from './units.js';

export { CORE_TAG, MAKEHUMAN } from './assets.js';


/**
 * The file a unit is matched and mapped by: a material's or skin's .mhmat,
 * else its main file, else its first file.
 *
 * @param {object} unit - The unit
 * @param {string|null} type - Its planned type
 * @returns {string} The file's path
 */
function matchFileOf(unit, type) {
	let mhmat = unit.files.find(file => lower(extname(file)) === '.mhmat');
	let main = mainFileOf(unit);

	return (['material', 'skin'].includes(type) ? mhmat ?? main : main ?? mhmat) ?? [...unit.files].sort()[0];
}

//  ____  _
// |  _ \| | __ _ _ __
// | |_) | |/ _` | '_ \
// |  __/| | (_| | | | |
// |_|   |_|\__,_|_| |_|
//
// Reads the extracted packs into a plan of what the catalog should be:
// authors, tags, assets with their files, sets and links. Reads files,
// writes nothing, and imports nothing from Tourmaline: what an asset type
// may hold comes in as `rolesFor`. See docs/source-data.md
// and docs/import.md.

/**
 * Reads the packs into the plan.
 *
 * @param {object[]} packs - `{ archive, file, dir }` per pack, see copiesOf()
 * @param {object} options
 * @param {Function} options.rolesFor - The roles an asset type allows, as a Set
 * @param {object} [options.legacyEntries] - The parsed assets.json
 * @param {object[]} [options.catalog] - The stored assets, which a model may use
 *   besides the planned ones: `{ key, type, verified, files: { name, role, uuid }[] }`
 * @param {object} [options.mapping] - mapping.json, parsed; its `assets` maps
 *   a unit's archive path (see matchFileOf()) to its nid, or to null for none;
 *   its `withheld` names the authors and nids to leave out, with the reason
 * @returns {object} `{ authors, tags, assets, sets, report }`; the report
 *   lists, besides what was left out, the assets without a legacy entry
 *   (`unmatched`, taken as new), those with candidates but no confirmed
 *   nid or with copies that confirm different nids (`ambiguous`, with a
 *   suggestion), the mapping entries no unit has (`staleMappings`),
 *   the fitting files that do not fit (`fitting`, warnings only) and the
 *   references of a model that match several assets (`ambiguousReferences`)
 */
export function planArchives(packs, { rolesFor, legacyEntries = null, mapping = {}, catalog = [] }) {
	let legacy = indexLegacy(legacyEntries);
	let copies = copiesOf(packs);
	let mapped = mapping.assets ?? {};
	let withheld = {
		authors: new Map(Object.entries(mapping.withheld?.authors ?? {}).map(([name, reason]) => [`name:${name.toLowerCase()}`, reason])),
		nids: new Map(Object.entries(mapping.withheld?.nids ?? {})),
	};
	let report = { brokenManifests: [], skippedFiles: [], skippedAssets: [], unknownAuthors: [], unmatched: [], ambiguous: [], staleMappings: [], fitting: [], ambiguousReferences: [] };

	// Every copy's units and records.
	for (let copy of copies) {
		let manifests = readManifests(copy.path);
		let found = findUnits(copy);

		copy.records = manifests.records;
		copy.units = found.units;
		copy.demo = found.demo;
		copy.readme = found.readme;
		report.brokenManifests.push(...manifests.broken.map(name => `${copy.license}/${copy.folder}/${name}`));
	}

	// Only manifest keys: assets.json titles are too generic to be folder names.
	let materialKeys = new Set(copies.flatMap(copy => copy.records.filter(record => record.type === 'material').map(record => record.key)).filter(Boolean));

	let units = [];

	for (let copy of copies) {
		for (let unit of [...copy.units]) {
			copy.units.push(...splitMaterials(unit, materialKeys));
		}

		for (let unit of copy.units.filter(unit => unit.files.length > 0)) {
			unit.copy = copy;
			unit.id = `${copy.license}/${copy.folder}/${unit.key}#${units.length}`;
			unit.record = findRecord(unit, copy.records);

			let type = unit.typeHint ?? unit.record?.type ?? guessType(unit.files);
			let matchFile = matchFileOf(unit, type);
			let match = confirmNid({
				path: archivePathOf(copy, matchFile),
				mainName: matchFile === mainFileOf(unit) || lower(extname(matchFile)) === '.mhmat' ? fileNameOf(matchFile) : null,
				type,
				manifestNid: unit.record?.nid ?? null,
			}, legacy, mapped);

			unit.path = archivePathOf(copy, matchFile);
			unit.nid = match.nid;
			unit.nidSource = match.source;
			unit.candidates = match.candidates;

			// A placeholder's bytes are the same everywhere: they join nothing.
			let main = mainFileOf(unit);
			unit.mainHash = main && !isPlaceholder(main) ? hashFile(main) : null;
			units.push(unit);
		}
	}

	let assets = [];
	let assetOfUnit = new Map();
	let authors = new Map([[MAKEHUMAN, { key: MAKEHUMAN, name: 'MakeHuman', uid: null }]]);
	let tags = new Set();

	for (let group of groupUnits(units)) {
		let asset = planAsset(group, { legacy, rolesFor, withheld, report, authors });

		if (asset) {
			assets.push(asset);
			asset.units.forEach(unit => assetOfUnit.set(unit.id, asset));
		}
	}

	linkMaterials(assets, assetOfUnit);
	report.ambiguousReferences = resolveModels(assets, catalog);
	report.fitting = checkFittings(assets);

	if (assets.some(asset => asset.core)) {
		tags.add(CORE_TAG);
	}

	assets.filter(asset => asset.core).forEach(asset => asset.tags.push(CORE_TAG));

	let sets = planSets(copies, assetOfUnit);
	let paths = new Set(units.map(unit => unit.path));

	report.staleMappings = Object.keys(mapped).filter(path => !paths.has(path)).sort();

	for (let asset of assets) {
		delete asset.units;
	}

	return { authors: [...authors.values()], tags: [...tags].sort(), assets, sets, report };
}
