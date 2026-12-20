// Node Dependencies
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';


//  ____
// / ___|  ___  _   _ _ __ ___ ___  ___
// \___ \ / _ \| | | | '__/ __/ _ \/ __|
//  ___) | (_) | |_| | | | (_|  __/\__ \
// |____/ \___/ \__,_|_|  \___\___||___/
//
// Reads the two official GitHub archives: each one's catalog
// (`community_packs.json` on `main`) and its release, which lists the zips
// with their size and SHA-256. Downloads the zips the catalog lists, as
// repaired by mapping.json (see matchRelease()), into a cache named by
// SHA-256. Imports nothing from Tourmaline.
//
// Every problem is collected, never thrown: the check runs to the end and
// lists them all. A blocker means the source could not be read as it should;
// a pack with one is never read as "removed". A note is for the report only.
//
// Only GitHub is ever contacted. Every URL, a redirect's target included, has
// to be https on one of ALLOWED_HOSTS, so a catalog entry that points to the
// old server cannot reach it.

export const ARCHIVES = [
	{ name: 'CC0', license: 'CC0', repo: 'Makehuman-2/MH2_Asset_Repository_CCO', tag: 'CC0' },
	{ name: 'CC-BY', license: 'CC_BY', repo: 'Makehuman-2/MH2_Asset_Repository_CC-By', tag: 'CC-by' },
];

export const ALLOWED_HOSTS = new Set([
	'api.github.com',
	'github.com',
	'raw.githubusercontent.com',
	'objects.githubusercontent.com',
	'release-assets.githubusercontent.com',
]);

const MAX_REDIRECTS = 5;
const SHA256 = /^[0-9a-f]{64}$/;


//  _   _ ____  _
// | | | |  _ \| |    ___
// | | | | |_) | |   / __|
// | |_| |  _ <| |___\__ \
//  \___/|_| \_\_____|___/
//

/**
 * Whether a URL may be requested: https on one of ALLOWED_HOSTS.
 *
 * @param {string} url - The absolute URL
 * @returns {boolean} True if it may be requested
 */
export function allowedUrl(url) {
	try {
		let { protocol, hostname } = new URL(url);

		return protocol === 'https:' && ALLOWED_HOSTS.has(hostname);
	} catch {
		return false;
	}
}

// A catalog `url` is relative to github.com (`Makehuman-2/…/releases/…`) or
// absolute.
function absoluteUrl(url) {
	return /^[a-z]+:\/\//i.test(url) ? url : `https://github.com/${url.replace(/^\/+/, '')}`;
}

// A `thumb` is a github.com page (`/<owner>/<repo>/blob/<ref>/<path>`); the
// picture itself is on raw.githubusercontent.com.
function rawUrl(url) {
	let absolute = absoluteUrl(url);
	let match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(absolute);

	return match ? `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}` : absolute;
}

// The file name of a release download URL of this archive, or null when the
// URL points anywhere else.
function releaseFile(url, archive) {
	let prefix = `https://github.com/${archive.repo}/releases/download/${archive.tag}/`;

	if (!url.toLowerCase().startsWith(prefix.toLowerCase())) {
		return null;
	}

	let file = decodeURIComponent(url.slice(prefix.length));

	return file && !file.includes('/') ? file : null;
}


//   ____      _        _
//  / ___|__ _| |_ __ _| | ___   __ _
// | |   / _` | __/ _` | |/ _ \ / _` |
// | |__| (_| | || (_| | | (_) | (_| |
//  \____\__,_|\__\__,_|_|\___/ \__, |
//                              |___/
//

// `type` is a string, a list, or a comma-separated string.
function list(value) {
	let values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];

	return values.filter(item => typeof item === 'string').map(item => item.trim().toLowerCase()).filter(Boolean);
}

// `size` is a rounded number of MB, sometimes a string: for display only.
function megabytes(value) {
	let number = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));

	return Number.isFinite(number) ? number : null;
}

