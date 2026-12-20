// Node Dependencies
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Local Dependencies
import { LICENSES, TYPES, fileNameOf, lower } from './roles.js';


//  ____            _
// |  _ \ __ _  ___| | _____
// | |_) / _` |/ __| |/ / __|
// |  __/ (_| | (__|   <\__ \
// |_|   \__,_|\___|_|\_\___/
//
// A pack is one zip of an archive; a copy is a pack as the planner reads it,
// extracted. The `legacy-` (MakeHuman 1) and `hm08-` (MakeHuman 2) copies of
// a pack share a key and become one set.

const FORMATS = { legacy: 'MH1', hm08: 'MH2', common: null };

/**
 * The key two copies of a pack share: the name without its family prefix and
 * license, so `legacy-PD_Triathalon_Set_CC-by` and `hm08-PD_Triathlon_Set_CC-by`
 * both give `pd_triathlon_set`.
 *
 * @param {string} name - The pack's name, its zip's without `.zip`
 * @returns {string} The key
 */
export function packKey(name) {
	let key = name.toLowerCase()
		.replace(/^(legacy|hm08|common)[-_]/, '')
		.replace(/[-_.]*(cc0|cc-by|cc_by|agpl)[-_.]*/g, '_')
		.replace(/triathalon/g, 'triathlon')
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '');

	return key.replace(/_?pk1?$/, '').replace(/^_+|_+$/g, '');
}

/**
 * A set's title from its pack key: `elvs_grump_kit` gives `Elvs grump kit`.
 *
 * @param {string} key - The pack key
 * @returns {string} The title
 */
export function packTitle(key) {
	let words = key.replace(/_/g, ' ').trim();

	return words.charAt(0).toUpperCase() + words.slice(1);
}

function family(name) {
	let match = /^(legacy|hm08|common)/i.exec(name);

	return match ? match[1].toLowerCase() : 'legacy';
}

/**
 * The copies the planner reads: one per pack, from its extraction.
 *
 * @param {object[]} packs - `{ archive, file, dir }`: the archive's name
 *   (`CC0`, `CC-BY`), the release file and the folder it is extracted to
 * @returns {object[]} `{ license, folder, family, format, packKey, path }`,
 *   sorted by license and folder; `license` is the archive's name
 */
export function copiesOf(packs) {
	return packs
		.map(pack => {
			let folder = pack.file.replace(/\.zip$/i, '');
			let copyFamily = family(folder);

			return {
				license: pack.archive,
				folder,
				family: copyFamily,
				format: FORMATS[copyFamily],
				packKey: `${pack.archive}/${packKey(folder)}`,
				path: pack.dir,
			};
		})
		.sort((a, b) => cmp(a.license, b.license) || cmp(a.folder, b.folder));
}

// Code-unit order, as readdirSync() sorted the folders before.
function cmp(a, b) {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The type a whole pack implies, for packs without type folders.
 *
 * @param {object} copy - A copy from copiesOf()
 * @returns {string|null} The type
 */
export function packHint(copy) {
	let key = copy.packKey.split('/')[1];

	if (key.includes('litsphere')) {
		return 'litsphere';
	}

	if (key.includes('floor')) {
		return 'floor';
	}

	if (key.includes('skybox')) {
		return 'skybox';
	}

	return null;
}


//  __  __             _  __           _
// |  \/  | __ _ _ __ (_)/ _| ___  ___| |_ ___
// | |\/| |/ _` | '_ \| | |_ / _ \/ __| __/ __|
// | |  | | (_| | | | | |  _|  __/\__ \ |_\__ \
// |_|  |_|\__,_|_| |_|_|_|  \___||___/\__|___/
//

// JSON as the packs write it: some have trailing commas or raw tabs and line
// breaks inside strings.
function parseLenient(text) {
	try {
		return JSON.parse(text);
	} catch {
		// Fall through to the repairs.
	}

	let repaired = text
		.replace(/,(\s*[}\]])/g, '$1')
		.replace(/"(?:[^"\\]|\\.)*"/gs, string => string.replace(/\t/g, '\\t').replace(/\r?\n/g, '\\n'));

	try {
		return JSON.parse(repaired);
	} catch {
		return null;
	}
}

// The entries of a manifest whose JSON is broken beyond repair: each
// `{ "id": ... }` object on its own, and the nids of an assets.json-style one.
function salvage(text) {
	let records = [];

	for (let block of text.match(/\{[^{}]*"id"\s*:[^{}]*\}/g) ?? []) {
		let entry = parseLenient(block);

		if (entry) {
			records.push(entry);
		}
	}

	if (records.length > 0) {
		return { assets: records };
	}

	let nids = [...text.matchAll(/"nid"\s*:\s*(\d+)/g)].map(match => match[1]);

	return nids.length > 0 ? Object.fromEntries(nids.map(nid => [nid, { nid: Number(nid) }])) : null;
}

function fromAssetEntry(entry) {
	let files = (entry.files ?? []).map(String);

	return {
		key: lower(entry.id),
		name: entry.name,
		description: entry.description ?? entry.descr,
		type: TYPES[lower(entry.type)] ?? null,
		license: LICENSES[lower(entry.license)] ?? null,
		author: entry.author,
		nid: null,
		fileNames: new Set(files.map(fileNameOf)),
		dirNames: new Set(files.map(file => lower(file.split(/[\\/]/).slice(-2, -1)[0])).filter(Boolean)),
	};
}

function fromKeyedEntry(key, entry) {
	let source = /\/node\/(\d+)/.exec(entry.source ?? '');
	let nid = entry.nid ? String(entry.nid) : source ? source[1] : null;
	let files = Object.values(entry.files ?? {}).map(String);

	return {
		key: lower(/^\d+$/.test(key) ? entry.title : key),
		name: entry.title,
		description: entry.description,
		type: TYPES[lower(entry.type)] ?? null,
		license: LICENSES[lower(entry.license)] ?? null,
		author: entry.username ?? entry.author ?? null,
		nid,
		fileNames: new Set(files.map(fileNameOf)),
		dirNames: new Set(),
	};
}

/**
 * Reads a copy's manifests in any of the four formats into records. A
 * manifest that does not parse is salvaged as far as it goes.
 *
 * @param {string} path - The copy's folder
 * @returns {{ records: object[], broken: string[] }} The records, and the manifests that needed salvaging
 */
export function readManifests(path) {
	let records = [];
	let broken = [];

	for (let name of readdirSync(path)) {
		if (!/\.json(\.txt)?$/i.test(name)) {
			continue;
		}

		let text = readFileSync(join(path, name), 'utf8');
		let data = parseLenient(text);

		if (data === null) {
			broken.push(name);
			data = salvage(text);
		}

		// The MakeHuman 2 portal's index of other packs says nothing about this one.
		if (!data || typeof data !== 'object' || data.packs) {
			continue;
		}

		if (Array.isArray(data.assets)) {
			records.push(...data.assets.map(fromAssetEntry));
		} else if (data.id && data.files) {
			records.push(fromAssetEntry(data));
		} else if (data.descr || data.base) {
			records.push(fromAssetEntry({ ...data, id: null }));
		} else {
			for (let [key, entry] of Object.entries(data)) {
				if (entry && typeof entry === 'object') {
					records.push(fromKeyedEntry(key, entry));
				}
			}
		}
	}

	return { records, broken };
}
