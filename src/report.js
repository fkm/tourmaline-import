// Local Dependencies
import { diffSnapshots, mergeSnapshot } from './compare.js';


//  ____                       _
// |  _ \ ___ _ __   ___  _ __| |_
// | |_) / _ \ '_ \ / _ \| '__| __|
// |  _ <  __/ |_) | (_) | |  | |_
// |_| \_\___| .__/ \___/|_|   \__|
//           |_|
//
// The check's report: a Markdown summary to read, a JSON detail that
// sync-apply applies whole or not at all, and the list of open legacy matches
// to hand to the community. Pure. The summary leads with what stops the sync
// (blockers), then what could hurt: what the archives no longer hold, the
// files assets lose and how many assets each field change touches; then the
// counts; the details come last.

// 5: the placeholder warnings follow what the sync keeps from the database.
// 6: `belongsTo` is a list of archive keys.
export const REPORT_VERSION = 6;

const LABELS = {
	authorKey: 'author',
	legacyCompatibility: 'legacy compatibility',
	legacyCreated: 'legacy created date',
	legacyChanged: 'legacy changed date',
	coreAsset: 'core asset',
	missingReferences: 'missing references',
	belongsTo: 'belongs to',
};

const SHOWN = 4;
const LONGEST = 60;

const quote = text => `"${text}"`;
const code = text => `\`${String(text).replace(/`/g, '\'')}\``;

// A table cell has no pipe and no line break.
const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

function show(value) {
	if (value === null || value === undefined || value === '') {
		return 'none';
	}

	let text = String(value);

	return quote(text.length > LONGEST ? `${text.slice(0, LONGEST)}...` : text);
}

const labelOf = item => (typeof item === 'object' ? `${item.key}${item.weight === null ? '' : ` (${item.weight})`}` : String(item));

function list(items) {
	let shown = items.slice(0, SHOWN).map(item => quote(labelOf(item))).join(', ');

	return items.length > SHOWN ? `${shown} and ${items.length - SHOWN} more` : shown;
}

function describeList(label, db, archive) {
	let [before, after] = [db.map(labelOf), archive.map(labelOf)];
	let added = archive.filter(item => !before.includes(labelOf(item)));
	let removed = db.filter(item => !after.includes(labelOf(item)));
	let parts = [added.length > 0 && `added ${list(added)}`, removed.length > 0 && `removed ${list(removed)}`].filter(Boolean);

	return `${label}: ${parts.join(', ')}`;
}

function describeChange({ field, db, archive }) {
	let label = LABELS[field] ?? field;

	if (field === 'picture') {
		return archive ? 'picture added' : 'picture removed';
	}

	return Array.isArray(archive)
		? describeList(label, db ?? [], archive)
		: `${label}: ${show(db)} to ${show(archive)}`;
}

function describeOps(ops) {
	let count = op => ops.filter(candidate => candidate.op === op).length;

	return [
		[count('add'), 'added'],
		[count('replace'), 'replaced'],
		[count('remove'), 'removed'],
		[count('relabel'), 'moved'],
		[count('uuid'), 'given a UUID'],
	].filter(([number]) => number > 0).map(([number, what]) => `${number} ${number === 1 ? 'file' : 'files'} ${what}`).join(', ');
}

/**
 * A row in plain words.
 *
 * @param {object} row - A row from compareStates()
 * @returns {string} What changes
 */
export function describeRow({ entity, action, from, gone, db, archive, ops }) {
	if (gone) {
		return 'Not in the archives any more: kept, no longer verified';
	}

	if (action === 'create') {
		let facts = { asset: () => `${archive.type}, ${archive.license}, ${archive.files.length} files`, set: () => `${archive.members.length} assets` }[entity]?.();

		return `New${facts ? ` (${facts})` : ''}`;
	}

	let changes = diffSnapshots(db, archive).filter(change => change.field !== 'files').map(describeChange);

	if (ops.length > 0) {
		changes.push(describeOps(ops));
	}

	if (from) {
		changes.unshift(`keeps its id under a new key, was ${code(from)}`);
	}

	return changes.join('; ');
}


//  ____
// / ___| _   _ _ __ ___  _ __ ___   __ _ _ __ _   _
// \___ \| | | | '_ ` _ \| '_ ` _ \ / _` | '__| | | |
//  ___) | |_| | | | | | | | | | | | (_| | |  | |_| |
// |____/ \__,_|_| |_| |_|_| |_| |_|\__,_|_|   \__, |
//                                             |___/
//

