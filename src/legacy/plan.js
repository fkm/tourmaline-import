// Node Dependencies
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Local Dependencies
import { diffFiles } from '../compare.js';
import { MAKEHUMAN, text } from '../plan/assets.js';
import { indexLegacy, legacyCandidates, mappedNid } from '../plan/legacy.js';
import { declaredUuid, indexCatalog, modelReferences, resolveReferences } from '../plan/links.js';
import { fileNameOf, lower } from '../plan/roles.js';
import { mirrorFiles } from './mirror.js';


//  _                                  ____  _
// | |    ___  __ _  __ _  ___ _   _  |  _ \| | __ _ _ __
// | |   / _ \/ _` |/ _` |/ __| | | | | |_) | |/ _` | '_ \
// | |__|  __/ (_| | (_| | (__| |_| | |  __/| | (_| | | | |
// |_____\___|\__, |\__,_|\___|\__, | |_|   |_|\__,_|_| |_|
//            |___/            |___/
//
// What the legacy import adds to the catalog (docs/import.md, "Legacy
// import"): the empty fields of the assets with a nid, filled from their
// assets.json entry, and the entries no asset has yet, as assets of their own
// that are not verified. It only adds where nothing is there: that includes
// the UUIDs of the legacy fitting files and the USES of the legacy models,
// which are empty until it fills them. An asset the sync has taken over is
// verified and the sync's: it is left alone. Its rows have the sync's shape,
// so sync/apply.js writes them.

const LICENSES = { 'CC0': 'CC0', 'CC-BY': 'CC_BY' };

// assets.json calls everything worn `clothes`; its category tells these apart.
const WORN = { hair: 'hair', eyebrows: 'eyebrows', eyelashes: 'eyelashes', eyes: 'eyes', teeth: 'teeth' };
const TYPES = new Set(['material', 'skin', 'target', 'pose', 'expression', 'model', 'proxy', 'rig']);

// The role of a file by its key in assets.json, where the key is not the
// role; `file` is a target's or proxy's main file, named by its extension.
const ROLE_OF_KEY = {
	obj_file: 'obj',
	mhw_file: 'mhw',
	displace: 'displacement',
	field_optional_roughness_map_tex: 'roughness',
	field_metallic_map: 'metallic',
	field_transmission_map: 'transmission',
	xcf: 'source',
};

// The file an asset of each type is, by role.
const MAIN_ROLE = {
	clothes: 'mhclo',
	hair: 'mhclo',
	eyebrows: 'mhclo',
	eyelashes: 'mhclo',
	eyes: 'mhclo',
	teeth: 'mhclo',
	tongue: 'mhclo',
	material: 'mhmat',
	skin: 'mhmat',
	target: 'target',
	proxy: 'proxy',
	pose: 'bvh',
	expression: 'mhpose',
	model: 'mhm',
	rig: 'mhskel',
};

// Pictures say nothing about whether two assets are the same.
const PICTURES = new Set(['render', 'thumb']);

// The files that declare a UUID the models name them by.
const FITTING = new Set(['mhclo', 'proxy']);

// The files of the legacy server are MakeHuman 1 files.
const FORMAT = 'MH1';

const empty = value => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
const sorted = list => [...list].sort();
const isoDate = value => (empty(value) ? null : String(value).slice(0, 10));

/**
 * The type an entry becomes.
 *
 * @param {object} entry - The entry of assets.json
 * @returns {string|null} The type, or null for one Tourmaline has not
 */
export function legacyType(entry) {
	let type = lower(entry.type);

	if (type === 'clothes') {
		return WORN[lower(entry.category).trim()] ?? 'clothes';
	}

	return TYPES.has(type) ? type : null;
}

/**
 * The role of a file of an entry.
 *
 * @param {string} key - Its key in the entry's `files`
 * @param {string} name - Its name on disk
 * @returns {string} The role
 */
export function roleOf(key, name) {
	return key === 'file' ? lower(extname(name)).slice(1) : ROLE_OF_KEY[key] ?? key;
}

/**
 * The key of the author a username is: the sync's key for the same name.
 *
 * @param {string} username - The entry's username
 * @returns {string|null} The key, or null for no name
 */
export function authorKeyOf(username) {
	let name = String(username ?? '').trim();

	if (!name) {
		return null;
	}

	return ['makehuman', 'makehuman community', 'core-assets'].includes(lower(name)) ? MAKEHUMAN : `name:${lower(name)}`;
}

