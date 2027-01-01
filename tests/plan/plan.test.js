// Node Dependencies
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// NPM Dependencies
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Local Dependencies
import { CORE_TAG, MAKEHUMAN, planArchives } from '../../src/plan/index.js';
import { modelReferences } from '../../src/plan/links.js';
import { packKey, packTitle, readManifests } from '../../src/plan/packs.js';
import { fileRoles, textureRoles } from '../../src/plan/roles.js';


// The roles of the types these tests use, as the backend allows them.
const FITTED = ['mhclo', 'obj', 'mhmat', 'diffuse', 'normals', 'bump', 'glossy', 'ao', 'metalrough', 'texture', 'mhw'];
const ROLES = {
	clothes: FITTED,
	hair: FITTED,
	material: ['mhmat', 'diffuse', 'normals', 'texture'],
	skin: ['mhmat', 'diffuse', 'normals', 'texture', 'source'],
	target: ['target'],
	pose: ['bvh', 'meta'],
	model: ['mhm'],
};
const rolesFor = type => new Set(['render', 'thumb', ...(ROLES[type] || [])]);

describe('packKey and packTitle', () => {
	it('gives both copies of a pack the same key', () => {
		expect(packKey('legacy-PD_Triathalon_Set_CC-by')).toBe('pd_triathlon_set');
		expect(packKey('hm08-PD_Triathlon_Set_CC-by')).toBe('pd_triathlon_set');
		expect(packKey('legacy-CC0_Footwear_pk1')).toBe('footwear');
		expect(packKey('hm08-CC0_Footwear_pk')).toBe('footwear');
		expect(packKey('legacy_Glasses_CC0._pk1')).toBe(packKey('hm08-Glasses_CC0'));
	});

	it('makes a readable title', () => {
		expect(packTitle('elvs_grump_kit')).toBe('Elvs grump kit');
	});
});

describe('textureRoles', () => {
	it('roles the textures a material names, by key', () => {
		let roles = textureRoles([
			'name hair',
			'diffuseTexture textures/hair.png',
			'normalmapTexture hair_normal.png',
			'aomapTexture hair_ao.png',
			'metallicRoughnessTexture hair_mr.png',
			'specularTexture hair_spec.png',
			'shader pbr',
		].join('\n'));

		expect(Object.fromEntries(roles)).toEqual({
			'hair.png': 'diffuse',
			'hair_normal.png': 'normals',
			'hair_ao.png': 'ao',
			'hair_mr.png': 'metalrough',
			'hair_spec.png': 'glossy',
		});
	});

	it('takes a file named as diffuse and as another map for the diffuse one', () => {
		expect(textureRoles('diffuseTexture eyebrow001.png\nbumpTexture eyebrow001.png').get('eyebrow001.png')).toBe('diffuse');
		expect(textureRoles('bumpTexture eyebrow001.png\ndiffuseTexture eyebrow001.png').get('eyebrow001.png')).toBe('diffuse');
	});
});

