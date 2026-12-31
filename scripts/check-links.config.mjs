// What's particular to this site. scripts/check-links.mjs is the same on every site.
export default {
	// The site's own address. Links that start with it are checked in the build.
	host: 'kana.sh',
	// Pages to check, inside the build
	pages: ['**/*.html'],
	// Addresses to leave alone, as regular expressions. Add links that are meant to be dead or that always fail
	// by mistake. LinkedIn turns away every check.
	ignore: ['^mailto:', '^https?://(www\\.)?linkedin\\.com'],
};