/**
 * An entry's description as stored: plain text without HTML comments.
 *
 * @param {string} value - The entry's description
 * @returns {string|null} The text
 */
export const descriptionOf = value => text(String(value ?? '').replace(/<!--.*?-->/gs, ''));

/**
 * Resolves the core path of a legacy entry (`hair/long01`: type folder and
 * asset folder, in any case) to the core asset with files in such a folder of
 * a system pack. Materials do not count, so a core asset's own material in
 * its folder leaves it unambiguous. Several such assets, or none, resolve to
 * nothing.
 *
 * @param {Map<string, object>} assets - The database's asset snapshots
 * @returns {(path: string) => string|null} The asset's key
 */
export function coreResolver(assets) {
	let index = new Map();

	for (let [key, asset] of assets) {
		for (let file of asset.authorKey === MAKEHUMAN && asset.type !== 'material' ? asset.files : []) {
			let parts = lower(file.path).split('/');

			if (parts[1]?.includes('mh_system')) {
				for (let start = 2; start < parts.length - 1; start++) {
					let folder = parts.slice(start, -1).join('/');

					index.set(folder, new Set([...index.get(folder) ?? [], key]));
				}
			}
		}
	}

	return path => {
		let keys = index.get(lower(String(path ?? '').trim().replace(/^\/+|\/+$/g, '')));

		return keys?.size === 1 ? [...keys][0] : null;
	};
}

/**
 * What an entry gives an asset that lacks it: the fields the archives leave
 * empty, the placeholders the sync made up, the category as a tag.
 *
 * @param {object} db - The asset's snapshot
 * @param {object} entry - Its entry of assets.json
 * @param {object} context
 * @param {(nid: string) => string|null} context.keyOfNid - The key of the asset with a nid
 * @param {(path: string) => string|null} [context.keyOfCore] - The key of the core asset a core path names
 * @param {Map<string, string>|Set<string>} context.withheldAuthors - Author keys to leave out
 * @param {string} [context.key] - The asset's own key, so it belongs to no other self
 * @returns {{ snapshot: object, filled: string[] }} The asset as it is to be, and what was filled
 */
export function fillAsset(db, entry, { keyOfNid, keyOfCore = () => null, withheldAuthors, key }) {
	let next = { ...db };
	let filled = [];
	let placeholders = new Set(db.placeholders ?? []);
	let fill = (field, value) => {
		if (empty(db[field]) && !empty(value)) {
			next[field] = value;
			filled.push(field);
		}
	};

	// A legacy title equal to the placeholder changes nothing, and the sync
	// would take it for its own placeholder again: the mark stays.
	let title = String(entry.title ?? '').trim();

	if (placeholders.has('title') && title && title !== db.title) {
		next.title = title;
		placeholders.delete('title');
		filled.push('title');
	}

	let author = authorKeyOf(entry.username);

	if (placeholders.has('author') && author && author !== MAKEHUMAN && !withheldAuthors.has(author)) {
		next.authorKey = author;
		placeholders.delete('author');
		filled.push('author');
	}

	fill('description', descriptionOf(entry.description));
	fill('legacyCreated', isoDate(entry.created));
	fill('legacyChanged', isoDate(entry.changed));
	fill('legacyCompatibility', entry.compatibility ?? null);
	fill('coreAsset', entry.belongs_to?.belongs_to_core_asset ?? null);

	let parent = entry.belongs_to?.belongs_to_id ? keyOfNid(String(entry.belongs_to.belongs_to_id)) : null;
	let core = keyOfCore(entry.belongs_to?.belongs_to_core_asset);

	fill('belongsTo', sorted(new Set([parent, core].filter(parent => parent && parent !== key))));

	let category = String(entry.category ?? '').trim();

	if (category && !(db.tags ?? []).includes(category)) {
		next.tags = sorted([...db.tags ?? [], category]);
		filled.push('tag');
	}

	next.placeholders = sorted(placeholders);

	return { snapshot: next, filled };
}

/**
 * The nids an open legacy match may be: the candidates of every verified
 * asset without a nid that the mapping does not know to have no entry. The
 * import leaves them out until the match is decided.
 *
 * @param {Map<string, object>} assets - The database's asset snapshots
 * @param {object} legacy - From indexLegacy()
 * @param {Object<string, object>} mapped - mapping.json's `assets`
 * @returns {Map<string, string>} Candidate nid to the key of the asset it may be
 */
