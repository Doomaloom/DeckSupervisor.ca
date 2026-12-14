"""Build the offline wiki from the Markdown files. Requires Python-Markdown."""
import argparse
import html
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET

import markdown

ROOT = Path(__file__).resolve().parent
# In reading order. The article heading supplies the page title.
CHAPTERS = {
    "README": ("Start here", "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z"),
    "decisions": ("Start here", "M9 4H5v17h14V4h-4 M9 3h6v4H9z M8.5 13l2.5 2.5 5-5"),
    "staffing": ("Design", "M3 21v-2a6 5 0 0 1 12 0v2 M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3 3 0 0 1 0 6 M17 14q4 1 4 5v2"),
    "frontend": ("Design", "M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5"),
    "privacy": ("Design", "M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8.6 11.5l2.3 2.4 4.6-5"),
    "backend": ("System", "M3 4h18v6H3z M3 14h18v6H3z M6 7h2m-2 10h2"),
    "database": ("System", "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0"),
    "authentication": ("System", "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3"),
    "delivery": ("Implementation", "M5 22V3m0 1q4-3 8-1t7 0v10q-4 2-8 0t-7 1"),
    "handoff": ("Implementation", "M9 3h6v5H9z M12 8v5M5 17v-4h14v4M2 17h6v5H2z M16 17h6v5h-6z"),
}
FILES = {key + ".md": ("index" if key == "README" else key) + ".html" for key in CHAPTERS}

def icon(path):
    return f'<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="{path}"/></svg>'

def plain(node):
    return " ".join("".join(node.itertext()).split())

def read_page(filename):
    source = (ROOT / filename).read_text(encoding="utf-8")
    body = markdown.markdown(source, extensions=["toc", "tables", "fenced_code", "sane_lists"])
    return ET.fromstring(f"<article>{body}</article>")

def prepare(pages):
    """Verify local destinations, then point links between chapters to HTML."""
    for file, article in pages.items():
        if article[0].tag != "h1" or len(article.findall("h1")) != 1:
            raise ValueError(f"{file} needs one leading title")
        for node in article.iter():
            name = "href" if node.tag == "a" else "src" if node.tag == "img" else None
            if not name:
                continue
            address = node.get(name)
            link = urlsplit(address)
            if link.scheme == "https":
                continue
            path = unquote(link.path) or file
            if path in pages:
                if link.fragment and not any(n.get("id") == link.fragment for n in pages[path].iter()):
                    raise ValueError(f"{file} has a broken section link to {address}")
                if link.path:
                    node.set(name, link._replace(path=FILES[path]).geturl())
            elif path not in FILES.values() and not (ROOT / path).exists():
                raise ValueError(f"{file} has a broken link to {address}")

def search_rows(file, article):
    # Static section index works under file:// without fetch or a web server.
    title = plain(article[0])
    for node in article:
        if node.tag in ("h1", "h2", "h3"):
            if node.tag != "h1":
                yield row
            row = [FILES[file] + "#" + node.get("id"), title, plain(node), ""]
        else:
            row[3] += plain(node) + " "
    yield row

def render_article(article):
    sections = []
    parts = []
    for node in article:
        if node.tag == "h2":
            sections.append(f'<a href="#{node.get("id")}">{html.escape(plain(node))}</a>')
        if node.tag in ("h2", "h3"):
            link = ET.SubElement(node, "a", {
                "class": "anchor", "href": "#" + node.get("id"),
                "aria-label": "Link to " + plain(node),
            })
            link.text = "#"
        if node.tag == "p" and len(node) and node[0].tag == "strong":
            status = plain(node[0])
            if status.startswith(("Open ·", "Resolved ·", "Implementation plan ·", "Decision ·")):
                node.set("class", "note " + status.split()[0].lower())
        if node.tag == "table":
            labels = [plain(col) for col in node.findall("./thead/tr/th")]
            for row in node.findall("./tbody/tr"):
                for label, cell in zip(labels, row):
                    cell.set("data-label", label)
        block = ET.tostring(node, encoding="unicode", method="html")
        if node.tag == "table":
            block = f'<div class="table-wrap">{block}</div>'
        parts.append(block)
    return "".join(parts), "".join(sections)

