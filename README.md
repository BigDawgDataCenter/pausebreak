# Pause Break

The late-night cartoon network from BigDaddy Data Center. Home of Steelman, The Mug Network and Happy Accidents.
Live at https://pausebreak.live

## The look

By day the site is the BigDaddy Data Center **status page**: putty beige, every system
working suspiciously well, a countdown, and a giant clay Pause/Break key. At **6 PM
Eastern** the key presses itself, the screen switches off like an old CRT, and the
**backup feed** comes on: a dark server aisle, a TV on a school AV cart, and the cartoons.
At 6 AM the servers come back. Visitors can press the key themselves (or the real
Pause/Break key on a keyboard); `?mode=day` or `?mode=night` forces either look.

The network jokes: shows are filed as **incidents**, blocks are **services** in rack
**slots**, bumps are deadpan **notices**. Every character is an original. Fonts: Archivo,
Archivo Black, IBM Plex Mono and VT323 (all SIL Open Font License, served from this site).

House rules: no politics or religion, no real people's likeness, never another network's
or show's names, logos, characters or art.

## How it works

- `src/` holds the pages. `src/_partials/` are shared pieces. `{{PLACEHOLDERS}}` are
  filled by `scripts/build.py` from `data/`.
- `data/shows.json` is the network: air time, the blocks (`rack`), the shows, the cast.
  The Mug Network shows sit with The Mug Network block. Steelman and Happy Accidents have
  their own block on the home page TV, night guide and incident log. `/mug-network/` lists
  only Mug shows.
- `data/stream.json` has this week's **board**, the one schedule every page shows (next section).
- `data/episodes.json` is the episode archive. `scripts/refresh_episodes.py` fills it from
  YouTube's public feeds. Mug titles look like `Episode title | Show name, Ep 4`. Full
  Steelman episodes are titled `Steelman, Ep. N: ...`. Happy Accidents have free titles, so
  they are listed by video id in `data/shows.json`. Shorts and trailers stay out.
- `src/assets/js/site.js` does only what depends on the clock: day or night, the
  countdown, tonight's guide, "new" badges, the uptime bars, and the TV player.
  After it draws the episode list that came with the page, it asks the points server
  (`GET /api/episodes`) for anything newer. If that server or YouTube is down, the
  page keeps the list it already drew.
- No cookies, no storage, no trackers. YouTube loads only when a visitor presses
  play (then the episode loads from youtube-nocookie.com). The live page also asks
  decapi.me whether we are on air, see below. Each page's
  Content-Security-Policy allows exactly its one inline script.

```
python3 -m unittest discover -s tests       # tests
python3 scripts/refresh_episodes.py --dry-run
python3 scripts/build.py --out _site        # then serve _site/ with any static server
```

## The board (do this every week)

`"board"` in `data/stream.json` is the schedule on the home page and on `/live/`, all Eastern. One row
is one night, or a run of nights:

```
{"from": "2026-12-22", "to": "2026-12-27", "time": "20:00", "minutes": 14, "where": "Twitch",
 "href": "twitch", "title": "Encore week", "note": "...", "line": "...", "rundown": [...]}
```

- `href`: `twitch`, `mug` (The Mug Network's playlist) or `show:<key>` (one show's playlist).
- YouTube rows: `shows` lists the show keys that night covers, so the row says OUT NOW once they are up.
- Twitch rows: `minutes` is how long it really runs. `line` and `rundown` fill the monitor and the
  rundown on `/live/` when that night is next. A night lights up every block that its title or a rundown
  `seg` starts with, so write the full name ("Steelman Ep 2").
- A row with no `from` is "more soon". It never names a day.

The pages work the rest out from the clock: tonight, on now, back tomorrow, over, and what is next.
Never write "tonight" or a date into a page or a script: a test stops the deploy if you do. A row with
a mistake in it (a bad date, an unknown show) stops the build too, so the last good site stays up.

What airs on Twitch is a different file, `data/lineup.json`. Master Control reads it, the pages do not.

## The live page

`/live/` is **master control** for PauseBreakTV, the network's live channel on Twitch: an
ON AIR sign that lights up, a program monitor with a test card while we're off air, the
next broadcast with a countdown, its rundown, a patch bay of links and a station log.

- `data/stream.json` holds the channel, the board, the station log, and `next`: what the monitor
  says when no Twitch night is left on the board.
- `src/assets/js/live.js` asks decapi.me for the channel's uptime once a minute while the
  page is visible. Nothing from Twitch loads until a visitor presses **Tune in** (on screens
  under 400 px that button just opens Twitch, since Twitch's player needs 400 px).
- Only this page's Content-Security-Policy allows decapi.me and player.twitch.tv.

## The docket

`/argue/` is where people hand Steelman an argument: their side, then the other side's best case. That
second part is the whole show, so the form won't file without it.

- It is shut until the owner opens it: `/redeem/`, logged in as PauseBreakTV, "Open the docket". While it is
  shut, or with `/argue/?try=1`, the page is a practice run and nothing typed leaves it.
- What people hand in shows up in that same list. "Keep for the show" pins one, "Toss" deletes it.
  Read the list before writing an episode; anything left is deleted after 90 days.
- The page tells people what we keep and `src/privacy/index.html` says it in full: change them together.
- How it works: `src/assets/js/argue.js` here and `control/src/docket.js` on the points server.

## Share pictures

What shows when somebody shares a page is `src/assets/img/share-<name>.jpg`, 1200x630. A page picks its own with
`share: share-argue-2` in its front matter; the rest use `share-pausebreak`. `scripts/share-cards.html` draws them.

## Deploys

`.github/workflows/pages.yml` builds and deploys to GitHub Pages on every push to `main`,
and checks YouTube right after each 6 PM drop (Monday to Thursday) plus a few times a day.
A scheduled run only deploys when the episode list changed. GitHub's timers can lag, so
the points server also reads the same YouTube feeds, keeps the last good copy, and asks
YouTube at most once every two minutes. Asset links carry `?v=<commit>`
because GitHub Pages lets browsers keep files for ten minutes.

## Adding a block

1. Put a 16:9 picture in `src/assets/img/` as `block-<key>-480.webp` and `block-<key>-800.webp`. Take it from
   the show itself, with no captions on it.
2. Add it to `rack` in `data/shows.json`. The order there is the slot order on the home page. `idle` is what
   its pill says when the board has nothing for it.
3. Give it a page like `src/mug-network/index.html` if it needs one, and point `href` at it.
4. If the block's episodes should play on the home page TV, add each show to `shows` with its
   channel number, playlist, and pictures `show-<key>-480.webp`, `show-<key>-800.webp`,
   `show-<key>-1600.webp` and `share-<key>.jpg`.

## The address

The site lives at **pausebreak.live** (registered at GoDaddy 12/15/2026). Its GoDaddy DNS has the four
GitHub Pages A records (185.199.108.153 to 185.199.111.153) on `@` and a CNAME `www` pointing to
`bigdawgdatacenter.github.io`. The custom domain and "Enforce HTTPS" are set in the repository's Pages settings.
After any domain change, re-run the Pages workflow so the build gets the new base.

The old address, pausebreak.bigdaddydatacenter.com, forwards to pausebreak.live (GoDaddy forwarding on
bigdaddydatacenter.com). The control Worker still accepts both origins.

## Copyright

© 2026 BigDaddy Data Center. All rights reserved. The Pause Break name, its shows, characters and art are original work. No license is granted to reuse them.