function text(value) {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Reads an archive's `community_packs.json`.
 *
 * @param {string} body - The catalog's text
 * @param {object} archive - The archive, from ARCHIVES
 * @returns {{ packs: object[], blockers: object[] }} The packs in catalog order:
 *   `{ key, url, file, description, base, types, size, thumb }`, where `file`
 *   is the release file the URL names, or null; and the catalog's blockers
 */
export function parseCatalog(body, archive) {
	let blocker = (pack, kind, detail) => ({ archive: archive.name, pack, kind, detail });
	let catalog;

	try {
		catalog = JSON.parse(body);
	} catch (error) {
		return { packs: [], blockers: [blocker(null, 'catalog-invalid', `not JSON: ${error.message}`)] };
	}

	if (!catalog?.packs || typeof catalog.packs !== 'object' || Array.isArray(catalog.packs)) {
		return { packs: [], blockers: [blocker(null, 'catalog-invalid', 'no `packs` object')] };
	}

	let packs = [];
	let blockers = [];

	for (let [key, entry] of Object.entries(catalog.packs)) {
		if (!entry || typeof entry !== 'object' || !text(entry.url)) {
			blockers.push(blocker(key, 'catalog-invalid', 'entry without `url`'));
			continue;
		}

		let url = absoluteUrl(entry.url.trim());
		let thumb = text(entry.thumb) && rawUrl(entry.thumb.trim());

		packs.push({
			key,
			url,
			file: releaseFile(url, archive),
			description: text(entry.descr),
			base: list(entry.base),
			types: list(entry.type),
			size: megabytes(entry.size),
			thumb: thumb && allowedUrl(thumb) ? thumb : null,
		});
	}

	return { packs, blockers };
}


//  ____      _
// |  _ \ ___| | ___  __ _ ___  ___
// | |_) / _ \ |/ _ \/ _` / __|/ _ \
// |  _ <  __/ |  __/ (_| \__ \  __/
// |_| \_\___|_|\___|\__,_|___/\___|
//

/**
 * Reads the GitHub API's answer for a release.
 *
 * @param {object} release - The parsed `releases/tags/<tag>` answer
 * @returns {Map<string, object>} By file name: `{ name, size, sha256, updatedAt, url }`;
 *   `sha256` is null when GitHub gives no digest
 */
export function parseRelease(release) {
	let files = new Map();

	for (let asset of Array.isArray(release?.assets) ? release.assets : []) {
		if (asset?.state && asset.state !== 'uploaded') {
			continue;
		}

		let [algorithm, hex] = String(asset.digest ?? '').split(':');

		files.set(asset.name, {
			name: asset.name,
			size: asset.size,
			sha256: algorithm === 'sha256' && SHA256.test(hex) ? hex : null,
			updatedAt: asset.updated_at ?? null,
			url: asset.browser_download_url,
		});
	}

	return files;
}

/**
 * Pairs each catalog pack with its release file. The mapping (an archive's
 * part of `packs` in mapping.json) repairs what the catalog gets wrong:
 * `renamed` gives the release file of a catalog key whose URL names a file
 * the release lacks, `unlisted` names release files to take although no
 * catalog entry lists them.
 *
 * @param {object[]} packs - From parseCatalog()
 * @param {Map<string, object>} files - From parseRelease()
 * @param {object} archive - The archive, from ARCHIVES
 * @param {{ renamed?: Object<string, { file: string }>, unlisted?: string[] }} [mapping] - The archive's mapping
 * @returns {{ packs: object[], blockers: object[], notes: object[] }} The
 *   packs with their release file as `release` (and the catalog's file name
 *   as `catalogFile` where the mapping renamed it, `unlisted: true` where no
 *   entry lists it); a blocker for each pack that has no file; and notes on
 *   release files no pack takes and on mapping entries no longer needed
 */
export function matchRelease(packs, files, archive, mapping = {}) {
	let renamed = mapping.renamed ?? {};
	let matched = [];
	let blockers = [];
	let notes = [];
	let taken = new Set();
	let blocker = (pack, kind, detail, extra) => blockers.push({ archive: archive.name, pack, kind, detail, ...extra });
	let note = (pack, kind, detail) => notes.push({ archive: archive.name, pack, kind, detail });

	let take = (pack, name) => {
		let release = files.get(name);

		if (taken.has(name)) {
			blocker(pack.key, 'duplicate-file', `\`${name}\` is already taken by another pack`);
		} else if (!release.sha256) {
			blocker(pack.key, 'no-digest', `GitHub gives no SHA-256 for \`${name}\``);
		} else if (!allowedUrl(release.url)) {
			blocker(pack.key, 'host-not-allowed', `the release's download URL is not on GitHub: ${release.url}`);
		} else {
			taken.add(name);
			matched.push({ ...pack, file: name, release, ...name !== pack.file && { catalogFile: pack.file } });
		}
	};

	for (let pack of packs) {
		let mapped = renamed[pack.key]?.file;

		if (!allowedUrl(pack.url)) {
			blocker(pack.key, 'host-not-allowed', `\`url\` is not on GitHub: ${pack.url}`);
		} else if (!pack.file) {
			blocker(pack.key, 'foreign-url', `\`url\` is not a file of the ${archive.tag} release of ${archive.repo}: ${pack.url}`);
		} else if (files.has(pack.file)) {
			if (mapped) {
				note(pack.key, 'mapping-unneeded', 'the catalog\'s URL works now, so its `renamed` entry in mapping.json can go');
			}

			take(pack, pack.file);
		} else if (!mapped) {
			// The catalog key often names the file the URL misspells.
			let candidate = files.has(pack.key) ? pack.key : null;

			blocker(pack.key, 'dead-url', `the release has no file \`${pack.file}\``, candidate && { candidate });
		} else if (!files.has(mapped)) {
			blocker(pack.key, 'mapping-stale', `mapping.json renames it to \`${mapped}\`, which the release does not hold either`);
		} else {
			take(pack, mapped);
		}
	}

	for (let name of mapping.unlisted ?? []) {
		if (taken.has(name)) {
			note(name, 'mapping-unneeded', 'a catalog entry lists it now, so its `unlisted` entry in mapping.json can go');
		} else if (!files.has(name)) {
			blocker(name, 'mapping-stale', 'mapping.json lists it as unlisted, but the release does not hold it');
		} else {
			take({ key: name, url: files.get(name).url, file: name, description: null, base: [], types: [], size: null, thumb: null, unlisted: true }, name);
		}
	}

	for (let name of [...files.keys()].filter(name => !taken.has(name)).sort()) {
		note(null, 'unlisted-file', `the release holds \`${name}\`, which neither the catalog nor mapping.json lists`);
	}

	return { packs: matched, blockers, notes };
}


//  _   _ _____ _____ ____
// | | | |_   _|_   _|  _ \
// | |_| | | |   | | | |_) |
// |  _  | | |   | | |  __/
// |_| |_| |_|   |_| |_|
//

/**
 * Requests a URL, following redirects by hand so every hop is checked
 * against ALLOWED_HOSTS.
 *
 * @param {string} url - The URL
 * @param {object} options
 * @param {Function} options.fetch - The fetch implementation
 * @param {object} [options.headers] - Request headers, sent to api.github.com only
 * @returns {Promise<Response>} The final response, whatever its status
 */
export async function request(url, { fetch, headers = {} }) {
	let current = url;

	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (!allowedUrl(current)) {
			throw new Error(`refused to request ${current}: not on GitHub`);
		}

		let response = await fetch(current, {
			redirect: 'manual',
			headers: new URL(current).hostname === 'api.github.com' ? headers : {},
		});

		if (response.status < 300 || response.status >= 400) {
			return response;
		}

		let location = response.headers.get('location');

		await response.body?.cancel();

		if (!location) {
			throw new Error(`${current} answered ${response.status} without a location`);
		}

		current = new URL(location, current).href;
	}

	throw new Error(`${url}: more than ${MAX_REDIRECTS} redirects`);
}

