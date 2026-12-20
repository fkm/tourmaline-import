// NPM Dependencies
import { describe, expect, it } from 'vitest';

// Local Dependencies
import { confirmNid, indexLegacy, legacyCandidates, suggestCandidate } from '../../src/plan/legacy.js';


const entry = (title, type, files) => ({ title, type, files: Object.fromEntries(Object.entries(files).map(([role, name]) => [role, `http://files.makehumancommunity.org/x/${name}`])) });

const legacy = indexLegacy({
	10: entry('Eyes blue', 'material', { mhmat: 'blue.mhmat', diffuse: 'blue.png' }),
	11: entry('Heroine suit 2 blue', 'material', { mhmat: 'suit.mhmat', diffuse: 'blue.png' }),
	20: entry('Sneakers', 'clothes', { mhclo: 'sneakers.mhclo', obj_file: 'sneakers.obj' }),
	21: entry('Comfortable sneakers', 'clothes', { mhclo: 'sneakers.mhclo', obj_file: 'sneakers.obj' }),
	30: entry('Short hair', 'clothes', { mhclo: 'short.mhclo', render: 'short.png' }),
	40: entry('Jowls', 'target', { target: 'jowls.target' }),
});

describe('legacyCandidates', () => {
	it('needs the main file and an agreeing type', () => {
		expect(legacyCandidates('short.mhclo', 'hair', legacy)).toEqual(['30']);
		expect(legacyCandidates('short.mhclo', 'proxy', legacy)).toEqual([]);
		expect(legacyCandidates('jowls.target', 'target', legacy)).toEqual(['40']);
	});

	it('does not match on a texture alone', () => {
		expect(legacyCandidates('blue.png', 'material', legacy)).toEqual([]);
		expect(legacyCandidates('blue.mhmat', 'material', legacy)).toEqual(['10']);
	});

	it('names every entry with the same main file', () => {
		expect(legacyCandidates('sneakers.mhclo', 'clothes', legacy)).toEqual(['20', '21']);
	});
});

describe('confirmNid', () => {
	let unit = { path: 'CC0/hm08-x/assets/clothes/sneakers/sneakers.mhclo', mainName: 'sneakers.mhclo', type: 'clothes', manifestNid: null };

	it('confirms a single candidate', () => {
		expect(confirmNid({ ...unit, path: 'p', mainName: 'short.mhclo', type: 'hair' }, legacy, {})).toEqual({ nid: '30', source: 'match', candidates: [] });
	});

	it('leaves several candidates unconfirmed and names them', () => {
		expect(confirmNid(unit, legacy, {})).toEqual({ nid: null, source: null, candidates: ['20', '21'] });
	});

	it('takes the manifest\'s nid over the matcher', () => {
		expect(confirmNid({ ...unit, manifestNid: '21' }, legacy, {})).toEqual({ nid: '21', source: 'manifest', candidates: [] });
	});

	it('takes the mapping over everything, a null included', () => {
		expect(confirmNid({ ...unit, manifestNid: '21' }, legacy, { [unit.path]: '20' })).toEqual({ nid: '20', source: 'mapping', candidates: [] });
		expect(confirmNid(unit, legacy, { [unit.path]: 20 })).toMatchObject({ nid: '20' });
		expect(confirmNid(unit, legacy, { [unit.path]: null })).toEqual({ nid: null, source: 'mapping', candidates: [] });
	});

	it('reads mapping entries with a reason', () => {
		expect(confirmNid(unit, legacy, { [unit.path]: { nid: '21', reason: 'decided' } })).toEqual({ nid: '21', source: 'mapping', candidates: [] });
		expect(confirmNid(unit, legacy, { [unit.path]: { nid: null, reason: 'a core asset' } })).toEqual({ nid: null, source: 'mapping', candidates: [] });
	});
});

describe('suggestCandidate', () => {
	let suggestionFor = (asset, nids) => suggestCandidate(asset, nids, legacy).suggestion;

	it('suggests the one candidate with the asset\'s title', () => {
		expect(suggestionFor({ title: 'Sneakers!', author: 'x', fileNames: [] }, ['20', '21'])).toEqual({ nid: '20', reason: 'same title' });
	});

	it('suggests no entry when no candidate has the title or the author', () => {
		expect(suggestionFor({ title: 'Blue eye colour', author: 'MakeHuman', fileNames: ['blue.mhmat'] }, ['10', '11'])).toEqual({ nid: null, reason: 'no candidate has its title or author' });
	});

	it('describes the candidates with the files they share', () => {
		expect(suggestCandidate({ title: 'Blue', author: null, fileNames: ['blue.mhmat', 'blue.png'] }, ['10', '11'], legacy).candidates).toEqual([
			{ nid: '10', title: 'Eyes blue', author: null, files: '2/2' },
			{ nid: '11', title: 'Heroine suit 2 blue', author: null, files: '1/2' },
		]);
	});
});
