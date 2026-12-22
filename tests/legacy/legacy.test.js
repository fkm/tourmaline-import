// Node Dependencies
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// NPM Dependencies
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Local Dependencies
import { emptyState } from '../../src/compare.js';
import { defaultName, mirrorFiles, openMirror } from '../../src/legacy/mirror.js';
import { authorKeyOf, coreResolver, descriptionOf, fillAsset, legacyType, planLegacy, roleOf } from '../../src/legacy/plan.js';
import { buildLegacyReport, renderLegacySummary } from '../../src/legacy/report.js';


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

const URL_OF = (nid, name) => `http://files.makehumancommunity.org/sites/default/files/x/${nid}/${encodeURI(name)}`;
const sha = text => createHash('sha256').update(text).digest('hex');
const MHCLO = 'name x\nbasemesh hm08\nverts 0\n';

let root;

function file(path, content = 'x') {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), content);
}

// A complete entry of the download: its asset.json and its files.
function entryOnDisk(nid, files) {
	file(`data/${nid}/asset.json`, '{}');
	Object.entries(files).forEach(([name, content]) => file(`data/${nid}/files/${name}`, content));
}

const entry = (nid, title, type, files, rest = {}) => ({
	nid,
	title,
	type,
	license: 'CC0',
	username: 'jujube',
	uid: 7,
	created: '2020-01-02',
	changed: '2021-03-04',
	compatibility: '1.1.x',
	category: null,
	description: '',
	files: Object.fromEntries(Object.entries(files).map(([key, name]) => [key, URL_OF(nid, name)])),
	...rest,
});

const entries = {
	1: entry(1, 'Eyelid skin thinning', 'target', { file: 'eyelashes_in1.target' }, { category: 'Facial detail', description: 'Thin <!-- hidden -->lids' }),
	2: entry(2, 'Long hair', 'clothes', { mhclo: 'long hair.mhclo', obj: 'long.obj', render: 'long.png', render_dup: 'long.png' }, { category: 'Hair', username: 'Newcomer' }),
	3: entry(3, 'AGPL hat', 'clothes', { mhclo: 'hat.mhclo' }, { license: 'AGPL' }),
	4: entry(4, 'Copy of the stored hat', 'clothes', { mhclo: 'stored.mhclo' }),
	5: entry(5, 'Never downloaded', 'target', { file: 'gone.target' }),
	6: entry(6, 'Withheld skin', 'skin', { mhmat: 'w.mhmat' }),
	7: entry(7, 'Hat material', 'material', { mhmat: 'hatmat.mhmat', diffuse: 'hat.png' }, { belongs_to: { belongs_to_id: 2 } }),
	8: entry(8, 'Suit blue', 'material', { mhmat: 'blue.mhmat', diffuse: 'blue.png' }),
};

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), 'mirror-'));
	entryOnDisk(1, { 'eyelashes_in1.target': '1 0.1 0.2 0.3\n' });
	entryOnDisk(2, { 'long hair.mhclo': MHCLO, 'long.obj': 'v 0 0 0\n', 'long.png': 'png', 'render_dup_long.png': 'png' });
	entryOnDisk(3, { 'hat.mhclo': MHCLO });
	entryOnDisk(4, { 'stored.mhclo': 'name stored\n' });
	entryOnDisk(6, { 'w.mhmat': 'name w\n' });
	entryOnDisk(7, { 'hatmat.mhmat': 'name hatmat\n', 'hat.png': 'png' });
	entryOnDisk(8, { 'blue.mhmat': 'diffuseTexture blue.png\n', 'blue.png': 'suit blue' });
	file('mirror_discrepancies.json', JSON.stringify({
		assets_json_sha256: 'a'.repeat(64),
		entries: { 2: { files: { render_dup: { url: URL_OF(2, 'long.png'), identical_to: 'render' } } } },
	}));
});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