describe('fileRoles', () => {
	it('tells a picture from the texture of the same name', () => {
		let dir = mkdtempSync(join(tmpdir(), 'tourmaline-roles-'));

		try {
			let mhmat = join(dir, 'eyebrow001', 'eyebrow001.mhmat');
			let texture = join(dir, 'eyebrow001', 'eyebrow001.png');
			let picture = join(dir, 'eyebrow001.png');

			mkdirSync(dirname(mhmat));
			writeFileSync(mhmat, 'diffuseTexture eyebrow001.png');

			let roles = fileRoles([mhmat, texture, picture], 'eyebrows', new Set([picture]));

			expect(roles.get(texture)).toBe('diffuse');
			expect(roles.get(picture)).toBe('render');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('modelReferences', () => {
	it('reads UUIDs, custom targets with weights, the skin and the skeleton', () => {
		let references = modelReferences([
			'version v1.2.0',
			'modifier head/head-oval 0.143000',
			'modifier custom/head_nose/Bulbousnose1 0.243000',
			'hair elvs_grumphair D6509A32-fc0f',
			'skinMaterial skins/elvs_grumpskin/grumpskin.mhmat',
			'skeleton default.mhskel',
		].join('\n'));

		expect(references).toEqual([
			{ kind: 'target', value: 'bulbousnose1', name: 'bulbousnose1', weight: 0.243 },
			{ kind: 'uuid', value: 'd6509a32-fc0f', name: 'elvs_grumphair' },
			{ kind: 'skin', value: 'grumpskin.mhmat', name: 'skins/elvs_grumpskin/grumpskin.mhmat' },
			{ kind: 'skeleton', value: 'default.mhskel', name: 'default.mhskel' },
		]);
	});
});


// A small archive: a kit in two copies, a CC0 and a CC-BY pack of the same
// name, a system pack with a community material, and a contribution.
let root;

function file(path, content = 'x') {
	let full = join(root, path);
	mkdirSync(dirname(full), { recursive: true });
	writeFileSync(full, content);
}

const MHCLO = uuid => `basemesh hm08\nuuid ${uuid}\nobj_file hair.obj\n`;

// The packs as sources gives them: one per folder under CC0/ and CC-BY/.
function packsIn(dir) {
	return ['CC0', 'CC-BY'].flatMap(archive => readdirSync(join(dir, archive)).map(folder => ({ archive, file: `${folder}.zip`, dir: join(dir, archive, folder) })));
}

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), 'archives-'));

	// The kit, MakeHuman 1 copy: flat folders, an assets.json-style manifest.
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/README', 'The Grump kit.');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/grump_demo.png', 'png');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/elvs_grump_hair/grumphair.mhclo', MHCLO('aaaa-1'));
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/elvs_grump_hair/grumphair.obj', 'v 0 0 0');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/elvs_grump_hair/grumphair.mhmat', 'name hair\ndiffuseTexture grumphair.png\n');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/elvs_grump_hair/grumphair.png', 'png');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/elvs_grump_hair/grumphair_alpha.png', 'png');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/models/grump.mhm', 'version v1.2.0\nhair grumphair aaaa-1\nmodifier custom/head/jowls 0.5\nmodifier custom/head/lost 0.1\n');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/eye_manifest.json', JSON.stringify({ assets: [
		{ id: 'grump_eye', name: 'Grump eye', type: 'material', license: 'CC-BY', author: 'Elvaerwyn', files: [] },
	] }));
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/manifest.json', '{ "1": { "nid": 1, "title": "Grump hair", "type": "clothes", "license": "CC-BY", "username": "Elvaerwyn", "files": { "mhclo": "http://files.makehumancommunity.org/clothes/1/grumphair.mhclo", "obj_file": "http://files.makehumancommunity.org/clothes/1/grumphair.obj", "render": "http://files.makehumancommunity.org/clothes/1/grump%20hair.jpg" }, }, }');

	// The kit, MakeHuman 2 copy: assets/<type>/, a MakeHuman 2 manifest.
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/README', 'The Grump kit, restored to PBR.');
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/assets/hair/elvs_grump_hair/grumphair.mhclo', MHCLO('aaaa-1'));
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/assets/hair/elvs_grump_hair/grumphair.obj', 'v 0 0 0');
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/assets/hair/elvs_grump_hair/grumphair.mhmat', 'name hair\nshader pbr\ndiffuseTexture grumphair.png\n');
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/assets/hair/elvs_grump_hair/grumphair.png', 'png');
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/assets/models/grump.mhm', 'version v2\nhair grumphair aaaa-1\n');
	file('CC-BY/hm08-Elvs_grump_kit_CC-by/manifest.json', JSON.stringify({ assets: [
		{ id: 'elvs_grump_hair', name: 'Elvs Grump Hair', type: 'hair', license: 'CC-BY', author: 'Elvaerwyn', files: ['assets/hair/elvs_grump_hair/grumphair.mhclo'] },
		{ id: 'ronald_grump', name: 'Ronald Grump', type: 'model', license: 'CC-BY', author: 'Elvaerwyn', files: ['assets/models/grump.mhm'] },
	] }));

	// A material with a stray fitting file that declares the hair's UUID, and
	// a model line that names it.
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/grump_eye/grump_eye.mhclo', `name grump_eye\n${MHCLO('aaaa-1')}`);
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/grump_eye/grump_eye.mhmat', 'name eye\n');
	file('CC-BY/legacy-Elvs_grump_kit_CC-by/models/grump.mhm', 'version v1.2.0\nhair grumphair aaaa-1\nmodifier custom/head/jowls 0.5\nmodifier custom/head/lost 0.1\nmaterial HighPolyEyes eeee eyes/materials/grump_eye.mhmat\nmaterial grumphair aaaa-1 grumphair.mhmat\n');

	// A target the model uses, in a CC0 targets pack.
	file('CC0/hm08-CC0_targets-human/assets/target/head/jowls.target', '1 0.1 0.2 0.3\n');
	file('CC0/hm08-CC0_targets-human/assets/target/head/chin.target', '2 0.1 0.2 0.3\n');
	file('CC0/hm08-CC0_targets-human/manifest.json', JSON.stringify({ assets: [
		{ id: 'jowls', name: 'Jowls', type: 'target', license: 'CC0', author: 'Elvaerwyn', files: ['assets/target/head/jowls.target'] },
		{ id: 'chin', name: 'Chin', type: 'target', license: 'CC-BY', author: 'Jujube', files: ['assets/target/head/chin.target'] },
	] }));

	// Two packs that would both be called "Footwear".
	file('CC0/hm08-CC0_Footwear_pk/assets/clothes/flats/flats.mhclo', MHCLO('bbbb-1'));
	file('CC-BY/hm08-CC-by_footwear_pk1/assets/clothes/boots/boots.mhclo', MHCLO('bbbb-2'));

	// A core asset with a community material in a folder of its own.
	file('CC0/legacy-mh_system_CC0/hair/short02/short02.mhclo', MHCLO('cccc-1'));
	file('CC0/legacy-mh_system_CC0/hair/short02.png', 'png');
	file('CC0/legacy-mh_system_CC0/hair/short02/bogdan_brown/bogdan_brown.mhmat', 'name brown\ndiffuseTexture brown_diffuse.png\n');
	file('CC0/legacy-mh_system_CC0/hair/short02/bogdan_brown/brown_diffuse.png', 'png');
	file('CC0/legacy-mh_system_CC0/hair/bogdan_brown.png', 'png');

	// The same material in the MakeHuman 2 copy: in materials/, its texture
	// named otherwise.
	file('CC0/hm08-mh_system_CC0/assets/hair/short02/short02.mhclo', MHCLO('cccc-1'));
	file('CC0/hm08-mh_system_CC0/assets/hair/short02/materials/bogdan_brown.mhmat', 'name brown\ndiffuseTexture short02_brown.png\n');
	file('CC0/hm08-mh_system_CC0/assets/hair/short02/materials/short02_brown.png', 'png2');
	// Eye colours: shared by the meshes of their type, in both copies.
	file('CC0/hm08-mh_system_CC0/assets/eyes/high-poly/high-poly.mhclo', MHCLO('dddd-1'));
	file('CC0/hm08-mh_system_CC0/assets/eyes/low-poly/low-poly.mhclo', MHCLO('dddd-2'));
	file('CC0/hm08-mh_system_CC0/assets/eyes/materials/blue.mhmat', 'name blue\n');
	file('CC0/hm08-mh_system_CC0/assets/eyes/materials/green.mhmat', 'name green\n');
	file('CC0/legacy-mh_system_CC0/eyes/high-poly/high-poly.mhclo', MHCLO('dddd-1'));
	file('CC0/legacy-mh_system_CC0/eyes/materials/blue.mhmat', 'name blue\n');

	// A pack of withdrawn assets: two placeholders with identical bytes, and an
	// intact asset by a withheld author.
	file('CC-BY/legacy-gone_pk_CC-by/monster/sorry.mhclo', 'sorry');
	file('CC-BY/legacy-gone_pk_CC-by/monster/mesh.obj', 'v 1 1 1');
	file('CC-BY/legacy-gone_pk_CC-by/demon/sorry.mhclo', 'sorry');
	file('CC-BY/legacy-gone_pk_CC-by/demon/mesh.obj', 'v 2 2 2');
	file('CC-BY/legacy-gone_pk_CC-by/statue/statue.mhclo', MHCLO('eeee-1'));
	file('CC-BY/legacy-gone_pk_CC-by/manifest.json', JSON.stringify({ assets: [
		{ id: 'statue', name: 'Statue', type: 'clothes', license: 'CC-BY', author: 'Gone', files: ['statue/statue.mhclo'] },
	] }));

	file('CC0/legacy-mh_system_CC0/mh_system.json', JSON.stringify({
		bogdan_brown: { author: 'bogdan666', type: 'material', license: 'CC0', source: 'http://www.makehumancommunity.org/node/1937' },
	}));

});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

