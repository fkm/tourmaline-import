// NPM Dependencies
import { describe, expect, it } from 'vitest';

// Local Dependencies
import { applyMoves, compareEntities, compareStates, diffFiles, emptyState, findMoves, mergeSnapshot, sameSnapshot, stateOfPlan } from '../src/compare.js';


const file = (path, hash = 'h1', rest = {}) => ({ path, name: path.split('/').pop(), role: 'obj', format: 'MH2', hash, ...rest });
const asset = (changes = {}) => ({ title: 'Hat', type: 'clothes', license: 'CC0', authorKey: 'name:elv', tags: ['a'], belongsTo: [], uses: [], placeholders: [], files: [file('p/hat.obj')], ...changes });
const main = (path, hash) => file(path, hash, { role: 'mhclo' });
const hash = async path => `hash:${path}`;

describe('diffFiles', () => {
	it('adds, removes and replaces by archive path, in the order to apply', () => {
		let stored = [file('p/a.obj'), file('p/b.obj', 'old'), file('p/c.obj')];
		let wanted = [file('p/b.obj', 'new'), file('p/c.obj'), file('p/d.obj', 'd'), file('p/e.obj', 'e')];
		let sources = { 'p/b.obj': '/x/b', 'p/d.obj': '/x/d', 'p/e.obj': '/x/e' };

		expect(diffFiles(stored, wanted, sources)).toEqual([
			{ op: 'remove', path: 'p/a.obj' },
			{ op: 'add', file: wanted[2], source: '/x/d' },
			{ op: 'add', file: wanted[3], source: '/x/e' },
			{ op: 'replace', file: wanted[0], source: '/x/b' },
		]);
	});

	it('relabels a file with the same bytes, name, role and format under a new path', () => {
		let stored = [file('CC0/legacy_Glasses_CC0._pk1/a.obj')];
		let wanted = [file('CC0/legacy-Glasses_CC0._pk1/a.obj')];

		expect(diffFiles(stored, wanted, {})).toEqual([{ op: 'relabel', path: 'CC0/legacy_Glasses_CC0._pk1/a.obj', to: 'CC0/legacy-Glasses_CC0._pk1/a.obj' }]);
	});

	it('replaces a file that keeps its path but not its bytes, as a demo picture does', () => {
		let stored = [file('CC0/x/hat.thumb', 'demo', { role: 'thumb' })];
		let wanted = [file('CC0/x/hat.thumb', 'archive', { role: 'thumb' })];

		expect(diffFiles(stored, wanted, { 'CC0/x/hat.thumb': '/x/hat.thumb' }).map(op => op.op)).toEqual(['replace']);
	});

	it('only writes the UUID of a stored file whose bytes are the archive\'s, after the others', () => {
		let stored = [file('p/a.mhclo', 'h1', { uuid: null }), file('p/b.mhclo', 'h2', { uuid: 'x' }), file('old/c.mhclo', 'h3', { uuid: null })];
		let wanted = [file('p/a.mhclo', 'h1', { uuid: 'aaaa' }), file('p/b.mhclo', 'h9', { uuid: 'x' }), file('new/c.mhclo', 'h3', { uuid: 'cccc' })];

		expect(diffFiles(stored, wanted, { 'p/b.mhclo': '/x/b' })).toEqual([
			{ op: 'relabel', path: 'old/c.mhclo', to: 'new/c.mhclo' },
			{ op: 'replace', file: wanted[1], source: '/x/b' },
			{ op: 'uuid', path: 'new/c.mhclo', uuid: 'cccc' },
			{ op: 'uuid', path: 'p/a.mhclo', uuid: 'aaaa' },
		]);
	});

	it('finds nothing in the same files in any order', () => {
		let files = [file('p/a.obj'), file('p/b.obj')];

		expect(diffFiles(files, [...files].reverse(), {})).toEqual([]);
	});
});

describe('compareEntities', () => {
	it('makes a row for what is new and changed, and deletes nothing', () => {
		let db = new Map([['a', asset()], ['b', asset({ title: 'Cap' })], ['c', asset({ title: 'Old', verified: true })], ['e', asset({ title: 'Legacy', verified: false })]]);
		let archive = new Map([['a', asset()], ['b', asset({ title: 'Cap', license: 'CC_BY' })], ['d', asset({ title: 'New' })]]);
		let rows = compareEntities('asset', db, archive, { sources: () => ({ 'p/hat.obj': '/x/hat' }) });

		expect(rows.map(row => [row.key, row.action, row.title, row.gone ?? false])).toEqual([['b', 'update', 'Cap', false], ['d', 'create', 'New', false], ['c', 'update', 'Old', true]]);
		expect(rows[1].ops).toEqual([{ op: 'add', file: file('p/hat.obj'), source: '/x/hat' }]);
		// Gone from the archives: kept as it is, files included, only no longer verified.
		expect(rows[2]).toMatchObject({ archive: { ...db.get('c'), verified: false }, ops: [] });
	});

	it('compares files whatever their order', () => {
		let [a, b] = [file('p/a.obj'), file('p/b.obj')];

		expect(sameSnapshot(asset({ files: [a, b] }), asset({ files: [b, a] }))).toBe(true);
	});
});

