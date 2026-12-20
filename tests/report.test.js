// NPM Dependencies
import { describe, expect, it } from 'vitest';

// Local Dependencies
import { diffFiles } from '../src/compare.js';
import { buildReport, classify, describeRow, renderLegacyQuestions, renderSummary, stateWarnings } from '../src/report.js';


const file = (path, hash = 'h1') => ({ path, name: path.split('/').pop(), role: 'obj', format: 'MH2', hash });
const asset = (changes = {}) => ({ title: 'Hat', type: 'clothes', license: 'CC0', tags: ['a'], files: [file('p/hat.obj')], ...changes });
const row = (action, db, archive, extra = {}) => ({ entity: 'asset', key: 'k', action, title: 'Hat', db, archive, ops: [], ...extra });

const emptyPlanReport = { brokenManifests: [], skippedFiles: [], skippedAssets: [], unknownAuthors: [], unmatched: [], ambiguous: [], staleMappings: [], fitting: [] };

describe('describeRow', () => {
	it('says what differs in plain words', () => {
		let db = asset({ title: 'Hat', tags: ['a', 'b'], files: [file('p/a.obj')] });
		let archive = asset({ title: 'Cap', tags: ['b', 'c'], files: [file('p/a.obj', 'new')] });

		expect(describeRow(row('update', db, archive, { ops: diffFiles(db.files, archive.files, {}) }))).toBe('title: "Hat" to "Cap"; tags: added "c", removed "a"; 1 file replaced');
	});

	it('names a new asset, a gone one and a moved one', () => {
		expect(describeRow(row('create', null, asset()))).toBe('New (clothes, CC0, 1 files)');
		expect(describeRow(row('update', asset(), asset({ verified: false }), { gone: true }))).toBe('Not in the archives any more: kept, no longer verified');
		expect(describeRow(row('update', asset(), asset({ title: 'Cap' }), { from: 'nid:1' }))).toBe('keeps its id under a new key, was `nid:1`; title: "Hat" to "Cap"');
	});

	it('shortens a long list and a long text', () => {
		expect(describeRow(row('update', asset(), asset({ tags: ['a', 'b', 'c', 'd', 'e', 'f'] })))).toContain('added "b", "c", "d", "e" and 1 more');
		expect(describeRow(row('update', asset(), asset({ description: 'x'.repeat(100) })))).toContain(`none to "${'x'.repeat(60)}..."`);
	});
});

describe('classify', () => {
	it('makes blockers of source problems and stale mappings only, the legacy matches warnings', () => {
		let { blockers, warnings } = classify({
			sourceBlockers: [{ archive: 'CC0', pack: 'a.zip', kind: 'dead-url', detail: 'gone' }],
			sourceNotes: [{ archive: 'CC0', pack: null, kind: 'unlisted-file', detail: 'b.zip' }],
			plan: {
				...emptyPlanReport,
				unmatched: [{ title: 'Jowls', type: 'target', paths: ['CC0/x/jowls.target'] }],
				ambiguous: [{ title: 'Pupils', paths: ['CC0/x/pupils.target'], candidates: [{ nid: '1' }, { nid: '2' }], suggestion: { nid: '1', reason: 'same title' } }],
				staleMappings: ['CC0/gone.target'],
				fitting: [{ file: 'CC0/x/hair.mhclo', problem: 'too far' }],
			},
		});

		expect(blockers.map(blocker => [blocker.kind, blocker.subject])).toEqual([['dead-url', 'CC0/a.zip'], ['mapping-stale', 'CC0/gone.target']]);
		expect(warnings.map(warning => [warning.kind, warning.subject, warning.detail])).toEqual([
			['unlisted-file', 'CC0', 'b.zip'],
			['legacy-open', 'CC0/x/pupils.target', '"Pupils": 2 candidates, suggested 1'],
			['no-legacy-entry', 'CC0/x/jowls.target', '"Jowls": taken as new'],
			['fitting', 'CC0/x/hair.mhclo', 'too far'],
		]);

		let { warnings: withInvalid } = classify({ sourceBlockers: [], sourceNotes: [], plan: emptyPlanReport, invalid: [{ file: 'CC0/x/a.thumb', problem: 'damaged' }] });

		expect(withInvalid).toMatchObject([{ kind: 'invalid-file', subject: 'CC0/x/a.thumb', detail: 'damaged' }]);
	});

	it('warns of an unknown author only while the sync keeps the placeholder', () => {
		let planned = asset({ authorKey: 'makehuman', placeholders: ['author'], missingReferences: [], uses: [], files: [] });
		let filled = asset({ authorKey: 'name:jujube', placeholders: [], files: [] });
		let state = stored => ({ wanted: { asset: new Map([['nid:1', planned]]) }, stored: { asset: new Map(Object.entries(stored)) }, rows: [] });
		let authors = stored => classify({ sourceBlockers: [], sourceNotes: [], plan: { ...emptyPlanReport, unknownAuthors: ['nid:1'] }, state: state(stored) }).warnings.filter(warning => warning.kind === 'unknown-author');

		expect(authors({})).toHaveLength(1);
		expect(authors({ 'nid:1': filled })).toEqual([]);
		expect(authors({ 'nid:1': { ...planned } })).toHaveLength(1);
	});
});

