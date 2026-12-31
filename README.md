# kana.sh

This repo contains the source code for https://kana.sh built with [Hugo](https://gohugo.io) on [Cloudflare Workers](https://workers.cloudflare.com)

## Requirements

[Hugo](https://gohugo.io) and [Node](https://nodejs.org) 26 or later.

## Git hooks

This repo uses a pre-commit hook to block staged files larger than 25 MB (Cloudflare Workers limit). Enable it with:

```sh
make hooks
```

## Link check

Build the site, check its links with [Linkinator](https://github.com/JustinBeckwith/linkinator) and show which lines to fix, here and in `link-report.md`. Links to leave alone go in `scripts/check-links.config.mjs`:

```sh
make check-links
```