const FITTING_ROLES = new Set(['mhclo', 'proxy']);
const names = list => list.map(quote).join(', ');

// An asset's placeholders as the sync leaves them: mergeSnapshot() keeps a
// stored title or author over the archive's placeholder, such as one the
// legacy import filled in, and then it is made up no longer.
function placeholdersKept({ wanted, stored, rows }) {
	let from = new Map(rows.filter(row => row.entity === 'asset' && row.from).map(row => [row.key, row.from]));

	return key => {
		let asset = wanted.asset.get(key);

		if (!asset) {
			return ['title', 'author'];
		}

		let db = stored.asset.get(from.get(key) ?? key);

		return db ? mergeSnapshot('asset', db, asset).placeholders : asset.placeholders;
	};
}

/**
 * What the whole plan and the stored catalog say, on every run and not only
 * where something changes: the models' missing references, titles made up,
 * fitting files without a UUID, a UUID several assets declare and a stored
 * UUID that changed. Warnings only; nothing here changes what is applied.
 *
 * @param {object} input
 * @param {object} input.wanted - The plan's state, from stateOfPlan()
 * @param {object} input.stored - The database's state
 * @param {object[]} input.rows - From compareStates()
 * @returns {object[]} Warnings `{ kind, subject, detail, ... }`
 */
export function stateWarnings({ wanted, stored, rows }) {
	let kept = placeholdersKept({ wanted, stored, rows });
	let warnings = [];
	let owners = new Map();
	let moved = new Set(rows.filter(row => row.from).map(row => row.from));
	let entries = [
		...[...stored.asset].filter(([key]) => !wanted.asset.has(key) && !moved.has(key)),
		...wanted.asset,
	];

	for (let [key, asset] of wanted.asset) {
		if (asset.missingReferences.length) {
			warnings.push({ kind: 'missing-references', subject: key, title: asset.title, references: asset.missingReferences, detail: `${quote(asset.title)} names ${names(asset.missingReferences)}, which no asset holds` });
		}

		if (kept(key).includes('title')) {
			warnings.push({ kind: 'placeholder-title', subject: key, title: asset.title, detail: 'no title in the archives, the folder name is the title' });
		}
	}

	for (let [key, asset] of entries) {
		for (let file of asset.files.filter(file => FITTING_ROLES.has(file.role))) {
			if (!file.uuid) {
				if (wanted.asset.get(key) === asset) {
					warnings.push({ kind: 'fitting-no-uuid', subject: file.path, archiveKey: key, title: asset.title, detail: `${quote(asset.title)}: declares no UUID, so no model can name it` });
				}

				continue;
			}

			owners.set(file.uuid, new Set([...owners.get(file.uuid) ?? [], key]));
		}
	}

	for (let [uuid, keys] of owners) {
		if (keys.size > 1) {
			warnings.push({ kind: 'duplicate-uuid', subject: uuid, keys: [...keys].sort(), detail: `declared by ${[...keys].sort().map(code).join(', ')}` });
		}
	}

	for (let row of rows.filter(row => row.entity === 'asset' && !row.gone && row.db)) {
		let changes = row.db.files
			.filter(file => file.uuid)
			.map(file => {
				let target = row.ops.find(op => op.op === 'relabel' && op.path === file.path)?.to ?? file.path;

				return { path: target, from: file.uuid, to: row.archive.files.find(other => other.path === target)?.uuid ?? null };
			})
			.filter(change => change.to !== change.from);

		if (changes.length) {
			let models = [...stored.asset].filter(([, asset]) => asset.type === 'model' && asset.uses.some(use => use.key === (row.from ?? row.key))).map(([key]) => key).sort();

			warnings.push({ kind: 'uuid-changed', subject: row.key, title: row.title, files: changes, models, detail: `${quote(row.title)}: ${changes.map(change => `${code(change.path)} ${code(change.from)} to ${change.to ? code(change.to) : 'none'}`).join(', ')}; ${models.length ? `stored models linked to it: ${models.map(code).join(', ')}` : 'no stored model is linked to it'}` });
		}
	}

	return warnings;
}