async function readText(url, options) {
	let response = await request(url, options);

	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`${url} answered ${response.status}`);
	}

	return response.text();
}

/**
 * Reads one archive's catalog and release.
 *
 * @param {object} archive - The archive, from ARCHIVES
 * @param {object} options
 * @param {Function} options.fetch - The fetch implementation
 * @param {string} [options.token] - A GitHub token, only to raise the API's rate limit
 * @param {object} [options.mapping] - The archive's part of `packs` in mapping.json
 * @returns {Promise<{ archive: object, catalogSha256: string|null, packs: object[], blockers: object[], notes: object[] }>}
 */
export async function readArchive(archive, { fetch, token, mapping }) {
	let headers = { 'accept': 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...token && { authorization: `Bearer ${token}` } };
	let blocker = (kind, detail) => ({ archive: archive.name, pack: null, kind, detail });
	let catalogUrl = `https://raw.githubusercontent.com/${archive.repo}/main/community_packs.json`;
	let releaseUrl = `https://api.github.com/repos/${archive.repo}/releases/tags/${encodeURIComponent(archive.tag)}`;

	let [catalogBody, releaseBody] = await Promise.allSettled([
		readText(catalogUrl, { fetch }),
		readText(releaseUrl, { fetch, headers }),
	]);

	let blockers = [];

	if (catalogBody.status === 'rejected') {
		blockers.push(blocker('catalog-unreachable', catalogBody.reason.message));
	}

	if (releaseBody.status === 'rejected') {
		blockers.push(blocker('release-unreachable', releaseBody.reason.message));
	}

	if (blockers.length) {
		return { archive, catalogSha256: null, packs: [], blockers, notes: [] };
	}

	let catalog = parseCatalog(catalogBody.value, archive);
	let files;

	try {
		files = parseRelease(JSON.parse(releaseBody.value));
	} catch (error) {
		return { archive, catalogSha256: null, packs: [], blockers: [...catalog.blockers, blocker('release-invalid', error.message)], notes: [] };
	}

	let matched = matchRelease(catalog.packs, files, archive, mapping);

	return {
		archive,
		catalogSha256: createHash('sha256').update(catalogBody.value).digest('hex'),
		packs: matched.packs,
		blockers: [...catalog.blockers, ...matched.blockers],
		notes: matched.notes,
	};
}


