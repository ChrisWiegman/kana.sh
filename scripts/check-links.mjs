#!/usr/bin/env node
/* eslint-disable no-console */
// Checks the links of a production build and says which lines to fix, here and in link-report.md. Exits
// with 1 when links are broken and with 2 when the check itself fails.
//
//   hugo --gc --minify && npm run check-links
import { existsSync, globSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LinkChecker } from 'linkinator';
import config from './check-links.config.mjs';

const PUBLIC_DIR = 'public';
const REPORT = 'link-report.md';
const SOURCES = ['*.toml', '{content,data,layouts,static}/**/*.{md,html,json,toml,yaml,yml}'];

// Sites answer bots with these when the page may be fine
const UNSURE_STATUSES = [403, 406, 429, 999];
// Without an answer, only these mean that the site is gone
const DEAD_ERRORS = ['ENOTFOUND', 'ECONNREFUSED'];

const OPTIONS = {
	serverRoot: PUBLIC_DIR,
	path: config.pages,
	// The site's own address would check what's live instead of what was just built, so checkOwn does that
	linksToSkip: [...config.ignore, `^https?://(www\\.)?${RegExp.escape(config.host)}(?=[/?#:]|$)`],
	concurrency: 32,
	timeout: 30_000,
	retry: true,
	retryErrors: true,
	// Each retry holds one of the connections, so more of them make the check much slower
	retryErrorsCount: 2,
	// Node doesn't know every certificate authority that browsers do, and only whether the page is there matters
	allowInsecureCerts: true,
};

/** Whether the site has a path: as a file, as a page or as a redirect. */
function hasPath(path, dir) {
	const file = join(dir, path);
	const isFile = (name) => existsSync(name) && statSync(name).isFile();

	if (isFile(file) || isFile(join(file, 'index.html')) || isFile(`${file.replace(/\/$/, '')}.html`)) return true;

	const redirects = join(dir, '_redirects');
	const rules = existsSync(redirects) ? readFileSync(redirects, 'utf8').split('\n').map((line) => line.trim().split(/\s+/)[0]) : [];

	return rules.some((rule) => rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : rule !== '' && rule === path);
}

/** Checks links inside the site against the build and its redirects, which Linkinator doesn't know about. */
export function checkOwn(link, { host, ignore }, dir = PUBLIC_DIR) {
	const isFull = URL.canParse(link.url);
	const url = isFull ? new URL(link.url) : URL.parse(link.url, 'http://localhost');
	const isUnchecked = isFull
		? link.state === 'SKIPPED' && url.hostname.replace(/^www\./, '') === host && !ignore.some((pattern) => new RegExp(pattern).test(link.url))
		: link.state === 'BROKEN' && url;

	if (!isUnchecked) return link;

	return hasPath(decodeURIComponent(url.pathname), dir) ? { ...link, state: 'OK', status: 200 } : { ...link, state: 'BROKEN', status: 404 };
}

/** Why a link failed: its status, or the network error when there was no answer. */
function reason({ status, failureDetails = [] }) {
	if (status) return String(status);

	const error = failureDetails.findLast((detail) => detail instanceof Error);

	return error?.cause?.code ?? error?.message ?? 'No answer';
}

/** Whether a link is 'broken' or 'unsure', or undefined when it works or was left out on purpose. */
export function verdict(link) {
	// Linkinator calls the at:// addresses of Standard.site records broken without looking at linksToSkip
	if (link.url.startsWith('at://') || link.state === 'OK') return undefined;

	if (link.state === 'SKIPPED') return link.status ? 'unsure' : undefined;

	const isUnsure = link.status ? UNSURE_STATUSES.includes(link.status) : !DEAD_ERRORS.includes(reason(link));

	return isUnsure ? 'unsure' : 'broken';
}

/** The same for every way to write an address, and only a path for links inside the site. */
function key(address) {
	const text = address.replaceAll('&amp;', '&').replaceAll('\\', '').replace(/[.,;:!?*_]+$/, '');
	const url = URL.parse(text.startsWith('www.') ? `https://${text}` : text, 'http://localhost');

	if (!url) return text;

	return (['localhost', config.host, `www.${config.host}`].includes(url.hostname) ? '' : url.host) + url.pathname + url.search;
}

/** Where each address is written, as file:line. */
export function indexSources(files) {
	const places = new Map();
	// Full addresses, and paths where a link can start. Parentheses count only in pairs, as Markdown ends links with one.
	const pattern = /(?:https?:\/\/|(?<![a-z\d./-])www\.|(?<=\]\(|\]: |["'=])\/(?!\/))(?:\([^\s()]*\)|[^\s()<>"'`\]])+/gi;

	for (const [file, text] of files) {
		for (const [i, line] of text.split('\n').entries()) {
			for (const [address] of line.matchAll(pattern)) {
				const found = key(address);

				if (!places.has(found)) places.set(found, new Set());

				places.get(found).add(`${file}:${i + 1}`);
			}
		}
	}

	return places;
}

/** One entry for each place to fix. Links that no source file has, such as those of the theme, get their page. */
export function findPlaces(links, places) {
	const found = new Map();

	for (const link of links) {
		const page = `the page /${(link.parent ?? '').replace(/^https?:\/\/[^/]+\//, '').replace(/index\.html$/, '')}`;

		// Links inside the site come without a slash in front
		const url = URL.canParse(link.url) ? link.url : `/${link.url}`;

		for (const place of places.get(key(url)) ?? [page]) found.set(`${place} ${key(url)}`, { place, url, reason: reason(link) });
	}

	return [...found.values()].sort((a, b) => a.place.localeCompare(b.place, 'en', { numeric: true }));
}

/** The report as Markdown. What to fix is in the order of the files, and what to check is by link, to open each once. */
export function buildReport(broken, unsure) {
	const byLink = Map.groupBy(unsure, ({ url }) => url);
	const fixes = broken.map(({ place, reason, url }) => `- \`${place}\` **${reason}** <${url}>`);
	const checks = [...byLink].map(([url, items]) => `- **${items[0].reason}** <${url}> in ${items.map(({ place }) => `\`${place}\``).join(', ')}`);

	return [
		'## Broken',
		fixes.join('\n') || 'None.',
		...checks.length > 0 ? ['## Check by hand', 'These sites turned the check away, so the links may be fine.', checks.sort().join('\n')] : [],
	].join('\n\n') + '\n';
}

async function main() {
	console.log('Checking links…');

	const links = (await new LinkChecker().check(OPTIONS)).links.map((link) => checkOwn(link, config));
	const isOutside = ({ url }) => /^https?:/.test(url) && !['localhost', config.host, `www.${config.host}`].includes(URL.parse(url)?.hostname);

	if (links.some((link) => isOutside(link) && verdict(link) === 'broken') && !links.some((link) => isOutside(link) && link.state === 'OK')) {
		throw new Error('No other site could be reached. Is this computer online?');
	}

	const places = indexSources(globSync(SOURCES).map((file) => [file, readFileSync(file, 'utf8')]));
	const [broken, unsure] = ['broken', 'unsure'].map((kind) => findPlaces(links.filter((link) => verdict(link) === kind), places));

	writeFileSync(REPORT, buildReport(broken, unsure));

	for (const item of broken) console.log(`${item.place}\n  ${item.reason} ${item.url}`);

	const count = new Set(unsure.map(({ url }) => url)).size;

	console.log(`\n${broken.length} to fix and ${count} to check by hand. See ${REPORT}.`);

	return broken.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	try {
		process.exit(await main());
	} catch (error) {
		console.error(error);
		process.exit(2);
	}
}