describe('the download', () => {
	it('names a file by its URL, percent-decoded', () => {
		expect(defaultName('http://x/clothes/7/good%20hat.PNG')).toBe('good hat.PNG');
		expect(defaultName('http://x/clothes/7/100%.png')).toBe('100%.png');
	});

	it('refuses a download made against another assets.json', () => {
		expect(openMirror(root, 'a'.repeat(64)).problem).toBe(null);
		expect(openMirror(root, 'b'.repeat(64)).problem).toMatch(/another assets.json/);
		expect(openMirror(join(root, 'nowhere'), 'a'.repeat(64)).problem).toMatch(/no data/);
	});

	it('finds an entry\'s files, skips a duplicate and knows an incomplete entry', () => {
		let mirror = openMirror(root, 'a'.repeat(64));

		expect(mirrorFiles(mirror, '2', entries[2]).files.map(found => found.name)).toEqual(['long hair.mhclo', 'long.obj', 'long.png']);
		expect(mirrorFiles(mirror, '5', entries[5])).toEqual({ complete: false, files: [], missing: ['file'] });
	});

	it('refuses a name that leads outside the entry\'s folder', () => {
		let mirror = openMirror(root, 'a'.repeat(64));
		let byUrl = { files: { file: 'http://x/targets/1/%2e%2e%2f%2e%2e%2f2%2ffiles%2flong.obj' } };
		let byDiscrepancy = { ...mirror, discrepancies: { entries: { 1: { files: { file: { local: '../2/files/long.obj' } } } } } };

		expect(() => mirrorFiles(mirror, '1', byUrl)).toThrow(/outside/);
		expect(() => mirrorFiles(byDiscrepancy, '1', entries[1])).toThrow(/outside/);
	});
});