//   ____           _
//  / ___|__ _  ___| |__   ___
// | |   / _` |/ __| '_ \ / _ \
// | |__| (_| | (__| | | |  __/
//  \____\__,_|\___|_| |_|\___|
//

/**
 * The path a zip is cached under.
 *
 * @param {string} cacheDir - The cache folder
 * @param {string} sha256 - The zip's SHA-256
 * @returns {string} The path
 */
export function cachePath(cacheDir, sha256) {
	return join(cacheDir, `${sha256}.zip`);
}

/**
 * Makes sure a pack's zip is in the cache. A cached zip of the right size is
 * trusted: it was hashed when it was written. A new one is hashed while it
 * downloads and kept only when hash and size are the release's.
 *
 * @param {object} pack - A pack from readArchive(), with its `release`
 * @param {object} options
 * @param {string} options.cacheDir - The cache folder
 * @param {Function} options.fetch - The fetch implementation
 * @returns {Promise<{ path: string, downloaded: boolean }>} The cached zip
 */
export async function download(pack, { cacheDir, fetch }) {
	let { sha256, size, url } = pack.release;
	let path = cachePath(cacheDir, sha256);

	if (statSync(path, { throwIfNoEntry: false })?.size === size) {
		return { path, downloaded: false };
	}

	mkdirSync(cacheDir, { recursive: true });

	let partial = `${path}.part`;
	let response = await request(url, { fetch });

	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw new Error(`${url} answered ${response.status}`);
	}

	let hash = createHash('sha256');
	let received = 0;
	let count = new Transform({
		transform(chunk, encoding, callback) {
			received += chunk.length;

			if (received > size) {
				callback(new Error(`${pack.release.name} is larger than the release's ${size} bytes`));
				return;
			}

			hash.update(chunk);
			callback(null, chunk);
		},
	});

	try {
		await pipeline(Readable.fromWeb(response.body), count, createWriteStream(partial));

		let actual = hash.digest('hex');

		if (received !== size || actual !== sha256) {
			throw new Error(`${pack.release.name}: got ${received} bytes with SHA-256 ${actual}, the release says ${size} bytes with ${sha256}`);
		}

		renameSync(partial, path);
	} finally {
		rmSync(partial, { force: true });
	}

	return { path, downloaded: true };
}

