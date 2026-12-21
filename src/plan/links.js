// Node Dependencies
import { readFileSync } from 'node:fs';

// Local Dependencies
import { fileNameOf, lower, stem } from './roles.js';


//  _     _       _
// | |   (_)_ __ | | _____
// | |   | | '_ \| |/ / __|
// | |___| | | | |   <\__ \
// |_____|_|_| |_|_|\_\___/
//
// The links between planned assets: the asset a material belongs to, and the
// assets a model uses.

/**
 * Reads the references of a model file (.mhm).
 *
 * @param {string} text - The .mhm
 * @returns {object[]} `{ kind: 'uuid'|'target'|'skin'|'skeleton'|'material', value, name, weight?, optional? }`
 */
export function modelReferences(text) {
	let references = [];

	for (let line of text.split(/\r?\n/)) {
		let parts = line.trim().split(/\s+/);
		let [keyword] = parts;

		if (['clothes', 'hair', 'eyebrows', 'eyelashes', 'eyes', 'teeth', 'tongue', 'proxy'].includes(keyword) && parts.length >= 3) {
			references.push({ kind: 'uuid', value: lower(parts[2]), name: parts[1] });
		} else if (keyword === 'modifier' && parts[1]?.startsWith('custom/')) {
			let name = lower(parts[1].split('/').pop());
			references.push({ kind: 'target', value: name, name, weight: Number(parts[2]) });
		} else if (keyword === 'skinMaterial' && parts[1]) {
			references.push({ kind: 'skin', value: fileNameOf(parts[1]), name: parts[1] });
		} else if (keyword === 'skeleton' && parts[1]) {
			references.push({ kind: 'skeleton', value: fileNameOf(parts[1]), name: parts[1] });
		} else if (keyword === 'material' && parts.length >= 4) {
			// A material for one of the worn items. Mostly the item's own, which is
			// no reference of its own, so one that resolves to nothing is not missing.
			references.push({ kind: 'material', value: fileNameOf(parts[3]), name: parts[3], optional: true });
		}
	}

	return references;
}

/**
 * The UUID a fitting file (.mhclo, .proxy) declares.
 *
 * @param {string} file - The file's path on disk
 * @returns {string|null} The UUID, lowercased, or null for none
 */
export function declaredUuid(file) {
	let match = /^\s*uuid\s+(\S+)/m.exec(readFileSync(file, 'utf8'));

	return match ? lower(match[1]) : null;
}

/**
 * BELONGS_TO from where a material was split off: sets `belongsTo` (a sorted
 * array of archive keys, empty for none) on every asset. A material split off
 * an asset belongs to it; one from a type-level `materials/` folder belongs
 * to every asset of that type in the same copy (the eye colours to each eye
 * mesh).
 *
 * @param {object[]} assets - The planned assets, with their `units`
 * @param {Map<string, object>} assetOfUnit - Unit id to asset
 */
export function linkMaterials(assets, assetOfUnit) {
	for (let asset of assets) {
		let parents = new Set();

		for (let unit of asset.type === 'material' ? asset.units : []) {
			if (unit.parentUnit) {
				parents.add(assetOfUnit.get(unit.parentUnit.id));
			}

			if (unit.belongsToType) {
				assets
					.filter(other => other.type === unit.belongsToType && other.units.some(sibling => sibling.copy === unit.copy))
					.forEach(other => parents.add(other));
			}
		}

		parents.delete(asset);
		parents.delete(undefined);
		asset.belongsTo = [...parents].map(parent => parent.archiveKey).sort();
	}
}

/**
 * Indexes a catalog by what the references of a model name.
 *
 * @param {object[]} entries - `{ key, type, verified, files: { name, role, uuid }[] }`
 * @returns {object} Per reference kind, a Map from the value to the entries it matches
 */
