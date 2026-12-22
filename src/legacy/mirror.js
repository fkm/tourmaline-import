// Node Dependencies
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';


//  __  __ _
// |  \/  (_)_ __ _ __ ___  _ __
// | |\/| | | '__| '__/ _ \| '__|
// | |  | | | |  | | | (_) | |
// |_|  |_|_|_|  |_|  \___/|_|
//
// The local download of the legacy server: `data/<nid>/files/<name>` per
// entry of assets.json, `data/<nid>/asset.json` once the entry is complete,
// and `mirror_discrepancies.json` for the files whose local name is not the
// URL's (see the download's MIRROR.md). Read where it lies; never fetched.

/**
 * The name a file of assets.json has on disk unless the discrepancies say
 * otherwise: the URL's last segment, percent-decoded, spaces kept.
 *
 * @param {string} url - The entry's URL of the file
 * @returns {string} The file name
 */
export function defaultName(url) {
	let name = String(url).split(/[?#]/)[0].split('/').pop();

	try {
		return decodeURIComponent(name);
	} catch {
		return name;
	}
}

/**
 * Opens the download: reads its discrepancies and checks they were made
 * against this assets.json.
 *
 * @param {string} dir - The download's folder
 * @param {string} assetsJsonSha256 - The SHA-256 of the assets.json in use
 * @returns {{ dir: string, discrepancies: object, problem: string|null }} `problem`
 *   says why the download cannot be used
 */
export function openMirror(dir, assetsJsonSha256) {
	let file = join(dir, 'mirror_discrepancies.json');

	if (!existsSync(join(dir, 'data')) || !existsSync(file)) {
		return { dir, discrepancies: { entries: {} }, problem: `${dir} has no data/ folder or no mirror_discrepancies.json` };
	}

	let discrepancies = JSON.parse(readFileSync(file, 'utf8'));
	let problem = discrepancies.assets_json_sha256 === assetsJsonSha256
		? null
		: `the download was made against another assets.json (${String(discrepancies.assets_json_sha256).slice(0, 12)}, this one is ${assetsJsonSha256.slice(0, 12)})`;

	return { dir, discrepancies, problem };
}

/**
 * The files of one entry on disk. A file another key holds with the same
 * bytes (`identical_to`) is left out; one the download lacks is named.
 *
 * @param {object} mirror - From openMirror()
 * @param {string} nid - The entry's nid
 * @param {object} entry - The entry of assets.json
 * @returns {{ complete: boolean, files: { key: string, name: string, path: string }[], missing: string[] }}
 *   `complete` is false when the download never finished the entry
 * @throws {Error} When a file's name leads outside the entry's folder
 */
export function mirrorFiles(mirror, nid, entry) {
	let folder = join(mirror.dir, 'data', String(nid));
	let listed = mirror.discrepancies.entries?.[nid];

	if (!existsSync(join(folder, 'asset.json')) || listed?.complete === false) {
		return { complete: false, files: [], missing: Object.keys(entry.files ?? {}) };
	}

	let files = [];
	let missing = [];

	for (let [key, url] of Object.entries(entry.files ?? {})) {
		let exception = listed?.files?.[key] ?? {};

		if (exception.identical_to) {
			continue;
		}

		let local = Object.hasOwn(exception, 'local') ? exception.local : `files/${defaultName(url)}`;

		if (local === null) {
			missing.push(key);
			continue;
		}

		let path = join(folder, local);

		if (!resolve(path).startsWith(resolve(folder) + sep)) {
			throw new Error(`${nid} ${key}: ${local} lands outside the entry's folder`);
		}

		if (!existsSync(path)) {
			missing.push(key);
			continue;
		}

		files.push({ key, name: basename(local), path });
	}

	return { complete: true, files, missing };
}