describe('mergeSnapshot', () => {
	it('keeps a stored value where the archive gives none, and takes the archive\'s where it gives one', () => {
		let db = asset({ description: 'Legacy text', legacyCreated: '2020-01-01', belongsTo: ['nid:5'], nid: '7' });
		let merged = mergeSnapshot('asset', db, asset({ description: null, legacyCreated: null, belongsTo: [], nid: null, license: 'CC_BY' }));

		expect(merged).toMatchObject({ description: 'Legacy text', legacyCreated: '2020-01-01', belongsTo: ['nid:5'], license: 'CC_BY' });
		// The nid is the key: it follows the archive.
		expect(merged.nid).toBe(null);
		expect(mergeSnapshot('asset', db, asset({ description: 'Archive text' })).description).toBe('Archive text');
	});

	it('only adds tags and set members', () => {
		expect(mergeSnapshot('asset', asset({ tags: ['Hat/Helmet'] }), asset({ tags: ['MakeHuman core'] })).tags).toEqual(['Hat/Helmet', 'MakeHuman core']);
		expect(mergeSnapshot('set', { members: ['a', 'b'], tags: [], picture: true }, { members: ['b', 'c'], tags: [], picture: false })).toMatchObject({ members: ['a', 'b', 'c'], picture: true });
	});

	it('writes a placeholder only over nothing better', () => {
		let placeholder = asset({ title: 'Low poly mouth', authorKey: 'makehuman', placeholders: ['author', 'title'] });

		// A legacy title and author stay, and are no placeholders.
		expect(mergeSnapshot('asset', asset({ title: 'Low poly with mouth interior', authorKey: 'name:myxibrium' }), placeholder))
			.toMatchObject({ title: 'Low poly with mouth interior', authorKey: 'name:myxibrium', placeholders: [] });
		// A stored placeholder, marked or not, is replaced by the new one and stays marked.
		expect(mergeSnapshot('asset', asset({ title: 'Mouth', authorKey: 'makehuman', placeholders: ['author', 'title'] }), placeholder))
			.toMatchObject({ title: 'Low poly mouth', placeholders: ['author', 'title'] });
		expect(mergeSnapshot('asset', asset({ title: 'Low poly mouth', authorKey: 'makehuman' }), placeholder).placeholders).toEqual(['author', 'title']);
		// The archive's own title replaces a legacy one.
		expect(mergeSnapshot('asset', asset({ title: 'Legacy' }), asset({ title: 'Archive' })).title).toBe('Archive');
	});

	it('keeps an author\'s uid', () => {
		expect(mergeSnapshot('author', { name: 'Elv', uid: '3', verified: false }, { name: 'Elv', uid: null, verified: true })).toEqual({ name: 'Elv', uid: '3', verified: true });
	});
});

describe('findMoves', () => {
	it('pairs a gone key with a new one by identical main files', () => {
		let stored = new Map([['nid:1', asset({ files: [main('old/hat.mhclo', 'm1'), file('old/hat.obj', 'o1')] })], ['kept', asset()]]);
		let wanted = new Map([['CC0/hats/hat', asset({ files: [main('new/hat.mhclo', 'm1'), file('new/hat.obj', 'o2')] })], ['kept', asset()]]);

		expect(findMoves(stored, wanted)).toEqual(new Map([['CC0/hats/hat', 'nid:1']]));
	});

	it('pairs neither a different type nor a key both sides still have', () => {
		let stored = new Map([['a', asset({ type: 'hair', files: [main('a.mhclo', 'm')] })], ['b', asset({ files: [main('b.mhclo', 'n')] })]]);
		let wanted = new Map([['c', asset({ files: [main('c.mhclo', 'm')] })], ['b', asset({ files: [main('b.mhclo', 'n')] })], ['d', asset({ files: [main('d.mhclo', 'n')] })]]);

		expect(findMoves(stored, wanted)).toEqual(new Map());
	});

	it('prefers the pair sharing most main files, and leaves a tie alone', () => {
		let stored = new Map([['old', asset({ files: [main('a.mhclo', 'm1'), main('b.mhclo', 'm2')] })]]);
		let better = new Map([['one', asset({ files: [main('a.mhclo', 'm1')] })], ['two', asset({ files: [main('a.mhclo', 'm1'), main('b.mhclo', 'm2')] })]]);
		let tie = new Map([['one', asset({ files: [main('a.mhclo', 'm1')] })], ['two', asset({ files: [main('b.mhclo', 'm2')] })]]);

		expect(findMoves(stored, better)).toEqual(new Map([['two', 'old']]));
		expect(findMoves(stored, tie)).toEqual(new Map());
	});

	it('ignores files that are not main files', () => {
		let stored = new Map([['old', asset({ files: [file('a.obj', 'o')] })]]);
		let wanted = new Map([['new', asset({ files: [file('b.obj', 'o')] })]]);

		expect(findMoves(stored, wanted)).toEqual(new Map());
	});
});

