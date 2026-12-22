# Tsugi

Next-train dashboard for Tokyo Metro and Toei subway lines, as a home-screen web app.

- Save routes (line, from, to) and see a live countdown to the next departure.
- Toei lines work with no setup. Tokyo Metro lines need a free key from https://developer.odpt.org/, pasted into Settings (kept only on the device).
- Train data: Public Transportation Open Data Center (ODPT).

Tests: `node tests/run.mjs` (add `--live` to check against the real Toei feed).
