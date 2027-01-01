// Node Dependencies
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';


//  ____       _
// |  _ \ ___ | | ___  ___
// | |_) / _ \| |/ _ \/ __|
// |  _ < (_) | |  __/\__ \
// |_| \_\___/|_|\___||___/
//
// What the files in the packs are: the types their folders and manifests
// name, the main files an asset is found by, and the role of each file.

// Folder names and manifest values, mapped to Tourmaline's types.
export const TYPES = {
	clothes: 'clothes',
	hair: 'hair',
	eyebrows: 'eyebrows',
	eyelashes: 'eyelashes',
	eyes: 'eyes',
	teeth: 'teeth',
	tongue: 'tongue',
	skin: 'skin',
	skins: 'skin',
	material: 'material',
	materials: 'material',
	target: 'target',
	targets: 'target',
	pose: 'pose',
	poses: 'pose',
	animations: 'pose',
	expression: 'expression',
	expressions: 'expression',
	proxy: 'proxy',
	proxymeshes: 'proxy',
	model: 'model',
	models: 'model',
	rig: 'rig',
	rigs: 'rig',
	floor: 'floor',
	skybox: 'skybox',
	litsphere: 'litsphere',
	litspheres: 'litsphere',
};

export const LICENSES = { 'cc0': 'CC0', 'cc-by': 'CC_BY', 'cc_by': 'CC_BY', 'agpl': 'AGPL' };

// Each of these main files is an asset of its own, with the files of the same
// stem: a folder of targets or poses holds many assets.
export const SINGLE_MAINS = { '.target': 'target', '.bvh': 'pose', '.mhpose': 'expression', '.mhm': 'model' };

// A folder with one of these is one asset.
export const FOLDER_MAINS = { '.mhclo': 'clothes', '.proxy': 'proxy', '.mhskel': 'rig' };

export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

// Main files by extension. Images are roled by the .mhmat that names them.
const EXTENSION_ROLES = {
	'.mhclo': 'mhclo',
	'.obj': 'obj',
	'.mhmat': 'mhmat',
	'.mhm': 'mhm',
	'.mhskel': 'mhskel',
	'.mhw': 'mhw',
	'.bvh': 'bvh',
	'.meta': 'meta',
	'.mhpose': 'mhpose',
	'.thumb': 'thumb',
	'.target': 'target',
	'.proxy': 'proxy',
	'.xcf': 'source',
	'.psd': 'source',
};

// The .mhmat keys that name a texture, lowercased, and the role they give it.
const TEXTURE_KEYS = {
	diffusetexture: 'diffuse',
	normalmaptexture: 'normals',
	bumptexture: 'bump',
	bumpmaptexture: 'bump',
	speculartexture: 'glossy',
	specularmaptexture: 'glossy',
	aomaptexture: 'ao',
	aotexture: 'ao',
	metallicroughnesstexture: 'metalrough',
	roughnesstexture: 'roughness',
	metallictexture: 'metallic',
	transmissionmaptexture: 'transmission',
	displacementmaptexture: 'displacement',
	displacementtexture: 'displacement',
	emissivetexture: 'emissive',
	litspheretexture: 'litsphere',
};

export const IMAGE_TYPES = new Set(['floor', 'skybox', 'litsphere']);

// Never part of an asset: what the packs carry about themselves, and editor
// leftovers.
export const IGNORED = /^(readme(\.md)?|.*\.json|.*\.json\.txt|.*\.swp)$/i;

export const lower = value => String(value ?? '').toLowerCase();
export const stem = name => basename(name, extname(name));
export const fileNameOf = path => lower(String(path).split(/[\\/]/).pop());

/**
 * Reads the texture references of a .mhmat: file name (lowercased) to role.
 * A file has one role. Of one that several keys name, `diffuse` counts, since
 * the material shows nothing without it: MakeHuman 1's eyebrows name one image
 * as both diffuse and bump map. Otherwise the last key counts.
 *
 * @param {string} text - The .mhmat
 * @returns {Map<string, string>} Texture file name to role
 */
export function textureRoles(text) {
	let roles = new Map();

	for (let line of text.split(/\r?\n/)) {
		let match = /^\s*(\w+)\s+(\S.*?)\s*$/.exec(line);
		let role = match && TEXTURE_KEYS[lower(match[1])];

		if (role && roles.get(fileNameOf(match[2])) !== 'diffuse') {
			roles.set(fileNameOf(match[2]), role);
		}
	}

	return roles;
}

/**
 * The role of each file of a unit: main files by extension, the images of
 * floors, skyboxes and litspheres as `image`, the known renders as `render`,
 * images by the .mhmat that names them, and any other image as `texture`: the
 * archives ship maps no material names (an unused normal or alpha map), and a
 * texture taken for a render would picture a UV map. A render comes before the
 * .mhmat, which names no folder: `eyebrow001.png` is the map in the asset's
 * folder and the picture beside it. Files of no known kind get null.
 *
 * @param {string[]} files - The unit's files
 * @param {string} type - The unit's type
 * @param {Set<string>} [renders] - The files known to be renders
 * @returns {Map<string, string|null>} File to role
 */
export function fileRoles(files, type, renders = new Set()) {
	let textures = new Map();

	for (let file of files.filter(file => lower(extname(file)) === '.mhmat')) {
		for (let [name, role] of textureRoles(readFileSync(file, 'utf8'))) {
			textures.set(name, role);
		}
	}

	return new Map(files.map(file => {
		let extension = lower(extname(file));

		if (EXTENSION_ROLES[extension]) {
			return [file, EXTENSION_ROLES[extension]];
		}

		if (!IMAGE_EXTENSIONS.has(extension)) {
			return [file, null];
		}

		if (IMAGE_TYPES.has(type)) {
			return [file, 'image'];
		}

		if (renders.has(file)) {
			return [file, 'render'];
		}

		return [file, textures.get(fileNameOf(file)) ?? 'texture'];
	}));
}

/**
 * The type a unit's files imply, when neither its folder nor a manifest
 * names one.
 *
 * @param {string[]} files - The unit's files
 * @returns {string|null} The type
 */
export function guessType(files) {
	for (let file of files) {
		let extension = lower(extname(file));

		if (FOLDER_MAINS[extension]) {
			return FOLDER_MAINS[extension];
		}

		if (SINGLE_MAINS[extension]) {
			return SINGLE_MAINS[extension];
		}
	}

	return files.some(file => lower(extname(file)) === '.mhmat') ? 'skin' : null;
}