describe('readManifests', () => {
	it('repairs trailing commas', () => {
		let { records, broken } = readManifests(join(root, 'CC-BY/legacy-Elvs_grump_kit_CC-by'));

		expect(broken).toEqual([]);
		expect(records.find(record => record.nid === '1')).toMatchObject({ name: 'Grump hair', license: 'CC_BY', author: 'Elvaerwyn' });
	});

	it('salvages the entries of a manifest that does not parse', () => {
		let dir = join(root, 'broken');
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, 'manifest.json'), '{ "assets": [ { "id": "a", "name": "A", "type": "hair", "files": [] }, { oops ] }');

		let { records, broken } = readManifests(dir);

		expect(broken).toEqual(['manifest.json']);
		expect(records.map(record => record.key)).toEqual(['a']);
	});
});

describe('planArchives', () => {
	let plan;
	let byTitle = title => plan.assets.find(asset => asset.title === title);

	beforeAll(() => {
		plan = planArchives(packsIn(root), { rolesFor, mapping: { withheld: { authors: { Gone: 'withdrew' } } }, legacyEntries: {
			1: { nid: 1, title: 'Grump hair', type: 'clothes', license: 'CC-BY', username: 'Elvaerwyn', uid: 3, category: 'Hair', description: 'Old text', compatibility: '1.1.x', created: '2021-01-01', changed: '2021-01-01', files: { mhclo: 'http://files.makehumancommunity.org/clothes/1/grumphair.mhclo', render: 'http://files.makehumancommunity.org/clothes/1/grump%20hair.jpg' } },
			1937: { nid: 1937, title: 'Brown short 02', type: 'material', license: 'CC0', username: 'bogdan666', uid: 7, created: '2019-08-03', changed: '2019-08-06', files: {} },
		} });
	});

	it('merges the two copies of a pack into one asset with both formats', () => {
		let hair = byTitle('Elvs Grump Hair');

		expect(hair.type).toBe('hair');
		expect(hair.nid).toBe('1');
		expect(new Set(hair.files.map(file => file.format))).toEqual(new Set(['MH1', 'MH2']));
		expect(hair.files.find(file => file.name === 'grumphair.png').role).toBe('diffuse');
	});

	it('takes the nid from assets.json and nothing else', () => {
		let hair = byTitle('Elvs Grump Hair');
		let author = plan.authors.find(entry => entry.key === hair.authorKey);

		expect(hair).toMatchObject({ nid: '1', type: 'hair', license: 'CC_BY', description: null, tags: [], legacyCreated: null, legacyCompatibility: null });
		expect(author.uid).toBe(null);
		expect(plan.tags).toEqual([CORE_TAG]);
	});

	it('takes an asset without a legacy candidate as new', () => {
		let unmatched = new Map(plan.report.unmatched.map(entry => [entry.title, entry]));

		expect(unmatched.has('Elvs Grump Hair')).toBe(false);
		expect(unmatched.get('Jowls')).toEqual({ archiveKey: 'CC0/targets_human/jowls', title: 'Jowls', type: 'target', paths: ['CC0/hm08-CC0_targets-human/assets/target/head/jowls.target'] });
		expect(plan.report.ambiguous).toEqual([]);
		expect(plan.report.staleMappings).toEqual([]);
	});

	it('lets the mapping give a nid or none, and names its stale entries', () => {
		let mapping = { assets: {
			'CC0/hm08-CC0_targets-human/assets/target/head/jowls.target': null,
			'CC0/hm08-CC0_targets-human/assets/target/head/chin.target': '77',
			'CC0/hm08-gone/assets/target/gone.target': '5',
		} };
		let mappedPlan = planArchives(packsIn(root), { rolesFor, mapping });
		let titles = mappedPlan.report.unmatched.map(entry => entry.title);

		expect(titles).not.toContain('Jowls');
		expect(titles).not.toContain('Chin');
		expect(mappedPlan.assets.find(asset => asset.title === 'Chin')).toMatchObject({ nid: '77', archiveKey: 'nid:77' });
		expect(mappedPlan.report.staleMappings).toEqual(['CC0/hm08-gone/assets/target/gone.target']);
	});

	it('leaves out withdrawn placeholders one by one, and what the mapping withholds', () => {
		let skipped = plan.report.skippedAssets.map(entry => [entry.paths[0], entry.reason]).sort();

		expect(skipped).toEqual([
			['CC-BY/legacy-gone_pk_CC-by/demon/sorry.mhclo', 'withdrawn: holds a placeholder'],
			['CC-BY/legacy-gone_pk_CC-by/monster/sorry.mhclo', 'withdrawn: holds a placeholder'],
			['CC-BY/legacy-gone_pk_CC-by/statue/statue.mhclo', 'withheld author: withdrew'],
		]);
		expect(plan.sets.some(set => set.archiveKey === 'pack:CC-BY/gone')).toBe(false);
	});

	it('leaves out a withheld nid', () => {
		let chin = 'CC0/hm08-CC0_targets-human/assets/target/head/chin.target';
		let withheldPlan = planArchives(packsIn(root), { rolesFor, mapping: { assets: { [chin]: '77' }, withheld: { nids: { 77: 'unclear' } } } });

		expect(withheldPlan.assets.some(asset => asset.title === 'Chin')).toBe(false);
		expect(withheldPlan.report.skippedAssets).toContainEqual(expect.objectContaining({ title: 'Chin', reason: 'withheld nid: unclear' }));
	});

	it('resolves a model by UUID and target, and keeps what is missing', () => {
		let model = byTitle('Ronald Grump');
		let used = model.uses.map(use => plan.assets.find(asset => asset.archiveKey === use.archiveKey).title).sort();

		expect(used).toEqual(['Elvs Grump Hair', 'Grump eye', 'Jowls']);
		expect(model.uses.find(use => use.weight !== null).weight).toBe(0.5);
		expect(model.missingReferences).toEqual(['lost']);
	});

	describe('with a catalog', () => {
		let stored = (key, verified, files, type = 'target') => ({ key, type, verified, files });
		let target = name => ({ name, role: 'target', uuid: null });
		let planned = catalog => planArchives(packsIn(root), { rolesFor, catalog });
		let model = result => result.assets.find(asset => asset.title === 'Ronald Grump');
		let usedKeys = result => model(result).uses.map(use => use.archiveKey);

		it('links a legacy asset a model names', () => {
			let result = planned([stored('nid:9', false, [target('lost.target')])]);

			expect(model(result).missingReferences).toEqual([]);
			expect(usedKeys(result)).toContain('nid:9');
			expect(result.report.ambiguousReferences).toEqual([]);
		});

		it('prefers the verified asset when a UUID is in both, and takes a stored asset of a planned key for the planned one', () => {
			let hair = (key, verified) => stored(key, verified, [{ name: 'grumphair.mhclo', role: 'mhclo', uuid: 'aaaa-1' }], 'hair');
			let result = planned([hair('nid:77', false), hair('nid:1', false)]);

			expect(usedKeys(result)).toContain('nid:1');
			expect(usedKeys(result)).not.toContain('nid:77');
			expect(result.report.ambiguousReferences).toEqual([]);
		});

		it('links nothing a reference matches twice, and reports it with the candidates', () => {
			let result = planned([stored('nid:9', false, [target('lost.target')]), stored('nid:10', false, [target('lost.target')])]);

			expect(model(result).missingReferences).toEqual(['lost']);
			expect(usedKeys(result)).not.toContain('nid:9');
			expect(result.report.ambiguousReferences).toEqual([{ archiveKey: model(result).archiveKey, title: 'Ronald Grump', reference: 'lost', candidates: ['nid:10', 'nid:9'] }]);
		});

		it('counts a stored asset the archives no longer have as unverified', () => {
			let result = planned([stored('nid:9', false, [target('lost.target')]), stored('CC0/gone/lost', true, [target('lost.target')])]);

			expect(model(result).missingReferences).toEqual(['lost']);
			expect(result.report.ambiguousReferences[0].candidates).toEqual(['CC0/gone/lost', 'nid:9']);
		});
	});

	it('leaves out files the type cannot have, before they count for anything', () => {
		let eye = byTitle('Grump eye');

		expect(eye.files.map(file => file.name)).toEqual(['grump_eye.mhmat']);
		expect(plan.report.skippedFiles.map(skipped => skipped.reason)).toContain('no role "mhclo" on a material');
	});

	it('takes an image no material names for a texture, not a render', () => {
		let hair = byTitle('Elvs Grump Hair');

		expect(hair.files.find(file => file.name === 'grumphair_alpha.png').role).toBe('texture');
		expect(hair.files.some(file => file.role === 'render')).toBe(false);
	});

	it('gives a community material its picture and its textures in both copies', () => {
		let material = plan.assets.find(asset => asset.nid === '1937');
		let roles = Object.fromEntries(material.files.map(file => [`${file.format}/${file.name}`, file.role]));

		expect(roles).toEqual({
			'MH1/bogdan_brown.mhmat': 'mhmat',
			'MH1/brown_diffuse.png': 'diffuse',
			'MH1/bogdan_brown.png': 'render',
			'MH2/bogdan_brown.mhmat': 'mhmat',
			'MH2/short02_brown.png': 'diffuse',
		});
	});

	it('takes the license of each asset, not of its folder', () => {
		expect(byTitle('Chin').license).toBe('CC_BY');
	});

	it('splits a community material off its core asset and links it', () => {
		let material = plan.assets.find(asset => asset.nid === '1937');
		let parent = plan.assets.find(asset => asset.archiveKey === material.belongsTo[0]);

		expect(material.belongsTo).toHaveLength(1);
		expect(material).toMatchObject({ nid: '1937', authorKey: 'name:bogdan666', legacyCreated: null, core: false });
		expect(parent.files.map(file => file.name).sort()).toEqual(['short02.mhclo', 'short02.mhclo', 'short02.png']);
		expect(parent).toMatchObject({ authorKey: MAKEHUMAN, core: true });
		expect(parent.tags).toContain(CORE_TAG);
		expect(parent.files.find(file => file.name === 'short02.png').role).toBe('render');
	});

	it('links a material of a type-level materials folder to every asset of the type in its copy', () => {
		let meshes = plan.assets.filter(asset => asset.type === 'eyes');
		let materials = plan.assets.filter(asset => asset.type === 'material' && asset.files.some(file => /^(blue|green)\.mhmat$/.test(file.name)));

		expect(meshes).toHaveLength(2);
		expect(materials).toHaveLength(2);

		for (let material of materials) {
			expect(material.belongsTo).toEqual(meshes.map(mesh => mesh.archiveKey).sort());
		}
	});

	it('gives every other asset an empty list', () => {
		expect(byTitle('Elvs Grump Hair').belongsTo).toEqual([]);
	});

	it('makes one set per distinct pack, with its README and demo picture', () => {
		let kit = plan.sets.find(set => set.title === 'Elvs grump kit');

		expect(kit.members).toHaveLength(3);
		expect(kit.authorKey).toBe('name:elvaerwyn');
		expect(kit.description).toBe('The Grump kit, restored to PBR.');
		expect(kit.picture).toMatch(/grump_demo\.png$/);
	});

	it('names packs with the same title by their license', () => {
		let titles = plan.sets.map(set => set.title);

		expect(titles).toContain('Footwear (CC0)');
		expect(titles).toContain('Footwear (CC-BY)');
	});

	it('marks the title and author it made up for lack of a manifest entry, not the core assets\' author', () => {
		expect(plan.assets.find(asset => asset.archiveKey.endsWith('/flats')).placeholders).toEqual(['title', 'author']);
		expect(plan.assets.find(asset => asset.archiveKey.endsWith('/short02')).placeholders).toEqual(['title']);
		expect(byTitle('Ronald Grump').placeholders).toEqual([]);
	});

	it('gives sets of many authors to MakeHuman', () => {
		expect(plan.sets.find(set => set.title === 'Targets human').authorKey).toBe(MAKEHUMAN);
	});
});
