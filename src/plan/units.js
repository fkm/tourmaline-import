// Node Dependencies
import { readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

// Local Dependencies
import { packHint } from './packs.js';
import { FOLDER_MAINS, IGNORED, IMAGE_EXTENSIONS, IMAGE_TYPES, SINGLE_MAINS, TYPES, fileNameOf, lower, stem, textureRoles } from './roles.js';


//  _   _       _ _
// | | | |_ __ (_) |_ ___
// | | | | '_ \| | __/ __|
// | |_| | | | | | |_\__ \
//  \___/|_| |_|_|\__|___/
//
// A unit is one occurrence of an asset in one copy: its files and where it
// was found. The same asset can occur in several copies.

function walk(dir) {
	let files = [];

	for (let entry of readdirSync(dir, { withFileTypes: true })) {
		let path = join(dir, entry.name);

		if (entry.isDirectory()) {
			files.push(...walk(path));
		} else if (!IGNORED.test(entry.name)) {
			files.push(path);
		}
	}

	return files;
}

function listDir(dir) {
	let entries = readdirSync(dir, { withFileTypes: true });

	return {
		dirs: entries.filter(entry => entry.isDirectory()).map(entry => join(dir, entry.name)).sort(),
		files: entries.filter(entry => entry.isFile() && !IGNORED.test(entry.name)).map(entry => join(dir, entry.name)).sort(),
	};
}

// One unit per single main file, with the files of the same stem.
function splitByStem(files, typeHint) {
	let mains = files.filter(file => SINGLE_MAINS[lower(extname(file))]);
	let units = [];

	for (let main of mains) {
		let key = lower(stem(main));

		units.push({
			key,
			typeHint: typeHint ?? SINGLE_MAINS[lower(extname(main))],
			files: files.filter(file => lower(stem(file)) === key),
		});
	}

	return units;
}

function countSingleMains(files) {
	return files.filter(file => SINGLE_MAINS[lower(extname(file))]).length;
}

function hasFolderMain(files) {
	return files.some(file => FOLDER_MAINS[lower(extname(file))]);
}

// A folder holding one asset, or several single-file ones.
function unitsOfFolder(dir, typeHint) {
	let files = walk(dir);

	if (files.length === 0) {
		return [];
	}

	if (!hasFolderMain(files) && countSingleMains(files) > 1) {
		return splitByStem(files, typeHint);
	}

	return [{ key: lower(basename(dir)), typeHint, files }];
}

// The loose files of a type folder or a copy's root. Images whose stem names a
// sibling asset are its renders.
function unitsOfLooseFiles(files, typeHint, siblings) {
	let units = [];
	let used = new Set();

	if (IMAGE_TYPES.has(typeHint)) {
		return files
			.filter(file => IMAGE_EXTENSIONS.has(lower(extname(file))))
			.map(file => ({ key: lower(stem(file)), typeHint, files: [file] }));
	}

	for (let unit of splitByStem(files, typeHint)) {
		unit.files.forEach(file => used.add(file));
		units.push(unit);
	}

	for (let main of files.filter(file => !used.has(file) && FOLDER_MAINS[lower(extname(file))])) {
		let key = lower(stem(main));
		let unitFiles = files.filter(file => !used.has(file) && lower(stem(file)) === key);

		unitFiles.forEach(file => used.add(file));
		units.push({ key, typeHint, files: unitFiles });
	}

	let renders = files.filter(file => !used.has(file) && IMAGE_EXTENSIONS.has(lower(extname(file))));

	return { units, renders, rest: files.filter(file => !used.has(file) && !renders.includes(file)), siblings };
}

// The materials of a type-level `materials/` folder, one per .mhmat. The key
// carries the type, since `blue` alone says little. `belongsToType` makes it
// belong to every asset of that type in its copy (see linkMaterials()).
function sharedMaterials(dir, type) {
	let files = walk(dir);

	return files.filter(file => lower(extname(file)) === '.mhmat').map(mhmat => {
		let key = lower(stem(mhmat));
		let textures = textureRoles(readFileSync(mhmat, 'utf8'));

		return {
			key: `${type ?? 'shared'}_${key}`,
			typeHint: 'material',
			belongsToType: type,
			files: files.filter(file => lower(stem(file)) === key || textures.has(fileNameOf(file))),
		};
	});
}

/**
 * Finds the units of a copy from its folder layout: `assets/<type>/` in a
 * MakeHuman 2 copy, asset folders or type folders at the top of a MakeHuman 1
 * copy, loose files at the root.
 *
 * @param {object} copy - A copy from copiesOf()
 * @returns {{ units: object[], demo: string|null, readme: string|null }}
 */
export function findUnits(copy) {
	let root = copy.path;
	let top = listDir(root);
	let demo = top.files.find(file => /demo/i.test(basename(file)) && IMAGE_EXTENSIONS.has(lower(extname(file)))) ?? null;
	let readmePath = readdirSync(root).find(name => /^readme(\.md)?$/i.test(name));
	let readme = readmePath ? readFileSync(join(root, readmePath), 'utf8').trim() : null;

	let content = top.dirs.find(dir => basename(dir) === 'assets') ?? root;
	let listing = content === root ? top : listDir(content);
	let hint = packHint(copy);
	let units = [];

	let fromTypeFolder = (dir, type) => {
		let { dirs, files } = listDir(dir);

		// MakeHuman 2 keeps floors and skyboxes under shaders/.
		if (basename(dir) === 'shaders') {
			for (let sub of dirs) {
				fromTypeFolder(sub, TYPES[lower(basename(sub))] ?? null);
			}

			return;
		}

		let subUnits = [];

		for (let sub of dirs) {
			// Materials shared by a whole type (MakeHuman's eye colours): each
			// .mhmat with its thumbnail and textures is a material of its own.
			if (lower(basename(sub)) === 'materials') {
				subUnits.push(...sharedMaterials(sub, type));
			// Targets are grouped in category folders, each target an asset.
			} else if (type === 'target' || type === 'pose' || type === 'expression') {
				subUnits.push(...splitByStem(walk(sub), type));
			} else if (type === 'skybox') {
				subUnits.push({ key: lower(basename(sub)), typeHint: type, files: walk(sub) });
			} else {
				subUnits.push(...unitsOfFolder(sub, type));
			}
		}

		let loose = unitsOfLooseFiles(files, type, subUnits);

		if (Array.isArray(loose)) {
			units.push(...subUnits, ...loose);
			return;
		}

		// Loose images beside asset folders are their renders.
		// A community material's picture lies there too, named after the folder
		// the material has inside its asset.
		for (let render of loose.renders) {
			let name = lower(stem(render));
			let owner = subUnits.find(unit => unit.key === name)
				?? subUnits.find(unit => unit.files.some(file => file.split(/[\\/]/).slice(0, -1).map(lower).includes(name)));

			if (owner) {
				owner.files.push(render);
				owner.renders = new Set([...(owner.renders ?? []), render]);
			}
		}

		units.push(...subUnits, ...loose.units);
	};

	for (let dir of listing.dirs) {
		let type = TYPES[lower(basename(dir))];

		if (type || basename(dir) === 'shaders') {
			fromTypeFolder(dir, type ?? null);
		} else {
			units.push(...unitsOfFolder(dir, hint));
		}
	}

	let looseFiles = listing.files.filter(file => file !== demo);
	let loose = unitsOfLooseFiles(looseFiles, hint, units);

	if (Array.isArray(loose)) {
		units.push(...loose);
	} else {
		units.push(...loose.units);
	}

	return { units, demo, readme };
}

/**
 * Splits community materials off the unit they lie in: a sub-folder or a
 * `materials/` file whose name is a material's key in some manifest. Returns
 * the material units, each pointing at its parent; the parent keeps the rest.
 *
 * @param {object} unit - The parent unit, changed in place
 * @param {Set<string>} materialKeys - Lowercased keys of material records
 * @returns {object[]} The material units
 */
export function splitMaterials(unit, materialKeys) {
	let materials = new Map();

	for (let file of unit.files) {
		let parts = file.split(/[\\/]/).map(lower);
		let folder = parts.at(-2);
		let fileStem = lower(stem(file));
		let key = materialKeys.has(folder) ? folder
			: (folder === 'materials' || unit.renders?.has(file)) && materialKeys.has(fileStem) ? fileStem
				: null;

		if (key && key !== unit.key) {
			if (!materials.has(key)) {
				materials.set(key, { key, typeHint: 'material', files: [], parentUnit: unit });
			}

			materials.get(key).files.push(file);
		}
	}

	// A material takes the textures its .mhmat names along: in a MakeHuman 2
	// `materials/` folder they have other names than the material.
	for (let material of materials.values()) {
		let named = new Set();

		for (let mhmat of material.files.filter(file => lower(extname(file)) === '.mhmat')) {
			textureRoles(readFileSync(mhmat, 'utf8')).forEach((role, name) => named.add(name));
		}

		for (let file of unit.files) {
			if (named.has(fileNameOf(file)) && !material.files.includes(file)) {
				material.files.push(file);
			}
		}
	}

	let moved = new Set([...materials.values()].flatMap(material => material.files));
	unit.files = unit.files.filter(file => !moved.has(file));

	for (let material of materials.values()) {
		material.renders = new Set(material.files.filter(file => unit.renders?.has(file)));
	}

	return [...materials.values()];
}
