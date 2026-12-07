# PBB 3.0 Collab — Fan Vote

A voting poll built on the "Mga Nominado" scoreboard image. The poster is the ballot: each of the six framed portraits is a clickable voting target, backed by a conventional ballot below it and a live standings panel.

Nominees: **Bela** (3), **Mikee** (17), **Raheel** (3) for Kapuso — **Lorelaine** (9), **Race** (9), **Shea** (6) for Kapamilya. Board points are read from the poster and shown for reference only; poll votes start at zero.

## Files

| Path | Role |
|---|---|
| `index.html` | The whole app: markup, styles, state, rendering, confetti. No framework, no dependencies. |
| `assets/poster.png` | Original scoreboard capture (2048x1149). |
| `assets/poster-web.jpg` | 1600px web derivative used by `index.html`. |
| `build.mjs` | Inlines the poster as a base64 data URI into a single-file `dist/index.html`. |
| `scripts/serve.mjs` | Static host for `dist/` plus the shared tally API. Port 4173. |
| `scripts/preview.mjs` | Headless Chrome driver: votes, checks persistence and layout, captures screenshots. |
| `scripts/test-shared.mjs` | API + browser test for the shared tally on a throwaway port and data file. |
| `data/tally.json` | Server tally: vote counts plus the device-to-nominee map. Created on first vote. |
| `dist/index.html` | Self-contained build for static hosts (local ballots only). |

## Build and run

```bash
npm run build     # -> dist/index.html (288 KB, poster inlined)
npm run serve     # -> http://localhost:4173
```

Open `index.html` directly for development; it reads the image from `assets/`. The built file reads nothing from disk.

## How voting works

Two modes, picked automatically at load:

- **Shared (served by `scripts/serve.mjs`)** — the client calls `/api/tally`; results are stored in `data/tally.json`, so every visitor sees the same counts. Votes are keyed to a random device id in `localStorage` (`pbb3.collab.device`); a second request from the same device is refused with `already: true`. "Change vote" swaps the old vote for the new one without changing the total.
- **Static (artifact, file://, or any plain static host)** — the API is unreachable, so the page falls back to `localStorage` under `pbb3.collab.poll.v1` with the same UI. The reset link only appears in this mode.

Standings sort by poll votes, then board points, then name. Percentages use total poll votes.

## API

| Method | Path | Body / query | Result |
|---|---|---|---|
| `GET` | `/api/tally?device=...` | device id optional | `{ votes, total, mine }` |
| `POST` | `/api/vote` | `{ id, device, change? }` | updated snapshot, `already` or `changed` flag |
| `GET` | `/api/health` | — | `{ ok, total }` |

Validation: nominee id must be one of the six; device ids must be 8–64 chars of `[A-Za-z0-9_-]`. Bodies are capped at 2 KB, writes are atomic (temp file + rename), and the voter map is capped at 20,000 devices.

## Interaction details

- Six hotspot buttons positioned in percentages over the poster, so the map scales with the image.
- Keyboard: `1`–`6` pick a nominee, `Enter` submits when the button has focus.
- Confetti canvas, count pluralisation, focus rings, live region toast, and a reduced-motion path.
- Layout verified at 1440px and 390px; no horizontal overflow, no console exceptions.

## Published

- **GitHub Pages:** https://wiwkrakrs.github.io/pbb-collab-poll/
- **Repository:** https://github.com/wiwkrakrs/pbb-collab-poll (public, `main` branch served from the repo root)
- GitHub Pages is static, so it runs the local-ballot mode; the shared tally needs the Node server.
- Public link with the shared tally (live while this machine keeps the server and tunnel running):
  `https://9a30ca1c940e93ed-180-190-125-173.serveousercontent.com/?serveo-skip-browser-warning=true`
- The `?serveo-skip-browser-warning=true` query sets a cookie and redirects to `/`; share it with that param so visitors skip the tunnel warning.
- OpenCode artifact: `art_24e48fa43001HJ68A8XzOyA3mC` at `/api/experimental/artifacts/art_24e48fa43001HJ68A8XzOyA3mC/view/` — static, local ballots only.

The tunnel is Serveo over SSH; if the SSH process or the Node server stops, the URL stops serving. For a permanent deployment, host `scripts/serve.mjs` (or an equivalent API) and `dist/` on a VPS or app platform.

## Deploying

- **Shared tally:** run `node scripts/serve.mjs` with `PORT` set as needed; put it behind a reverse proxy with TLS. The tally file path can be overridden with `TALLY_FILE`.
- **Static only:** drop `dist/index.html` on any static host; voting works per browser.

Fan-made. Not affiliated with PBB, GMA Network, or ABS-CBN.