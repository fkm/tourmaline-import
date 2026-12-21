// Node Dependencies
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';


//   ____
//  / ___|___  _ __ ___  _ __   __ _ _ __ ___
// | |   / _ \| '_ ` _ \| '_ \ / _` | '__/ _ \
// | |__| (_) | | | | | | |_) | (_| | | |  __/
//  \____\___/|_| |_| |_| .__/ \__,_|_|  \___|
//                      |_|
//
// Compares what the archives should make the catalog with what it is. Both
// sides come in as snapshots of the same shape: from the plan here, from the
// database in database.js. Pure apart from hashing the archive's files.
//
// A snapshot is a plain object of JSON values per entity and key; an asset's
// `files` are `{ path, name, role, format, hash, uuid }`, a file identified by
// its archive path; `uuid` is the one a fitting file (.mhclo, .proxy) declares
// and the models of other assets name it by, null for any other file.

const ENTITIES = ['author', 'tag', 'asset', 'set'];

// The roles of the files an asset is recognised by when its key changed.
const MAIN_ROLES = new Set(['mhclo', 'proxy', 'mhskel', 'target', 'bvh', 'mhpose', 'mhm', 'mhmat', 'image']);

const sorted = list => [...list].sort();
const byKey = (a, b) => a.key.localeCompare(b.key);

/**
 * An empty state: a Map of snapshots per entity, and where the archive's
 * files lie on disk.
 *
 * @returns {object} `{ author, tag, asset, set, sources: { files, pictures } }`
 */
export function emptyState() {
	return {
		author: new Map(),
		tag: new Map(),
		asset: new Map(),
		set: new Map(),
		// The archive's files on disk, by asset key and file path; a set's picture by key.
		sources: { files: new Map(), pictures: new Map() },
	};
}

/**
 * The SHA-256 of a file, hex, read as a stream; a file is hashed once.
 *
 * @returns {(path: string) => Promise<string>} The hasher
 */
export function createHasher() {
	let hashes = new Map();

	return async path => {
		if (!hashes.has(path)) {
			let hash = createHash('sha256');

			for await (let chunk of createReadStream(path)) {
				hash.update(chunk);
			}

			hashes.set(path, hash.digest('hex'));
		}

		return hashes.get(path);
	};
}


//  ____  _
// |  _ \| | __ _ _ __
// | |_) | |/ _` | '_ \
// |  __/| | (_| | | | |
// |_|   |_|\__,_|_| |_|
//

/**
 * The snapshots of a plan from planArchives(), with its files hashed.
 *
 * @param {object} plan - The plan
 * @param {(path: string) => Promise<string>} hash - Hashes a file on disk
 * @param {string} makehuman - The key of the author the backend always creates
 * @param {(file: object, hash: string) => Promise<string|null>} [validate] - What
 *   is wrong with a planned file, if anything; such a file is left out and
 *   listed in the state's `invalid`
 * @returns {Promise<object>} The state the archives ask for
 */
export async function stateOfPlan(plan, hash, makehuman, validate = async () => null) {
	let state = { ...emptyState(), invalid: [] };

	// Whatever the plan holds, MakeHuman stays: the backend creates it.
	// Everything the sync plans is in the GitHub archives, so it is verified.
	state.author.set(makehuman, { name: 'MakeHuman', uid: null, verified: true });

	for (let author of plan.authors) {
		state.author.set(author.key, { name: author.name, uid: author.uid ?? null, verified: true });
	}

	plan.tags.forEach(label => state.tag.set(label, { label }));

	for (let asset of plan.assets) {
		let files = [];
		let sources = {};

		for (let file of asset.files) {
			let fileHash = await hash(file.path);
			let problem = await validate(file, fileHash);

			if (problem) {
				state.invalid.push({ archiveKey: asset.archiveKey, title: asset.title, file: file.archivePath, problem });
				continue;
			}

			files.push({ path: file.archivePath, name: file.name, role: file.role, format: file.format ?? null, hash: fileHash, uuid: file.uuid ?? null });
			sources[file.archivePath] = file.path;
		}

		state.sources.files.set(asset.archiveKey, sources);
		state.asset.set(asset.archiveKey, {
			title: asset.title,
			description: asset.description ?? null,
			type: asset.type,
			license: asset.license,
			nid: asset.nid ?? null,
			verified: true,
			authorKey: asset.authorKey,
			legacyCompatibility: asset.legacyCompatibility ?? null,
			legacyCreated: asset.legacyCreated ?? null,
			legacyChanged: asset.legacyChanged ?? null,
			coreAsset: asset.coreAsset ?? null,
			missingReferences: asset.missingReferences ?? [],
			placeholders: sorted(asset.placeholders ?? []),
			tags: sorted(asset.tags),
			belongsTo: sorted(asset.belongsTo ?? []),
			uses: (asset.uses ?? []).map(use => ({ key: use.archiveKey, weight: use.weight })).sort(byKey),
			files,
		});
	}

	for (let set of plan.sets) {
		state.set.set(set.archiveKey, {
			title: set.title,
			description: set.description ?? null,
			authorKey: set.authorKey,
			members: sorted(set.members),
			// The archives give sets no tags, so a synced set has none.
			tags: [],
			picture: Boolean(set.picture),
			verified: true,
		});

		if (set.picture) {
			state.sources.pictures.set(set.archiveKey, { source: set.picture, hash: await hash(set.picture) });
		}
	}

	return state;
}