describe('the fields', () => {
	it('types worn assets by their category, and drops what Tourmaline has no type for', () => {
		expect(legacyType({ type: 'clothes', category: 'Hair' })).toBe('hair');
		expect(legacyType({ type: 'clothes', category: 'Hat/Helmet' })).toBe('clothes');
		expect(legacyType({ type: 'pose' })).toBe('pose');
		expect(legacyType({ type: 'node_setups_and_blender_specific' })).toBe(null);
	});

	it('names roles as the platform does', () => {
		expect(roleOf('file', 'a.target')).toBe('target');
		expect(roleOf('obj_file', 'a.obj')).toBe('obj');
		expect(roleOf('field_optional_roughness_map_tex', 'r.png')).toBe('roughness');
		expect(roleOf('diffuse', 'd.png')).toBe('diffuse');
	});

	it('keys authors as the sync does, and strips HTML comments', () => {
		expect(authorKeyOf(' Jujube ')).toBe('name:jujube');
		expect(authorKeyOf('MakeHuman Community')).toBe('makehuman');
		expect(descriptionOf('A <!-- note -->hat\r\n')).toBe('A hat');
	});

	it('leaves a placeholder title that equals the legacy one, so the sync does not mark it again', () => {
		let db = { title: 'Low poly with mouth interior', tags: [], placeholders: ['title'] };
		let { snapshot, filled } = fillAsset(db, { title: 'Low poly with mouth interior' }, { keyOfNid: () => null, withheldAuthors: new Set() });

		expect(snapshot.placeholders).toEqual(['title']);
		expect(filled).toEqual([]);
	});

	it('resolves a core path to the one core asset with files in that folder of a system pack', () => {
		let core = (authorKey, ...paths) => ({ authorKey, type: 'hair', files: paths.map(path => ({ path })) });
		let keyOfCore = coreResolver(new Map([
			['hat', core('makehuman', 'CC0/hm08-mh_system_CC0/assets/hair/Long01/long01.mhclo', 'CC0/legacy-mh_system_CC0/hair/long01/long01.mhclo')],
			['hat-brown', { ...core('makehuman', 'CC0/hm08-mh_system_CC0/assets/hair/long01/brown.mhmat'), type: 'material' }],
			['eyes-high', core('makehuman', 'CC0/hm08-mh_system_CC0/assets/eyes/high-poly/high-poly.mhclo')],
			['twin-a', core('makehuman', 'CC0/hm08-mh_system_CC0/assets/hair/twin/a.mhclo')],
			['twin-b', core('makehuman', 'CC0/hm08-mh_system_CC0/assets/hair/twin/b.mhclo')],
			['other', core('name:elv', 'CC0/hm08-mh_system_CC0/assets/hair/mine/mine.mhclo')],
		]));

		expect(keyOfCore('hair/long01')).toBe('hat');
		expect(keyOfCore('Eyes/High-Poly')).toBe('eyes-high');
		expect(keyOfCore('hair/twin')).toBe(null);
		expect(keyOfCore('hair/mine')).toBe(null);
		expect(keyOfCore('hair/none')).toBe(null);
		expect(keyOfCore(null)).toBe(null);

		let { snapshot } = fillAsset({ title: 'Mat', tags: [], belongsTo: [] }, { title: 'Mat', belongs_to: { belongs_to_core_asset: 'hair/long01' } }, { keyOfNid: () => null, keyOfCore, withheldAuthors: new Set() });

		expect(snapshot).toMatchObject({ coreAsset: 'hair/long01', belongsTo: ['hat'] });
	});

	it('fills what is empty or a placeholder, and nothing else', () => {
		let db = { title: 'Eyelashes in1', description: 'From the archive', authorKey: 'makehuman', legacyCreated: null, tags: ['MakeHuman core'], belongsTo: [], placeholders: ['author', 'title'] };
		let { snapshot, filled } = fillAsset(db, { ...entries[1], belongs_to: { belongs_to_id: 9 } }, { keyOfNid: nid => (nid === '9' ? 'nid:9' : null), withheldAuthors: new Set() });

		expect(snapshot).toMatchObject({ title: 'Eyelid skin thinning', authorKey: 'name:jujube', description: 'From the archive', legacyCreated: '2020-01-02', legacyCompatibility: '1.1.x', belongsTo: ['nid:9'], placeholders: [] });
		expect(snapshot.tags).toEqual(['Facial detail', 'MakeHuman core']);
		expect(filled).toEqual(['title', 'author', 'legacyCreated', 'legacyChanged', 'legacyCompatibility', 'belongsTo', 'tag']);
	});
});

