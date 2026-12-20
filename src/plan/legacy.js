// Local Dependencies
import { fileNameOf } from './roles.js';


//  _
// | |    ___  __ _  __ _  ___ _   _
// | |   / _ \/ _` |/ _` |/ __| | | |
// | |__|  __/ (_| | (_| | (__| |_| |
// |_____\___|\__, |\__,_|\___|\__, |
//            |___/            |___/
//
// The legacy `assets.json`: which of its entries (by `nid`) a unit is.

/**
 * Indexes assets.json by the file names of its entries.
 *
 * @param {object} [entries] - The parsed assets.json, by nid
 * @returns {object} The index matchLegacy() reads
 */
export function indexLegacy(entries) {
	let byFileName = new Map();
	let fileNames = new Map();
	let mainNames = new Map();

	for (let [nid, entry] of Object.entries(entries ?? {})) {
		let names = [];
		let mains = new Set();

		for (let [role, url] of Object.entries(entry.files ?? {})) {
			let name = fileNameOf(url);
			names.push(name);

			if (!['render', 'thumb', 'diffuse', 'normals', 'bump', 'glossy', 'displacement', 'displace', 'xcf'].includes(role)) {
				mains.add(name);
			}

			if (!byFileName.has(name)) {
				byFileName.set(name, []);
			}

			byFileName.get(name).push(nid);
		}

		fileNames.set(nid, names);
		mainNames.set(nid, mains);
	}

	return { entries: entries ?? {}, byFileName, fileNames, mainNames };
}

// The types of assets.json, and the planned types each may be: its `clothes`
// are everything worn.
const LEGACY_TYPES = {
	clothes: new Set(['clothes', 'hair', 'eyebrows', 'eyelashes', 'eyes', 'teeth', 'tongue']),
	material: new Set(['material']),
	skin: new Set(['skin']),
	target: new Set(['target']),
	pose: new Set(['pose']),
	expression: new Set(['expression']),
	model: new Set(['model']),
	proxy: new Set(['proxy']),
	rig: new Set(['rig']),
};

/**
 * The assets.json entries a unit may be: those that list the unit's main file
 * among their own main files, with a type that agrees.
 *
 * @param {string|null} mainName - The unit's main file name, lowercased
 * @param {string|null} type - The unit's planned type
 * @param {object} legacy - From indexLegacy()
 * @returns {string[]} The nids, sorted
 */
export function legacyCandidates(mainName, type, legacy) {
	if (!mainName || !type) {
		return [];
	}

	return [...new Set(legacy.byFileName.get(mainName) ?? [])]
		.filter(nid => legacy.mainNames.get(nid).has(mainName))
		.filter(nid => LEGACY_TYPES[String(legacy.entries[nid]?.type ?? '').toLowerCase()]?.has(type))
		.sort((a, b) => Number(a) - Number(b));
}

/**
 * The nid a mapping entry gives: `{ nid, reason }`, or the bare nid.
 *
 * @param {object|string|number|null} entry - The entry of mapping.json's `assets`
 * @returns {string|null} The nid, or null for an asset with no legacy entry
 */
export function mappedNid(entry) {
	let nid = entry !== null && typeof entry === 'object' ? entry.nid : entry;

	return nid === null || nid === undefined ? null : String(nid);
}

/**
 * Which legacy entry a unit is, confirmed only: the mapping file's word, else
 * the unit's manifest entry's nid, else the one candidate. Anything else
 * leaves the unit without a nid and names its candidates.
 *
 * @param {object} unit
 * @param {string} unit.path - The archive path the mapping knows the unit by
 * @param {string|null} unit.mainName - Its main file name, lowercased
 * @param {string|null} unit.type - Its planned type
 * @param {string|null} unit.manifestNid - The nid its manifest entry gives
 * @param {object} legacy - From indexLegacy()
 * @param {Object<string, object|string|null>} mapping - The `assets` part of
 *   mapping.json: by archive path, `{ nid, reason }` with a null nid for an
 *   asset with no legacy entry
 * @returns {{ nid: string|null, source: 'mapping'|'manifest'|'match'|null, candidates: string[] }}
 *   `source` is `mapping` for a mapped null too: known to have no entry
 */
export function confirmNid({ path, mainName, type, manifestNid }, legacy, mapping) {
	if (Object.hasOwn(mapping, path)) {
		return { nid: mappedNid(mapping[path]), source: 'mapping', candidates: [] };
	}

	if (manifestNid) {
		return { nid: manifestNid, source: 'manifest', candidates: [] };
	}

	let candidates = legacyCandidates(mainName, type, legacy);

	return candidates.length === 1
		? { nid: candidates[0], source: 'match', candidates: [] }
		: { nid: null, source: null, candidates };
}

const normal = text => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Describes the candidates of an asset no rule confirmed, and suggests one:
 * the one candidate with the asset's title, else the one candidate by the
 * asset's author that shares the most files, else none when no candidate has
 * the title or the author. Only a suggestion: a person decides, and the
 * mapping file records it.
 *
 * @param {object} asset
 * @param {string} asset.title - The asset's title
 * @param {string|null} asset.author - Its author's name as the manifest gives it
 * @param {string[]} asset.fileNames - Its file names, lowercased
 * @param {string[]} nids - The candidates
 * @param {object} legacy - From indexLegacy()
 * @returns {{ candidates: object[], suggestion: { nid: string|null, reason: string }|null }}
 *   `candidates`: `{ nid, title, author, files }` with `files` as shared/all;
 *   `suggestion` is null when nothing stands out
 */
export function suggestCandidate({ title, author, fileNames }, nids, legacy) {
	let names = new Set(fileNames);
	let candidates = nids.map(nid => {
		let entry = legacy.entries[nid] ?? {};
		let entryNames = legacy.fileNames.get(nid) ?? [];
		let shared = entryNames.filter(name => names.has(name)).length;

		return { nid, title: entry.title ?? null, author: entry.username ?? null, files: `${shared}/${entryNames.length}`, share: entryNames.length ? shared / entryNames.length : 0 };
	});

	let sameTitle = candidates.filter(candidate => normal(candidate.title) === normal(title));
	let sameAuthor = candidates.filter(candidate => author && normal(candidate.author) === normal(author));
	let best = Math.max(...sameAuthor.map(candidate => candidate.share));
	let bestByAuthor = sameAuthor.filter(candidate => candidate.share === best);
	let suggestion = sameTitle.length === 1 ? { nid: sameTitle[0].nid, reason: 'same title' }
		: !sameTitle.length && bestByAuthor.length === 1 ? { nid: bestByAuthor[0].nid, reason: 'same author, most shared files' }
			: !sameTitle.length && !sameAuthor.length ? { nid: null, reason: 'no candidate has its title or author' }
				: null;

	return { candidates: candidates.map(({ share, ...candidate }) => candidate), suggestion };
}