/**
 * Turns the plan's report and the sources' problems into blockers and
 * warnings. A blocker stops the sync; a warning is for reading.
 *
 * @param {object} input
 * @param {object[]} input.sourceBlockers - From readSources() and the extraction
 * @param {object[]} input.sourceNotes - From readSources()
 * @param {object} input.plan - The plan's report
 * @param {object[]} [input.invalid] - The planned files that fail their role's checks
 * @param {object} [input.state] - `{ wanted, stored, rows }` for stateWarnings(), when given
 * @returns {{ blockers: object[], warnings: object[] }} Each `{ kind, subject, detail, ... }`
 */
export function classify({ sourceBlockers, sourceNotes, plan, invalid = [], state = null }) {
	let kept = state ? placeholdersKept(state) : null;
	let blockers = [
		...sourceBlockers.map(blocker => ({ ...blocker, subject: [blocker.archive, blocker.pack].filter(Boolean).join('/') })),
		...plan.staleMappings.map(path => ({ kind: 'mapping-stale', subject: path, detail: 'mapping.json maps it, but no asset has that path' })),
	];

	let warnings = [
		...sourceNotes.map(note => ({ ...note, subject: [note.archive, note.pack].filter(Boolean).join('/') })),
		...plan.ambiguous.map(entry => ({ kind: 'legacy-open', subject: entry.paths[0], detail: `${quote(entry.title)}: ${entry.candidates.length} candidates${entry.suggestion ? `, suggested ${entry.suggestion.nid ?? 'none'}` : ''}`, ...entry })),
		...plan.unmatched.map(entry => ({ kind: 'no-legacy-entry', subject: entry.paths[0], detail: `${quote(entry.title)}: taken as new`, ...entry })),
		...(plan.ambiguousReferences ?? []).map(entry => ({ kind: 'ambiguous-reference', subject: entry.archiveKey, detail: `${quote(entry.title)} names ${quote(entry.reference)}, which matches ${entry.candidates.map(code).join(', ')}: not linked`, ...entry })),
		...plan.fitting.map(entry => ({ kind: 'fitting', subject: entry.file, detail: entry.problem, ...entry })),
		...plan.brokenManifests.map(name => ({ kind: 'broken-manifest', subject: name, detail: 'repaired or salvaged as far as it goes' })),
		...plan.unknownAuthors.filter(key => !kept || kept(key).includes('author')).map(key => ({ kind: 'unknown-author', subject: key, detail: 'no author named, given to MakeHuman' })),
		...plan.skippedFiles.map(entry => ({ kind: 'skipped-file', subject: entry.file, detail: entry.reason, ...entry })),
		...invalid.map(entry => ({ kind: 'invalid-file', subject: entry.file, detail: entry.problem, ...entry })),
		...plan.skippedAssets.map(entry => ({ kind: 'left-out', subject: entry.title, detail: entry.reason, ...entry })),
		...state ? stateWarnings(state) : [],
	];

	return { blockers, warnings };
}

function section(title, lines) {
	return lines.length ? ['', `## ${title}`, '', ...lines] : [];
}

function table(header, rows) {
	return rows.length ? [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map(row => `| ${row.map(cell).join(' | ')} |`)] : [];
}

/**
 * The summary as Markdown.
 *
 * @param {object} report - The JSON report, see buildReport()
 * @returns {string} The Markdown
 */
