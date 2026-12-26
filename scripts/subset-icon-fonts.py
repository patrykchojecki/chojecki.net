"""Regenerate the site icon fonts from the upstream Font Awesome webfonts directory."""

import argparse
import re
from pathlib import Path

from fontTools import subset
from fontTools.merge import Merger

ROOT = Path(__file__).resolve().parent.parent
WEBFONTS = ROOT / "assets/webfonts"


def save_subset(font, family, glyphs, filename, options):
    for record in font["name"].names:
        if record.nameID in {1, 3, 4}:
            record.string = family
        elif record.nameID == 6:
            record.string = family.replace(" ", "")

    builder = subset.Subsetter(options=options)
    builder.populate(unicodes=glyphs)
    builder.subset(font)
    subset.save_font(font, WEBFONTS / filename, options)


def subset_fonts(source):
    styles = (ROOT / "_sass/_icons.scss").read_text()
    options = subset.Options(name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14],
                             flavor="woff2", ignore_missing_unicodes=False)
    icons = {}
    subsets = []
    timestamps = []
    for style, filename in (("solid", "fa-solid-900.woff2"),
                            ("brand", "fa-brands-400.woff2")):
        icon_map = styles.split(f"$site-{style}-icons: (", 1)[1].split(");", 1)[0]
        glyphs = {name: int(code, 16) for name, code in re.findall(r'([\w-]+):\s*"\\([\da-f]+)"', icon_map)}
        if not glyphs:
            raise ValueError(f"No glyphs configured for {style}")
        icons.update(glyphs)
        font = subset.load_font(source / filename, options)
        timestamps.append(font["head"].modified)
        family = "Chojecki Icons Solid" if style == "solid" else "Chojecki Icons Brands"
        save_subset(font, family, glyphs.values(), filename, options)
        subsets.append(WEBFONTS / filename)

    names = styles.split("$site-common-icons: (", 1)[1].split(");", 1)[0]
    common = Merger().merge(subsets)
    # The merger otherwise stamps each run with the current time, changing
    # both the font URL and the fingerprint of the shared stylesheet.
    common.recalcTimestamp = False
    common["head"].created = common["head"].modified = max(timestamps)
    save_subset(common, "Chojecki Icons", [icons[name.strip()] for name in names.split(",")],
                "site-icons.woff2", options)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("webfonts", type=Path)
    subset_fonts(parser.parse_args().webfonts)