describe('renderSummary', () => {
	let usage = { stars: { asset: new Map([['nid:9', 2]]), set: new Map(), author: new Map() }, userSets: new Map([['nid:9', 1]]) };
	let rows = [
		{ row: 1, ...row('update', asset({ verified: true }), asset({ verified: false }), { key: 'nid:9', title: 'Gone', gone: true }) },
		{ row: 2, ...row('update', asset(), asset({ title: 'Cap' }), { key: 'CC0/a/cap', from: 'nid:3', title: 'Cap' }) },
		{ row: 3, ...row('update', asset({ files: [file('p/a.obj'), file('p/b.obj')] }), asset({ title: 'Brim', files: [file('p/a.obj')] }), { key: 'nid:4', title: 'Brim', ops: [{ op: 'remove', path: 'p/b.obj' }] }) },
	];
	let report = (blockers = [], warnings = []) => buildReport({
		name: 'check-2026-12-15',
		archives: [{ name: 'CC0', repo: 'O/R', tag: 'CC0', catalogSha256: 'c'.repeat(64) }],
		packs: [{ archive: 'CC0', key: 'a.zip', file: 'a.zip', sha256: 'a'.repeat(64) }],
		databaseDigest: 'd'.repeat(64),
		rows,
		blockers,
		warnings,
		usage,
		created: '2026-12-15T12:00:00.000Z',
	});

	it('says first whether it can be applied, and lists the blockers before anything else', () => {
		let blocked = renderSummary(report([{ kind: 'dead-url', subject: 'CC0/a.zip', detail: 'the release has no file `a_.zip`', candidate: 'a.zip' }]));

		expect(blocked).toMatch(/^# Archive sync check \(2026-12-15\)\n\n\*\*1 blockers: this report cannot be applied/);
		expect(blocked.indexOf('## Blockers')).toBeLessThan(blocked.indexOf('## What could hurt'));
		expect(blocked).toContain('* `CC0/a.zip`: the release has no file `a_.zip`; the release has `a.zip`');
		expect(renderSummary(report())).toContain('**No blockers.**');
		expect(renderSummary({ ...report(), rows: [] })).toContain('**Nothing to change:** the catalog is what the archives hold.');
	});

	it('names what the archives no longer hold, the files assets lose and the changes by field', () => {
		let summary = renderSummary(report());

		expect(summary).toContain('**1 assets no longer in the archives**: kept, no longer verified.');
		expect(summary).toContain('"Gone" (`nid:9`): 2 stars, in 1 user sets');
		expect(summary).toContain('**1 assets lose files**:\n  * "Brim" (`nid:4`): 1 file');
		expect(summary).toContain('**1 assets keep their id under a new key**');
		expect(summary).toContain('| asset title | 2 |');
		expect(summary).not.toContain('| asset verified |');
		expect(summary).toContain('| asset | 0 | 2 | 1 |');
	});

	it('keeps the usage in the JSON as plain objects', () => {
		expect(report().usage).toEqual({ stars: { asset: { 'nid:9': 2 }, set: {}, author: {} }, userSets: { 'nid:9': 1 } });
	});
});

describe('renderLegacyQuestions', () => {
	it('lists each open match with the suggestion first, for the community', () => {
		let open = (title, paths, candidates, suggestion, extra = {}) => ({ kind: 'legacy-open', title, author: 'culturalibre', paths, candidates, suggestion, conflict: false, ...extra });
		let candidate = (nid, title, files = '3/4') => ({ nid, title, author: 'culturalibre', files });
		let list = renderLegacyQuestions(buildReport({
			name: 'n',
			archives: [],
			packs: [],
			databaseDigest: '',
			rows: [],
			blockers: [],
			usage: { stars: { asset: new Map(), set: new Map(), author: new Map() }, userSets: new Map() },
			created: '2026-12-15T12:00:00.000Z',
			warnings: [
				open('Sneakers', ['CC-BY/x/sneakers.mhclo'], [candidate('438', 'comfortable sneakers'), candidate('2555', 'Sneakers')], { nid: '2555', reason: 'same title' }),
				open('Eyes blue', ['CC0/hm08-mh_system_CC0/assets/eyes/materials/blue.mhmat'], [candidate('2318', 'Heroine suit 2 blue')], { nid: null, reason: 'no candidate has its title or author' }, { author: null }),
				open('Pupils', ['CC0/x/a.target', 'CC0/x/b.target'], [candidate('3033', 'Dilated pupils'), candidate('799', 'pupils dilate')], null, { conflict: true }),
			],
		}));

		expect(list).toMatch(/^# Assets of the GitHub archives and their legacy entries \(2026-12-15\)/);
		expect(list).toContain('For the 3 assets below');
		expect(list).toContain('| 2 | "Eyes blue" | `CC0/hm08-mh_system_CC0/assets/eyes/materials/blue.mhmat` | none: no candidate has its title or author | [2318](http://www.makehumancommunity.org/node/2318) "Heroine suit 2 blue" by culturalibre (3/4 files) |');
		expect(list).toContain('| 1 | "Sneakers" by culturalibre | `CC-BY/x/sneakers.mhclo` | [2555](http://www.makehumancommunity.org/node/2555) "Sneakers" by culturalibre (3/4 files): same title | [438](http://www.makehumancommunity.org/node/438) "comfortable sneakers" by culturalibre (3/4 files) |');
		expect(list).toContain('| 3 | "Pupils" by culturalibre (its copies disagree) | `CC0/x/a.target`<br>`CC0/x/b.target` | ? |');
	});
});

describe('stateWarnings', () => {
	let planned = (changes = {}) => asset({ missingReferences: [], placeholders: [], uses: [], files: [], ...changes });
	let fitting = (path, uuid) => ({ ...file(path), role: 'mhclo', uuid });
	let state = (wantedAssets, storedAssets = {}, rows = []) => ({ wanted: { asset: new Map(Object.entries(wantedAssets)) }, stored: { asset: new Map(Object.entries(storedAssets)) }, rows });
	let kinds = warnings => warnings.map(warning => warning.kind);

	it('names each model with its missing references and each asset with a made-up title', () => {
		let warnings = stateWarnings(state({ a: planned({ missingReferences: ['x', 'y'], placeholders: ['title'] }) }));

		expect(warnings.map(warning => [warning.kind, warning.subject])).toEqual([['missing-references', 'a'], ['placeholder-title', 'a']]);
		expect(warnings[0].references).toEqual(['x', 'y']);
	});

	it('drops the made-up title where the database keeps a better one', () => {
		let a = planned({ title: 'Basestrong', placeholders: ['title'] });

		expect(kinds(stateWarnings(state({ a }, { a: planned({ title: 'BASESTRONG' }) })))).toEqual([]);
		expect(kinds(stateWarnings(state({ a }, { a: planned({ title: 'Basestrong', placeholders: ['title'] }) })))).toEqual(['placeholder-title']);
		expect(kinds(stateWarnings(state({ a }, { s: planned({ title: 'BASESTRONG' }) }, [{ entity: 'asset', key: 'a', from: 's', db: planned(), archive: a, ops: [] }])))).toEqual([]);
	});

	it('warns of a fitting file without a UUID, only for the planned assets', () => {
		let warnings = stateWarnings(state({ a: planned({ files: [fitting('p/a.mhclo', null)] }) }, { b: planned({ files: [fitting('p/b.mhclo', null)] }) }));

		expect(warnings.map(warning => [warning.kind, warning.subject])).toEqual([['fitting-no-uuid', 'p/a.mhclo']]);
	});

	it('finds a UUID several assets declare, in the plan and in the catalog, but not a moved asset twice', () => {
		let a = planned({ files: [fitting('p/a.mhclo', 'u1')] });
		let stored = planned({ files: [fitting('p/a.mhclo', 'u1')] });

		expect(stateWarnings(state({ a }, { s: stored }))).toMatchObject([{ kind: 'duplicate-uuid', subject: 'u1', keys: ['a', 's'] }]);
		expect(kinds(stateWarnings(state({ a }, { s: stored }, [{ entity: 'asset', key: 'a', from: 's', db: stored, archive: a, ops: [] }])))).toEqual([]);
		// The planned version replaces the stored one under the same key.
		expect(kinds(stateWarnings(state({ a }, { a: stored })))).toEqual([]);
	});

	it('warns of a stored UUID that changed, with the stored models that use the asset', () => {
		let db = planned({ files: [fitting('p/a.mhclo', 'old')] });
		let archive = planned({ files: [fitting('p/a.mhclo', 'new')] });
		let model = planned({ type: 'model', uses: [{ key: 'a', weight: null }] });
		let warnings = stateWarnings(state({ a: archive }, { a: db, m: model }, [row('update', db, archive, { key: 'a', ops: diffFiles(db.files, archive.files, {}) })]));

		expect(warnings).toMatchObject([{ kind: 'uuid-changed', subject: 'a', files: [{ path: 'p/a.mhclo', from: 'old', to: 'new' }], models: ['m'] }]);
	});

	it('does not warn of a UUID given to a file that had none', () => {
		let db = planned({ files: [fitting('p/a.mhclo', null)] });
		let archive = planned({ files: [fitting('p/a.mhclo', 'new')] });

		expect(stateWarnings(state({ a: archive }, { a: db }, [row('update', db, archive, { key: 'a' })]))).toEqual([]);
	});

	it('joins the warnings of classify() when given the state', () => {
		let { blockers, warnings } = classify({ sourceBlockers: [], sourceNotes: [], plan: emptyPlanReport, state: state({ a: planned({ missingReferences: ['x'] }) }) });

		expect(blockers).toEqual([]);
		expect(kinds(warnings)).toEqual(['missing-references']);
	});
});