describe('planLegacy', () => {
	let hash = async path => sha(readFileSync(path));
	let state = emptyState();
	let plan;

	beforeAll(async () => {
		state.author.set('makehuman', { name: 'MakeHuman', uid: null, verified: true });
		state.author.set('name:jujube', { name: 'jujube', uid: null, verified: true });
		state.tag.set('MakeHuman core', { label: 'MakeHuman core' });
		state.asset.set('nid:1', {
			title: 'Eyelashes in1',
			description: null,
			type: 'target',
			license: 'CC0',
			nid: '1',
			verified: true,
			authorKey: 'makehuman',
			legacyCompatibility: null,
			legacyCreated: null,
			legacyChanged: null,
			coreAsset: null,
			missingReferences: [],
			placeholders: ['author', 'title'],
			tags: [],
			belongsTo: [],
			uses: [],
			files: [{ path: 'CC0/p/eyelashes_in1.target', name: 'eyelashes_in1.target', role: 'target', format: 'MH2', hash: 'h' }],
		});
		state.asset.set('CC0/p/stored', {
			title: 'Stored hat',
			type: 'clothes',
			verified: true,
			nid: null,
			placeholders: [],
			tags: [],
			files: [{ path: 'CC0/p/stored/stored.mhclo', name: 'stored.mhclo', role: 'mhclo', format: 'MH2', hash: sha('name stored\n') }],
		});
		// The same .mhmat as the legacy "Suit blue", with another colour's texture.
		state.asset.set('CC0/p/gem', {
			title: 'Gem',
			type: 'clothes',
			verified: true,
			nid: null,
			placeholders: [],
			tags: [],
			files: [
				{ path: 'CC0/p/gem/blue.mhmat', name: 'blue.mhmat', role: 'mhmat', format: 'MH2', hash: sha('diffuseTexture blue.png\n') },
				{ path: 'CC0/p/gem/blue.png', name: 'blue.png', role: 'diffuse', format: 'MH2', hash: sha('gem blue') },
			],
		});

		let mapping = { withheld: { nids: { 6: 'held back' } } };

		plan = await planLegacy({ entries, state, mirror: openMirror(root, 'a'.repeat(64)), mapping, rolesFor, hash });
	});

	it('fills the asset with a nid and adds the entries no asset has', () => {
		let byKey = new Map(plan.rows.map(row => [`${row.entity} ${row.key}`, row]));

		expect(byKey.get('asset nid:1')).toMatchObject({ action: 'update', archive: { title: 'Eyelid skin thinning', authorKey: 'name:jujube', description: 'Thin lids', tags: ['Facial detail'] } });
		expect(byKey.get('asset nid:2')).toMatchObject({ action: 'create', archive: { type: 'hair', verified: false, license: 'CC0', authorKey: 'name:newcomer', tags: ['Hair'] } });
		expect(byKey.get('asset nid:2').archive.files.map(stored => stored.path)).toEqual(['legacy/2/long hair.mhclo', 'legacy/2/long.obj', 'legacy/2/long.png']);
		expect(byKey.get('asset nid:2').ops.map(op => op.op)).toEqual(['add', 'add', 'add']);
		// A material belongs to the asset it names, also one added in the same run.
		expect(byKey.get('asset nid:7').archive.belongsTo).toEqual(['nid:2']);
		// The same .mhmat with another texture is another asset.
		expect(byKey.get('asset nid:8')).toMatchObject({ action: 'create', archive: { title: 'Suit blue' } });
	});

	it('adds authors and tags the catalog lacks, and gives a uid where one is missing', () => {
		let rows = plan.rows.filter(row => row.entity !== 'asset').map(row => [row.entity, row.key, row.action]);

		expect(rows).toEqual([['tag', 'Facial detail', 'create'], ['tag', 'Hair', 'create'], ['author', 'name:jujube', 'update'], ['author', 'name:newcomer', 'create']]);
		expect(plan.rows.find(row => row.key === 'name:newcomer').archive).toEqual({ name: 'Newcomer', uid: '7', verified: false });
	});

	it('says why each other entry is not added', () => {
		expect(plan.skipped.map(entry => [entry.nid, entry.reason])).toEqual([
			['3', 'license AGPL'],
			['4', 'its files are already in the catalog, in CC0/p/stored'],
			['5', 'the download is incomplete'],
			['6', 'withheld (mapping.json)'],
		]);
	});

	it('gives each skip a code, and the withheld one its reason', () => {
		expect(plan.skipped.map(entry => [entry.nid, entry.code])).toEqual([['3', 'license'], ['4', 'in-catalog'], ['5', 'incomplete'], ['6', 'withheld']]);
		expect(plan.skipped.find(entry => entry.nid === '6').detail).toBe('held back');
		expect(plan.skipped.find(entry => entry.nid === '4').holder).toBe('CC0/p/stored');
	});

	it('lists every unverified asset, with the references its model misses', () => {
		expect(plan.unverified.map(entry => [entry.key, entry.nid, entry.title])).toEqual(plan.rows.filter(row => row.entity === 'asset' && row.archive.verified === false).map(row => [row.key, row.archive.nid, row.title]).sort(([a], [b]) => a.localeCompare(b)));
		expect(plan.unverified.every(entry => Array.isArray(entry.missing) && Array.isArray(entry.placeholders))).toBe(true);
	});

	it('finds nothing more once applied', async () => {
		let applied = emptyState();

		for (let entity of ['author', 'tag', 'asset']) {
			applied[entity] = new Map(state[entity]);
		}

		for (let row of plan.rows) {
			applied[row.entity].set(row.key, row.archive);
		}

		let again = await planLegacy({ entries, state: applied, mirror: openMirror(root, 'a'.repeat(64)), mapping: { withheld: { nids: { 6: 'held back' } } }, rolesFor, hash });

		expect(again.rows).toEqual([]);
	});

	it('renders a summary that leads with whether it can be applied', () => {
		let report = buildLegacyReport({ name: 'n', inputs: { assetsJson: { path: 'temp/assets.json', sha256: 'a'.repeat(64) }, mirror: root }, databaseDigest: 'd'.repeat(64), blockers: [], plan, created: '2026-12-16T00:00:00.000Z' });
		let summary = renderLegacySummary(report);

		expect(summary).toMatch(/^# Legacy import check \(2026-12-16\)\n\n\*\*No blockers\.\*\*/);
		expect(summary).toContain('| Assets added, not verified | 3 |');
		expect(summary).toContain('* 4 "Copy of the stored hat": its files are already in the catalog, in CC0/p/stored');
	});
});

describe('planLegacy: UUIDs and the uses of models', () => {
	let hash = async path => sha(readFileSync(path));
	let fitting = uuid => `name x\nuuid ${uuid}\nbasemesh hm08\nverts 0\n`;
	let stored = (nid, type, verified, files, rest = {}) => ({
		title: `Asset ${nid}`,
		description: 'd',
		type,
		license: 'CC0',
		nid: nid ? String(nid) : null,
		verified,
		authorKey: 'name:jujube',
		legacyCompatibility: '1.1.x',
		legacyCreated: '2020-01-02',
		legacyChanged: '2021-03-04',
		coreAsset: null,
		missingReferences: [],
		placeholders: [],
		tags: [],
		belongsTo: [],
		uses: [],
		files,
		...rest,
	});
	let storedFile = (nid, name, role, uuid = null) => ({ path: `legacy/${nid}/${name}`, name, role, format: 'MH1', hash: 'h', uuid });
	let listed = {
		20: entry(20, 'Stored hair', 'clothes', { mhclo: 'a.mhclo' }, { category: 'Hair' }),
		23: entry(23, 'Twin one', 'clothes', { mhclo: 'twin1.mhclo' }),
		24: entry(24, 'Twin two', 'clothes', { mhclo: 'twin2.mhclo' }),
		25: entry(25, 'Stored model', 'model', { mhm: 'stored.mhm' }),
		26: entry(26, 'Synced model', 'model', { mhm: 'synced.mhm' }),
		27: entry(27, 'Stored copy of a synced hat', 'clothes', { mhclo: 'copy.mhclo' }),
		30: entry(30, 'New hat', 'clothes', { mhclo: 'hat.mhclo', obj: 'hat.obj' }),
		31: entry(31, 'New model', 'model', { mhm: 'new.mhm' }),
	};
	let plan;
	let byKey;
	let state = emptyState();

	beforeAll(async () => {
		entryOnDisk(20, { 'a.mhclo': fitting('AAAA-1') });
		entryOnDisk(23, { 'twin1.mhclo': fitting('dddd-1') });
		entryOnDisk(24, { 'twin2.mhclo': fitting('dddd-1') });
		entryOnDisk(25, { 'stored.mhm': 'hair a aaaa-1\nclothes t dddd-1\nclothes s eeee-1\n' });
		entryOnDisk(26, { 'synced.mhm': 'hair a aaaa-1\n' });
		entryOnDisk(27, { 'copy.mhclo': fitting('eeee-1') });
		entryOnDisk(30, { 'hat.mhclo': fitting('bbbb-1'), 'hat.obj': 'v 1 1 1\n' });
		entryOnDisk(31, { 'new.mhm': 'clothes hat bbbb-1\nhair a aaaa-1\nclothes gone ffff-1\nmodifier custom/head/jowls 0.5\n' });

		state.author.set('makehuman', { name: 'MakeHuman', uid: null, verified: true });
		state.author.set('name:jujube', { name: 'jujube', uid: '7', verified: true });
		state.asset.set('nid:20', stored(20, 'hair', false, [storedFile(20, 'a.mhclo', 'mhclo')]));
		state.asset.set('nid:23', stored(23, 'clothes', false, [storedFile(23, 'twin1.mhclo', 'mhclo')]));
		state.asset.set('nid:24', stored(24, 'clothes', false, [storedFile(24, 'twin2.mhclo', 'mhclo')]));
		state.asset.set('nid:25', stored(25, 'model', false, [storedFile(25, 'stored.mhm', 'mhm')], { missingReferences: ['old'], uses: [{ key: 'nid:23', weight: null }] }));
		// Verified: the sync's, whatever the legacy server has.
		state.asset.set('nid:26', stored(26, 'model', true, [{ ...storedFile(26, 'synced.mhm', 'mhm'), path: 'CC0/p/synced.mhm' }]));
		state.asset.set('CC0/p/hat', stored(null, 'clothes', true, [{ path: 'CC0/p/hat.mhclo', name: 'hat.mhclo', role: 'mhclo', format: 'MH2', hash: 'x', uuid: 'eeee-1' }]));
		state.asset.set('nid:27', stored(27, 'clothes', false, [storedFile(27, 'copy.mhclo', 'mhclo')]));

		plan = await planLegacy({ entries: listed, state, mirror: openMirror(root, 'a'.repeat(64)), mapping: {}, rolesFor, hash });
		byKey = new Map(plan.rows.filter(row => row.entity === 'asset').map(row => [row.key, row]));
	});

	it('gives the stored legacy fitting files their UUID from the download, without storing them again', () => {
		expect(byKey.get('nid:20').archive.files[0].uuid).toBe('aaaa-1');
		expect(byKey.get('nid:20').ops).toEqual([{ op: 'uuid', path: 'legacy/20/a.mhclo', uuid: 'aaaa-1' }]);
		expect(plan.filled['file uuids']).toBe(4);
	});

	it('stores the UUID of the files of a new asset', () => {
		expect(byKey.get('nid:30').archive.files.map(stored => [stored.name, stored.uuid])).toEqual([['hat.mhclo', 'bbbb-1'], ['hat.obj', null]]);
	});

	it('links what a model names, to the stored and the new assets, and lists what it cannot link', () => {
		// A new model: the hat is new in this run, the hair stored.
		expect(byKey.get('nid:31').archive).toMatchObject({ uses: [{ key: 'nid:20', weight: null }, { key: 'nid:30', weight: null }], missingReferences: ['gone', 'jowls'] });
		// A stored one is made what its references say now. Two unverified assets
		// share the UUID dddd-1: neither is taken. The verified one wins for eeee-1.
		expect(byKey.get('nid:25').archive).toMatchObject({ uses: [{ key: 'CC0/p/hat', weight: null }, { key: 'nid:20', weight: null }], missingReferences: ['t'] });
		expect(plan.ambiguous).toEqual([{ nid: '25', key: 'nid:25', title: 'Asset 25', reference: 't', candidates: ['nid:23', 'nid:24'] }]);
	});

	it('leaves a verified asset to the sync', () => {
		expect(byKey.has('nid:26')).toBe(false);
	});

	it('finds nothing more once applied', async () => {
		let applied = { ...state, asset: new Map(state.asset) };

		plan.rows.filter(row => row.entity === 'asset').forEach(row => applied.asset.set(row.key, row.archive));

		let again = await planLegacy({ entries: listed, state: applied, mirror: openMirror(root, 'a'.repeat(64)), mapping: {}, rolesFor, hash });

		expect(again.rows.filter(row => row.entity === 'asset')).toEqual([]);
	});
});
