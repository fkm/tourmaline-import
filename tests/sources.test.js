// Node Dependencies
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// NPM Dependencies
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Local Dependencies
import { allowedUrl, cachePath, download, matchRelease, parseCatalog, parseRelease, pruneCache, readSources, request } from '../src/sources.js';


const ARCHIVE = { name: 'CC0', license: 'CC0', repo: 'Owner/Repo', tag: 'CC0' };
const RELEASE = 'https://github.com/Owner/Repo/releases/download/CC0/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// A fetch that answers from a table of URL → Response (or function returning
// one), and records what was asked.
function fakeFetch(routes) {
	let calls = [];
	let fetch = async (url, init) => {
		calls.push({ url, init });

		let route = routes[url];

		if (!route) {
			return new Response('not found', { status: 404 });
		}

		return typeof route === 'function' ? route() : route.clone();
	};

	return Object.assign(fetch, { calls });
}

const redirect = location => () => new Response(null, { status: 302, headers: { location } });


describe('allowedUrl', () => {
	it('allows https on GitHub only', () => {
		expect(allowedUrl('https://github.com/a/b')).toBe(true);
		expect(allowedUrl('https://release-assets.githubusercontent.com/x')).toBe(true);
		expect(allowedUrl('http://github.com/a/b')).toBe(false);
		expect(allowedUrl('https://files.makehumancommunity.org/assets.json')).toBe(false);
		expect(allowedUrl('https://github.com.example.org/a')).toBe(false);
		expect(allowedUrl('not a url')).toBe(false);
	});
});


describe('parseCatalog', () => {
	it('tolerates the catalog quirks', () => {
		let { packs, blockers } = parseCatalog(JSON.stringify({
			packs: {
				'a.zip': { descr: ' A pack ', url: 'Owner/Repo/releases/download/CC0/a.zip', base: 'hm08', type: 'clothes', size: 5.25, thumb: 'https://github.com/Owner/Repo/blob/main/resource/a.png' },
				'b.zip': { url: `${RELEASE}b.zip`, type: ['Clothes', 'hair'], size: '12 MB' },
				'c.zip': { url: '/Owner/Repo/releases/download/CC0/c.zip', type: 'skins, eyes', thumb: 'https://files.makehumancommunity.org/c.png' },
			},
		}), ARCHIVE);

		expect(blockers).toEqual([]);
		expect(packs).toEqual([
			{ key: 'a.zip', url: `${RELEASE}a.zip`, file: 'a.zip', description: 'A pack', base: ['hm08'], types: ['clothes'], size: 5.25, thumb: 'https://raw.githubusercontent.com/Owner/Repo/main/resource/a.png' },
			{ key: 'b.zip', url: `${RELEASE}b.zip`, file: 'b.zip', description: null, base: [], types: ['clothes', 'hair'], size: 12, thumb: null },
			{ key: 'c.zip', url: `${RELEASE}c.zip`, file: 'c.zip', description: null, base: [], types: ['skins', 'eyes'], size: null, thumb: null },
		]);
	});

	it('names the file of another repository or release as null', () => {
		let { packs } = parseCatalog(JSON.stringify({ packs: {
			'a.zip': { url: 'Other/Repo/releases/download/CC0/a.zip' },
			'b.zip': { url: 'Owner/Repo/releases/download/AGPL/b.zip' },
		} }), ARCHIVE);

		expect(packs.map(pack => pack.file)).toEqual([null, null]);
	});

	it('blocks on broken JSON, a missing packs object and an entry without url', () => {
		expect(parseCatalog('{', ARCHIVE).blockers).toMatchObject([{ kind: 'catalog-invalid', pack: null }]);
		expect(parseCatalog('{"packs": []}', ARCHIVE).blockers).toMatchObject([{ kind: 'catalog-invalid' }]);
		expect(parseCatalog('{"packs": {"a.zip": {"descr": "x"}}}', ARCHIVE).blockers).toMatchObject([{ kind: 'catalog-invalid', pack: 'a.zip' }]);
	});
});


