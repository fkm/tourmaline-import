// Node Dependencies
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// NPM Dependencies
import yauzl from 'yauzl';


//  _   _           _
// | | | |_ __  ___(_)_ __
// | | | | '_ \|_  / | '_ \
// | |_| | | | |/ /| | |_) |
//  \___/|_| |_/___|_| .__/
//                   |_|
//
// Extracts a zip safely: someone may hold a grudge. A zip is extracted whole
// or not at all: it goes into `<dest>.part`, which becomes `<dest>` only when
// every entry passed. Rejected are
//
// * paths that are absolute, climb out with `..`, or hold `.`, empty or
//   control-character segments (yauzl itself refuses the first two),
// * symlinks and other entries that are neither file nor folder,
// * encrypted entries and duplicate names,
// * zips over LIMITS, measured on the inflated bytes as they stream, never
//   on what the headers claim.
//
// Imports nothing from Tourmaline.

// Measured on all 102 packs (2026-12-15): at most 904 entries
// (legacy-mh_system), a largest file of 30 MiB, 789 MiB inflated
// (legacy-costume_pack) and a ratio of 176 (a mostly empty Watch.png); .bvh
// poses reach 113. A deflate stream cannot pass about 1030, so the byte
// limits do most of the work against a bomb.
export const LIMITS = {
	// Entries in one zip.
	entries: 10_000,
	// Inflated bytes of one file.
	fileBytes: 512 * 1024 ** 2,
	// Inflated bytes of the whole zip.
	totalBytes: 4 * 1024 ** 3,
	// Inflated to compressed bytes, for a file past `ratioFrom` inflated bytes.
	ratio: 500,
	ratioFrom: 1024 ** 2,
};

/** A zip that fails a check. Its message names the entry and the check. */
export class ZipRejected extends Error {
	constructor(message) {
		super(message);
		this.name = 'ZipRejected';
	}
}

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const UNIX = 3;


//  _____       _        _
// | ____|_ __ | |_ _ __(_) ___  ___
// |  _| | '_ \| __| '__| |/ _ \/ __|
// | |___| | | | |_| |  | |  __/\__ \
// |_____|_| |_|\__|_|  |_|\___||___/
//

/**
 * Checks an entry's name, as yauzl decoded it.
 *
 * @param {string} name - The entry's name; a folder's ends with `/`
 * @returns {string|null} What is wrong with it, or null
 */
export function checkName(name) {
	if (!name) {
		return 'empty name';
	}

	if (/[\u0000-\u001f\u007f]/.test(name)) {
		return 'control character in the name';
	}

	if (name.startsWith('/') || /^[a-z]:/i.test(name)) {
		return 'absolute path';
	}

	let segments = name.replace(/\/$/, '').split('/');

	if (segments.includes('..')) {
		return 'path climbs out with `..`';
	}

	if (segments.some(segment => segment === '' || segment === '.')) {
		return 'empty or `.` path segment';
	}

	return null;
}

/**
 * What an entry is. Only a zip made on Unix stores a file type; any other
 * entry is a folder when its name ends with `/`, else a file.
 *
 * @param {object} entry - A yauzl entry
 * @returns {'file'|'folder'|'other'} The kind
 */
export function entryKind(entry) {
	let type = (entry.externalFileAttributes >>> 16) & S_IFMT;

	if (entry.versionMadeBy >> 8 === UNIX && type) {
		if (type === S_IFDIR) {
			return 'folder';
		}

		return type === S_IFREG && !entry.fileName.endsWith('/') ? 'file' : 'other';
	}

	return entry.fileName.endsWith('/') ? 'folder' : 'file';
}


//  _____      _                  _
// | ____|_  _| |_ _ __ __ _  ___| |_
// |  _| \ \/ / __| '__/ _` |/ __| __|
// | |___ >  <| |_| | | (_| | (__| |_
// |_____/_/\_\\__|_|  \__,_|\___|\__|
//

function openZip(path) {
	return new Promise((done, fail) => {
		yauzl.open(path, { lazyEntries: true, autoClose: true, validateEntrySizes: true, strictFileNames: false }, (error, zip) => error ? fail(error) : done(zip));
	});
}

function readStream(zip, entry) {
	return new Promise((done, fail) => {
		zip.openReadStream(entry, (error, stream) => error ? fail(error) : done(stream));
	});
}

/**
 * Extracts a zip into a folder that must not exist yet.
 *
 * @param {string} zipPath - The zip
 * @param {string} dest - The folder to create
 * @param {object} [options]
 * @param {object} [options.limits] - Defaults to LIMITS
 * @returns {Promise<{ files: { path: string, size: number }[] }>} The files,
 *   by their path in the zip
 * @throws {ZipRejected} When an entry fails a check; nothing is left behind
 */