describe('applyMoves', () => {
	it('renames the asset wherever it is named', () => {
		let state = emptyState();

		state.asset.set('old', asset());
		state.asset.set('material', asset({ belongsTo: ['old', 'other'] }));
		state.asset.set('model', asset({ uses: [{ key: 'old', weight: null }] }));
		state.set.set('pack:x', { members: ['material', 'old'] });

		let moved = applyMoves(state, new Map([['new', 'old']]));

		expect([...moved.asset.keys()]).toEqual(['new', 'material', 'model']);
		expect(moved.asset.get('material').belongsTo).toEqual(['new', 'other']);
		expect(moved.asset.get('model').uses).toEqual([{ key: 'new', weight: null }]);
		expect(moved.set.get('pack:x').members).toEqual(['material', 'new']);
		expect(moved.movedFrom).toEqual(new Map([['new', 'old']]));
	});
});

describe('the takeover of a legacy asset', () => {
	// The legacy import stored the hat as an unverified asset under its nid. The
	// archives now hold it, and the sync's planner gives it the same key.
	let legacyFile = (name, role, uuid = null) => ({ path: `legacy/5/${name}`, name, role, format: 'MH1', hash: `legacy:${name}`, uuid });
	let legacyHat = asset({
		title: 'Old hat title',
		description: 'Legacy text',
		type: 'clothes',
		license: 'CC_BY',
		nid: '5',
		verified: false,
		authorKey: 'name:legacy',
		legacyCompatibility: '1.1.x',
		legacyCreated: '2020-01-01',
		tags: ['Hat/Helmet'],
		belongsTo: ['nid:9'],
		uses: [{ key: 'nid:2', weight: null }],
		files: [legacyFile('hat.mhclo', 'mhclo', 'aaaa'), legacyFile('hat.obj', 'obj'), legacyFile('hat.png', 'thumb')],
	});
	let plan = {
		authors: [{ key: 'name:elv', name: 'Elv', uid: null }],
		tags: [],
		assets: [{
			archiveKey: 'nid:5',
			nid: '5',
			title: 'Hat',
			description: null,
			type: 'clothes',
			license: 'CC0',
			authorKey: 'name:elv',
			tags: ['MakeHuman core'],
			files: [
				{ path: '/e/hat.mhclo', archivePath: 'CC0/hm08-hats/hat.mhclo', name: 'hat.mhclo', role: 'mhclo', format: 'MH2', uuid: 'bbbb' },
				{ path: '/e/hat.obj', archivePath: 'CC0/hm08-hats/hat.obj', name: 'hat.obj', role: 'obj', format: 'MH2' },
			],
		}],
		sets: [],
	};

	it('updates the stored asset under its key, with the archive\'s values and files', async () => {
		let stored = emptyState();

		stored.asset.set('nid:5', legacyHat);

		let { rows, moves } = compareStates(stored, await stateOfPlan(plan, hash, 'makehuman'));
		let hat = rows.filter(row => row.entity === 'asset');

		// The same key: no move, no second asset.
		expect(moves.size).toBe(0);
		expect(hat.map(row => [row.key, row.action, row.from ?? null])).toEqual([['nid:5', 'update', null]]);
		expect(hat[0].archive).toMatchObject({ verified: true, title: 'Hat', license: 'CC0', authorKey: 'name:elv', nid: '5', uses: [], files: [{ uuid: 'bbbb' }, { uuid: null }] });
		// Where the archive gives nothing the stored value stays; lists only grow.
		expect(hat[0].archive).toMatchObject({ description: 'Legacy text', legacyCompatibility: '1.1.x', legacyCreated: '2020-01-01', belongsTo: ['nid:9'], tags: ['Hat/Helmet', 'MakeHuman core'] });
		// The archive's files replace the legacy ones.
		expect(hat[0].ops.map(op => [op.op, op.path ?? op.file.path])).toEqual([
			['remove', 'legacy/5/hat.mhclo'],
			['remove', 'legacy/5/hat.obj'],
			['remove', 'legacy/5/hat.png'],
			['add', 'CC0/hm08-hats/hat.mhclo'],
			['add', 'CC0/hm08-hats/hat.obj'],
		]);
	});
});