def render(file, pages):
    current = file.removesuffix(".md")
    title = html.escape(plain(pages[file][0]))
    article, headings = render_article(pages[file])
    menu = ""
    group = ""
    for key, (category, glyph) in CHAPTERS.items():
        if category != group:
            group = category
            menu += f'<p class="label">{group}</p>'
        active = ' aria-current="page"' if key == current else ""
        source = key + ".md"
        caption = "Overview" if key == "README" else html.escape(plain(pages[source][0]))
        menu += f'<a href="{FILES[source]}"{active}>{icon(glyph)}<span>{caption}</span></a>'
    pos = list(pages).index(file)
    pager = ""
    for offset, label in ((-1, "← Previous"), (1, "Next →")):
        if 0 <= pos + offset < len(pages):
            other = list(pages)[pos + offset]
            rel = "next" if offset > 0 else "prev"
            pager += (f'<a rel="{rel}" href="{FILES[other]}"><small>{label}</small>'
                      f'{html.escape(plain(pages[other][0]))}</a>')
    return f"""<!doctype html>
<!-- Generated from {file} by build.py. Edit Markdown, then rebuild. -->
<html lang="en-CA">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · DeckSupervisor</title>
<link rel="icon" href="assets/mark.png">
<link rel="stylesheet" href="assets/wiki.css">
<script src="assets/search-index.js" defer></script>
<script src="assets/wiki.js" defer></script>
</head>
<body class="{current.lower()}">
<a class="skip" href="#content">Skip to content</a>
<header><div class="bar">
<button id="menu" aria-label="Browse chapters" aria-expanded="false" aria-controls="chapters">
{icon("M3 6h18M3 12h18M3 18h18")}</button>
<a class="brand" href="index.html"><img src="assets/mark.png" alt="">DeckSupervisor<span>Architecture</span></a>
<button id="find" aria-label="Search this guide" aria-haspopup="dialog">
{icon("M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6")}<span>Search this guide</span><kbd>/</kbd></button>
<a class="source" href="{file}" title="Open Markdown source" aria-label="Open Markdown source">
{icon("M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16")}<span>Markdown</span></a>
<button id="print" title="Print this chapter" aria-label="Print this chapter">
{icon("M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11.5h1")}</button>
</div></header>
<div class="layout">
<nav id="chapters" aria-label="Chapters">{menu}
<div class="edition"><span>Implementation plan</span><a href="decisions.html">Review decisions →</a></div>
</nav>
<main id="content" tabindex="-1">
<div class="eyebrow">{CHAPTERS[current][0]} <span>/</span> {pos+1:02d}</div>
<article>{article}</article>
<nav class="pager" aria-label="Continue reading">{pager}</nav>
</main>
<nav class="toc" aria-label="On this page"><p class="label">On this page</p>{headings}
<a class="top-link" href="#content">Back to top ↑</a></nav>
</div>
<dialog aria-label="Search the architecture guide">
<div class="search-box"><input type="search" id="query" placeholder="Search all chapters" aria-label="Search all chapters" autocomplete="off" spellcheck="false">
<button id="close" aria-label="Close search">Esc</button></div>
<div id="results"></div>
</dialog>
</body>
</html>
"""

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail on stale or missing generated files")
    args = parser.parse_args()
    if {p.name for p in ROOT.glob("*.md")} != set(FILES):
        raise SystemExit("Update CHAPTERS to match the Markdown files")
    pages = {file: read_page(file) for file in FILES}
    prepare(pages)
    rows = [json.dumps(row, ensure_ascii=False) for file, doc in pages.items() for row in search_rows(file, doc)]
    outputs = {FILES[file]: render(file, pages) for file in pages}
    outputs["assets/search-index.js"] = "// Generated by build.py\nconst sections = [\n" + ",\n".join(rows) + "\n];\n"
    stale = []
    for name, content in outputs.items():
        dest = ROOT / name
        if args.check:
            if not dest.exists() or dest.read_text(encoding="utf-8") != content:
                stale.append(name)
        else:
            dest.write_text(content, encoding="utf-8")
    if stale:
        raise SystemExit("Rebuild stale files with build.py: " + ", ".join(stale))
    print(f"{len(pages)} chapters, {len(rows)} searchable sections. Local article links verified.")

if __name__ == "__main__":
    main()