export async function extract(zipPath, dest, { limits = LIMITS } = {}) {
	let part = `${dest}.part`;
	let root = resolve(part);
	let files = [];
	let seen = new Set();
	let total = 0;
	let zip;

	rmSync(part, { recursive: true, force: true });
	mkdirSync(part, { recursive: true });

	let reject = message => {
		throw new ZipRejected(message);
	};

	let handle = async entry => {
		let name = entry.fileName;
		let problem = checkName(name);
		let kind = entryKind(entry);
		let path = name.replace(/\/$/, '');

		if (problem) {
			reject(`${name}: ${problem}`);
		}

		if (kind === 'other') {
			reject(`${name}: neither a file nor a folder (a symlink?)`);
		}

		if (entry.isEncrypted()) {
			reject(`${name}: encrypted`);
		}

		if (seen.has(path)) {
			reject(`${name}: the name occurs twice`);
		}

		seen.add(path);

		if (seen.size > limits.entries) {
			reject(`more than ${limits.entries} entries`);
		}

		let target = resolve(root, ...path.split('/'));

		if (!target.startsWith(root + sep)) {
			reject(`${name}: lands outside the folder`);
		}

		if (kind === 'folder') {
			mkdirSync(target, { recursive: true });
			return;
		}

		mkdirSync(dirname(target), { recursive: true });

		let size = 0;
		let count = new Transform({
			transform(chunk, encoding, callback) {
				size += chunk.length;
				total += chunk.length;

				if (size > limits.fileBytes) {
					callback(new ZipRejected(`${name}: more than ${limits.fileBytes} bytes inflated`));
				} else if (total > limits.totalBytes) {
					callback(new ZipRejected(`more than ${limits.totalBytes} bytes inflated in all`));
				} else if (size > limits.ratioFrom && size > limits.ratio * Math.max(entry.compressedSize, 1)) {
					callback(new ZipRejected(`${name}: inflates more than ${limits.ratio} times`));
				} else {
					callback(null, chunk);
				}
			},
		});

		// `wx` fails on an existing path, so nothing is ever written through
		// something the zip created before.
		let file = await open(target, 'wx', 0o644);

		await pipeline(await readStream(zip, entry), count, file.createWriteStream());
		files.push({ path, size });
	};

	try {
		zip = await openZip(zipPath);

		if (zip.entryCount > limits.entries) {
			reject(`${zip.entryCount} entries, more than ${limits.entries}`);
		}

		await new Promise((done, fail) => {
			zip.on('error', fail);
			zip.on('end', done);
			zip.on('entry', entry => handle(entry).then(() => zip.readEntry(), fail));
			zip.readEntry();
		});

		rmSync(dest, { recursive: true, force: true });
		renameSync(part, dest);

		return { files };
	} catch (error) {
		zip?.close();
		rmSync(part, { recursive: true, force: true });

		throw error instanceof ZipRejected ? error : new ZipRejected(error.message);
	}
}


//  _____      _                  _           _
// | ____|_  _| |_ _ __ __ _  ___| |_ ___  __| |
// |  _| \ \/ / __| '__/ _` |/ __| __/ _ \/ _` |
// | |___ >  <| |_| | | (_| | (__| ||  __/ (_| |
// |_____/_/\_\\__|_|  \__,_|\___|\__\___|\__,_|
//

/**
 * Extracts a zip into `<extractedDir>/<sha256>`, unless an earlier run did:
 * a folder there is complete, because extract() renames it into place last.
 *
 * @param {string} zipPath - The zip
 * @param {string} sha256 - Its SHA-256
 * @param {string} extractedDir - The folder of all extractions
 * @param {object} [options] - Passed to extract()
 * @returns {Promise<{ dir: string, extracted: boolean }>} The folder, and whether this call extracted it
 */
export async function extractOnce(zipPath, sha256, extractedDir, options) {
	let dir = join(extractedDir, sha256);

	if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
		return { dir, extracted: false };
	}

	mkdirSync(extractedDir, { recursive: true });
	await extract(zipPath, dir, options);

	return { dir, extracted: true };
}

/**
 * Removes the extractions no pack needs any more, and leftovers of
 * interrupted ones. Touches only folders named like extractOnce()'s.
 *
 * @param {string} extractedDir - The folder of all extractions
 * @param {Iterable<string>} keep - The SHA-256 of the zips to keep
 * @returns {string[]} The removed folder names
 */
export function pruneExtracted(extractedDir, keep) {
	let wanted = new Set(keep);
	let removed = [];

	if (!statSync(extractedDir, { throwIfNoEntry: false })?.isDirectory()) {
		return removed;
	}

	for (let entry of readdirSync(extractedDir, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
		let match = /^([0-9a-f]{64})(\.part)?$/.exec(entry.name);

		if (match && (match[2] || !wanted.has(match[1]))) {
			rmSync(join(extractedDir, entry.name), { recursive: true, force: true });
			removed.push(entry.name);
		}
	}

	return removed;
}