export function renderSummary(report) {
	let { rows, blockers, warnings, usage } = report;
	let of = (entity, action) => rows.filter(row => row.entity === entity && action.includes(row.action));
	let byKind = list => Map.groupBy(list, item => item.kind);
	let blockerKinds = byKind(blockers);
	let warningKinds = byKind(warnings);

	let gone = entity => rows.filter(row => row.entity === entity && row.gone);
	let goneAssets = gone('asset');
	let used = goneAssets
		.map(row => ({ row, stars: usage.stars.asset[row.key] ?? 0, sets: usage.userSets[row.key] ?? 0 }))
		.filter(entry => entry.stars || entry.sets);
	let starred = (entity, list) => list.map(row => ({ row, stars: usage.stars[entity][row.key] ?? 0 })).filter(entry => entry.stars);
	let changed = rows.filter(row => row.action === 'update' && !row.gone);
	let losing = rows.map(row => ({ row, removed: row.ops.filter(op => op.op === 'remove').length })).filter(entry => entry.removed);
	let fieldCounts = new Map();

	for (let row of changed) {
		for (let { field } of diffSnapshots(row.db, row.archive).filter(change => change.field !== 'files')) {
			let key = `${row.entity} ${LABELS[field] ?? field}`;
			fieldCounts.set(key, (fieldCounts.get(key) ?? 0) + 1);
		}
	}

	let lines = [
		`# Archive sync check (${report.created.slice(0, 10)})`,
		'',
		blockers.length
			? `**${blockers.length} blockers: this report cannot be applied.** They are listed first; fix them in the archives or in \`scripts/sync/mapping.json\` and check again.`
			: rows.length
				? '**No blockers.** `npm run sync-apply` applies this report as a whole.'
				: '**Nothing to change:** the catalog is what the archives hold.',
		'',
		`${report.sources.packs.length} packs from ${report.sources.archives.map(archive => `${archive.repo} (${archive.tag})`).join(' and ')}. Database digest ${code(report.database.sha256.slice(0, 12))}.`,
	];

	// Blockers.
	let blockerLines = [];

	for (let [kind, list] of blockerKinds) {
		blockerLines.push('', `### ${kind} (${list.length})`, '', ...list.map(entry => `* ${code(entry.subject)}: ${entry.detail}${entry.candidate ? `; the release has ${code(entry.candidate)}` : ''}`));
	}

	lines.push(...section('Blockers', blockerLines.slice(1)));

	// What could hurt.
	let hurtLines = [
		`* **${goneAssets.length} assets no longer in the archives**: kept, no longer verified.`,
		...used.map(({ row, stars, sets }) => `  * ${quote(row.title)} (${code(row.key)}): ${[stars && `${stars} stars`, sets && `in ${sets} user sets`].filter(Boolean).join(', ')}`),
		`* **${gone('set').length} synced sets no longer in the archives**${gone('set').length ? `: ${gone('set').map(row => quote(row.title)).join(', ')}` : ''}.`,
		...starred('set', gone('set')).map(({ row, stars }) => `  * ${quote(row.title)}: ${stars} stars`),
		`* **${gone('author').length} authors no longer in the archives**${gone('author').length ? `: ${gone('author').map(row => quote(row.title)).join(', ')}` : ''}.`,
		`* **${losing.length} assets lose files**${losing.length ? ':' : '.'}`,
		...losing.slice(0, 20).map(({ row, removed }) => `  * ${quote(row.title)} (${code(row.key)}): ${removed} ${removed === 1 ? 'file' : 'files'}`),
		...losing.length > 20 ? [`  * and ${losing.length - 20} more, see the details`] : [],
		`* **${rows.filter(row => row.from).length} assets keep their id under a new key**, recognised by identical main files.`,
		`* **${warningKinds.get('left-out')?.length ?? 0} assets left out** of the archives' content (withheld, withdrawn, other licenses), see the warnings.`,
		`* **${warningKinds.get('legacy-open')?.length ?? 0} assets with an open legacy match** are taken without a nid until the mapping decides them; the list for the community is ${code(`${report.name}-legacy.md`)}. ${warningKinds.get('no-legacy-entry')?.length ?? 0} assets have no candidate and are taken as new.`,
		'',
		'Changed values, by field: a large number where little was expected points to a problem upstream.',
		'',
		...fieldCounts.size ? table(['Field', 'Changed in'], [...fieldCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([field, count]) => [field, String(count)])) : ['None.'],
	];

	lines.push(...section('What could hurt', hurtLines));

	// Counts.
	let counts = ['asset', 'set', 'tag', 'author'].map(entity => [entity, String(of(entity, ['create']).length), String(changed.filter(row => row.entity === entity).length), String(gone(entity).length)]);
	let fileOps = rows.flatMap(row => row.ops);
	let opCount = op => String(fileOps.filter(candidate => candidate.op === op).length);

	lines.push(...section('Counts', [
		...table(['Entity', 'New', 'Changed', 'No longer in the archives'], counts),
		'',
		...table(['Files added', 'Replaced', 'Removed', 'Relabelled', 'UUID set'], [[opCount('add'), opCount('replace'), opCount('remove'), opCount('relabel'), opCount('uuid')]]),
	]));

	// Warnings.
	let warningLines = [];

	for (let [kind, list] of warningKinds) {
		warningLines.push('', `### ${kind} (${list.length})`, '', ...list.map(entry => `* ${code(entry.subject)}: ${entry.detail}`));
	}

	lines.push(...section('Warnings', warningLines.slice(1)));

	// Details.
	let detailLines = [];

	for (let entity of ['asset', 'set', 'tag', 'author']) {
		let entityRows = rows.filter(row => row.entity === entity);

		if (entityRows.length) {
			detailLines.push('', `### ${entity} (${entityRows.length})`, '', ...entityRows.map(row => `* ${row.row}. ${quote(row.title)} ${code(row.key)}: ${describeRow(row)}`));
		}
	}

	lines.push(...section('Details', detailLines.slice(1)));

	return `${lines.join('\n')}\n`;
}