describe('parseRelease', () => {
	it('reads name, size and digest, and skips files not fully uploaded', () => {
		let files = parseRelease({ assets: [
			{ name: 'a.zip', size: 3, digest: `sha256:${'a'.repeat(64)}`, updated_at: '2026-11-07T23:02:09Z', browser_download_url: `${RELEASE}a.zip`, state: 'uploaded' },
			{ name: 'b.zip', size: 4, digest: null, browser_download_url: `${RELEASE}b.zip` },
			{ name: 'c.zip', size: 5, digest: `sha256:${'c'.repeat(64)}`, browser_download_url: `${RELEASE}c.zip`, state: 'starter' },
		] });

		expect([...files.keys()]).toEqual(['a.zip', 'b.zip']);
		expect(files.get('a.zip')).toEqual({ name: 'a.zip', size: 3, sha256: 'a'.repeat(64), updatedAt: '2026-11-07T23:02:09Z', url: `${RELEASE}a.zip` });
		expect(files.get('b.zip').sha256).toBe(null);
	});
});


describe('matchRelease', () => {
	let file = (name, extra) => [name, { name, size: 1, sha256: 'f'.repeat(64), updatedAt: null, url: `${RELEASE}${name}`, ...extra }];
	let pack = (key, url = `${RELEASE}${key}`) => parseCatalog(JSON.stringify({ packs: { [key]: { url } } }), ARCHIVE).packs[0];

	it('pairs packs with their file and notes the files no pack lists', () => {
		let result = matchRelease([pack('a.zip')], new Map([file('a.zip'), file('z.zip')]), ARCHIVE);

		expect(result.packs.map(match => [match.key, match.release.name])).toEqual([['a.zip', 'a.zip']]);
		expect(result.blockers).toEqual([]);
		expect(result.notes).toMatchObject([{ kind: 'unlisted-file', pack: null }]);
	});

	it('blocks a dead URL and names the catalog key as a candidate', () => {
		let result = matchRelease([pack('hm08-litspheres_CC0.zip', `${RELEASE}hm08_litspheres_CC0.zip`), pack('gone.zip')], new Map([file('hm08-litspheres_CC0.zip')]), ARCHIVE);

		expect(result.packs).toEqual([]);
		expect(result.blockers).toEqual([
			{ archive: 'CC0', pack: 'hm08-litspheres_CC0.zip', kind: 'dead-url', detail: 'the release has no file `hm08_litspheres_CC0.zip`', candidate: 'hm08-litspheres_CC0.zip' },
			{ archive: 'CC0', pack: 'gone.zip', kind: 'dead-url', detail: 'the release has no file `gone.zip`' },
		]);
		// The file the misspelled URL meant is not listed, so it is noted.
		expect(result.notes).toHaveLength(1);
	});

	it('blocks a URL off GitHub, another release, and a file without a digest', () => {
		let result = matchRelease([
			pack('old.zip', 'https://files.makehumancommunity.org/old.zip'),
			pack('agpl.zip', 'https://github.com/Owner/Repo/releases/download/AGPL/agpl.zip'),
			pack('a.zip'),
		], new Map([file('a.zip', { sha256: null })]), ARCHIVE);

		expect(result.blockers.map(blocker => [blocker.pack, blocker.kind])).toEqual([
			['old.zip', 'host-not-allowed'],
			['agpl.zip', 'foreign-url'],
			['a.zip', 'no-digest'],
		]);
	});
});


