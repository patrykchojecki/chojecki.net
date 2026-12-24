"""Ensure the deployment gate rejects sensitive artifacts at any depth."""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path

from test_site_metadata import ORIGIN, checker, document, nodes


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / "index.html").write_text("<h1>Home</h1><main></main>" + document(nodes()))
        (self.root / "sitemap.xml").write_text(
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            f'<url><loc>{ORIGIN}</loc></url></urlset>'
        )

    def test_normal_public_assets_pass(self):
        for name in ("assets/main.js", "images/profile.png", "data/public.json", ".well-known/security.txt"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("public content")
        with contextlib.redirect_stdout(io.StringIO()):
            checker.check_site(self.root)

    def test_journal_feed_links_only_the_current_note(self):
        now = checker.Page('<article id="2026-12"></article>')
        link = "https://chojecki.net/now/#2026-12"
        latest = (f'<item><link>{link}</link><guid isPermaLink="false">{link}</guid>'
                  "<pubDate>Thu, 24 Dec 2026 00:00:00 +0800</pubDate>"
                  '<description>&lt;a href="https://chojecki.net/stocks/"&gt;Stocks&lt;/a&gt;</description></item>')
        older = ('<item><guid isPermaLink="false">https://chojecki.net/now/#2026-07</guid>'
                 '<pubDate>Tue, 28 Jul 2026 00:00:00 +0800</pubDate><description>July note</description></item>')
        feed = f"<rss><channel>{latest}{older}</channel></rss>"
        path = self.root / "feed.xml"
        for invalid in ("<rss/>", "broken", feed.replace("2026-12", "2026-11"),
                        feed.replace(latest, ""), feed.replace(older, latest),
                        feed.replace(f"<link>{link}</link>", ""), feed.replace(' isPermaLink="false"', ""),
                        feed.replace(older, older.replace("<item>", f"<item><link>{link}</link>")),
                        feed.replace("24 Dec", "24 Nov"), feed.replace("https://chojecki.net/stocks/", "/stocks/")):
            path.write_text(invalid)
            self.assertTrue(checker.journal_errors(self.root.resolve(), now))
        path.write_text(feed)
        self.assertEqual(checker.journal_errors(self.root.resolve(), now), [])

    def test_sensitive_files_fail_the_deployment_gate(self):
        for name in (
            ".env", "nested/.env.production", "nested/private.pem", "nested/private.KEY",
            "nested/account.p12", "nested/account.pfx", "nested/id_rsa", "nested/deploy_rsa",
            "nested/id_ed25519", "nested/id_ecdsa", "nested/id_dsa",
            "nested/credentials-prod.json", "nested/secrets.json",
            "nested/.aws/credentials", "nested/.ssh/config", "nested/.git/config",
            "nested/.svn/entries", "nested/.bundle/config",
            "nested/.dev.vars", "nested/.dev.vars.preview", "nested/.wrangler/cache",
            "nested/Portfolio.XLSX", "nested/holdings.csv", "nested/Portfolio.gsheet",
            "nested/Export.gs", "nested/stocks.json", "nested/next-stocks.json",
        ):
            with self.subTest(name=name), tempfile.TemporaryDirectory(dir=self.root) as folder:
                path = Path(folder) / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("synthetic secret fixture")
                with self.assertRaises(SystemExit) as result:
                    checker.check_site(self.root)
                self.assertIn("Sensitive file or directory was published", str(result.exception))
                self.assertIn(name, str(result.exception))
                self.assertNotIn("synthetic secret fixture", str(result.exception))

    def test_private_stock_data_stops_upload_without_logging_values(self):
        examples = [
            ("index.html", '<a href="https://docs.google.com/spreadsheets/d/private-fixture/edit">sheet</a>'),
            ("feed.xml", "https%3A%2F%2Fdocs.google.com%2Fspreadsheets%2Fd%2Fprivate-fixture"),
            ("assets/chart.js", r"https:\/\/sheets.googleapis.com\/v4\/spreadsheets\/private-fixture"),
            ("assets/worker.js", "Bearer private-fixture-abcdefghijklmnopqrstuvwxyz"),
            ("stocks/index.html", '<i data-share-count="private-fixture"></i>'),
            ("stocks/index.html", '{"costBasis": "private-fixture"}'),
        ]
        for name, value in examples:
            with self.subTest(name=name):
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                previous = path.read_text() if path.exists() else ""
                path.write_text(value)
                with self.assertRaisesRegex(SystemExit, "Private") as result:
                    checker.check_site(self.root)
                self.assertNotIn("private-fixture", str(result.exception))
                path.write_text(previous)

    def test_internal_design_and_browser_reports_stay_private(self):
        for name in ("DESIGN.md", "tmp/browser-results/error-context.md"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("Internal project notes")
            with self.subTest(name=name), self.assertRaisesRegex(SystemExit, "Internal source"):
                checker.check_site(self.root)
            path.unlink()


if __name__ == "__main__":
    unittest.main()
