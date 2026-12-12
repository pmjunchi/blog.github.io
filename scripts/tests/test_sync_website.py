"""Exercise the website's two sync stages without a real vault, Git or network requests."""
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from zoneinfo import ZoneInfo


SCRIPTS = Path(__file__).resolve().parents[1]


class WebsiteSyncTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.repo = self.root / "website"
        scripts = self.repo / "scripts"
        scripts.mkdir(parents=True)
        for name in ("sync-website.sh", "sync-obsidian.mjs", "website-sources.mjs",
                     "sensitive-rules.json"):
            shutil.copy2(SCRIPTS / name, scripts / name)
        shutil.copytree(SCRIPTS / "lib", scripts / "lib")
        (self.repo / "node_modules").symlink_to(SCRIPTS.parent / "node_modules", target_is_directory=True)
        self.vault = self.root / "fixture vault"
        media = self.vault / "03-领域/03-创业/04-自媒体"
        self.export = media / "05-readwise资讯/site-export"
        self.export.mkdir(parents=True)
        self.writing = media / "01-微信公众号"
        self.content = self.repo / "src/content"
        (self.content / "news").mkdir(parents=True)
        (self.content / "writing").mkdir()
        self.today = dt.datetime.now(ZoneInfo("Asia/Shanghai")).date()
        self.yesterday = self.today - dt.timedelta(days=1)
        for date in (self.yesterday, self.today):
            self.write_digest(self.export, date)

    def write_digest(self, folder, date):
        path = folder / f"{date}.json"
        item = {"title": f"AI Daily {date}", "summary": "A short public summary.",
                "url": f"https://news.test/{date}"}
        path.write_text(json.dumps({"date": date.isoformat(), "items": [item]}), encoding="utf-8")
        return path

    def preview(self, *args, expected_exit=0):
        env = {"PATH": os.environ["PATH"], "HOME": str(self.root), "TMPDIR": str(self.root),
               "WJC_VAULT": str(self.vault), "LANG": "en_US.UTF-8"}
        result = subprocess.run(
            ["/bin/bash", "scripts/sync-website.sh", *args], cwd=self.repo, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=20,
        )
        log = result.stdout
        self.assertEqual(result.returncode, expected_exit, log)
        for date in (self.yesterday, self.today):
            self.assertIn(f"src/content/news/{date}.json", log)
        self.assertEqual(list((self.content / "news").iterdir()), [])
        return log

    def test_news_only_skips_symlinks_and_non_daily_exports(self):
        outside = self.write_digest(self.root, self.today - dt.timedelta(days=3))
        (self.export / outside.name).symlink_to(outside)
        (self.export / "history.json").write_text("invalid JSON", encoding="utf-8")
        log = self.preview("--no-writing")
        self.assertIn("已读取 2 份资讯导出", log)
        self.assertNotIn(outside.name, log)
        self.assertNotIn("history.json", log)

    def test_missing_or_empty_writing_preserves_published_copy_and_reports_news(self):
        existing = self.content / "writing/published.md"
        source = "---\nsyncedFrom: obsidian\nsourceId: abcdef123456\n---\nKeep me.\n"
        existing.write_text(source, encoding="utf-8")
        for empty in (False, True):
            with self.subTest(empty=empty):
                if empty:
                    self.writing.mkdir()
                    (self.writing / ".hidden.md").touch()
                    (self.writing / "linked.md").symlink_to(existing)
                log = self.preview(expected_exit=1)
                self.assertNotIn("published.md", log)
                self.assertEqual(existing.read_text(encoding="utf-8"), source)

    def test_readable_writing_includes_only_published_posts(self):
        month = self.writing / "2026-01"
        month.mkdir(parents=True)
        for slug, publish in (("public-post", "true"), ("private-draft", "false")):
            (month / f"{slug}.md").write_text(
                f"---\ntitle: Sample\ndate: 2026-01-01\nslug: {slug}\npublish: {publish}\n---\n\nA short post.\n",
                encoding="utf-8",
            )
        log = self.preview()
        self.assertIn("src/content/writing/public-post.md", log)
        self.assertNotIn("private-draft", log)
        self.assertEqual(list((self.content / "writing").iterdir()), [])