describe('matchRelease with a mapping', () => {
	let file = (name, extra) => [name, { name, size: 1, sha256: 'f'.repeat(64), updatedAt: null, url: `${RELEASE}${name}`, ...extra }];
	let packs = entries => parseCatalog(JSON.stringify({ packs: Object.fromEntries(entries.map(([key, name = key]) => [key, { url: `${RELEASE}${name}`, descr: key }])) }), ARCHIVE).packs;

	it('takes the renamed file of a dead URL and keeps the catalog entry', () => {
		let result = matchRelease(packs([['glasses.zip', 'glasses_pk1.zip']]), new Map([file('glasses_pk.zip')]), ARCHIVE, { renamed: { 'glasses.zip': { file: 'glasses_pk.zip' } } });

		expect(result.blockers).toEqual([]);
		expect(result.notes).toEqual([]);
		expect(result.packs).toMatchObject([{ key: 'glasses.zip', description: 'glasses.zip', file: 'glasses_pk.zip', catalogFile: 'glasses_pk1.zip', release: { name: 'glasses_pk.zip' } }]);
	});

	it('takes the unlisted files the mapping names, as packs of their own', () => {
		let result = matchRelease(packs([['a.zip']]), new Map([file('a.zip'), file('b.zip'), file('c.zip')]), ARCHIVE, { unlisted: ['b.zip'] });

		expect(result.blockers).toEqual([]);
		expect(result.packs).toMatchObject([{ key: 'a.zip' }, { key: 'b.zip', file: 'b.zip', unlisted: true, description: null, release: { name: 'b.zip' } }]);
		expect(result.notes).toMatchObject([{ kind: 'unlisted-file', detail: expect.stringContaining('`c.zip`') }]);
	});

	it('blocks a mapping that names a file the release lacks', () => {
		let result = matchRelease(packs([['a.zip', 'a_typo.zip']]), new Map(), ARCHIVE, { renamed: { 'a.zip': { file: 'a_fixed.zip' } }, unlisted: ['gone.zip'] });

		expect(result.packs).toEqual([]);
		expect(result.blockers.map(blocker => [blocker.pack, blocker.kind])).toEqual([['a.zip', 'mapping-stale'], ['gone.zip', 'mapping-stale']]);
	});

	it('notes mapping entries upstream has made unneeded', () => {
		let result = matchRelease(packs([['a.zip'], ['b.zip']]), new Map([file('a.zip'), file('b.zip')]), ARCHIVE, { renamed: { 'a.zip': { file: 'a_other.zip' } }, unlisted: ['b.zip'] });

		expect(result.blockers).toEqual([]);
		expect(result.packs.map(pack => pack.file)).toEqual(['a.zip', 'b.zip']);
		expect(result.notes.map(note => [note.pack, note.kind])).toEqual([['a.zip', 'mapping-unneeded'], ['b.zip', 'mapping-unneeded']]);
	});

	it('blocks two packs that end up on the same file', () => {
		let result = matchRelease(packs([['a.zip'], ['b.zip', 'b_typo.zip']]), new Map([file('a.zip')]), ARCHIVE, { renamed: { 'b.zip': { file: 'a.zip' } } });

		expect(result.packs.map(pack => pack.key)).toEqual(['a.zip']);
		expect(result.blockers).toMatchObject([{ pack: 'b.zip', kind: 'duplicate-file' }]);
	});
});


describe('request', () => {
	it('follows redirects on GitHub and sends API headers to the API only', async () => {
		let fetch = fakeFetch({
			'https://api.github.com/x': new Response('api'),
			'https://github.com/x': redirect('https://release-assets.githubusercontent.com/y'),
			'https://release-assets.githubusercontent.com/y': new Response('zip'),
		});

		expect(await (await request('https://api.github.com/x', { fetch, headers: { authorization: 't' } })).text()).toBe('api');
		expect(await (await request('https://github.com/x', { fetch, headers: { authorization: 't' } })).text()).toBe('zip');
		expect(fetch.calls.map(call => call.init.headers)).toEqual([{ authorization: 't' }, {}, {}]);
		expect(fetch.calls.every(call => call.init.redirect === 'manual')).toBe(true);
	});

	it('refuses a redirect off GitHub without requesting it', async () => {
		let fetch = fakeFetch({ 'https://github.com/x': redirect('https://files.makehumancommunity.org/y') });

		await expect(request('https://github.com/x', { fetch })).rejects.toThrow('not on GitHub');
		expect(fetch.calls.map(call => call.url)).toEqual(['https://github.com/x']);
	});

	it('gives up after too many redirects', async () => {
		let fetch = fakeFetch({ 'https://github.com/x': redirect('https://github.com/x') });

		await expect(request('https://github.com/x', { fetch })).rejects.toThrow('redirects');
	});
});


