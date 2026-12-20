// Node Dependencies
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, relative } from 'node:path';

// Local Dependencies
import { suggestCandidate } from './legacy.js';
import { declaredUuid } from './links.js';
import { packTitle } from './packs.js';
import { FOLDER_MAINS, LICENSES, SINGLE_MAINS, fileNameOf, fileRoles, guessType, lower } from './roles.js';


//     _                 _
//    / \   ___ ___  ___| |_ ___
//   / _ \ / __/ __|/ _ \ __/ __|
//  / ___ \\__ \__ \  __/ |_\__ \
// /_/   \_\___/___/\___|\__|___/
//
// Units that are one asset are grouped, and each group is planned: its type,
// license, title, author and files. Everything comes from the packs: their
// layout and manifests, the archive's license. assets.json gives the `nid`
// alone (see legacy.js); its other fields are for a later step to fill in
// where the archives leave them empty (fkm/jasper-pilot#428).

export const MAKEHUMAN = 'makehuman';
export const CORE_TAG = 'MakeHuman core';

export const first = (...values) => values.find(value => value !== null && value !== undefined && String(value).trim() !== '');

// Texts as stored: trimmed, with Unix line breaks (READMEs come with \r\n).
export const text = value => (value === null || value === undefined ? null : String(value).replace(/\r\n?/g, '\n').trim() || null);

const hashes = new Map();

/**
 * A file's SHA-256, hashed once: every file is needed twice, to merge units
 * and to drop duplicate files.
 *
 * @param {string} file - The file
 * @returns {string} The SHA-256, hex
 */
export function hashFile(file) {
	if (!hashes.has(file)) {
		hashes.set(file, createHash('sha256').update(readFileSync(file)).digest('hex'));
	}

	return hashes.get(file);
}

/**
 * Whether a file is a withdrawal placeholder: the legacy server's authors
 * withdrew assets by replacing their files with the word `sorry`, and the
 * archives hold such copies.
 *
 * @param {string} file - The file
 * @returns {boolean} True for a placeholder
 */
export function isPlaceholder(file) {
	return statSync(file).size <= 16 && readFileSync(file, 'utf8').trim().toLowerCase() === 'sorry';
}

/**
 * The archive path of a file of a copy: `<license>/<pack>/<path in the zip>`.
 *
 * @param {object} copy - The copy
 * @param {string} file - The file's path on disk
 * @returns {string} The archive path
 */
export function archivePathOf(copy, file) {
	return `${copy.license}/${copy.folder}/${relative(copy.path, file)}`;
}

/**
 * The main file of a unit: the first single or folder main.
 *
 * @param {object} unit - The unit
 * @returns {string|undefined} Its path
 */
export function mainFileOf(unit) {
	return unit.files.find(file => SINGLE_MAINS[lower(extname(file))] || FOLDER_MAINS[lower(extname(file))]);
}

// The manifest entry of a unit: by key or folder name, else by files. An entry
// matched by files must have at least half of its files in the unit, so an
// entry for a whole pack (the system poses' "Animations Pack") does not name
// each pose in it.
export function findRecord(unit, records) {
	let names = new Set(unit.files.map(fileNameOf));
	let covers = record => [...record.fileNames].filter(name => names.has(name)).length >= record.fileNames.size / 2;

	return records.find(record => record.key && record.key === unit.key)
		?? records.find(record => record.dirNames.has(unit.key) && covers(record))
		?? records.find(record => covers(record) && [...names].some(name => record.fileNames.has(name) && /\.(mhclo|proxy|mhskel|target|bvh|mhpose|mhm|mhmat)$/.test(name)))
		?? null;
}

function unionFind() {
	let parent = new Map();
	let find = item => {
		while (parent.get(item) !== item) {
			parent.set(item, parent.get(parent.get(item)));
			item = parent.get(item);
		}

		return item;
	};

	return {
		add: item => parent.has(item) || parent.set(item, item),
		union: (a, b) => parent.set(find(a), find(b)),
		find,
	};
}

/**
 * Groups the units that are one asset: they share a nid, have the same key in
 * the two copies of a pack, or have the same main file.
 *
 * @param {object[]} units - The units, with `id`, `nid`, `copy`, `key` and `mainHash`
 * @returns {object[][]} The groups, in the order of their first unit
 */
export function groupUnits(units) {
	let sets = unionFind();
	let byNid = new Map();
	let byPackKey = new Map();
	let byHash = new Map();

	for (let unit of units) {
		sets.add(unit.id);

		for (let [index, key] of [[byNid, unit.nid], [byPackKey, `${unit.copy.packKey}/${unit.key}`], [byHash, unit.mainHash]]) {
			if (!key) {
				continue;
			}

			if (index.has(key)) {
				sets.union(unit.id, index.get(key));
			} else {
				index.set(key, unit.id);
			}
		}
	}

	let groups = new Map();

	for (let unit of units) {
		let root = sets.find(unit.id);

		if (!groups.has(root)) {
			groups.set(root, []);
		}

		groups.get(root).push(unit);
	}

	return [...groups.values()];
}

// Author names, one per person: the core assets' and the system packs' names
// are MakeHuman, and a combined name goes to its first person.
function authorKey(name, packKeyOfUnit) {
	let firstName = String(name ?? '').split(',')[0].trim();

	if (!firstName) {
		return packKeyOfUnit.includes('mh_system') ? MAKEHUMAN : null;
	}

	if (['core-assets', 'makehuman community', 'makehuman'].includes(lower(firstName))) {
		return MAKEHUMAN;
	}

	return `name:${lower(firstName)}`;
}

