// Local Dependencies
import { MAKEHUMAN, first, text } from './assets.js';
import { packTitle } from './packs.js';


//  ____       _
// / ___|  ___| |_ ___
// \___ \ / _ \ __/ __|
//  ___) |  __/ |_\__ \
// |____/ \___|\__|___/
//
// One synced set per pack key: the copies of a pack, MakeHuman 2 first.

// The pack's title, with its license where another pack has the same one
// (the CC0 and the CC-BY footwear packs).
function titleOfPack(key, titles) {
	let [license, name] = key.split('/');
	let title = packTitle(name);

	return titles.get(title) > 1 ? `${title} (${license})` : title;
}

/**
 * Plans one set per distinct pack key that holds at least one planned asset.
 *
 * @param {object[]} copies - The copies, with their `units`
 * @param {Map<string, object>} assetOfUnit - Unit id to asset
 * @returns {object[]} `{ archiveKey, title, description, picture, authorKey, members, core }`
 */
export function planSets(copies, assetOfUnit) {
	let packs = new Map();

	for (let copy of copies) {
		if (!packs.has(copy.packKey)) {
			packs.set(copy.packKey, []);
		}

		packs.get(copy.packKey).push(copy);
	}

	let plans = [];
	let titles = new Map();

	for (let key of packs.keys()) {
		let title = packTitle(key.split('/')[1]);
		titles.set(title, (titles.get(title) ?? 0) + 1);
	}

	for (let [key, packCopies] of packs) {
		let ordered = [...packCopies].sort((a, b) => (a.family === 'hm08' ? 0 : 1) - (b.family === 'hm08' ? 0 : 1));
		let members = new Map();

		for (let copy of ordered) {
			for (let unit of copy.units) {
				let asset = unit.id && assetOfUnit.get(unit.id);

				if (asset) {
					members.set(asset.archiveKey, asset);
				}
			}
		}

		if (members.size === 0) {
			continue;
		}

		let memberAuthors = new Set([...members.values()].map(asset => asset.authorKey));

		plans.push({
			archiveKey: `pack:${key}`,
			title: titleOfPack(key, titles),
			description: text(first(...ordered.map(copy => copy.readme))),
			picture: ordered.map(copy => copy.demo).find(Boolean) ?? null,
			authorKey: memberAuthors.size === 1 ? [...memberAuthors][0] : MAKEHUMAN,
			members: [...members.keys()],
			core: key.includes('mh_system'),
		});
	}

	return plans;
}