/**
 * Removes the cached zips no pack needs any more, and leftovers of
 * interrupted downloads. Touches only files named like the cache's own.
 *
 * @param {string} cacheDir - The cache folder
 * @param {Iterable<string>} keep - The SHA-256 of the zips to keep
 * @returns {string[]} The removed file names
 */
export function pruneCache(cacheDir, keep) {
	let wanted = new Set(keep);
	let removed = [];

	if (!statSync(cacheDir, { throwIfNoEntry: false })?.isDirectory()) {
		return removed;
	}

	for (let name of readdirSync(cacheDir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name)) {
		let match = /^([0-9a-f]{64})\.zip(\.part)?$/.exec(name);

		if (match && (match[2] || !wanted.has(match[1]))) {
			rmSync(join(cacheDir, name));
			removed.push(name);
		}
	}

	return removed;
}


//  ____                _ _
// |  _ \ ___  __ _  __| (_)_ __   __ _
// | |_) / _ \/ _` |/ _` | | '_ \ / _` |
// |  _ <  __/ (_| | (_| | | | | | (_| |
// |_| \_\___|\__,_|\__,_|_|_| |_|\__, |
//                                |___/
//

/**
 * Reads both archives and makes sure every pack's zip is in the cache.
 * Removes the cached zips that are no longer needed, unless a source failed:
 * then the old zips may still be the only copy the report can point to.
 *
 * @param {object} options
 * @param {string} options.cacheDir - The cache folder
 * @param {Function} [options.fetch] - The fetch implementation
 * @param {string} [options.token] - A GitHub token, only for the API's rate limit
 * @param {object} [options.mapping] - mapping.json, parsed
 * @param {object[]} [options.archives] - Defaults to ARCHIVES
 * @param {Function} [options.log] - Called with a line of progress
 * @returns {Promise<{ archives: object[], packs: object[], blockers: object[], notes: object[] }>}
 *   `archives`: `{ name, license, repo, tag, catalogSha256 }`; `packs`: each
 *   with `archive` (the name) and `zip` (the cached path)
 */
export async function readSources({ cacheDir, fetch = globalThis.fetch, token, mapping, archives = ARCHIVES, log = () => {} }) {
	let result = { archives: [], packs: [], blockers: [], notes: [] };

	for (let archive of archives) {
		let read = await readArchive(archive, { fetch, token, mapping: mapping?.packs?.[archive.name] });

		log(`${archive.name}: ${read.packs.length} packs, ${read.blockers.length} blockers`);
		result.archives.push({ ...archive, catalogSha256: read.catalogSha256 });
		result.blockers.push(...read.blockers);
		result.notes.push(...read.notes);

		for (let pack of read.packs) {
			try {
				let { path, downloaded } = await download(pack, { cacheDir, fetch });

				if (downloaded) {
					log(`  downloaded ${pack.key} (${Math.round(pack.release.size / 1e6)} MB)`);
				}

				result.packs.push({ ...pack, archive: archive.name, zip: path });
			} catch (error) {
				result.blockers.push({ archive: archive.name, pack: pack.key, kind: 'download-failed', detail: error.message });
			}
		}
	}

	if (!result.blockers.some(blocker => ['catalog-unreachable', 'catalog-invalid', 'release-unreachable', 'release-invalid', 'download-failed'].includes(blocker.kind))) {
		let removed = pruneCache(cacheDir, result.packs.map(pack => pack.release.sha256));

		if (removed.length) {
			log(`removed ${removed.length} zips from the cache that no pack needs any more`);
		}
	}

	return result;
}
