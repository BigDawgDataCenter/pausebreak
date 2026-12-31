"""Tests for scripts/build.py. Run: python3 -m unittest discover -s tests"""
import base64
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build  # noqa: E402

PAGES = ["index.html", "mug-network/index.html", "live/index.html", "privacy/index.html",
         "appeals/index.html", "redeem/index.html", "argue/index.html", "404.html"]
ASKS_THE_POINTS_SERVER = ("redeem/index.html", "argue/index.html")


def jpeg_size(path: Path) -> tuple[int, int]:
    """Width and height from a JPEG's start-of-frame marker."""
    data, at = path.read_bytes(), 2
    while data[at + 1] not in (0xC0, 0xC1, 0xC2):
        at += 2 + int.from_bytes(data[at + 2:at + 4], "big")
    return int.from_bytes(data[at + 7:at + 9], "big"), int.from_bytes(data[at + 5:at + 7], "big")


class BuildTest(unittest.TestCase):
    def built(self, base=""):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        out = Path(tmp.name) / "site"
        build.build(out, "t3st", base)
        return out

    def test_every_page_builds_clean(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            self.assertNotIn("{{", text.split('id="pb-data"')[0], page)
            self.assertIn("?v=t3st", text, page)
        self.assertTrue((out / ".nojekyll").exists())
        self.assertTrue((out / "assets" / "js" / "site.js").exists())
        self.assertFalse((out / "_partials").exists())

    def test_policy_allows_exactly_the_inline_script(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            scripts = re.findall(r"<script(?![^>]*\bsrc=)(?![^>]*application/json)[^>]*>(.*?)</script>", text, re.S)
            self.assertEqual(len(scripts), 1, page)
            digest = base64.b64encode(hashlib.sha256(scripts[0].encode()).digest()).decode()
            self.assertIn(f"'sha256-{digest}'", text, page)
            self.assertNotIn("unsafe-inline", text, page)

    @unittest.skipUnless(shutil.which("node"), "needs node to run the page's own script")
    def test_christmas_goes_up_and_comes_down_by_itself(self):
        out = self.built()
        moments = [  # (now, the address, is it Christmas?) The days are Eastern: 5 AM UTC is midnight there.
            ("2026-12-15T04:59:00Z", "", False), ("2026-12-15T05:00:00Z", "", True), ("2026-12-25T17:00:00Z", "", True),
            ("2027-01-02T04:59:00Z", "", True), ("2027-01-02T05:00:00Z", "", False), ("2027-07-04T16:00:00Z", "", False),
            ("2027-12-20T16:00:00Z", "", True), ("2027-07-04T16:00:00Z", "?season=christmas", True),
            ("2026-12-25T17:00:00Z", "?season=off", False),
        ]
        run = """
            const [script, moments] = JSON.parse(require('fs').readFileSync(0, 'utf8')), Real = Date;
            const thing = () => ({ setAttribute() {} });
            globalThis.addEventListener = () => {};
            console.log(JSON.stringify(moments.map(([now, search]) => {
              const got = {};
              globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } };
              globalThis.location = { search };
              globalThis.document = { documentElement: { setAttribute: (k, v) => { got[k] = v; } }, querySelector: thing,
                createElement: thing, head: { appendChild() {} } };
              (0, eval)(script);
              return got['data-season'] === 'christmas' && 'data-js' in got;
            })));
        """
        for page in ("index.html", "live/index.html"):  # the page that goes by the clock, and one that is always night
            text = (out / page).read_text(encoding="utf-8")
            script = re.search(r"<script(?![^>]*\bsrc=)(?![^>]*application/json)[^>]*>(.*?)</script>", text, re.S).group(1)
            seen = subprocess.run(["node", "-e", run], input=json.dumps([script, moments]), capture_output=True, text=True, check=True)
            self.assertEqual(json.loads(seen.stdout), [m[2] for m in moments], page)

    def test_the_christmas_touches_cost_nothing_the_rest_of_the_year(self):
        out = self.built()
        text = (out / "index.html").read_text(encoding="utf-8")
        css = (out / "assets" / "css" / "site.css").read_text(encoding="utf-8")
        hats = re.findall(r'<img class="logo__hat"[^>]*>', text)
        self.assertEqual(len(hats), 2)  # one for the night logo, one for the day logo
        for hat in hats:
            self.assertIn('loading="lazy"', hat)  # and hidden, so it isn't even downloaded
        self.assertIn('html:not([data-season="christmas"]) .logo__hat { display: none; }', css)
        for name in re.findall(r'url\("\.\./img/([^"]+)"\)', css):
            self.assertTrue((out / "assets" / "img" / name).is_file(), name)
        self.assertNotIn("data-season", (out / "assets" / "css" / "overlay.css").read_text(encoding="utf-8"))

    def test_base_path_prefixes_every_local_link(self):
        out = self.built("/pausebreak")
        text = (out / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/pausebreak/assets/css/site.css?v=t3st"', text)
        self.assertIn('href="/pausebreak/mug-network/"', text)
        self.assertNotRegex(text, r'(?:href|src)="/(?!pausebreak/|/)')

    def test_only_the_live_page_may_reach_twitch(self):
        out = self.built()
        control = build.Site("t3st").control()
        desk = f"connect-src 'self' {control} {control.replace('https://', 'wss://', 1)};" if control else "connect-src 'self';"
        newer = f"connect-src 'self' {control};" if control else "connect-src 'self';"
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', text).group(1)
            if page == "live/index.html":
                self.assertIn(f"connect-src 'self' https://decapi.me {control};" if control else "connect-src 'self' https://decapi.me;", policy)
                self.assertIn("frame-src https://www.youtube-nocookie.com https://player.twitch.tv;", policy)
            else:
                self.assertIn(desk if page in ASKS_THE_POINTS_SERVER else newer, policy, page)
                self.assertNotIn("twitch", policy, page)
                self.assertNotIn("decapi", policy, page)

    def test_live_page_carries_its_data_and_script(self):
        out = self.built()
        text = (out / "live" / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="/assets/js/live.js?v=t3st"', text)
        self.assertIn('<script type="application/json" id="pb-live">{"channel":"pausebreaktv"', text)
        self.assertIn('href="https://www.twitch.tv/PauseBreakTV"', text)
        self.assertTrue((out / "assets" / "js" / "live.js").exists())

    def test_every_page_links_twitch_and_the_live_page(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            self.assertIn('href="https://www.twitch.tv/PauseBreakTV"', text, page)
            self.assertIn('href="https://www.instagram.com/pausebreaktv/"', text, page)
            if page != "live/index.html":
                self.assertIn('href="/live/"', text, page)

    def test_appeals_page_writes_an_email_without_showing_the_address(self):
        out = self.built()
        text = (out / "appeals" / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="/assets/js/appeal.js?v=t3st"', text)
        self.assertIn('<form class="appeal needs-js" id="appeal">', text)
        self.assertNotRegex(text, r"<form[^>]*\baction=")
        self.assertIn("form-action 'none'", text)
        self.assertNotIn("support@bigdaddydatacenter.com", text)  # appeal.js puts the address together
        self.assertNotIn("gmail", text.lower())
        js = (out / "assets" / "js" / "appeal.js").read_text(encoding="utf-8")
        self.assertNotIn("support@bigdaddydatacenter.com", js)
        self.assertIn("['support', 'bigdaddydatacenter.com'].join('@')", js)
        self.assertNotIn("gmail", js.lower())
        privacy = (out / "privacy" / "index.html").read_text(encoding="utf-8")
        self.assertIn("support inbox", privacy)
        self.assertNotIn("Gmail", privacy)
        for call in ("fetch(", "XMLHttpRequest", "sendBeacon", "localStorage", "cookie"):
            self.assertNotIn(call, js)
        for page in PAGES:
            self.assertIn('href="/appeals/"', (out / page).read_text(encoding="utf-8"), page)
        self.assertIn("/appeals/</loc>", (out / "sitemap.xml").read_text(encoding="utf-8"))

    def test_points_server_reaches_the_desk_the_form_the_overlay_and_the_episode_list(self):
        def policy(out, page):
            text = (out / page).read_text(encoding="utf-8")
            return re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', text).group(1)
        orig = build.Site.control
        try:
            build.Site.control = lambda self: ""
            out = self.built()
            self.assertIn("connect-src 'self';", policy(out, "redeem/index.html"))
            self.assertIn('data-control=""', (out / "redeem" / "index.html").read_text(encoding="utf-8"))
            self.assertIn('"control":""', (out / "index.html").read_text(encoding="utf-8"))
            build.Site.control = lambda self: "https://pausebreak-control.example.workers.dev"
            out = self.built()
        finally:
            build.Site.control = orig
        for page in (*ASKS_THE_POINTS_SERVER, "overlay/index.html"):
            self.assertIn("connect-src 'self' https://pausebreak-control.example.workers.dev wss://pausebreak-control.example.workers.dev;", policy(out, page), page)
        for page in PAGES:
            if page in ASKS_THE_POINTS_SERVER or page == "live/index.html":
                continue
            self.assertIn("connect-src 'self' https://pausebreak-control.example.workers.dev;", policy(out, page), page)
            self.assertNotIn("wss://", policy(out, page), page)
        self.assertIn("connect-src 'self' https://decapi.me https://pausebreak-control.example.workers.dev;", policy(out, "live/index.html"))
        home = json.loads(re.search(r'<script type="application/json" id="pb-data">(.*?)</script>',
                                    (out / "index.html").read_text(encoding="utf-8"), re.S).group(1))
        self.assertEqual(home["control"], "https://pausebreak-control.example.workers.dev")
        js = (out / "assets" / "js" / "site.js").read_text(encoding="utf-8")
        self.assertIn("/api/episodes", js)
        self.assertIn("loadNewer()", js)

    def test_every_page_has_a_share_picture(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            picture = re.search(r'<meta property="og:image" content="https://pausebreak\.live/([^"]+)">', text)
            self.assertIsNotNone(picture, page)
            self.assertEqual(jpeg_size(out / picture.group(1)), (1200, 630), page)

    def test_the_argument_form_keeps_its_promises(self):
        """/privacy/#docket says what happens to what people type. The code has to agree with it."""
        server = (ROOT / "control" / "src" / "docket.js").read_text(encoding="utf-8")
        worker = (ROOT / "control" / "src" / "worker.js").read_text(encoding="utf-8")
        self.assertIn("KEEP = 90 * DAY", server)
        self.assertIn("get('docket_open', false)", server)  # shut until the owner opens it
        # one place reads the address (door.js), and the worker only ever takes it scrambled, never as it is
        door = (ROOT / "control" / "src" / "door.js").read_text(encoding="utf-8")
        self.assertEqual((door.count("cf-connecting-ip"), worker.count("cf-connecting-ip")), (1, 0))
        self.assertGreater(worker.count("visitor(request)"), 0)
        self.assertEqual(len(re.findall(r"sha256\([\w.]+ \+ visitor\(request\)\)", worker)), worker.count("visitor(request)"))
        out = self.built()
        privacy = (out / "privacy" / "index.html").read_text(encoding="utf-8")
        for promise in ('id="docket"', "We delete it after 90 days, or sooner", "it is never saved", "we show you a number to call and keep nothing"):
            self.assertIn(promise, privacy)
        page = (out / "argue" / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/privacy/#docket"', page)
        for field, (low, high) in {"argument": (8, 140), "mine": (2, 200), "theirs": (10, 240)}.items():
            self.assertIn(f"{field}: {{ min: {low}, max: {high} }}", server)
            self.assertRegex(page, rf'name="{field}"[^>]* minlength="{low}" maxlength="{high}"')
        js = (out / "assets" / "js" / "argue.js").read_text(encoding="utf-8")
        for call in ("localStorage", "sessionStorage", "cookie", "sendBeacon", "innerHTML"):
            self.assertNotIn(call, js)
        hurting = re.search(r"const HURTING = (/.+/i);", server).group(1)
        self.assertIn(hurting, js)  # practice or not, nobody hurting gets a joke back

    def test_the_chat_notice_says_what_the_points_server_really_keeps(self):
        """/privacy/ is a promise. Change how long something is kept, and the page changes with it."""
        crowd = (ROOT / "control" / "src" / "crowd.js").read_text(encoding="utf-8")
        self.assertIn("KEEP = { facts: DAY, refresh: 20 * HOUR, away: 90 * DAY, lookup: 30 * DAY, twitch: 365 * DAY, youtube: 30 * DAY, other: 90 * DAY }", crowd)
        self.assertIn("GONE_TWITCH = 90 * DAY", crowd)     # what we took down
        self.assertIn("""EXPIRES = "kind != 'scam'";""", crowd)     # viewers and followers for sale: no end date
        out = self.built()
        privacy = (out / "privacy" / "index.html").read_text(encoding="utf-8")
        for promise in ("one day at most", "gone once you haven't been here for a month",
                        "until 90 days after you were last here", "Between shows he counts who chats, and nobody who only looks in.", "Messages and comments held or taken down: 90 days, from YouTube 30.", "All of it stands in one log, day by day", "A person takes these by hand. No program collects them.", "a year if it's from Twitch, 30 days if it's from YouTube", "YouTube's own API Services", "https://policies.google.com/privacy", "Chat lines: 14 days.",
                        "Ads for fake viewers or followers, and the account that posted them: no end date.",
                        "Type <b>!optout</b> in our chat", "Nobody gets to erase the proof", 'href="/redeem/#your-data"'):
            self.assertIn(promise, privacy)
        desk = (out / "redeem" / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="your-data"', desk)
        self.assertRegex(desk, r"<button[^>]*data-out[^>]*>Stop counting me</button>")

    def test_the_research_notice_is_on_every_page_and_promises_what_it_should(self):
        """The owner's words (Dec 30 2026). The notice never stands in for a school's or a platform's yes."""
        out = self.built()
        privacy = (out / "privacy" / "index.html").read_text(encoding="utf-8")
        for promise in ('id="research"', "Nothing you post here is private.", "No study is running", "an agreement with Twitch",
                        "never go into a study without your yes", "under 13", "We keep no copy of your address"):
            self.assertIn(promise, privacy)
        for gone in ("does not track you", "no analytics"):
            self.assertNotIn(gone, privacy)
        for page in PAGES:
            self.assertIn('href="/privacy/#research"', (out / page).read_text(encoding="utf-8"), page)

    def test_overlay_page_needs_no_css_from_obs(self):
        # OBS injects its default CSS as an inline style, which the page's CSP refuses,
        # so the overlay's own stylesheet must make the page see-through and fixed-size.
        css = (ROOT / "src" / "assets" / "css" / "overlay.css").read_text(encoding="utf-8")
        rule = re.search(r"^html, body \{([^}]*)\}", css, re.M)
        self.assertIsNotNone(rule)
        for decl in ("margin: 0", "width: 1920px", "height: 1080px", "overflow: hidden", "background: transparent"):
            self.assertIn(decl, rule.group(1), decl)

    def test_control_address_must_be_plain_https(self):
        site = build.Site("t3st")
        for bad in ("http://x.dev", "https://x.dev/path", "https://x.dev; script-src *", "javascript:alert(1)"):
            site.stream["control"] = bad
            with self.assertRaises(build.BuildError, msg=bad):
                site.control()
        site.stream["control"] = "https://pausebreak-control.abc.workers.dev/"
        self.assertEqual(site.control(), "https://pausebreak-control.abc.workers.dev")

    def test_overlay_bar_waits_fully_off_screen(self):
        # Empty, the "redeemed" bar is only about 265px wide, so a percentage alone left its edge showing on stream.
        css = (ROOT / "src" / "assets" / "css" / "overlay.css").read_text(encoding="utf-8")
        rule = re.search(r"\.third \{([^}]*)\}", css).group(1)
        self.assertIn("left: 64px;", rule)
        self.assertIn("transform: translateX(calc(-100% - 160px));", rule)

    def test_overlay_is_hidden_and_the_desk_is_listed(self):
        out = self.built()
        overlay = (out / "overlay" / "index.html").read_text(encoding="utf-8")
        self.assertIn('<meta name="robots" content="noindex">', overlay)
        self.assertIn('src="/assets/js/overlay.js?v=t3st"', overlay)
        # overlay.js opens the box overlay-xmas.js leaves for it, so that one has to run first
        self.assertLess(overlay.index("/assets/js/overlay-xmas.js?v=t3st"), overlay.index("/assets/js/overlay.js?v=t3st"))
        sitemap = (out / "sitemap.xml").read_text(encoding="utf-8")
        self.assertIn("/redeem/</loc>", sitemap)
        self.assertNotIn("/overlay/", sitemap)
        for page in PAGES:
            self.assertIn('href="/redeem/"', (out / page).read_text(encoding="utf-8"), page)

    def test_the_christmas_rewards_are_light_and_say_what_they_keep(self):
        out = self.built()
        files = list((out / "assets" / "xmas").iterdir())
        self.assertEqual({f.suffix for f in files}, {".webp", ".ogg"})
        self.assertLess(sum(f.stat().st_size for f in files), 4_000_000)  # the stream PC loads all of it in one go
        self.assertIn("stocking:${user_id}", (ROOT / "control" / "src" / "ledger.js").read_text(encoding="utf-8"))
        self.assertIn("a mark that you had your Christmas stocking, so nobody gets two",
                      (out / "privacy" / "index.html").read_text(encoding="utf-8"))

    def test_live_data_cannot_close_its_script(self):
        site = build.Site("t3st")
        site.stream["next"]["title"] = "</script><b>x"
        self.assertNotIn("</script>", site.live_json())

    def test_episode_data_cannot_close_its_script(self):
        site = build.Site("t3st")
        site.eps[0]["title"] = "</script><b>x"
        self.assertNotIn("</script>", site.data_json())

    def with_first_episode(self, **changes):
        archive = json.loads(build.EPISODES_PATH.read_text(encoding="utf-8"))
        archive["episodes"][0].update(changes)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "episodes.json"
        path.write_text(json.dumps(archive), encoding="utf-8")
        with unittest.mock.patch.object(build, "EPISODES_PATH", path):
            return self.built(), archive["episodes"][0]["id"]

    def test_braces_in_a_title_read_as_typed(self):
        out, vid = self.with_first_episode(title="Who {{EP_ID}} said }} that")
        page = (out / "episodes" / vid / "index.html").read_text(encoding="utf-8")
        self.assertIn("Who &#123;&#123;EP_ID&#125;&#125; said &#125;&#125; that", page)

    def test_an_episode_id_can_only_be_a_video_id(self):
        for bad in ("../../index", "", "-VuJgc1-b6g\n"):
            with self.assertRaises(build.BuildError):
                self.with_first_episode(id=bad)

    def test_day_mode_opts_out_of_forced_dark(self):
        # Chrome's dark mode for websites repainted the cream day page brown;
        # "only light" on the day root tells it to leave the page alone
        css = (ROOT / "src" / "assets" / "css" / "site.css").read_text(encoding="utf-8")
        day = re.search(r'html\[data-mode="day"\]\s*\{([^}]*)\}', css)
        self.assertIsNotNone(day)
        self.assertRegex(day.group(1), r"color-scheme:\s*only light;")
        out = self.built()
        home = (out / "index.html").read_text(encoding="utf-8")
        self.assertIn('meta[name="color-scheme"]', home)
        self.assertIn('only light', home)

    def test_every_episode_gets_its_own_page_with_share_tags_and_nav(self):
        out = self.built()
        site = build.Site("t3st")
        ep_pages = sorted((out / "episodes").glob("*/index.html"))
        self.assertEqual(len(ep_pages), len(site.eps))
        sitemap = (out / "sitemap.xml").read_text(encoding="utf-8")
        for i, ep in enumerate(site.eps):
            p = out / "episodes" / ep["id"] / "index.html"
            self.assertTrue(p.is_file(), ep["id"])
            text = p.read_text(encoding="utf-8")
            self.assertNotIn("{{", text.split('id="pb-data"')[0], ep["id"])
            self.assertNotIn("<iframe", text, ep["id"])  # player loads only after a tap
            self.assertIn(f'data-ep-play="{ep["id"]}"', text, ep["id"])
            self.assertIn(f'<link rel="canonical" href="https://pausebreak.live/episodes/{ep["id"]}/">', text)
            self.assertIn(f'<meta property="og:url" content="https://pausebreak.live/episodes/{ep["id"]}/">', text)
            self.assertIn(f'<meta property="og:image" content="https://pausebreak.live/assets/img/share-{ep["show"]}.jpg">', text)
            self.assertTrue((out / "assets" / "img" / f'share-{ep["show"]}.jpg').is_file(), ep["show"])
            self.assertIn(f'/episodes/{ep["id"]}/</loc>', sitemap)
            # CSP matches inline script
            scripts = re.findall(r"<script(?![^>]*\bsrc=)(?![^>]*application/json)[^>]*>(.*?)</script>", text, re.S)
            self.assertEqual(len(scripts), 1, ep["id"])
            digest = base64.b64encode(hashlib.sha256(scripts[0].encode()).digest()).decode()
            self.assertIn(f"'sha256-{digest}'", text, ep["id"])
            # Prev / next links
            if i + 1 < len(site.eps):
                self.assertIn(f'href="/episodes/{site.eps[i + 1]["id"]}/"', text)
            if i - 1 >= 0:
                self.assertIn(f'href="/episodes/{site.eps[i - 1]["id"]}/"', text)

    def test_home_plays_steelman_and_happy_accidents_and_mug_network_stays_mug(self):
        out = self.built()
        home = (out / "index.html").read_text(encoding="utf-8")
        mug = (out / "mug-network" / "index.html").read_text(encoding="utf-8")
        home_data = json.loads(re.search(r'<script type="application/json" id="pb-data">(.*?)</script>', home, re.S).group(1))
        mug_data = json.loads(re.search(r'<script type="application/json" id="pb-data">(.*?)</script>', mug, re.S).group(1))
        self.assertIn("steelman", {s["key"] for s in home_data["shows"]})
        self.assertIn("happy_accidents", {s["key"] for s in home_data["shows"]})
        self.assertTrue(any(e["show"] == "steelman" for e in home_data["episodes"]))
        self.assertLessEqual({"cmNrWVaoyao", "qK9EXaFZYRM", "L0ULo1l00J8"},
                             {e["id"] for e in home_data["episodes"] if e["show"] == "happy_accidents"})
        self.assertIn('data-show="steelman"', home)
        self.assertIn('data-show="happy_accidents"', home)
        self.assertNotIn("steelman", {s["key"] for s in mug_data["shows"]})
        self.assertNotIn("happy_accidents", {s["key"] for s in mug_data["shows"]})
        self.assertFalse(any(e["show"] in ("steelman", "happy_accidents") for e in mug_data["episodes"]))
        self.assertNotIn('id="show-steelman"', mug)
        self.assertNotIn('id="show-happy_accidents"', mug)
        self.assertNotIn("Straws, Carts", mug)
        self.assertNotIn("The Cloud That Forgot How to Rain", mug)
        self.assertIn("<b>8</b> shows", mug)
        steel = (out / "episodes" / "-VuJgc1-b6g" / "index.html").read_text(encoding="utf-8")
        self.assertIn("Steelman", steel)
        self.assertIn('href="/"', steel)
        self.assertNotIn("The Mug Network", steel.split("<main")[1].split("</main>")[0])

    def test_phone_list_copy_and_no_js_hooks(self):
        out = self.built()
        home = (out / "index.html").read_text(encoding="utf-8")
        mug = (out / "mug-network" / "index.html").read_text(encoding="utf-8")
        missing = (out / "404.html").read_text(encoding="utf-8")
        css = (out / "assets" / "css" / "site.css").read_text(encoding="utf-8")
        js = (out / "assets" / "js" / "site.js").read_text(encoding="utf-8")
        self.assertIn('href="#blocks">Pick a show</a>', home)
        self.assertIn('href="#schedule">Schedule</a>', home)
        self.assertIn(">Cartoon blocks</h2>", home)
        self.assertIn("▶ Play Ep ", home)
        self.assertIn("Mug Network playlist", home)
        self.assertIn("CARTOONS: ON AIR", home)
        self.assertIn("Somebody hits Pause/Break at 6 PM ET.", home)
        self.assertIn("Exhibit A. Tap the TV in aisle 4.", home)
        self.assertIn('class="count needs-js"', home)
        self.assertIn('class="day-hero__key needs-js"', home)
        self.assertIn('class="nav__feed needs-js"', home)
        self.assertIn("SLOT 02 · A PAUSE BREAK BLOCK", mug)
        self.assertIn("SYSTEM STATUS / SLOT 02", mug)
        self.assertIn("Slot 02 on Pause Break", mug)
        self.assertIn(">The shows</h2>", mug)
        self.assertIn("8 SERVICES · ALL RECURRING", mug)
        self.assertIn('href="/#blocks">Pick a show</a>', missing)
        self.assertIn("ASSIGNED TO: NOBODY", missing)
        self.assertIn("No signal. Even the backup feed needs internet.", home)
        self.assertIn("Try again", home)
        self.assertIn("html:not([data-js]) .needs-js", css)
        self.assertIn("html[data-js] .archive.is-collapsed tr.is-extra", css)
        self.assertIn("root.dataset.ready", js)
        # the head's script gives the plain page back when site.js never starts; the overlay has no site.js
        overlay = (out / "overlay" / "index.html").read_text(encoding="utf-8")
        for text in (home, mug, missing):
            self.assertIn('hasAttribute("data-ready")', text)
        self.assertNotIn("data-ready", overlay)
        self.assertIn("navigator.onLine === false", js)
        self.assertNotIn("BACKUP FEED: ON AIR", home)
        self.assertNotIn("See the schedule", home.split('id="tonight"')[1].split('id="status"')[0])

    def test_youtube_nights_name_the_shows(self):
        out = self.built()
        home = (out / "index.html").read_text(encoding="utf-8")
        lineup = home.split('class="lineup"')[1].split("</ul>")[0]
        self.assertNotIn(">Mug Network Ep", lineup)
        site = build.Site("t3st")
        posted = {
            "from": "2026-12-23", "to": "2026-12-23", "time": "18:00", "where": "YouTube",
            "href": "mug", "title": "Mug night", "shows": ["small_correction", "dead_air"],
        }
        html = site._lineup_shows(posted)
        self.assertIn('class="episode"', html)
        self.assertIn("Small Correction", html)
        self.assertIn("Dead Air", html)
        self.assertIn("data-play=", html)
        coming = dict(posted, **{"from": "2030-01-02", "to": "2030-01-02"})  # not out yet: the names stay plain
        self.assertIn("Small Correction and Dead Air", site._lineup_shows(coming))
        self.assertNotIn("<a", site._lineup_shows(coming))

    def test_phone_list_two_hooks(self):
        out = self.built()
        live = (out / "live" / "index.html").read_text(encoding="utf-8")
        argue = (out / "argue" / "index.html").read_text(encoding="utf-8")
        desk = (out / "redeem" / "index.html").read_text(encoding="utf-8")
        css = (out / "assets" / "css" / "site.css").read_text(encoding="utf-8")
        live_js = (out / "assets" / "js" / "live.js").read_text(encoding="utf-8")
        site_js = (out / "assets" / "js" / "site.js").read_text(encoding="utf-8")
        argue_js = (out / "assets" / "js" / "argue.js").read_text(encoding="utf-8")
        desk_js = (out / "assets" / "js" / "redeem.js").read_text(encoding="utf-8")
        self.assertNotIn("LIVE ON TWITCH", live.split("<main")[0])
        self.assertIn("CH 02 · CARTOONS ON TWITCH", live)
        self.assertIn("Twitch nights start at 8 PM Eastern.", live)
        self.assertIn('href="/?mode=night"', live)
        self.assertIn("Show rundown", live)
        self.assertIn("Full schedule", live)
        self.assertIn("▶ Play ", live)
        self.assertIn("SCHEDULED", site_js)
        self.assertIn("attributeFilter: ['data-live']", site_js)
        self.assertIn("renderBoard(Date.now())", site_js)
        self.assertIn("a rebuild every minute would drop the keyboard's place", site_js)
        self.assertIn("SIGNAL UNKNOWN", live_js)
        self.assertIn("Check Twitch", live_js)
        self.assertIn("Watch on Twitch", live_js)
        sched = live.split('class="sched"')[1].split("</ol>")[0]
        youtube_rows = [row for row in re.findall(r'<li class="sched__row".*?</li>', sched, re.S) if ">YouTube<" in row]
        self.assertTrue(youtube_rows)
        for row in youtube_rows:
            self.assertIn('<span class="sched__show">', row)
            self.assertNotIn("playlist?list=", row)
        self.assertIn('data-form data-wait hidden', argue)
        self.assertIn("removeAttribute('data-wait')", argue_js)
        self.assertIn("formDead", site_js)
        self.assertIn("data-form-wait", argue)
        self.assertNotIn('class="no-js slip__note"', argue)
        self.assertIn("Make a practice slip", argue_js)
        self.assertIn("No answer yet. Look for a case number after you send.", argue_js)
        self.assertIn("At least 8 characters for the argument", argue_js)
        self.assertIn("data-login hidden", desk)
        self.assertIn("data-login-wait", desk)
        self.assertIn("Checking…", desk)
        self.assertIn("Retry connection", desk_js)
        self.assertIn("Can't reach the leaderboard.", desk_js)
        self.assertIn("Can't get the tape.", desk_js)
        self.assertIn("No confirmation from the desk. Please try again.", desk_js)
        self.assertIn("@media (max-width: 380px)", css)
        self.assertIn("#ar-title { font-size: 2.375rem; }", css)

    def test_episode_pages_respect_base_path(self):
        out = self.built("/pausebreak")
        site = build.Site("t3st", "/pausebreak")
        mid = site.eps[1]
        text = (out / "episodes" / mid["id"] / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/pausebreak/assets/css/site.css?v=t3st"', text)
        self.assertIn(f'href="/pausebreak/episodes/{site.eps[0]["id"]}/"', text)
        self.assertIn(f'href="/pausebreak/episodes/{site.eps[2]["id"]}/"', text)
        self.assertNotRegex(text, r'(?:href|src)="/(?!pausebreak/|/)')

    def test_every_local_file_the_pages_ask_for_is_there(self):
        out = self.built()
        missing = []
        attr = re.compile(r"""\b(?:href|src|poster)=["']([^"']+)["']""")
        srcset = re.compile(r"""\bsrcset=["']([^"']+)["']""")
        css_url = re.compile(r"""url\((["']?)([^"')]+)\1\)""")
        for html in out.rglob("*.html"):
            text = html.read_text(encoding="utf-8")
            refs = [m.group(1) for m in attr.finditer(text)]
            for m in srcset.finditer(text):
                refs.extend(part.strip().split()[0] for part in m.group(1).split(",") if part.strip())
            for ref in refs:
                if ref.startswith(("http://", "https://", "mailto:", "data:", "javascript:", "#")):
                    continue
                path = ref.split("?")[0].split("#")[0]
                if not path:
                    continue
                target = (out / path.lstrip("/")) if path.startswith("/") else (html.parent / path)
                if path.endswith("/") or target.is_dir():
                    target = target / "index.html"
                if not target.exists():
                    missing.append(f"{html.relative_to(out)} -> {ref}")
        for css in out.rglob("*.css"):
            for m in css_url.finditer(css.read_text(encoding="utf-8")):
                ref = m.group(2)
                if ref.startswith("data:"):
                    continue
                target = (css.parent / ref.split("?")[0]).resolve()
                if not target.exists():
                    missing.append(f"{css.relative_to(out)} -> {ref}")
        self.assertEqual(missing, [])

    def test_loose_keys_are_on_every_page_but_two(self):
        out = self.built("/pausebreak")
        site = build.Site("t3st", "/pausebreak")
        for page in out.rglob("*.html"):
            text = page.read_text(encoding="utf-8")
            found = re.findall(r'class="loose loose--(\w+)" href="([^"]+)"', text)
            if page.parent.name in ("play", "overlay"):  # the game wants the whole screen, the overlay sits on the stream
                self.assertEqual(found, [], page)
                continue
            self.assertEqual(len(found), 10, page)
            for name, href in found:
                self.assertRegex(href, r"^(https://|/pausebreak/)", f"{page}: {name}")
            self.assertIn(site.stream["url"], dict(found)["twitch"])
        home = (out / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/pausebreak/" aria-current="page"><img', home)
        self.assertEqual(len(re.findall(r'class="loose [^>]*aria-current', home)), 1)

    def test_quiet_moments_copy_and_rules(self):
        out = self.built()
        home = (out / "index.html").read_text(encoding="utf-8")
        live = (out / "live" / "index.html").read_text(encoding="utf-8")
        missing = (out / "404.html").read_text(encoding="utf-8")
        overlay = (out / "overlay" / "index.html").read_text(encoding="utf-8")
        css = (out / "assets" / "css" / "site.css").read_text(encoding="utf-8")
        site_js = (out / "assets" / "js" / "site.js").read_text(encoding="utf-8")
        live_js = (out / "assets" / "js" / "live.js").read_text(encoding="utf-8")

        # 1. Live, off the air (reserved in layout, gated on state === 'off' and !nearListedShow)
        self.assertIn("Off air. Please don't stand by on our account.", live)
        self.assertIn("data-pgm-quiet", live)
        self.assertIn("nearListedShow", live_js)
        self.assertIn("state === 'off' && !nearListedShow(now)", live_js)
        self.assertIn(".pgm__quiet", css)

        # 2. Schedule really empty ("soon" rows do not count as dated)
        self.assertIn("We have a time zone. That's as far as we got.", site_js)
        empty_site = build.Site("t3st")
        empty_site.board = [{"where": "Twitch", "href": "twitch", "title": "More soon"}]
        self.assertFalse(empty_site.has_dated_board())
        vals = empty_site.values({"path": "/"})
        self.assertEqual(vals["HOME_BOARD_LINE"], "We have a time zone. That's as far as we got.")
        self.assertEqual(vals["LIVE_BOARD_LINE"], "We have a time zone. That's as far as we got.")

        # 3. The TV's no-picture note only shows when the visitor is offline, so it never sends them to YouTube
        self.assertIn("No signal. Even the backup feed needs internet.", home)

        # 4. Missing page keeps ticket line and both buttons
        self.assertIn("<h1>Page missing.</h1>", missing)
        self.assertIn("<p>There's a clean rectangle in the dust where it goes.</p>", missing)
        self.assertIn("INC-404 · STATUS: NOT FOUND · ASSIGNED TO: NOBODY", missing)
        self.assertIn('href="/#blocks">Pick a show</a>', missing)
        self.assertIn('href="/mug-network/">The Mug Network</a>', missing)

        # 5. Very end of home page only
        self.assertIn("That's it. The rest is floor.", home)
        self.assertNotIn("That's it. The rest is floor.", live)
        self.assertNotIn("That's it. The rest is floor.", missing)
        self.assertNotIn("That's it. The rest is floor.", overlay)

        # 6. Big key lines (in memory only, no storage, announced once via #announce)
        for line in (
            "So that's what it does.",
            "And that's how you put it back.",
            "I'll get a pencil.",
            "I like the fifth one. It goes across the other four.",
            "Ten. I'm just counting the slashes now.",
            "You can rest your hand. I'll rest mine.",
            "I'll turn the paper over.",
            "A hundred. I put us both down for the shift.",
        ):
            self.assertIn(line, site_js)
        for call in ("localStorage", "sessionStorage", "document.cookie"):
            self.assertNotIn(call, site_js)
        self.assertEqual(home.count('data-key-line aria-hidden="true" hidden'), 2)
        self.assertIn('id="night-quiet" aria-hidden="true"', home)
        self.assertIn(".quiet-note", css)

        # 7. 4:00 to 4:59 AM Eastern on the night page
        self.assertIn("It's four. The chair without the squeak is yours.", site_js)
        self.assertIn("et(now).h === 4", site_js)


if __name__ == "__main__":
    unittest.main()
