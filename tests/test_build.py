"""Tests for scripts/build.py. Run: python3 -m unittest discover -s tests"""
import base64
import hashlib
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build  # noqa: E402

PAGES = ["index.html", "mug-network/index.html", "privacy/index.html", "404.html"]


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

    def test_base_path_prefixes_every_local_link(self):
        out = self.built("/pausebreak")
        text = (out / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/pausebreak/assets/css/site.css?v=t3st"', text)
        self.assertIn('href="/pausebreak/mug-network/"', text)
        self.assertNotRegex(text, r'(?:href|src)="/(?!pausebreak/|/)')

    def test_episode_data_cannot_close_its_script(self):
        site = build.Site("t3st")
        site.eps[0]["title"] = "</script><b>x"
        self.assertNotIn("</script>", site.data_json())


if __name__ == "__main__":
    unittest.main()
