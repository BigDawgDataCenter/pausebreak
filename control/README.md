# Pause Break control

The points server for PauseBreakTV: chat points, redemptions, the leaderboard, Twitch login for
the points desk (`/redeem/` on the site) and the live feed for the OBS overlay (`/overlay/`).
It also keeps a public list of the newest episodes (`GET /api/episodes`) from the same YouTube
feeds the site uses, asks YouTube at most once every two minutes, and keeps the last good copy.
A Cloudflare Worker with one SQLite Durable Object, on Cloudflare's free plan.

- `src/rewards.js`: the menu (costs, cooldowns) and how points are earned. Change it here.
- `src/ledger.js`: the points logic, and the list of people who opted out. `src/worker.js`: HTTP routes, Twitch login, sockets.
- `src/crowd.js`: who watches, counted by goober: visits and counts per person, the shape of each show, ads he took down.
  What is kept and for how long is at the top of that file and, for viewers, on `src/privacy/index.html`: change both.
- `src/docket.js`: arguments people hand in on `/argue/` for Steelman: the limits, what is refused, and when each one is deleted.
  It takes nothing until the owner opens it on the points desk. Same rule: what is kept is written there and on the privacy page.
- `src/episodes.js`: the public episode list. Same title rules as `scripts/refresh_episodes.py`. Shorts and trailers stay out.
- Tests: `npm test` (node's own SQLite stands in for the Durable Object).
- Run locally: put `BOT_KEY=<32+ chars>`, `DEV_LOGIN=1` and `ALLOWED_ORIGINS=http://localhost:8000` in `.dev.vars`, then `npx wrangler dev`.
  `TWITCH_ID_URL`, `TWITCH_API_URL` and `DECAPI_URL` point it at a fake Twitch for tests.
  `DEV_LOGIN=1` opens `/auth/dev?login=name&return=<page>`; never set it on the real Worker.
- Deploy: `.github/workflows/control.yml` on every push to main that touches `control/`.

## goober (the chat bot) talks to it with `Authorization: Bearer <BOT_KEY>`

| Call | Body / query | Answer |
|---|---|---|
| `POST /api/bot/activity` | `{"live": true, "events": [{"user_id","login","display_name","kind": "chat"\|"present"}]}` | `{"ok", "live", "given"}` |
| `GET /api/bot/points?user_id=` | | `{"points", "rank"}` |
| `POST /api/bot/redeem` | `{"user_id","login","display_name","reward","input"}` | `{"ok": true, "points"}` or `{"ok": false, "error"}` |
| `GET /api/rewards` (public) | | `{"rewards": [...], "live", "paused", "cooldowns"}` |
| `GET /ws/bot?key=<BOT_KEY>` | websocket | `{"type": "say", "text"}` when someone redeems on the website |
| `POST /api/bot/crowd` | counts since his last report (never the words; `between` = who chatted while we were off air, which is no visit), what Twitch shows about people he was asked to look up, ads he took down. `id` makes a repeat harmless; the shapes are in `test/crowd.test.js` | `{"ok", "out": [ids to leave out], "want": [ids to look up], "owners": [emote channels to name]}` |
| `POST /api/bot/out` | `{"user_id", "out": true\|false}` for `!optout` and `!optin` | `{"ok", "out"}` |

Errors: `offline`, `paused`, `cooldown` (+`wait`), `not_enough_points` (+`points`, `cost`),
`slow_down`, `needs_choice` (+`choices`), `unknown_reward`, `opted_out`, `bad_user`, `bad_key`.

## Canis (Tyler's private page) reads who watches

`GET /api/crowd` with `Authorization: Bearer <Canis's key>`: everybody in the last 90 days, every show, the ads, the bots. A show keeps the date it began on, however long it runs (before 4 AM is still last night), and a stream that drops and is back within the hour is the same show. Ads for viewers or followers have no end date (Tyler, 12/21), and an account that only ever posted those is not in the headcount or on the leaderboard.
In `reports` stand the cases a person has to hand in (Reports in Canis). goober and his YouTube guard send them with `POST /api/bot/crowd {"reports": [...]}`, and so can anything else that watches one of our pages. Leave `id` out then, it belongs to goober's own count. A repeat is harmless.
`{"at": ms, "site": "youtube|instagram|threads|facebook|tiktok|x|twitch", "page": "whose page", "kind": "hate|threat|creepy|seller|swat", "user_id", "login", "display_name", "text", "link": "https://... on that site", "report": "ready to paste", "did": "ban|timeout|"}`. Kept: Twitch a year, YouTube 30 days (their rule), the rest 90 days. The privacy page of whoever's page it is has to say so first.

`GET /api/removed?day=2026-12-30`, same key: every comment and chat line we took down on any of our pages, for the day by day log on Reports in Canis (Tyler, 12/30). `days` counts them per day, page and reason, `lines` has that day's lines. They come in with `POST /api/bot/crowd {"removed": [...]}`, 200 at a time, without `id`. goober and his guard send their whole mod log again at every start; the same line (site, time, account) is one row, and its days are counted from when it went.
`{"at": ms it went, "site", "page", "kind": "hate|threat|swat|creepy|insult|brigade|ad|ai|politics|spam|door|other", "user_id": "ID or @handle", "login", "display_name", "text", "link", "why": "the rule", "did": "ban|timeout|delete|hold|hide", "secs", "hand": true if a person did it, "wrote": ms it was written, "roughly": true if that's a guess, "proof": true if opting out doesn't empty it}`. Kept: YouTube 30 days, everything else 90. Then only the count per day stays, with nobody in it.
Only the hash of that key is here (`CROWD_KEY_SHA256` in `wrangler.toml`); without it the answer is always 401.

## Opting out

`!optout` in chat or "Stop counting me" on the points desk (`POST /api/out {"out": true}`) deletes everything about that
person here, puts their Twitch ID on the list of people to leave out, and goober takes their words out of his own log.
Only proof stays: in his log for 90 days what got somebody banned, hate, threats, and anything under chat rule 5, and a case we reported for a year.

## Turning it on

1. Cloudflare account (free) + an API token from the "Edit Cloudflare Workers" template.
   Put the account id in `wrangler.toml` (`account_id`), and the token in the repository
   secret `CLOUDFLARE_API_TOKEN`. Never move a domain's nameservers to Cloudflare for this:
   the Worker lives on workers.dev, so DNS at GoDaddy (sites, Google email) stays as is.
2. A Twitch app at dev.twitch.tv/console on PauseBreakTV (needs 2FA): category Website
   Integration, client type **Public** (PKCE, no secret), redirect
   `https://pausebreak-control.<subdomain>.workers.dev/auth/callback` (+ `http://localhost:8787/auth/callback`
   for local tests). Its Client ID goes in `wrangler.toml` as `TWITCH_CLIENT_ID`.
3. Push to main (or run the "Deploy the points server" workflow).
4. Put the Worker's address in `data/stream.json` as `"control"`; the site picks it up.

Live check: goober's stream.online/offline report wins while fresh (10 min); otherwise the Worker
asks decapi.me once a minute (Helix instead, if a Confidential app's `TWITCH_CLIENT_SECRET` is set).