describe('the cache', () => {
	let cacheDir;
	let bytes = Buffer.from('zip bytes');
	let pack = { key: 'a.zip', release: { name: 'a.zip', size: bytes.length, sha256: sha(bytes), url: `${RELEASE}a.zip` } };

	beforeEach(() => {
		cacheDir = join(mkdtempSync(join(tmpdir(), 'sync-sources-')), 'cache');
	});

	afterEach(() => {
		rmSync(join(cacheDir, '..'), { recursive: true, force: true });
	});

	it('downloads into a file named by SHA-256, then uses the cached one', async () => {
		let fetch = fakeFetch({ [`${RELEASE}a.zip`]: () => new Response(bytes) });

		expect(await download(pack, { cacheDir, fetch })).toEqual({ path: cachePath(cacheDir, sha(bytes)), downloaded: true });
		expect(readFileSync(cachePath(cacheDir, sha(bytes)))).toEqual(bytes);
		expect(await download(pack, { cacheDir, fetch })).toMatchObject({ downloaded: false });
		expect(fetch.calls).toHaveLength(1);
	});

	it('keeps nothing when the bytes are not the release\'s', async () => {
		let fetch = fakeFetch({ [`${RELEASE}a.zip`]: () => new Response(Buffer.from('zip bytez')) });

		await expect(download(pack, { cacheDir, fetch })).rejects.toThrow('SHA-256');
		expect(readdirSync(cacheDir)).toEqual([]);
	});

	it('stops a download that is larger than the release says', async () => {
		let fetch = fakeFetch({ [`${RELEASE}a.zip`]: () => new Response(Buffer.concat([bytes, bytes])) });

		await expect(download(pack, { cacheDir, fetch })).rejects.toThrow('larger');
		expect(readdirSync(cacheDir)).toEqual([]);
	});

	it('prunes only its own files that are not kept', async () => {
		let keep = 'a'.repeat(64);
		let drop = 'b'.repeat(64);

		await download(pack, { cacheDir, fetch: fakeFetch({ [`${RELEASE}a.zip`]: () => new Response(bytes) }) });

		for (let name of [`${keep}.zip`, `${drop}.zip`, `${keep}.zip.part`, 'notes.txt']) {
			writeFileSync(join(cacheDir, name), '');
		}

		expect(pruneCache(cacheDir, [keep]).sort()).toEqual([`${keep}.zip.part`, `${drop}.zip`, `${sha(bytes)}.zip`].sort());
		expect(readdirSync(cacheDir).sort()).toEqual([`${keep}.zip`, 'notes.txt']);
		expect(pruneCache(join(cacheDir, 'missing'), [])).toEqual([]);
	});
});


describe('readSources', () => {
	let cacheDir;
	let zip = Buffer.from('the zip');
	let catalogUrl = 'https://raw.githubusercontent.com/Owner/Repo/main/community_packs.json';
	let releaseUrl = 'https://api.github.com/repos/Owner/Repo/releases/tags/CC0';
	let release = names => new Response(JSON.stringify({ assets: names.map(name => ({ name, size: zip.length, digest: `sha256:${sha(zip)}`, browser_download_url: `${RELEASE}${name}`, state: 'uploaded' })) }));

	beforeEach(() => {
		cacheDir = join(mkdtempSync(join(tmpdir(), 'sync-sources-')), 'cache');
	});

	afterEach(() => {
		rmSync(join(cacheDir, '..'), { recursive: true, force: true });
	});

	it('reads catalog and release, downloads, and prunes what is left over', async () => {
		let stale = cachePath(cacheDir, 'b'.repeat(64));
		let fetch = fakeFetch({
			[catalogUrl]: new Response(JSON.stringify({ packs: { 'a.zip': { url: 'Owner/Repo/releases/download/CC0/a.zip' }, 'dead.zip': { url: 'Owner/Repo/releases/download/CC0/dead.zip' } } })),
			[releaseUrl]: release(['a.zip']),
			[`${RELEASE}a.zip`]: () => new Response(zip),
		});

		mkdirSync(cacheDir, { recursive: true });
		writeFileSync(stale, 'an older zip');

		let result = await readSources({ cacheDir, fetch, token: 'secret', archives: [ARCHIVE] });

		expect(result.archives).toMatchObject([{ name: 'CC0', catalogSha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
		expect(result.packs).toMatchObject([{ key: 'a.zip', archive: 'CC0', zip: cachePath(cacheDir, sha(zip)) }]);
		expect(result.blockers).toMatchObject([{ pack: 'dead.zip', kind: 'dead-url' }]);
		expect(existsSync(stale)).toBe(false);
		expect(fetch.calls.find(call => call.url === releaseUrl).init.headers.authorization).toBe('Bearer secret');
		expect(fetch.calls.find(call => call.url === catalogUrl).init.headers).toEqual({});
	});

	it('keeps the cache when a source fails', async () => {
		let stale = cachePath(cacheDir, 'b'.repeat(64));

		mkdirSync(cacheDir, { recursive: true });
		writeFileSync(stale, 'an older zip');

		let result = await readSources({ cacheDir, fetch: fakeFetch({ [releaseUrl]: release([]) }), archives: [ARCHIVE] });

		expect(result.blockers).toMatchObject([{ kind: 'catalog-unreachable', pack: null }]);
		expect(existsSync(stale)).toBe(true);
	});
});