/**
 * A digest of a state's snapshots, to tell later whether it changed.
 *
 * @param {object} state - A state
 * @returns {string} SHA-256, hex
 */
export function digestState(state) {
	let canonical = ENTITIES.map(entity => [entity, [...state[entity]].sort(([a], [b]) => a.localeCompare(b)).map(([key, snapshot]) => [key, comparable(snapshot)])]);

	return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}


//  __  __
// |  \/  | _____   _____  ___
// | |\/| |/ _ \ \ / / _ \/ __|
// | |  | | (_) \ V /  __/\__ \
// |_|  |_|\___/ \_/ \___||___/
//

/**
 * Pairs the stored assets whose key the archives no longer have with the
 * planned assets whose key the database does not have yet, when they share
 * main files with identical bytes: they are the same asset under a new key (a
 * renamed pack, a nid gone or new), so it keeps its id, stars and set
 * memberships. Pairs of the same type only, one to one, those sharing the
 * most main files first; a tie leaves both unpaired.
 *
 * @param {Map<string, object>} stored - The database's asset snapshots by key
 * @param {Map<string, object>} wanted - The plan's asset snapshots by key
 * @returns {Map<string, string>} Planned key to stored key
 */
export function findMoves(stored, wanted) {
	let mainHashes = snapshot => new Set(snapshot.files.filter(file => MAIN_ROLES.has(file.role) && file.hash).map(file => file.hash));
	let gone = [...stored].filter(([key]) => !wanted.has(key));
	let byHash = new Map();

	for (let [key, snapshot] of gone) {
		for (let hash of mainHashes(snapshot)) {
			byHash.set(hash, [...byHash.get(hash) ?? [], key]);
		}
	}

	let pairs = [];

	for (let [key, snapshot] of wanted) {
		if (stored.has(key)) {
			continue;
		}

		let shared = new Map();

		for (let hash of mainHashes(snapshot)) {
			for (let old of byHash.get(hash) ?? []) {
				shared.set(old, (shared.get(old) ?? 0) + 1);
			}
		}

		for (let [old, count] of shared) {
			if (stored.get(old).type === snapshot.type) {
				pairs.push({ to: key, from: old, count });
			}
		}
	}

	let moves = new Map();
	let taken = new Set();
	let best = (side, value) => Math.max(...pairs.filter(pair => pair[side] === value).map(pair => pair.count));
	let tied = pair => pairs.some(other => other !== pair && other.count === pair.count && (other.to === pair.to || other.from === pair.from));

	pairs.sort((a, b) => b.count - a.count || a.to.localeCompare(b.to) || a.from.localeCompare(b.from));

	for (let pair of pairs) {
		if (moves.has(pair.to) || taken.has(pair.from) || pair.count < best('to', pair.to) || pair.count < best('from', pair.from) || tied(pair)) {
			continue;
		}

		moves.set(pair.to, pair.from);
		taken.add(pair.from);
	}

	return moves;
}

/**
 * The database's state with the moved assets under their planned keys, in
 * the asset map and wherever another snapshot names them.
 *
 * @param {object} state - The database's state
 * @param {Map<string, string>} moves - From findMoves()
 * @returns {object} A new state; `movedFrom` maps a planned key to its stored one
 */
export function applyMoves(state, moves) {
	let renamed = new Map([...moves].map(([to, from]) => [from, to]));
	let key = value => renamed.get(value) ?? value;
	let assets = new Map();

	for (let [old, snapshot] of state.asset) {
		assets.set(key(old), {
			...snapshot,
			belongsTo: sorted(snapshot.belongsTo.map(key)),
			uses: snapshot.uses.map(use => ({ ...use, key: key(use.key) })).sort(byKey),
		});
	}

	let sets = new Map([...state.set].map(([setKey, snapshot]) => [setKey, { ...snapshot, members: sorted(snapshot.members.map(key)) }]));

	return { ...state, asset: assets, set: sets, movedFrom: new Map(moves) };
}


//  ____  _  __  __
// |  _ \(_)/ _|/ _|
// | | | | | |_| |_
// | |_| | |  _|  _|
// |____/|_|_| |_|
//

