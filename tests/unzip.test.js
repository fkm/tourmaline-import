// Node Dependencies
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

// NPM Dependencies
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Local Dependencies
import { checkName, extract, extractOnce, LIMITS, pruneExtracted, ZipRejected } from '../src/unzip.js';


// Writes a zip byte by byte, so a test can craft what no zip library would:
// climbing names, symlinks, encrypted flags and sizes that lie.
//
// entry: { name, data = '', deflate = false, mode, unix = true, encrypted, declaredSize }
function zipBytes(entries) {
	let locals = [];
	let centrals = [];
	let offset = 0;

	for (let entry of entries) {
		let name = Buffer.from(entry.name, 'utf8');
		let data = Buffer.from(entry.data ?? '');
		// Traditional encryption puts a 12-byte header before the data.
		let stored = Buffer.concat([Buffer.alloc(entry.encrypted ? 12 : 0), entry.deflate ? deflateRawSync(data) : data]);
		let flags = 0x800 | (entry.encrypted ? 1 : 0);
		let method = entry.deflate ? 8 : 0;
		let size = entry.declaredSize ?? data.length;
		let mode = entry.mode ?? (entry.name.endsWith('/') ? 0o040755 : 0o100644);

		let local = Buffer.alloc(30);

		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(flags, 6);
		local.writeUInt16LE(method, 8);
		local.writeUInt32LE(crc32(data), 14);
		local.writeUInt32LE(stored.length, 18);
		local.writeUInt32LE(size, 22);
		local.writeUInt16LE(name.length, 26);

		let central = Buffer.alloc(46);

		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(((entry.unix ?? true) ? 3 : 0) << 8 | 20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(flags, 8);
		central.writeUInt16LE(method, 10);
		central.writeUInt32LE(crc32(data), 16);
		central.writeUInt32LE(stored.length, 20);
		central.writeUInt32LE(size, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(((entry.unix ?? true) ? mode << 16 : 0) >>> 0, 38);
		central.writeUInt32LE(offset, 42);

		locals.push(local, name, stored);
		centrals.push(central, name);
		offset += local.length + name.length + stored.length;
	}

	let directory = Buffer.concat(centrals);
	let end = Buffer.alloc(22);

	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);

	return Buffer.concat([...locals, directory, end]);
}

let dir;
let count = 0;

function zipFile(entries) {
	let path = join(dir, `${++count}.zip`);

	writeFileSync(path, zipBytes(entries));

	return path;
}

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sync-unzip-'));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});


describe('checkName', () => {
	it('accepts ordinary paths', () => {
		expect(checkName('assets/clothes/Shirt 01/shirt.mhclo')).toBe(null);
		expect(checkName('assets/')).toBe(null);
		expect(checkName('..hidden/file')).toBe(null);
	});

	it('refuses absolute, climbing, empty and control-character paths', () => {
		expect(checkName('')).toMatch('empty');
		expect(checkName('/etc/passwd')).toMatch('absolute');
		expect(checkName('C:/x')).toMatch('absolute');
		expect(checkName('a/../../x')).toMatch('..');
		expect(checkName('a//b')).toMatch('empty');
		expect(checkName('a/./b')).toMatch('empty');
		expect(checkName('a\u0000b')).toMatch('control');
	});
});


describe('extract', () => {
	let dest = () => join(dir, 'out');

	it('extracts files and folders, implied folders too', async () => {
		let zip = zipFile([
			{ name: 'pack/' },
			{ name: 'pack/readme.txt', data: 'hello' },
			{ name: 'pack/assets/hair/hair.mhclo', data: 'x'.repeat(5000), deflate: true },
			{ name: 'other/file.txt', data: 'from a zip made elsewhere', unix: false },
		]);

		let { files } = await extract(zip, dest());

		expect(files).toEqual([
			{ path: 'pack/readme.txt', size: 5 },
			{ path: 'pack/assets/hair/hair.mhclo', size: 5000 },
			{ path: 'other/file.txt', size: 25 },
		]);
		expect(readFileSync(join(dest(), 'pack/assets/hair/hair.mhclo'), 'utf8')).toBe('x'.repeat(5000));
		expect(existsSync(`${dest()}.part`)).toBe(false);
	});

	it.each([
		['a climbing path', [{ name: 'a/../../evil.txt', data: 'x' }], 'invalid relative path'],
		['an absolute path', [{ name: '/tmp/evil.txt', data: 'x' }], 'absolute path'],
		['a symlink', [{ name: 'link', data: '/etc/passwd', mode: 0o120777 }], 'neither a file nor a folder'],
		['a device', [{ name: 'dev', mode: 0o020644 }], 'neither a file nor a folder'],
		['an encrypted entry', [{ name: 'secret.txt', data: 'x', encrypted: true }], 'encrypted'],
		['a duplicate name', [{ name: 'a.txt', data: 'x' }, { name: 'a.txt', data: 'y' }], 'occurs twice'],
		['a file over a folder', [{ name: 'a/b.txt', data: 'x' }, { name: 'a', data: 'y' }], 'EEXIST'],
		['a control character', [{ name: 'a\u0001.txt', data: 'x' }], 'control character'],
	])('rejects %s and leaves nothing behind', async (label, entries, message) => {
		let error = await extract(zipFile(entries), dest()).catch(caught => caught);

		expect(error).toBeInstanceOf(ZipRejected);
		expect(error.message).toContain(message);
		expect(readdirSync(dir).filter(name => !name.endsWith('.zip'))).toEqual([]);
	});

	it('rejects a bomb by its inflated bytes, whatever the header says', async () => {
		let zeros = Buffer.alloc(4 * 1024 ** 2);
		let limits = { ...LIMITS, fileBytes: 1024 ** 2 };

		await expect(extract(zipFile([{ name: 'bomb', data: zeros, deflate: true }]), dest(), { limits })).rejects.toThrow('bytes inflated');
		await expect(extract(zipFile([{ name: 'bomb', data: zeros, deflate: true, declaredSize: 10 }]), dest(), { limits })).rejects.toBeInstanceOf(ZipRejected);
		expect(existsSync(`${dest()}.part`)).toBe(false);
	});

	it('rejects a file that inflates too far, only past ratioFrom', async () => {
		let zeros = Buffer.alloc(2 * 1024 ** 2);

		await expect(extract(zipFile([{ name: 'z', data: zeros, deflate: true }]), dest())).rejects.toThrow('inflates more than');
		await expect(extract(zipFile([{ name: 'z', data: Buffer.alloc(1024 ** 2), deflate: true }]), dest())).resolves.toMatchObject({ files: [{ size: 1024 ** 2 }] });
	});

	it('rejects too many bytes in all and too many entries', async () => {
		let three = [1, 2, 3].map(n => ({ name: `${n}.txt`, data: 'x'.repeat(100) }));

		await expect(extract(zipFile(three), dest(), { limits: { ...LIMITS, totalBytes: 250 } })).rejects.toThrow('in all');
		await expect(extract(zipFile(three), dest(), { limits: { ...LIMITS, entries: 2 } })).rejects.toThrow('entries');
	});

	it('rejects a file that is no zip', async () => {
		let path = join(dir, 'broken.zip');

		writeFileSync(path, 'not a zip');
		await expect(extract(path, dest())).rejects.toBeInstanceOf(ZipRejected);
	});
});


describe('extractOnce and pruneExtracted', () => {
	it('extracts into a folder named by SHA-256, once', async () => {
		let extractedDir = join(dir, 'extracted');
		let sha = 'a'.repeat(64);
		let zip = zipFile([{ name: 'a.txt', data: 'x' }]);

		expect(await extractOnce(zip, sha, extractedDir)).toEqual({ dir: join(extractedDir, sha), extracted: true });
		rmSync(zip);
		expect(await extractOnce(zip, sha, extractedDir)).toEqual({ dir: join(extractedDir, sha), extracted: false });
	});

	it('prunes only its own folders that are not kept', () => {
		let keep = 'a'.repeat(64);
		let drop = 'b'.repeat(64);

		for (let name of [keep, drop, `${keep}.part`, 'notes']) {
			mkdirSync(join(dir, name));
		}

		expect(pruneExtracted(dir, [keep]).sort()).toEqual([`${keep}.part`, drop].sort());
		expect(readdirSync(dir).sort()).toEqual([keep, 'notes']);
		expect(pruneExtracted(join(dir, 'missing'), [])).toEqual([]);
	});
});
