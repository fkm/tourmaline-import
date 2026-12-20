// NPM Dependencies
import { describe, expect, it } from 'vitest';

// Local Dependencies
import { checkFitting, objVertices, readFitting } from '../../src/plan/fitting.js';


const fitting = (lines, header = 'basemesh hm08\nobj_file hair.obj\n') => `# a comment\nuuid 1234\n${header}x_scale 5399 11998 1.3980\nverts 0\n${lines.join('\n')}\n`;
const obj = count => `# OBJ\n${'v 0 0 0\n'.repeat(count)}vt 0 0\nf 1 2 3\n`;

describe('readFitting', () => {
	it('reads the header, the vertex lines and every base vertex named', () => {
		let read = readFitting(fitting(['1 2 3 0.5 0.3 0.2 0 0 0', '17', '4 5 6 1 0 0 0.1 0.2 0.3']));

		expect(read).toEqual({ basemesh: 'hm08', objFile: 'hair.obj', hasVerts: true, vertexLines: 3, malformed: 0, references: [5399, 11998, 1, 2, 3, 17, 4, 5, 6] });
	});

	it('keeps the block open past keyword lines, closes it at delete_verts', () => {
		let read = readFitting('basemesh hm08\nverts 0\nmaterial shoes.mhmat\nvertexboneweights_file shoes.mhw\n1\n2\ndelete_verts\n10 - 20\n');

		expect(read).toMatchObject({ vertexLines: 2, malformed: 0, references: [1, 2] });
	});

	it('takes Windows line breaks', () => {
		expect(readFitting('basemesh hm08\r\nverts 0\r\n1\r\n').basemesh).toBe('hm08');
	});

	it('counts lines that are neither 1 nor 9 numbers', () => {
		expect(readFitting(fitting(['1 2 3 0.5 0.5 0']))).toMatchObject({ vertexLines: 0, malformed: 1 });
	});
});

describe('objVertices', () => {
	it('counts the `v` lines only', () => {
		expect(objVertices(obj(3))).toBe(3);
		expect(objVertices('vn 0 0 1\nvt 0 0\n')).toBe(0);
	});
});

describe('checkFitting', () => {
	it('passes a file that fits', () => {
		expect(checkFitting(fitting(['1', '2']), obj(2))).toEqual([]);
	});

	it('names references past the base mesh, as in fkm/jasper-pilot#411', () => {
		expect(checkFitting(fitting(['19157', '19158 19555 3 0.3 0.3 0.4 0 0 0']), obj(2))).toEqual(['2 vertex references lie outside hm08\'s 19158 vertices (up to 19555)']);
	});

	it('names a count that differs from the OBJ\'s, and a missing OBJ', () => {
		expect(checkFitting(fitting(['1', '2', '3']), obj(2))).toEqual(['3 vertex lines, but its OBJ has 2 vertices']);
		expect(checkFitting(fitting(['1']), null)).toEqual(['its OBJ `hair.obj` is not among the asset\'s files']);
	});

	it('says what it could not check', () => {
		expect(checkFitting(fitting(['1'], 'basemesh extended\n'), obj(1))).toEqual(['base mesh `extended` is unknown here, so its vertex references are not checked']);
		expect(checkFitting(fitting(['1'], ''), obj(1))).toEqual(['names no base mesh, so its vertex references are not checked']);
	});

	it('knows a withdrawn placeholder is no fitting file', () => {
		expect(checkFitting('sorry', null)).toEqual(['no `verts` block: not a fitting file']);
	});
});