/**
 * The snapshot as it is compared: files sorted by path, so the order the
 * archive lists them in does not matter.
 *
 * @param {object|null} snapshot - An entity's snapshot
 * @returns {object|null} The snapshot, comparable
 */
export function comparable(snapshot) {
	if (!snapshot?.files) {
		return snapshot ?? null;
	}

	return { ...snapshot, files: [...snapshot.files].sort((a, b) => a.path.localeCompare(b.path)) };
}

export function sameSnapshot(a, b) {
	return isDeepStrictEqual(comparable(a), comparable(b));
}

/**
 * The fields that differ between two snapshots.
 *
 * @param {object} db - The database's snapshot
 * @param {object} archive - The archive's snapshot
 * @returns {{ field: string, db: *, archive: * }[]} In the order of the archive's fields
 */
export function diffSnapshots(db, archive) {
	let [left, right] = [comparable(db), comparable(archive)];

	return Object.keys(right)
		.filter(field => !isDeepStrictEqual(left[field], right[field]))
		.map(field => ({ field, db: left[field], archive: right[field] }));
}

/**
 * What to do to an asset's files to make the database's the archive's. A file
 * is identified by its archive path. One that is gone from one list and new in
 * the other, with the same bytes, name, role and format, is relabelled. The
 * order is the order to apply them in: the newest file of a role makes the
 * picture, so adds come before replaces, and both keep the archive's order.
 * A `uuid` operation, last, sets the UUID of a stored file that is otherwise as
 * the archive's.
 *
 * @param {object[]} dbFiles - The stored files
 * @param {object[]} archiveFiles - The archive's files, in the order to store them
 * @param {Object<string, string>} sources - The archive's files on disk, by path
 * @returns {object[]} `relabel`, `remove`, `add` and `replace` operations
 */
export function diffFiles(dbFiles, archiveFiles, sources) {
	let stored = new Map(dbFiles.map(file => [file.path, file]));
	let wanted = new Map(archiveFiles.map(file => [file.path, file]));
	let gone = dbFiles.filter(file => !wanted.has(file.path));
	let ops = [];
	let added = [];
	let uuids = [];

	let same = (a, b) => ['hash', 'name', 'role', 'format'].every(field => a[field] === b[field]);

	for (let file of archiveFiles.filter(file => !stored.has(file.path))) {
		let index = gone.findIndex(old => same(old, file));

		if (index < 0) {
			added.push(file);
			continue;
		}

		ops.push({ op: 'relabel', path: gone[index].path, to: file.path });

		if (gone[index].uuid !== file.uuid) {
			uuids.push({ op: 'uuid', path: file.path, uuid: file.uuid });
		}

		gone.splice(index, 1);
	}

	ops.push(...gone.map(file => ({ op: 'remove', path: file.path })));
	ops.push(...added.map(file => ({ op: 'add', file, source: sources[file.path] })));

	for (let file of archiveFiles.filter(file => stored.has(file.path) && !same(stored.get(file.path), file))) {
		ops.push({ op: 'replace', file, source: sources[file.path] });
	}

	// A file whose bytes are the stored ones keeps its object: only its UUID is
	// written, which is how the files stored before it existed get it.
	for (let file of archiveFiles.filter(file => stored.has(file.path) && same(stored.get(file.path), file) && stored.get(file.path).uuid !== file.uuid)) {
		uuids.push({ op: 'uuid', path: file.path, uuid: file.uuid });
	}

	return [...ops, ...uuids];
}

//  __  __
// |  \/  | ___ _ __ __ _  ___
// | |\/| |/ _ \ '__/ _` |/ _ \
// | |  | |  __/ | | (_| |  __/
// |_|  |_|\___|_|  \__, |\___|
//                  |___/
//
// The sync overwrites and never deletes (docs/import.md,
// "Overwrite, never delete"): a value the archives give replaces the stored
// one, a value they leave empty keeps it, so what the legacy import filled in
// stays until the archives have their own. Lists the archives add to (tags,
// set members) only grow. An asset's files, `uses` and missing references
// follow the archive: they are what its folder holds. The `nid` follows it
// too, because it is the asset's key.

// The fields of each entity that keep the stored value where the archives
// give none.
const KEPT_WHEN_EMPTY = {
	author: ['uid'],
	asset: ['description', 'legacyCompatibility', 'legacyCreated', 'legacyChanged', 'coreAsset', 'belongsTo'],
	set: ['description'],
	tag: [],
};

// The lists that only grow.
const GROWING = { asset: ['tags'], set: ['tags', 'members'] };

// The fields a placeholder may fill, by the name in `placeholders`.
const PLACEHOLDER_FIELDS = { title: 'title', author: 'authorKey' };

