// Local Dependencies
import { describeRow } from '../report.js';


//  _                                  ____                       _
// | |    ___  __ _  __ _  ___ _   _  |  _ \ ___ _ __   ___  _ __| |_
// | |   / _ \/ _` |/ _` |/ __| | | | | |_) / _ \ '_ \ / _ \| '__| __|
// | |__|  __/ (_| | (_| | (__| |_| | |  _ <  __/ |_) | (_) | |  | |_
// |_____\___|\__, |\__,_|\___|\__, | |_| \_\___| .__/ \___/|_|   \__|
//            |___/            |___/            |_|
//
// The legacy check's report: a Markdown summary to read and a JSON detail
// that legacy-apply applies whole or not at all. Pure.

// 3: an in-catalog skip names its holder.
// 4: `belongsTo` is a list of archive keys.
export const LEGACY_REPORT_VERSION = 4;

const code = text => `\`${String(text).replace(/`/g, '\'')}\``;
const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

function table(header, rows) {
	return rows.length ? [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map(row => `| ${row.map(cell).join(' | ')} |`)] : ['None.'];
}

function section(title, lines) {
	return ['', `## ${title}`, '', ...lines];
}

/**
 * The JSON report: everything legacy-apply needs, and what it checks first.
 *
 * @param {object} input
 * @param {string} input.name - The report's name
 * @param {object} input.inputs - `{ assetsJson: { path, sha256 }, mirror }`
 * @param {string} input.databaseDigest - From digestState() of the database
 * @param {string[]} input.blockers - Why the report cannot be applied
 * @param {object} input.plan - From planLegacy()
 * @param {string} [input.created] - ISO time, now unless given
 * @returns {object} The report
 */
export function buildLegacyReport({ name, inputs, databaseDigest, blockers, plan, created = new Date().toISOString() }) {
	return {
		version: LEGACY_REPORT_VERSION,
		kind: 'legacy',
		name,
		created,
		inputs,
		database: { sha256: databaseDigest },
		blockers,
		filled: plan.filled,
		skipped: plan.skipped,
		files: plan.files,
		ambiguous: plan.ambiguous,
		unverified: plan.unverified,
		rows: plan.rows,
	};
}

/**
 * The summary as Markdown.
 *
 * @param {object} report - From buildLegacyReport()
 * @returns {string} The Markdown
 */
export function renderLegacySummary(report) {
	let { rows, blockers } = report;
	let of = (entity, action) => rows.filter(row => row.entity === entity && row.action === action);
	let reasons = Map.groupBy(report.skipped, entry => entry.reason.replace(/, in .*$/, '').replace(/ of .*$/, ''));
	let lines = [
		`# Legacy import check (${report.created.slice(0, 10)})`,
		'',
		blockers.length
			? `**${blockers.length} blockers: this report cannot be applied.**`
			: rows.length
				? '**No blockers.** `npm run legacy-apply` applies this report as a whole.'
				: '**Nothing to add:** the catalog has everything `assets.json` can give.',
		'',
		`\`assets.json\` ${code(report.inputs.assetsJson.sha256.slice(0, 12))}, download ${code(report.inputs.mirror)}. Database digest ${code(report.database.sha256.slice(0, 12))}.`,
	];

	if (blockers.length) {
		lines.push(...section('Blockers', blockers.map(blocker => `* ${blocker}`)));
	}

	lines.push(...section('Counts', [
		...table(['', 'Rows'], [
			['Assets added, not verified', String(of('asset', 'create').length)],
			['Assets filled in', String(of('asset', 'update').length)],
			['Authors added, not verified', String(of('author', 'create').length)],
			['Authors given their uid', String(of('author', 'update').length)],
			['Tags added', String(of('tag', 'create').length)],
			['Files stored', String(rows.flatMap(row => row.ops).filter(op => op.op !== 'uuid').length)],
		]),
		'',
		'Fields filled, on assets that have them empty:',
		'',
		...table(['Field', 'Assets'], Object.entries(report.filled).sort((a, b) => b[1] - a[1]).map(([field, count]) => [field, String(count)])),
	]));

	lines.push(...section('Not added', [
		...table(['Reason', 'Entries'], [...reasons].sort((a, b) => b[1].length - a[1].length).map(([reason, list]) => [reason, String(list.length)])),
		'',
		...report.skipped.filter(entry => !entry.reason.startsWith('license')).map(entry => `* ${entry.nid} "${entry.title}": ${entry.reason}`),
	]));

	lines.push(...section('Files left out', report.files.length ? report.files.map(entry => `* ${entry.nid} ${code(entry.file)}: ${entry.reason}`) : ['None.']));

	lines.push(...section('References of models that match several assets', report.ambiguous.length
		? report.ambiguous.map(entry => `* ${entry.nid} "${entry.title}" names "${entry.reference}": ${entry.candidates.map(code).join(', ')}, not linked`)
		: ['None.']));

	for (let entity of ['asset', 'tag', 'author']) {
		let entityRows = rows.filter(row => row.entity === entity);

		if (entityRows.length) {
			lines.push(...section(`Details: ${entity} (${entityRows.length})`, entityRows.map(row => `* ${row.row}. "${row.title}" ${code(row.key)}: ${describeRow(row)}`)));
		}
	}

	return `${lines.join('\n')}\n`;
}
