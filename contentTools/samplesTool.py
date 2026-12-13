#!/usr/bin/env python3
"""Scan sample directories and generate selection.html."""
#Created using AI going to be used as template then manually reworked to suite project use.

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "../pages/codeEmulators/selection.html"

# (folder name, title, extensions, how to link)
SECTIONS = [
    {
        "dir": "../pages/codeEmulators/LuaSamples",
        "title": "Lua Samples",
        "extensions": {".lua"},
        "kind": "lua",
        "editorPath" : "/pages/codeEmulators/luaEditor.html#{nested}",
        "colour" : "#7CFC98"
    },
    {
        "dir": "../pages/codeEmulators/PythonSamples",
        "title": "Python Samples",
        "extensions": {".py"},
        "kind": "python",
        "editorPath" : "/pages/codeEmulators/pythonEditor.html#{nested}",
        "colour": "#ffd166"
    },
    {
        "dir": "../pages/codeEmulators/PyGameSamples",
        "title": "PyGame Samples",
        "extensions": {".py"},
        "kind": "pygame",
        "editorPath" : "/pages/codeEmulators/pyGameWebIDE.html#{nested}",
        "colour": "#748ffc"
    },
    {
        "dir": "../pages/codeEmulators/ThreeSamples",
        "title": "Three.js Samples",
        "extensions": {".js"},
        "kind": "three",
        "editorPath" : "/pages/codeEmulators/threeEditor.html#{nested}",
        "colour" : "#7bdff2"
    },
    {
        "dir": "../pages/codeEmulators/PixiJSSamples",
        "title": "Pixi.js Samples",
        "extensions": {".js"},
        "kind": "pixi",
        "editorPath" : "/pages/codeEmulators/pixiEditor.html#{nested}",
        "colour" : "#f800fd"
    },
    {
        "dir": "../pages/codeEmulators/JavascriptSamples",
        "title": "Javascript Samples",
        "extensions": {".js"},
        "kind": "javascript",
        "editorPath" : "/pages/codeEmulators/javascriptEditor.html#{nested}",
        "colour" : "#cfd710"
    },
    {
        "dir": "../pages/codeEmulators/CSamples",
        "title": "C Samples",
        "extensions": {".c"},
        "kind": "c",
        "editorPath" : "/pages/codeEmulators/cEditor.html#{nested}",
        "colour" : "#0059fd"
    },
    {
        "dir": "../pages/codeEmulators/PixelSamples",
        "title": "Pixel Samples",
        "extensions": {".js"},
        "kind": "pixel",
        "editorPath" : "/pages/codeEmulators/javascriptCanvasEditor.html#{nested}",
        "colour" : "#00fdbb"
    },
    {
        "dir": "../pages/codeEmulators/PseudocodeSamples",
        "title": "Pseudocode Samples",
        "extensions": {".pseudo"},
        "kind": "pseudo",
        "editorPath" : "/pages/codeEmulators/pseudocodeEditor.html#{nested}",
        "colour" : "#fd5900"
    },
]


def collect_files(section: dict) -> list[Path]:
    folder = ROOT / section["dir"]
    if not folder.is_dir():
        return []

    files: list[Path] = []
    for path in sorted(folder.rglob("*")):
        if path.is_file() and path.suffix.lower() in section["extensions"]:
            files.append(path)
    return files


def href_for(section: dict, path: Path) -> str:
    rel = path.relative_to(ROOT).as_posix()
    stem = path.stem

    nested = path.relative_to(ROOT / section["dir"]).with_suffix("").as_posix()

    if "editorPath" in section.keys():
        return section["editorPath"].format(nested=nested)

    return rel


def label_for(section: dict, path: Path) -> str:
    return path.relative_to(ROOT / section["dir"]).as_posix()


def render_section(section: dict) -> str:
    files = collect_files(section)
    items = []

    if not files:
        items.append('<li class="empty">No samples found</li>')
    else:
        for path in files:
            href = href_for(section, path)
            label = label_for(section, path)
            items.append(
                f'<li><a href="{href}">{label}</a>'
                f'<span class="ext">{path.suffix}</span></li>'
            )

    return f"""
    <section class="section" data-kind="{section['kind']}">
      <h2>{section['title']}</h2>
      <p class="path">/{section['dir']}/</p>
      <ul>
        {"".join(items)}
      </ul>
    </section>
"""

def applyColours() -> str:
    result = ""
    for section in SECTIONS: 
        langKind = section["kind"]
        langColour = section["colour"]
        common = f"""body.page.samples .section[data-kind="{langKind}"] li a {{ color: {langColour}; }}\n"""
        result += common
    return result


def generate() -> str:
    sections_html = "\n".join(render_section(s) for s in SECTIONS)
    total = sum(len(collect_files(s)) for s in SECTIONS)
    colours = applyColours()

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Sample Selection</title>
<link rel="stylesheet" href="/pages/codeEmulators/Libraries/theme.css" />
<style>
{colours}</style>
</head>
<body class="page samples">

<header>
    <h1>Sample Selection</h1>
    <div class="meta">{total} sample(s) · generated using internal tools.</div>
</header>

<main>
{sections_html}
</main>

</body>
</html>
"""


def main() -> None:
    html = generate()
    OUTPUT.write_text(html, encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size} bytes)")

    for section in SECTIONS:
        files = collect_files(section)
        print(f"  {section['dir']}: {len(files)} file(s)")
        for path in files:
            print(f"    - {path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
