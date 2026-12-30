"""Content-addressed rendering assets and Pages response headers."""

import hashlib
import re
from pathlib import Path
from urllib.parse import urljoin, urlsplit

IMMUTABLE = "public, max-age=31536000, immutable"
# Group each app's responsive images under one Pages rule. Only fingerprinted
# copies go here. Full-size links and social cards keep their original URLs.
APP_IMAGES = ("cherrycurrency", "cherrytabs")
# The portfolio has no browser API, embeds or form submissions. Cloudflare
# may inject its own detection script and a same-origin challenge frame.
STOCKS_POLICY = (
    "base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; "
    "connect-src 'self'; frame-src 'self'; font-src 'self'; img-src 'self' data:; "
    "script-src-attr 'none'"
)
FINGERPRINT = re.compile(r"\.[0-9a-f]{16}(?=\.[^.]+$)")
CSS_URL = re.compile(r"url\(\s*(['\"]?)([^)'\"]+)\1\s*\)")
INLINE_STYLE = re.compile(r"<style>.*?</style>", re.DOTALL)
HTML_ASSET = re.compile(
    r"(?P<quote>['\"])(?:https://chojecki\.net)?"
    r"(?P<path>/assets/(?:css|js|webfonts)/[^'\"?#\s]+)"
    r"(?:\?[^'\"#]*)?(?P<fragment>\#[^'\"]*)?(?P=quote)"
)
# Only images that the browser renders. Leave social cards, structured data,
# download links and remote artwork at their original URLs.
IMAGE_TAG = re.compile(r"<(?:img|source|use)\b[^>]*>")
IMAGE_URL = re.compile(
    r"""(?P<prefix>\s(?:src|srcset|href)=["']|,\s*)"""
    r"""(?P<path>/images/[\w./-]+\.(?:avif|webp|svg|jpe?g|png))(?=[\s,"'#])"""
)


def fingerprinted(path, content):
    digest = hashlib.sha256(content).hexdigest()[:16]
    return path.with_name(f"{path.stem}.{digest}{path.suffix}")


def optimize(root):
    """Keep original URLs while making rendered resources safe to cache long-term."""
    root = Path(root).resolve()
    sources = [root / "assets/js/main.min.js"]
    sources += [p for p in sorted((root / "assets/webfonts").glob("*"))
                if p.suffix in {".woff2", ".ttf"} and not FINGERPRINT.search(p.name)]
    css = root / "assets/css/main.css"
    mapping = {}
    cache_rules = set()
    app_cache = {root / "images" / app: f"/images/{app}/v/" for app in APP_IMAGES}
    cache_prefixes = tuple(app_cache.values())
    images = {"/" + p.relative_to(root).as_posix(): p for p in (root / "images").rglob("*")
              if p.is_file() and not p.is_symlink() and not FINGERPRINT.search(p.name)}
    if any(path.startswith(cache_prefixes) for path in images):
        raise ValueError("Only fingerprinted images may use the versioned app directories")

    def publish(source, content):
        target = fingerprinted(source, content)
        prefix = app_cache.get(source.parent)
        if prefix:
            target = root / prefix.lstrip("/") / target.name
        if source.is_symlink() or target.is_symlink() or not source.resolve().is_relative_to(root) or not target.resolve().is_relative_to(root):
            raise ValueError("Unsafe rendering asset path")
        if prefix:
            target.parent.mkdir(exist_ok=True)
        target.write_bytes(content)
        url = "/" + target.relative_to(root).as_posix()
        mapping["/" + source.relative_to(root).as_posix()] = url
        cache_rules.add(prefix + "*" if prefix else url)

    for source in sources:
        if not source.is_file():
            raise ValueError(f"Missing rendering asset: {source.relative_to(root)}")
        publish(source, source.read_bytes())

    def versioned(path):
        # Publish only images used by this build, and reuse their URL in
        # responsive sources, SVG fragments, and the stylesheet.
        original = FINGERPRINT.sub("", path)
        if original.startswith(cache_prefixes):
            original = original.replace("/v/", "/", 1)
        if original in images and original not in mapping:
            source = images[original]
            publish(source, source.read_bytes())
        return mapping.get(original)

    def css_reference(match, base):
        reference = match[2].strip()
        url = urlsplit(urljoin(base, reference))
        if url.scheme not in {"http", "https"} or url.netloc != "chojecki.net":
            return match[0]
        target = (root / url.path.lstrip("/")).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            raise ValueError(f"Missing or unsafe CSS resource: {url.path}")
        replacement = versioned(url.path)
        if not replacement:
            return match[0]
        if url.fragment:
            replacement += "#" + url.fragment
        return f'url("{replacement}")'

    def version_css(text, source):
        base = "https://chojecki.net/" + source.relative_to(root).as_posix()
        return CSS_URL.sub(lambda match: css_reference(match, base), text)

    publish(css, version_css(css.read_text(), css).encode())
    stylesheet = mapping["/assets/css/main.css"]
    hints = []

    def html_reference(match):
        target = versioned(match["path"])
        if not target:
            return match[0]
        return match["quote"] + target + (match["fragment"] or "") + match["quote"]

    def html_image(match):
        return match["prefix"] + (versioned(match["path"]) or match["path"])

    for page in sorted(root.rglob("*.html")):
        text = HTML_ASSET.sub(html_reference, page.read_text())
        text = IMAGE_TAG.sub(lambda tag: IMAGE_URL.sub(html_image, tag[0]), text)
        text = INLINE_STYLE.sub(lambda tag: version_css(tag[0], page), text)
        page.write_text(text)
        if stylesheet in text:
            relative = page.relative_to(root).as_posix()
            route = "/" + (relative[:-10] if relative.endswith("index.html") else relative.removesuffix(".html"))
            hints.append(route)

    headers = ["# Generated by scripts/cloudflare_assets.py; do not edit in _site."]
    for target in sorted(cache_rules):
        headers.extend([target, f"  Cache-Control: {IMMUTABLE}", ""])
    for route in hints:
        headers.extend([route, f"  Link: <{stylesheet}>; rel=preload; as=style"])
        if route == "/stocks/":
            headers.append(f"  Content-Security-Policy: {STOCKS_POLICY}")
        headers.append("")
    # Keep the historical CV accessible without retaining stale indexing headers
    # in the custom domain's additional cache layer.
    headers.extend(["/assets/Patryk*CV.pdf", "  X-Robots-Tag: noindex",
                    "  Cache-Control: no-store", ""])
    headers.extend(["/.well-known/security.txt", "  Content-Type: text/plain; charset=utf-8", ""])
    if sum(line.startswith("/") for line in headers) > 100:
        raise ValueError("The site exceeds the Pages header-rule limit")
    if any(len(line) > 2000 for line in headers):
        raise ValueError("The site exceeds the Pages header-line limit")
    (root / "_headers").write_text("\n".join(headers) + "\n")
    return mapping


def header_rules(root):
    """Read the path patterns and headers generated for this build."""
    rules = {}
    current = None
    for line in (Path(root) / "_headers").read_text().splitlines():
        if line.startswith("/"):
            current = line
            rules[current] = {}
        elif line.startswith("  ") and current:
            key, value = line.strip().split(":", 1)
            rules[current][key.lower()] = value.strip()
    return rules
