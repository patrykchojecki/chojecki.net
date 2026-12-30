"""Regression checks for Jekyll aliases and static-only hosting constraints."""

import importlib.util
import json
import tempfile
import unittest
from fnmatch import fnmatchcase
from pathlib import Path

from cloudflare_assets import IMMUTABLE, header_rules, optimize

spec = importlib.util.spec_from_file_location("cloudflare", Path(__file__).with_name("prepare-cloudflare.py"))
cloudflare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cloudflare)


class CloudflareTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "404.html").write_text("Not found")
        (self.root / "assets/css").mkdir(parents=True)
        (self.root / "assets/js").mkdir(parents=True)
        (self.root / "assets/webfonts").mkdir(parents=True)
        (self.root / "assets/webfonts/icons.woff2").write_bytes(b"font-one")
        (self.root / "assets/css/main.css").write_text('body{color:black}@font-face{src:url("../webfonts/icons.woff2")}')
        (self.root / "assets/js/main.min.js").write_text('console.log("ok")')
        self.html = '<link rel="stylesheet" href="/assets/css/main.css?v=100"><script src="/assets/js/main.min.js?v=100" defer></script><a href="/cv/">CV</a>'
        (self.root / "index.html").write_text(self.html)
        (self.root / "redirects.json").write_text(json.dumps({
            "/about.html": "https://chojecki.net/",
            "/about/": "https://chojecki.net/",
            "/now.html": "https://chojecki.net/now/",
            "/resume": "https://chojecki.net/cv/",
        }))

    def test_extensionless_aliases_do_not_loop(self):
        cloudflare.prepare(self.root)
        rules = (self.root / "_redirects").read_text()
        for line in ["/about / 301", "/about.html / 301", "/about/ / 301",
                     "/now /now/ 301", "/now.html /now/ 301", "/resume /cv/ 301"]:
            self.assertIn(line + "\n", rules)
        self.assertNotIn("/now/ /now/", rules)

    def test_missing_404_cannot_enable_spa_fallback(self):
        (self.root / "404.html").unlink()
        with self.assertRaisesRegex(ValueError, "404.html"):
            cloudflare.prepare(self.root)

    def test_worker_cannot_silently_change_static_hosting(self):
        (self.root / "_worker.js").write_text("export default {}")
        with self.assertRaisesRegex(ValueError, "only static"):
            cloudflare.prepare(self.root)

    def test_external_redirect_is_rejected(self):
        (self.root / "redirects.json").write_text('{"/old":"https://unrelated.example/"}')
        with self.assertRaisesRegex(ValueError, "destination"):
            cloudflare.prepare(self.root)

    def test_identical_assets_keep_urls_across_activity_only_builds(self):
        first = optimize(self.root)
        (self.root / "index.html").write_text(self.html.replace("v=100", "v=200") + "Updated activity")
        second = optimize(self.root)
        self.assertEqual(first, second)
        self.assertNotIn("?v=", (self.root / "index.html").read_text())
        self.assertEqual((self.root / "assets/js/main.min.js").read_text(), 'console.log("ok")')
        self.assertIn('<a href="/cv/">CV</a>', (self.root / "index.html").read_text())

    def test_font_changes_invalidate_css_but_not_unrelated_scripts(self):
        first = optimize(self.root)
        (self.root / "assets/webfonts/icons.woff2").write_bytes(b"font-two")
        second = optimize(self.root)
        self.assertNotEqual(first["/assets/webfonts/icons.woff2"], second["/assets/webfonts/icons.woff2"])
        self.assertNotEqual(first["/assets/css/main.css"], second["/assets/css/main.css"])
        self.assertEqual(first["/assets/js/main.min.js"], second["/assets/js/main.min.js"])
        self.assertIn(second["/assets/webfonts/icons.woff2"], (self.root / second["/assets/css/main.css"].lstrip("/")).read_text())
        self.assertIn(second["/assets/css/main.css"], (self.root / "index.html").read_text())

    def test_only_rendered_images_are_versioned_and_keep_descriptors_and_fragments(self):
        images = self.root / "images"
        images.mkdir()
        for name in ("portrait.avif", "large.avif", "fallback.webp", "marks.svg", "social.png"):
            (images / name).write_bytes(name.encode())
        unchanged = ('<meta property="og:image" content="https://chojecki.net/images/social.png">'
                     '<a href="/images/portrait.avif">Download</a>'
                     '<img src="https://example.com/images/fallback.webp">')
        page = self.root / "index.html"
        page.write_text(self.html + unchanged +
                        '<picture><source srcset="/images/portrait.avif 140w, /images/large.avif 280w">'
                        '<img src="/images/fallback.webp"></picture><use href="/images/marks.svg#BRK.B"/>')
        assets = optimize(self.root)
        html = page.read_text()
        self.assertIn(unchanged, html)
        self.assertNotIn("/images/social.png", assets)
        self.assertIn(f'{assets["/images/portrait.avif"]} 140w, {assets["/images/large.avif"]} 280w', html)
        self.assertIn(f'src="{assets["/images/fallback.webp"]}"', html)
        self.assertIn(f'href="{assets["/images/marks.svg"]}#BRK.B"', html)
        self.assertEqual(header_rules(self.root)[assets["/images/marks.svg"]]["cache-control"], IMMUTABLE)
        self.assertEqual(optimize(self.root), assets)
        self.assertEqual(page.read_text(), html)

    def test_updated_background_invalidates_image_and_its_stylesheet_only(self):
        (self.root / "images").mkdir()
        picture = self.root / "images/mascot.webp"
        picture.write_bytes(b"first")
        (self.root / "assets/css/main.css").write_text('body{background:url("/images/mascot.webp")}')
        first = optimize(self.root)
        picture.write_bytes(b"second")
        second = optimize(self.root)
        self.assertNotEqual(first["/images/mascot.webp"], second["/images/mascot.webp"])
        self.assertNotEqual(first["/assets/css/main.css"], second["/assets/css/main.css"])
        self.assertEqual(first["/assets/js/main.min.js"], second["/assets/js/main.min.js"])
        stylesheet = self.root / second["/assets/css/main.css"].lstrip("/")
        self.assertIn(second["/images/mascot.webp"], stylesheet.read_text())

    def test_inline_styles_version_images_without_invalidating_shared_css(self):
        (self.root / "images").mkdir()
        picture = self.root / "images/mascot.webp"
        picture.write_bytes(b"first")
        (self.root / "now").mkdir()
        page = self.root / "now/index.html"
        example = '<p>url("../images/mascot.webp")</p>'
        page.write_text(self.html + '<style>\n.art{background:url("../images/mascot.webp")}\n</style>' + example)
        first = optimize(self.root)
        picture.write_bytes(b"second")
        second = optimize(self.root)
        self.assertNotEqual(first["/images/mascot.webp"], second["/images/mascot.webp"])
        self.assertEqual(first["/assets/css/main.css"], second["/assets/css/main.css"])
        self.assertIn(f'url("{second["/images/mascot.webp"]}")', page.read_text())
        self.assertIn(example, page.read_text())
        self.assertEqual(optimize(self.root), second)

    def test_script_changes_invalidate_the_cached_url_but_not_css(self):
        project_page = self.root / "projects.html"
        script = "/assets/js/main.min.js"
        project_page.write_text(f'<script src="{script}?v=100" defer></script>')
        first = optimize(self.root)
        self.assertIn(f'src="{first[script]}"', project_page.read_text())
        self.assertEqual(header_rules(self.root)[first[script]]["cache-control"], IMMUTABLE)

        (self.root / script.lstrip("/")).write_text('console.log("updated")')
        second = optimize(self.root)
        self.assertNotEqual(first[script], second[script])
        self.assertIn(f'src="{second[script]}"', project_page.read_text())
        self.assertEqual(first["/assets/css/main.css"], second["/assets/css/main.css"])

    def test_only_hashed_assets_get_long_caching_and_hint_matches_html(self):
        mapping = optimize(self.root)
        rules = header_rules(self.root)
        immutable_paths = {route for route, headers in rules.items() if headers.get("cache-control") == IMMUTABLE}
        self.assertEqual(immutable_paths, set(mapping.values()))
        self.assertEqual(rules["/"], {"link": f'<{mapping["/assets/css/main.css"]}>; rel=preload; as=style'})
        self.assertNotIn("/assets/css/main.css", rules)
        self.assertNotIn("/robots.txt", rules)
        self.assertNotIn("/sitemap.xml", rules)
        self.assertEqual(rules["/assets/Patryk*CV.pdf"], {
            "x-robots-tag": "noindex", "cache-control": "no-store",
        })

    def test_preparation_is_repeatable_and_preserves_external_urls(self):
        external = '<script src="https://example.com/assets/js/main.min.js?v=9"></script>'
        (self.root / "index.html").write_text(self.html + external)
        cloudflare.prepare(self.root)
        before = {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        cloudflare.prepare(self.root)
        after = {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        self.assertEqual(before, after)
        self.assertIn(external, (self.root / "index.html").read_text())

    def test_gallery_rules_cover_only_versioned_images_and_survive_rebuilds(self):
        page = self.root / "index.html"
        tags = []
        for app in ("cherrycurrency", "cherrytabs"):
            directory = self.root / "images" / app
            directory.mkdir(parents=True)
            for index in range(50):
                name = f"screen-{index}.webp"
                (directory / name).write_bytes(b"capture")
                path = f"/images/{app}/{name}"
                tags.append(f'<a href="{path}"><img src="{path}"></a>')
        page.write_text(self.html + "".join(tags))
        assets = optimize(self.root)
        rules = header_rules(self.root)
        self.assertEqual(len([key for key in rules if key.startswith("/images/")]), 2)
        self.assertEqual(assets, optimize(self.root))
        for original, versioned in assets.items():
            if not original.startswith("/images/"):
                continue
            self.assertFalse(any(fnmatchcase(original, key) for key in rules))
            matching = [rule for key, rule in rules.items() if fnmatchcase(versioned, key)]
            self.assertEqual(matching, [{"cache-control": IMMUTABLE}])
            self.assertEqual((self.root / versioned.lstrip("/")).read_bytes(), b"capture")
        original = "/images/cherrycurrency/screen-0.webp"
        (self.root / original.lstrip("/")).write_bytes(b"new capture")
        updated = optimize(self.root)[original]
        self.assertNotEqual(updated, assets[original])
        self.assertIn(f'<a href="{original}"><img src="{updated}"></a>', page.read_text())

    def test_unversioned_app_images_cannot_receive_an_immutable_cache_rule(self):
        directory = self.root / "images/cherrycurrency/v"
        directory.mkdir(parents=True)
        (directory / "converter.webp").write_bytes(b"unversioned")
        with self.assertRaisesRegex(ValueError, "fingerprinted images"):
            optimize(self.root)

    def test_portfolio_policy_keeps_connections_local_and_forbids_embedding(self):
        (self.root / "stocks").mkdir()
        (self.root / "stocks/index.html").write_text(self.html)
        optimize(self.root)
        rules = header_rules(self.root)
        self.assertNotIn("content-security-policy", rules["/"])
        self.assertIn("link", rules["/stocks/"])
        policy = rules["/stocks/"]["content-security-policy"].split("; ")
        for directive in ("base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
                          "connect-src 'self'", "script-src-attr 'none'"):
            self.assertIn(directive, policy)

    def test_missing_css_resource_blocks_upload(self):
        (self.root / "assets/webfonts/icons.woff2").unlink()
        with self.assertRaisesRegex(ValueError, "CSS resource"):
            optimize(self.root)

    def test_symlinked_asset_directory_cannot_write_outside_upload(self):
        with tempfile.TemporaryDirectory() as external:
            (self.root / "outside").symlink_to(external, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "Symlinks"):
                cloudflare.prepare(self.root)


if __name__ == "__main__":
    unittest.main()
