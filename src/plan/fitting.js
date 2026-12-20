// Node Dependencies
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Local Dependencies
import { lower } from './roles.js';


//  _____ _ _   _   _
// |  ___(_) |_| |_(_)_ __   __ _
// | |_  | | __| __| | '_ \ / _` |
// |  _| | | |_| |_| | | | | (_| |
// |_|   |_|\__|\__|_|_| |_|\__, |
//                          |___/
//
// Checks the fitting files (.mhclo, .proxy) without a database: every base
// vertex they name has to exist in their base mesh, and they need one vertex
// line per vertex of their OBJ. A file that fails is a warning in the report,
// never a reason to leave it out: the archive is the source of truth. From
// fkm/jasper-pilot#411, whose hair named vertices past hm08's last.

// Vertices per base mesh, helpers included. Others are not checked.
export const BASE_MESH_VERTICES = { hm08: 19158 };

// Lines that name base vertices outside the `verts` block: `x_scale v1 v2 d`,
// `l_shear_x v1 v2 a b`.
const VERTEX_KEYWORDS = /^([xyz]_scale|[lr]?_?shear_[xyz])$/;

/**
 * Reads a fitting file.
 *
 * @param {string} text - The .mhclo or .proxy
 * @returns {{ basemesh: string|null, objFile: string|null, hasVerts: boolean, vertexLines: number, malformed: number, references: number[] }}
 *   `vertexLines` counts the lines of the `verts` block with 1 or 9 numbers,
 *   `malformed` the others; `references` are all base vertices named. As in
 *   MakeHuman, keyword lines do not end the block (`material` often follows
 *   `verts 0`); only `delete_verts` does.
 */
export function readFitting(text) {
	let fitting = { basemesh: null, objFile: null, hasVerts: false, vertexLines: 0, malformed: 0, references: [] };
	let inVerts = false;

	for (let raw of text.split(/\r?\n/)) {
		let line = raw.trim();

		if (!line || line.startsWith('#')) {
			continue;
		}

		let parts = line.split(/\s+/);

		if (/^[a-z_]/i.test(parts[0])) {
			let keyword = lower(parts[0]);

			if (keyword === 'verts' || keyword === 'vertices') {
				inVerts = true;
				fitting.hasVerts = true;
			} else if (keyword === 'delete_verts') {
				inVerts = false;
			}

			if (keyword === 'basemesh') {
				fitting.basemesh = lower(parts[1]) || null;
			} else if (keyword === 'obj_file') {
				fitting.objFile = parts.slice(1).join(' ') || null;
			} else if (VERTEX_KEYWORDS.test(keyword)) {
				fitting.references.push(...parts.slice(1, 3).map(Number));
			}

			continue;
		}

		if (!inVerts) {
			continue;
		}

		if (parts.length === 1 || parts.length === 9) {
			fitting.vertexLines += 1;
			fitting.references.push(...parts.slice(0, parts.length === 1 ? 1 : 3).map(Number));
		} else {
			fitting.malformed += 1;
		}
	}

	return fitting;
}

/**
 * Counts the vertices of an OBJ.
 *
 * @param {string} text - The OBJ
 * @returns {number} Its `v` lines
 */
export function objVertices(text) {
	return text.match(/^v\s/gm)?.length ?? 0;
}

/**
 * What is wrong with a fitting file.
 *
 * @param {string} text - The .mhclo or .proxy
 * @param {string|null} objText - Its OBJ, or null when the asset lacks it
 * @returns {string[]} The problems, none when it fits
 */
export function checkFitting(text, objText) {
	let fitting = readFitting(text);
	let problems = [];

	if (!fitting.hasVerts) {
		return ['no `verts` block: not a fitting file'];
	}

	let count = BASE_MESH_VERTICES[fitting.basemesh];

	if (!fitting.basemesh) {
		problems.push('names no base mesh, so its vertex references are not checked');
	} else if (!count) {
		problems.push(`base mesh \`${fitting.basemesh}\` is unknown here, so its vertex references are not checked`);
	} else {
		let outside = fitting.references.filter(reference => !Number.isInteger(reference) || reference < 0 || reference >= count);

		if (outside.length) {
			problems.push(`${outside.length} vertex references lie outside ${fitting.basemesh}'s ${count} vertices (up to ${Math.max(...outside.filter(Number.isFinite))})`);
		}
	}

	if (fitting.malformed) {
		problems.push(`${fitting.malformed} lines of the \`verts\` block hold neither 1 nor 9 numbers`);
	}

	if (objText === null) {
		problems.push(`its OBJ \`${fitting.objFile ?? '?'}\` is not among the asset's files`);
	} else if (fitting.vertexLines !== objVertices(objText)) {
		problems.push(`${fitting.vertexLines} vertex lines, but its OBJ has ${objVertices(objText)} vertices`);
	}

	return problems;
}

/**
 * Checks every fitting file of the planned assets.
 *
 * @param {object[]} assets - The planned assets, with their files' `path`
 * @returns {object[]} `{ archiveKey, title, file, problem }` per problem
 */
export function checkFittings(assets) {
	let warnings = [];

	for (let asset of assets) {
		for (let file of asset.files.filter(file => ['mhclo', 'proxy'].includes(file.role))) {
			let text = readFileSync(file.path, 'utf8');
			let objFile = readFitting(text).objFile;
			let obj = asset.files.find(other => other.role === 'obj' && dirname(other.path) === dirname(file.path) && lower(other.name) === lower(objFile));

			for (let problem of checkFitting(text, obj ? readFileSync(obj.path, 'utf8') : null)) {
				warnings.push({ archiveKey: asset.archiveKey, title: asset.title, file: file.archivePath, problem });
			}
		}
	}

	return warnings;
}