export function heldBack(assets, legacy, mapped) {
	let held = new Map();

	for (let [key, asset] of assets) {
		if (!asset.verified || asset.nid || asset.files.some(file => Object.hasOwn(mapped, file.path) && mappedNid(mapped[file.path]) === null)) {
			continue;
		}

		let main = asset.files.find(file => file.role === MAIN_ROLE[asset.type]);
		let candidates = main ? legacyCandidates(fileNameOf(main.name), asset.type, legacy) : [];

		if (candidates.length > 1) {
			candidates.forEach(nid => held.set(nid, key));
		}
	}

	return held;
}

/**
 * Plans the legacy import against the database's state.
 *
 * @param {object} input
 * @param {Object<string, object>} input.entries - assets.json, by nid
 * @param {object} input.state - The database's state, from readDatabase()
 * @param {object} input.mirror - From openMirror()
 * @param {object} input.mapping - mapping.json
 * @param {(type: string) => Set<string>} input.rolesFor - The roles a type allows
 * @param {(path: string) => Promise<string>} input.hash - Hashes a file on disk
 * @param {(file: object, hash: string) => Promise<string|null>} [input.validate] - What is wrong
 *   with a file, if anything
 * @returns {Promise<{ rows: object[], filled: Object<string, number>, skipped: object[], files: object[], ambiguous: object[], unverified: object[] }>}
 *   The rows, numbered; how many assets each field was filled in; the entries
 *   not added, with the reason; the files left out, with the reason; the
 *   references of a legacy model that match several assets, with the
 *   candidates; every unverified asset with the references its model misses
 */
