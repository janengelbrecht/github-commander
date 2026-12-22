# Changelog

Alle væsentlige ændringer i **GitHub Commander Pro** dokumenteres i denne fil.

## [3.0.0] - 2026-12-22

### Tilføjet
- Atomiske commits via GitHub Git Trees API ved kopiering, flytning og sletning af filer og mapper.
- SHA-1-baseret **Sync / Diff** mellem lokal mappe og GitHub-sti.
- Rekursiv cursor-baseret `F5` (kopier), `F6` (flyt) og `F8` (slet) på både filer og mapper.
- Indbygget `F3`/`F4`-viewer og editor med linjenumre og direkte GitHub-commit.
- Hurtigfilter med glob-mønstre og ekskludering (`!node_modules`).
- Sorterbare kolonner (Navn, Størrelse, Ændret/Type).
- Aktivitetslog, live progress-tæller og `AbortController`-baseret annullering.
- Lagring af lokal root-mappe i IndexedDB.

### Ændret
- Modulær filstruktur opdelt i `src/app.js`, `src/github-api.js`, `src/local-fs.js` og `src/diff.js`.
- Opdateret `manifest.json` med korrekt `host_permissions` kun til `https://api.github.com/*`.
- Fjernet usikker brug af `innerHTML` til filnavne.

## [1.0.0]

### Tilføjet
- Første version af dual-pane filmanager mellem lokal disk og GitHub med enkeltfil-`PUT`/`DELETE`.