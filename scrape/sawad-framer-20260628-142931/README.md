# Sawad Framer Scrape

Source: https://sawad.framer.website/

Captured public files served by the site:

- `index.raw.html` - original root HTML response.
- `headers.txt` - response headers from the root request.
- `index.local.html` - root HTML with known absolute asset URLs rewritten to local files where possible.
- `assets/` - downloaded HTML routes, Framer-generated JS modules, images, fonts, search indexes, and CMS data.
- `manifest.json` - one record per fetched URL with status, content type, byte size, local path, and discovery source.
- `url-map.json` - URL to local file mapping.
- `scrape-site.mjs` - reproducible crawler used for this scrape.

Final crawl summary:

- Resources attempted: 212
- Failed downloads: 0
- Downloaded asset bytes: 48,429,435

The Framer code is generated/minified production output. It is useful as a reference for structure, styling, assets, routes, and bundled behavior, but it is not the original editable Framer project source.