export async function planLegacy({ entries, state, mirror, mapping, rolesFor, hash, validate = async () => null }) {
	let legacy = indexLegacy(entries);
	let withheldNids = new Map(Object.entries(mapping.withheld?.nids ?? {}));
	let withheldAuthors = new Map(Object.entries(mapping.withheld?.authors ?? {}).map(([name, reason]) => [`name:${lower(name)}`, reason]));
	let held = heldBack(state.asset, legacy, mapping.assets ?? {});

	let keyOfStoredNid = new Map([...state.asset].filter(([, asset]) => asset.nid).map(([key, asset]) => [String(asset.nid), key]));

	// An entry is in the catalog already when one asset holds the bytes of
	// every file of it but its pictures. The main file alone is not enough: a
	// material's .mhmat often only names its texture, so different colours of
	// one garment share it byte for byte.
	let hashesOf = new Map([...state.asset].map(([key, asset]) => [key, new Set(asset.files.map(file => file.hash).filter(Boolean))]));
	let holders = new Map();
	let hold = (key, hashes) => hashes.forEach(fileHash => holders.set(fileHash, [...holders.get(fileHash) ?? [], key]));
	let holding = (main, hashes) => (holders.get(main) ?? []).find(key => hashes.every(fileHash => hashesOf.get(key).has(fileHash)));

	hashesOf.forEach((hashes, key) => hold(key, hashes));

	let skipped = [];
	let files = [];
	let skip = (nid, entry, code, reason, detail, more) => skipped.push({ nid, title: entry.title ?? null, code, reason, ...detail && { detail }, ...more });

	// Which entries become assets, with their files.
	let adds = [];

	for (let [nid, entry] of Object.entries(entries).sort(([a], [b]) => Number(a) - Number(b))) {
		let type = legacyType(entry);
		let author = authorKeyOf(entry.username);

		if (keyOfStoredNid.has(nid)) {
			continue;
		}

		if (!LICENSES[entry.license]) {
			skip(nid, entry, 'license', `license ${entry.license ?? 'none'}`);
			continue;
		}

		if (withheldNids.has(nid) || withheldAuthors.has(author)) {
			skip(nid, entry, 'withheld', 'withheld (mapping.json)', withheldNids.get(nid) ?? withheldAuthors.get(author));
			continue;
		}

		if (!type) {
			skip(nid, entry, 'type', `type ${entry.type}`);
			continue;
		}

		if (held.has(nid)) {
			skip(nid, entry, 'open-match', `a candidate of the open legacy match of ${held.get(nid)}`);
			continue;
		}

		let found = mirrorFiles(mirror, nid, entry);

		if (!found.complete) {
			skip(nid, entry, 'incomplete', 'the download is incomplete');
			continue;
		}

		found.missing.forEach(key => files.push({ nid, file: key, code: 'missing', reason: 'not in the download' }));

		let allowed = rolesFor(type);
		let planned = [];

		for (let file of found.files) {
			let role = roleOf(file.key, file.name);

			if (!allowed.has(role)) {
				files.push({ nid, file: file.name, code: 'no-role', reason: `no role "${role}" on a ${type}` });
				continue;
			}

			let fileHash = await hash(file.path);
			let problem = await validate({ role, name: file.name, path: file.path }, fileHash);

			if (problem) {
				files.push({ nid, file: file.name, code: 'invalid', reason: problem });
				continue;
			}

			planned.push({ path: `legacy/${nid}/${file.name}`, name: file.name, role, format: FORMAT, hash: fileHash, uuid: FITTING.has(role) ? declaredUuid(file.path) : null, source: file.path });
		}

		let main = planned.find(file => file.role === MAIN_ROLE[type]);

		if (!main) {
			skip(nid, entry, 'no-main-file', `no usable ${MAIN_ROLE[type]} file`);
			continue;
		}

		let essential = planned.filter(file => !PICTURES.has(file.role)).map(file => file.hash);
		let holder = holding(main.hash, essential);

		if (holder) {
			// The holder by itself, for the lists: an archive asset holding a
			// legacy entry's files is a match the sync missed.
			skip(nid, entry, 'in-catalog', `its files are already in the catalog, in ${holder}`, null, { holder });
			continue;
		}

		hashesOf.set(`nid:${nid}`, new Set(essential));
		hold(`nid:${nid}`, essential);
		adds.push({ nid, entry, type, files: planned });
	}

	let keyOf = new Map([...keyOfStoredNid, ...adds.map(add => [add.nid, `nid:${add.nid}`])]);
	let keyOfNid = nid => keyOf.get(String(nid)) ?? null;
	let keyOfCore = coreResolver(state.asset);
	let rows = [];
	let filled = {};
	let count = fields => fields.forEach(field => (filled[field] = (filled[field] ?? 0) + 1));
	let authorsUsed = new Set();

	// What each asset becomes: the stored ones with a nid get what their entry
	// gives; the entries no asset has become assets. `mhm` holds a model's
	// .mhm files on disk, which resolving its references reads.
	let assets = [];

	for (let [key, db] of state.asset) {
		let entry = db.nid ? entries[db.nid] : null;

		if (!entry || withheldNids.has(String(db.nid))) {
			continue;
		}

		let { snapshot, filled: fields } = fillAsset(db, entry, { keyOfNid, keyOfCore, withheldAuthors, key });
		let local = new Map(mirrorFiles(mirror, db.nid, entry).files.map(file => [file.name, file.path]));
		let mhm = [];

		// The sync's assets are verified and not ours: this is only for the legacy ones.
		if (!db.verified) {
			snapshot.files = db.files.map(file => (!FITTING.has(file.role) || file.uuid || !local.has(file.name) ? file : { ...file, uuid: declaredUuid(local.get(file.name)) }));

			if (!isDeepStrictEqual(snapshot.files, db.files)) {
				fields.push('file uuids');
			}

			mhm = db.files.filter(file => file.role === 'mhm' && local.has(file.name)).map(file => local.get(file.name));
		}

		assets.push({ key, db, snapshot, fields, mhm, own: !db.verified });
	}

	for (let { nid, entry, type, files: planned } of adds) {
		let author = authorKeyOf(entry.username);
		let base = {
			title: String(entry.title ?? '').trim() || `Legacy ${nid}`,
			description: null,
			type,
			license: LICENSES[entry.license],
			nid,
			verified: false,
			authorKey: author ?? MAKEHUMAN,
			legacyCompatibility: null,
			legacyCreated: null,
			legacyChanged: null,
			coreAsset: null,
			missingReferences: [],
			placeholders: author ? [] : ['author'],
			tags: [],
			belongsTo: [],
			uses: [],
			files: planned.map(({ source, ...file }) => file),
		};
		let { snapshot } = fillAsset(base, entry, { keyOfNid, keyOfCore, withheldAuthors, key: `nid:${nid}` });

		authorsUsed.add(snapshot.authorKey);
		assets.push({ key: `nid:${nid}`, db: null, snapshot, fields: [], mhm: planned.filter(file => file.role === 'mhm').map(file => file.source), own: true, sources: Object.fromEntries(planned.map(file => [file.path, file.source])) });
	}

	// The models of the legacy assets use what the whole catalog holds, the
	// sync's assets included; the catalog is as it will be once these rows are
	// written.
	let catalog = new Map([...state.asset].map(([key, asset]) => [key, { key, ...asset }]));

	assets.forEach(({ key, snapshot }) => catalog.set(key, { key, ...snapshot }));

	let indexes = indexCatalog([...catalog.values()]);
	let ambiguous = [];

	// A model whose .mhm is not in the download keeps what it has.
	for (let asset of assets.filter(asset => asset.own && asset.snapshot.type === 'model' && asset.mhm.length > 0)) {
		let references = asset.mhm.flatMap(path => modelReferences(readFileSync(path, 'utf8')));
		let resolved = resolveReferences(references, indexes, asset.key);

		asset.snapshot.uses = resolved.uses.map(use => ({ key: use.archiveKey, weight: use.weight })).sort((a, b) => a.key.localeCompare(b.key));
		asset.snapshot.missingReferences = resolved.missing;
		ambiguous.push(...resolved.ambiguous.map(entry => ({ nid: asset.snapshot.nid, key: asset.key, title: asset.snapshot.title, ...entry })));

		if (asset.db && (!isDeepStrictEqual(asset.db.uses, asset.snapshot.uses) || !isDeepStrictEqual(asset.db.missingReferences, asset.snapshot.missingReferences))) {
			asset.fields.push('uses');
		}
	}

	for (let { key, db, snapshot, fields, sources } of assets) {
		if (!db) {
			rows.push({ entity: 'asset', key, title: snapshot.title, action: 'create', db: null, archive: snapshot, ops: diffFiles([], snapshot.files, sources) });
		} else if (fields.length) {
			count(fields);
			authorsUsed.add(snapshot.authorKey);
			rows.push({ entity: 'asset', key, title: snapshot.title, action: 'update', db, archive: snapshot, ops: diffFiles(db.files, snapshot.files, {}) });
		}
	}

	// Authors: new ones for the names the catalog lacks, a uid where one is missing.
	let byName = new Map();

	for (let entry of Object.values(entries)) {
		let key = authorKeyOf(entry.username);

		if (key && key !== MAKEHUMAN && !byName.has(key)) {
			byName.set(key, { name: String(entry.username).trim(), uid: empty(entry.uid) ? null : String(entry.uid) });
		}
	}

	for (let key of [...authorsUsed].filter(key => !state.author.has(key)).sort()) {
		let { name, uid } = byName.get(key) ?? { name: key.replace(/^name:/, ''), uid: null };

		rows.push({ entity: 'author', key, title: name, action: 'create', db: null, archive: { name, uid, verified: false }, ops: [] });
	}

	for (let [key, db] of state.author) {
		if (empty(db.uid) && byName.get(key)?.uid) {
			rows.push({ entity: 'author', key, title: db.name, action: 'update', db, archive: { ...db, uid: byName.get(key).uid }, ops: [] });
			count(['author uid']);
		}
	}

	// Tags: the categories the catalog lacks.
	let labels = new Set(rows.filter(row => row.entity === 'asset').flatMap(row => row.archive.tags));

	for (let label of [...labels].filter(label => !state.tag.has(label)).sort()) {
		rows.push({ entity: 'tag', key: label, title: label, action: 'create', db: null, archive: { label }, ops: [] });
	}

	let order = ['asset', 'tag', 'author'];
	let numbered = rows
		.sort((a, b) => order.indexOf(a.entity) - order.indexOf(b.entity) || String(a.title).localeCompare(String(b.title)) || a.key.localeCompare(b.key))
		.map((row, index) => ({ row: index + 1, ...row }));

	// Every stored asset that is not verified, with what its model misses,
	// because the report states the whole state and not only the changes.
	let unverified = new Map([...state.asset].filter(([, db]) => !db.verified).map(([key, db]) => [key, db]));

	assets.filter(asset => asset.own).forEach(asset => unverified.set(asset.key, asset.snapshot));

	return {
		rows: numbered,
		filled,
		skipped,
		files,
		ambiguous,
		unverified: [...unverified].sort(([a], [b]) => a.localeCompare(b)).map(([key, asset]) => ({ key, nid: asset.nid, title: asset.title, type: asset.type, placeholders: asset.placeholders ?? [], missing: asset.missingReferences ?? [] })),
	};
}

