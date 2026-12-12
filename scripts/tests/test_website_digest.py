"""Offline regression tests for the website-only Readwise digest."""
import datetime as dt
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch


HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("website_digest", HERE.parent / "website-digest.py")
digest = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(digest)


def story(slug):
    return {"title": slug, "summary": "Summary " + slug, "url": "https://news.test/" + slug}


def fake_reader():
    # No messaging or send-history API is allowed on this reader.
    reader = Mock(spec_set=[
        "now", "previous_workday", "WEEK_DAYS", "TARGET_RESULT_COUNT", "website_model_error",
        "canonicalize_url", "make_text_key", "fetch_docs", "normalize_docs", "dedup",
        "batch_ai_filter", "batch_translate", "dedup_semantic", "dedup_against_history",
        "dedup_against_history_semantic", "batch_score", "calc_score", "batch_insight",
        "generate_headline",
    ])
    reader.website_model_error = None
    reader.WEEK_DAYS = 7
    reader.TARGET_RESULT_COUNT = 1
    reader.canonicalize_url.side_effect = lambda url: url.split("?")[0]
    reader.make_text_key.side_effect = lambda title, summary: title + summary
    reader.fetch_docs.return_value = [story("one")]
    for name in ("normalize_docs", "dedup", "batch_ai_filter", "batch_translate", "dedup_semantic"):
        getattr(reader, name).side_effect = lambda docs: docs
    for name in ("dedup_against_history", "dedup_against_history_semantic"):
        getattr(reader, name).side_effect = lambda docs, history: (docs, [])
    reader.batch_score.return_value = {"0": {"score": 8}, "1": {"score": 9}}
    reader.calc_score.side_effect = lambda data: data["score"]
    reader.batch_insight.return_value = {"0": "洞察"}
    reader.generate_headline.return_value = "今日资讯"
    return reader


class WebsiteDigestTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=HERE)
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.reader_dir = self.root / "reader"
        self.export = self.reader_dir / "site-export"
        self.archive = self.root / "archive"
        self.output = self.root / "output"
        self.reader = fake_reader()

    def run_day(self, date):
        argv = ["website-digest.py", "--date", date, "--reader", str(self.reader_dir),
                "--output", str(self.output)]
        with patch.object(digest, "ARCHIVE", self.archive), \
             patch.object(digest, "load_reader", return_value=self.reader) as load, \
             patch.object(sys, "argv", argv), patch.object(sys, "stdout", io.StringIO()):
            digest.main()
        return load

    def write_day(self, folder, date, item):
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / (date + ".json")
        path.write_text(json.dumps({"date": date, "items": [item]}), encoding="utf-8")
        return path

    def test_both_weekend_days_only_write_public_fields(self):
        self.reader_dir.mkdir()
        history = self.reader_dir / "history.json"
        history.write_bytes(b"unchanged")
        expected = {history}
        for date in ("2024-01-06", "2024-01-07"):
            with self.subTest(date=date):
                best = dict(story(date), score=9, score_detail={"internal": True}, summary_zh="摘要")
                self.reader.fetch_docs.return_value = [story("other"), best]
                self.run_day(date).assert_called_once_with(self.reader_dir.resolve())
                cutoff = self.reader.now()
                self.assertEqual(cutoff, dt.datetime.fromisoformat(date + "T08:30:00+08:00"))
                self.assertEqual(self.reader.previous_workday(cutoff), cutoff - dt.timedelta(days=1))
                path = self.output / (date + ".json")
                expected.add(path)
                self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {
                    "date": date, "headline": "今日资讯",
                    "items": [dict(story(date), summary="摘要", insight="洞察")],
                })
                self.assertEqual(history.read_bytes(), b"unchanged")
                self.assertEqual({p for p in self.root.rglob("*") if p.is_file()}, expected)

    def test_cross_day_dedup_includes_archive_export_and_staged_days(self):
        for folder, date, slug in [(self.archive, "2024-01-03", "a"),
                                   (self.export, "2024-01-04", "b"),
                                   (self.output, "2024-01-05", "c")]:
            self.write_day(folder, date, story(slug))
        self.write_day(self.archive, "2023-12-01", story("old"))
        self.reader.fetch_docs.return_value = [story("a?source=x"), story("b"), story("c"), story("old")]
        self.run_day("2024-01-06")
        self.reader.batch_ai_filter.assert_called_once_with([story("old")])
        history = self.reader.dedup_against_history.call_args.args[1]
        self.assertEqual([h["title"] for h in history], ["a", "b", "c"])
        self.reader.dedup_against_history_semantic.assert_called_once_with([story("old")], history)

    def test_no_candidates_or_all_rejected_never_writes_empty_digest(self):
        self.reader.fetch_docs.return_value = []
        self.run_day("2024-01-06")
        self.reader.batch_ai_filter.assert_not_called()
        self.assertFalse(self.output.exists())
        self.reader.fetch_docs.return_value = [story("duplicate")]
        self.reader.dedup_against_history_semantic.side_effect = lambda docs, history: ([], docs)
        self.run_day("2024-01-07")
        self.reader.batch_score.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_rate_limit_only_uses_known_sources_and_does_not_invent_insights(self):
        self.write_day(self.archive, "2024-01-05", story("previous"))
        item = dict(story("fresh"), title="AI agents in practice", summary="A real public summary.")
        self.reader.fetch_docs.return_value = [
            dict(item, url="https://unseen.test/article"), story("off topic"), item,
        ]
        self.reader.website_model_error = "RateLimitError"
        with patch.object(sys, "stderr", io.StringIO()):
            self.run_day("2024-01-06")
        report = json.loads((self.output / "2024-01-06.json").read_text())
        self.assertEqual(report["items"], [item])
        self.reader.batch_insight.assert_not_called()
        self.reader.batch_translate.assert_not_called()

    def test_existing_day_in_any_source_skips_reader_and_preserves_file(self):
        for folder in (self.archive, self.export, self.output):
            with self.subTest(folder=folder):
                path = self.write_day(folder, "2024-01-06", story("existing"))
                original = path.read_bytes()
                self.run_day("2024-01-06").assert_not_called()
                self.assertEqual(path.read_bytes(), original)
                self.assertEqual([p for p in self.root.rglob("*.json")], [path])
                path.unlink()


if __name__ == "__main__":
    unittest.main()