export function indexCatalog(entries) {
	let indexes = { uuid: new Map(), target: new Map(), skin: new Map(), skeleton: new Map(), material: new Map() };
	let add = (kind, value, entry) => {
		let list = indexes[kind].get(value) ?? [];

		if (!list.includes(entry)) {
			indexes[kind].set(value, [...list, entry]);
		}
	};

	for (let entry of entries) {
		for (let file of entry.files) {
			if (['mhclo', 'proxy'].includes(file.role)) {
				if (file.uuid) {
					add('uuid', file.uuid, entry);
				}
			} else if (file.role === 'target') {
				add('target', lower(stem(file.name)), entry);
			} else if (file.role === 'mhmat' && entry.type === 'skin') {
				add('skin', lower(file.name), entry);
			} else if (file.role === 'mhskel') {
				add('skeleton', lower(file.name), entry);
			}

			if (file.role === 'mhmat' && entry.type === 'material') {
				add('material', lower(file.name), entry);
			}
		}
	}

	return indexes;
}

/**
 * What a model's references resolve to. A reference may match several assets
 * (the same UUID in a legacy and a synced copy, two targets of one name). It
 * links the only verified match, else the only unverified one; with several
 * of either it links nothing and counts as missing, because a wrong link is
 * worse than none: the archives never decide between them, and a person can.
 *
 * @param {object[]} references - From modelReferences()
 * @param {object} indexes - From indexCatalog()
 * @param {string} selfKey - The model's own key, which never matches
 * @returns {{ uses: object[], missing: string[], ambiguous: { reference: string, candidates: string[] }[] }}
 */
export function resolveReferences(references, indexes, selfKey) {
	let uses = new Map();
	let missing = new Set();
	let ambiguous = new Map();

	for (let reference of references) {
		let matches = indexes[reference.kind].get(reference.value);

		if (!matches) {
			if (!reference.optional) {
				missing.add(reference.name);
			}

			continue;
		}

		let candidates = matches.filter(entry => entry.key !== selfKey);
		let verified = candidates.filter(entry => entry.verified);
		let found = verified.length === 1 ? verified[0] : verified.length === 0 && candidates.length === 1 ? candidates[0] : null;

		if (found) {
			uses.set(found.key, { archiveKey: found.key, weight: Number.isFinite(reference.weight) ? reference.weight : null });
		} else if (candidates.length > 0 && !reference.optional) {
			missing.add(reference.name);
			ambiguous.set(reference.name, { reference: reference.name, candidates: candidates.map(entry => entry.key).sort() });
		}
	}

	return { uses: [...uses.values()], missing: [...missing].sort(), ambiguous: [...ambiguous.values()] };
}

/**
 * USES from each model's .mhm, with the names that resolve to nothing, or to
 * more than one asset. Sets `uses` and `missingReferences` on the models. The
 * catalog is the whole database, not only the plan: a model of the archives
 * may use a legacy asset, which is not verified. An asset the plan has
 * replaces its stored version, and one it lacks is no longer in the archives,
 * so it counts as unverified, as it will be once the sync is applied.
 *
 * @param {object[]} assets - The planned assets, whose files carry their `uuid`
 * @param {object[]} [catalog] - The stored assets: `{ key, type, verified, files: { name, role, uuid }[] }`
 * @returns {object[]} `{ archiveKey, title, reference, candidates }` per ambiguous reference
 */
export function resolveModels(assets, catalog = []) {
	let planned = new Set(assets.map(asset => asset.archiveKey));
	let indexes = indexCatalog([
		...catalog.filter(entry => !planned.has(entry.key)).map(entry => ({ ...entry, verified: false })),
		...assets.map(asset => ({ key: asset.archiveKey, type: asset.type, verified: true, files: asset.files })),
	]);
	let ambiguous = [];

	for (let model of assets.filter(asset => asset.type === 'model')) {
		let references = model.files.filter(file => file.role === 'mhm').flatMap(file => modelReferences(readFileSync(file.path, 'utf8')));
		let resolved = resolveReferences(references, indexes, model.archiveKey);

		model.uses = resolved.uses;
		model.missingReferences = resolved.missing;
		ambiguous.push(...resolved.ambiguous.map(entry => ({ archiveKey: model.archiveKey, title: model.title, ...entry })));
	}

	return ambiguous;
}