const empty = value => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * What a sync makes of a stored entity: the archive's values, except where
 * they are empty or a placeholder and the database holds something better.
 * A stored value counts as a placeholder when the asset says so, or when it
 * is the very placeholder the archive gives: assets synced before the
 * placeholders were recorded have the folder title without the mark.
 *
 * @param {string} entity - `author`, `tag`, `asset` or `set`
 * @param {object} db - The database's snapshot
 * @param {object} archive - The archive's snapshot
 * @returns {object} The snapshot to write
 */
export function mergeSnapshot(entity, db, archive) {
	let merged = { ...archive };

	for (let field of KEPT_WHEN_EMPTY[entity]) {
		if (empty(archive[field]) && !empty(db[field])) {
			merged[field] = db[field];
		}
	}

	for (let field of GROWING[entity] ?? []) {
		merged[field] = sorted(new Set([...db[field] ?? [], ...archive[field] ?? []]));
	}

	if (entity === 'set') {
		merged.picture = Boolean(archive.picture || db.picture);
	}

	if (entity === 'asset') {
		let placeholders = new Set(archive.placeholders ?? []);

		for (let [name, field] of Object.entries(PLACEHOLDER_FIELDS)) {
			let storedIsPlaceholder = (db.placeholders ?? []).includes(name) || db[field] === archive[field];

			if (placeholders.has(name) && !empty(db[field]) && !storedIsPlaceholder) {
				merged[field] = db[field];
				placeholders.delete(name);
			}
		}

		merged.placeholders = sorted(placeholders);
	}

	return merged;
}

/**
 * Compares one kind of entity. A planned entity is created or made what
 * mergeSnapshot() says. A stored one the archives no longer hold is kept: if
 * it was `verified`, its row takes that away and is marked `gone`; else
 * there is nothing to do, as for the legacy import's assets.
 *
 * @param {string} entity - `author`, `tag`, `asset` or `set`
 * @param {Map<string, object>} dbMap - The database's snapshots by key
 * @param {Map<string, object>} archiveMap - The archive's snapshots by key
 * @param {object} [options]
 * @param {(key: string) => Object<string, string>} [options.sources] - An asset's files on disk by path
 * @param {Map<string, string>} [options.movedFrom] - Planned key to the stored key it had
 * @returns {object[]} `{ entity, key, from?, gone?, title, action, db, archive, ops }`;
 *   `archive` is what the row writes
 */
export function compareEntities(entity, dbMap, archiveMap, { sources = () => ({}), movedFrom = new Map() } = {}) {
	let rows = [];

	for (let [key, planned] of archiveMap) {
		let db = dbMap.get(key) ?? null;
		let from = movedFrom.get(key);
		let archive = db ? mergeSnapshot(entity, db, planned) : planned;

		if (db && !from && sameSnapshot(db, archive)) {
			continue;
		}

		let ops = entity === 'asset' ? diffFiles(db?.files ?? [], archive.files, sources(key)) : [];

		rows.push({ entity, key, ...from && { from }, title: titleOf(archive), action: db ? 'update' : 'create', db, archive, ops });
	}

	for (let [key, db] of dbMap) {
		if (!archiveMap.has(key) && db.verified === true) {
			rows.push({ entity, key, gone: true, title: titleOf(db), action: 'update', db, archive: { ...db, verified: false }, ops: [] });
		}
	}

	return rows;
}

function titleOf(snapshot) {
	return snapshot.title ?? snapshot.name ?? snapshot.label;
}

/**
 * Compares the database with the plan's state: moves first, then every
 * entity.
 *
 * @param {object} stored - The database's state
 * @param {object} wanted - The plan's state, from stateOfPlan()
 * @returns {{ rows: object[], moves: Map<string, string> }} The rows, ordered
 *   and numbered, and the moves
 */
export function compareStates(stored, wanted) {
	let moves = findMoves(stored.asset, wanted.asset);
	let moved = applyMoves(stored, moves);
	let sources = key => wanted.sources.files.get(key) ?? {};
	let rows = [
		...compareEntities('author', moved.author, wanted.author),
		...compareEntities('tag', moved.tag, wanted.tag),
		...compareEntities('asset', moved.asset, wanted.asset, { sources, movedFrom: moved.movedFrom }),
		...compareEntities('set', moved.set, wanted.set).map(row => ({ ...row, picture: wanted.sources.pictures.get(row.key) ?? null })),
	];

	let order = ['asset', 'set', 'tag', 'author'];
	let numbered = rows
		.sort((a, b) => order.indexOf(a.entity) - order.indexOf(b.entity) || String(a.title).localeCompare(String(b.title)) || a.key.localeCompare(b.key))
		.map((row, index) => ({ row: index + 1, ...row }));

	return { rows: numbered, moves };
}