/**
 * Plans the asset a group of units is.
 *
 * @param {object[]} group - The units, from groupUnits()
 * @param {object} context
 * @param {object} context.legacy - From indexLegacy(), for the candidates' titles
 * @param {Function} context.rolesFor - The roles an asset type allows
 * @param {{ authors: Map<string, string>, nids: Map<string, string> }} context.withheld - The
 *   author keys and nids to leave out, with the reason
 * @param {object} context.report - Collects what is left out
 * @param {Map<string, object>} context.authors - Collects the authors, by key
 * @returns {object|null} The asset, or null when it is left out
 */
export function planAsset(group, { legacy, rolesFor, withheld, report, authors }) {
	// MakeHuman 2 manifests first: they are the most recent.
	let ordered = [...group].sort((a, b) => (a.copy.family === 'hm08' ? 0 : 1) - (b.copy.family === 'hm08' ? 0 : 1) || a.id.localeCompare(b.id));
	let records = ordered.map(unit => unit.record).filter(Boolean);
	// Copies that confirm different nids are an open question, not one of them.
	let nids = [...new Set(ordered.map(unit => unit.nid).filter(Boolean))];
	let nid = nids.length === 1 ? nids[0] : null;
	let representative = ordered[0];

	// The license of the asset's manifest entry, else the archive's.
	let type = first(...ordered.map(unit => unit.typeHint), ...records.map(record => record.type), guessType(representative.files));
	let license = first(...records.map(record => record.license), LICENSES[lower(representative.copy.license)]);
	let recordTitle = first(...records.map(record => record.name));
	let title = (recordTitle ?? packTitle(representative.key)).trim();
	let archiveKey = nid ? `nid:${nid}` : `${representative.copy.packKey}/${representative.key}`;

	let authorName = first(...records.map(record => record.author));
	let author = authorKey(authorName, representative.copy.packKey) ?? MAKEHUMAN;
	let placeholder = ordered.some(unit => unit.files.some(isPlaceholder));
	let reason = !type ? 'no type'
		: !['CC0', 'CC_BY'].includes(license) ? 'license'
			: placeholder ? 'withdrawn: holds a placeholder'
				: nid && withheld.nids.has(nid) ? `withheld nid: ${withheld.nids.get(nid)}`
					: withheld.authors.has(author) ? `withheld author: ${withheld.authors.get(author)}`
						: null;

	if (reason) {
		report.skippedAssets.push({ archiveKey, title, type, license, author, paths: ordered.map(unit => unit.path), reason });
		return null;
	}

	let paths = ordered.map(unit => unit.path);
	let open = nids.length > 1 ? nids : [...new Set(ordered.flatMap(unit => unit.candidates ?? []))];

	// Without a nid, an asset is taken as new; with candidates, it is an open
	// question for the community until the mapping decides it.
	if (!nid && !ordered.some(unit => unit.nidSource === 'mapping')) {
		if (open.length) {
			let fileNames = ordered.flatMap(unit => unit.files.map(fileNameOf));

			report.ambiguous.push({ archiveKey, title, type, author: authorName ?? null, paths, conflict: nids.length > 1, ...suggestCandidate({ title, author: authorName, fileNames }, open, legacy) });
		} else {
			report.unmatched.push({ archiveKey, title, type, paths });
		}
	}

	// What the archives did not give, made up so the asset has a title and an
	// author: the legacy import may replace these (fkm/jasper-pilot#428).
	let placeholders = [];

	if (!recordTitle) {
		placeholders.push('title');
	}

	if (!authorName && author === MAKEHUMAN && !representative.copy.packKey.includes('mh_system')) {
		report.unknownAuthors.push(archiveKey);
		placeholders.push('author');
	}

	if (!authors.has(author)) {
		authors.set(author, { key: author, name: String(authorName).split(',')[0].trim(), uid: null });
	}

	let files = [];
	let seen = new Set();

	for (let unit of ordered) {
		let roles = fileRoles(unit.files, type, unit.renders);

		for (let file of unit.files) {
			let role = roles.get(file);
			let id = `${unit.copy.format}/${fileNameOf(file)}/${hashFile(file)}`;
			let archivePath = archivePathOf(unit.copy, file);

			if (seen.has(id)) {
				continue;
			}

			seen.add(id);

			if (!role) {
				report.skippedFiles.push({ archiveKey, file: archivePath, reason: 'unknown kind of file' });
				continue;
			}

			// Left out here, not only when writing, so a file the asset cannot have
			// counts for nothing: the Viking eye material's stray .mhclo declares
			// the UUID of the Viking pants.
			if (!rolesFor(type).has(role)) {
				report.skippedFiles.push({ archiveKey, file: archivePath, reason: `no role "${role}" on a ${type}` });
				continue;
			}

			files.push({ path: file, archivePath, name: basename(file), role, format: unit.copy.format, uuid: ['mhclo', 'proxy'].includes(role) ? declaredUuid(file) : null });
		}
	}

	return {
		archiveKey,
		nid,
		type,
		license,
		title,
		description: text(first(...records.map(record => record.description))),
		authorKey: author,
		legacyCreated: null,
		legacyChanged: null,
		legacyCompatibility: null,
		coreAsset: null,
		placeholders,
		tags: [],
		files,
		units: ordered,
		packKeys: [...new Set(ordered.map(unit => unit.copy.packKey))],
		core: author === MAKEHUMAN && ordered.some(unit => unit.copy.packKey.includes('mh_system')),
	};
}
