# Pause Break control

The points server for PauseBreakTV: chat points, redemptions, the leaderboard, Twitch login for
the points desk (`/redeem/` on the site) and the live feed for the OBS overlay (`/overlay/`).
A Cloudflare Worker with one SQLite Durable Object, on Cloudflare's free plan.

- `src/rewards.js`: the menu (costs, cooldowns) and how points are earned. Change it here.
- `src/ledger.js`: the points logic. `src/worker.js`: HTTP routes, Twitch login, sockets.
- Tests: `npm test` (node's own SQLite stands in for the Durable Object).
- Run locally: put `BOT_KEY=<32+ chars>` and `DEV_LOGIN=1` in `.dev.vars`, then `npx wrangler dev`.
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

Errors: `offline`, `paused`, `cooldown` (+`wait`), `not_enough_points` (+`points`, `cost`),
`slow_down`, `needs_choice` (+`choices`), `unknown_reward`, `bad_user`, `bad_key`.

## Turning it on

1. Cloudflare account (free) + an API token from the "Edit Cloudflare Workers" template.
2. A Twitch app at dev.twitch.tv/console (the account needs 2FA): category Website Integration,
   OAuth redirect `https://pausebreak-control.<subdomain>.workers.dev/auth/callback`.
3. Repository secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TWITCH_CLIENT_ID`,
   `TWITCH_CLIENT_SECRET`. goober's key is made on Walley; only its SHA-256 goes in
   `wrangler.toml` as `BOT_KEY_SHA256`. Run the "Deploy the points server" workflow.
4. Put the Worker's address in `data/stream.json` as `"control"`; the site picks it up.