/**
 * The JSON report: everything sync-apply needs, and what it checks before it
 * applies anything.
 *
 * @param {object} input
 * @param {object[]} input.archives - `{ name, repo, tag, catalogSha256 }`
 * @param {object[]} input.packs - `{ archive, key, file, sha256 }`
 * @param {string} input.databaseDigest - From digestState() of the database
 * @param {object[]} input.rows - From compareStates()
 * @param {object[]} input.blockers - From classify()
 * @param {object[]} input.warnings - From classify()
 * @param {object} input.usage - From readDatabase(), Maps as given
 * @param {string} input.name - The report's name, its files' without extension
 * @param {string} [input.created] - ISO time, now unless given
 * @returns {object} The report
 */
export function buildReport({ name, archives, packs, databaseDigest, rows, blockers, warnings, usage, created = new Date().toISOString() }) {
	return {
		version: REPORT_VERSION,
		name,
		created,
		sources: { archives, packs },
		database: { sha256: databaseDigest },
		blockers,
		warnings,
		usage: {
			stars: Object.fromEntries(Object.entries(usage.stars).map(([entity, counts]) => [entity, Object.fromEntries(counts)])),
			userSets: Object.fromEntries(usage.userSets),
		},
		rows,
	};
}


//  _
// | |    ___  __ _  __ _  ___ _   _
// | |   / _ \/ _` |/ _` |/ __| | | |
// | |__|  __/ (_| | (_| | (__| |_| |
// |_____\___|\__, |\__,_|\___|\__, |
//            |___/            |___/
//

const LEGACY_PAGE = nid => `http://www.makehumancommunity.org/node/${nid}`;

function legacyEntry(candidate) {
	return `[${candidate.nid}](${LEGACY_PAGE(candidate.nid)}) ${quote(candidate.title)}${candidate.author ? ` by ${candidate.author}` : ''} (${candidate.files} files)`;
}

/**
 * The open legacy matches as a list to hand to the community: for each asset
 * of the archives that may be one of several entries of the legacy
 * assets.json, the entry suggested and the others.
 *
 * @param {object} report - The JSON report, see buildReport()
 * @returns {string} The Markdown
 */
export function renderLegacyQuestions(report) {
	let open = report.warnings
		.filter(warning => warning.kind === 'legacy-open')
		.sort((a, b) => a.paths[0].localeCompare(b.paths[0]));
	let suggested = entry => entry.suggestion
		? entry.suggestion.nid ? `${legacyEntry(entry.candidates.find(candidate => candidate.nid === entry.suggestion.nid))}: ${entry.suggestion.reason}` : `none: ${entry.suggestion.reason}`
		: '?';
	let others = entry => entry.candidates.filter(candidate => candidate.nid !== entry.suggestion?.nid).map(legacyEntry).join('<br>');

	return `${[
		`# Assets of the GitHub archives and their legacy entries (${report.created.slice(0, 10)})`,
		'',
		'Tourmaline mirrors the two official asset archives on GitHub (CC0 and CC-BY). To keep an asset\'s history, such as its old page and dates, it links it to its entry in the legacy `assets.json`, by the entry\'s node id (nid).',
		'',
		`For the ${open.length} assets below this is unclear: their main file matches several legacy entries, or their copies (MakeHuman 1 and 2) point to different ones. The column "Suggested" is a guess from the titles and authors, not a decision. Please answer with the row number and the right nid, or "none" when the asset has no legacy entry.`,
		'',
		...table(['#', 'Asset in the archives', 'Path', 'Suggested', 'Other candidates'], open.map((entry, index) => [
			String(index + 1),
			`${quote(entry.title)}${entry.author ? ` by ${entry.author}` : ''}${entry.conflict ? ' (its copies disagree)' : ''}`,
			entry.paths.map(code).join('<br>'),
			suggested(entry),
			others(entry) || '–',
		])),
	].join('\n')}\n`;
}
