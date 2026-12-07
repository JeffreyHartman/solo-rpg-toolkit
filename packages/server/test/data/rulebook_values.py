"""Print the values that `test/rulebook.test.ts` and `test/python.test.ts` check the rules library against.

Run it from the repo root and save the output:
`uv run python packages/server/test/data/rulebook_values.py > packages/server/test/data/rulebook-values.json`

`casefold` holds each code point whose `str.casefold()` differs from itself, in the Unicode version of the repo's
Python. `read` holds file bytes as hex and the text of `read_text(encoding="utf-8")`, or None where it raises.
"""
import json
import sys
import tempfile
from pathlib import Path

from solo_roll.harness import records
from solo_roll.harness.rulebook import _normal, _page_range, section

NORMAL = [
    "Pushing On", "  pushing   on ", "Straße", "STRASSE", "ẞ", "İstanbul", "ΣΑΣ",
    "tab\there", "a\x1cb\x1fc", "a\x85b c　d", "a﻿b", "Ꭰꭰ", "ﬁre",
]

PAGES = [None, "", "13", "12-13", "5, 9", "p. 12–14", "١٣", "x", "007", "3-1"]

BOOK = "# Fake Rules\n\nFront.\n\n## Pushing On\n\nRoll.\n\n### Pushing Hard\n\nSub.\n\n## Resting\n\nRest.\n"

REPEATED = (
    "# Hazards\n\n## Wandering Monsters\n\nEarly text.\n\n<!-- page 13 -->\n\n## Wandering Monsters\n\nCited text.\n\n"
    "## Next\n\nOther.\n"
)

SECTIONS = [
    [BOOK, "Pushing On", None],
    [BOOK, "pushing  ON", "3"],
    [BOOK, "Pushing Hard", None],
    [BOOK, "Missing", None],
    [REPEATED, "Wandering Monsters", "13"],
    [REPEATED, "Wandering Monsters", "12-14"],
    [REPEATED, "Wandering Monsters", "40"],
    [REPEATED, "Hazards", None],
    [REPEATED.replace("page 13", "page ١٣"), "Wandering Monsters", "13"],
    [REPEATED.replace("page 13", "page 13 "), "Wandering Monsters", "13"],
    ["## Pushing On ##\n\nClosed heading.\n\n## Next\n", "Pushing On", None],
    ["##Pushing On\n\nNo space.\n", "Pushing On", None],
    ["####### Pushing On\n\nSeven.\n", "Pushing On", None],
    ["## Pushing On\r\nCRLF text.\r\n\r\n## Next\r\n", "Pushing On", None],
    ["## Pushing On\rCR text.\r## Next\r", "Pushing On", None],
    ["## Pushing On\x85NEL text. more\x0bv\x0cf\x1cfs\n## Next\n", "Pushing On", None],
    ["##　Pushing On ## \n\nWide spaces.\n", "Pushing On", None],
    ["##\x1fPushing On\x1f\n\nSeparator spaces.\n", "Pushing On", None],
    ["##﻿Pushing On\n\nBOM is no space.\n", "Pushing On", None],
    ["## Straße\n\nFolded.\n", "STRASSE", None],
    ["   ```\n## Pushing On\n   ```\n## Pushing On\n\n~~~\n# Not\n~~~\nKept.\n\n# Top\n", "Pushing On", None],
    ["　```\n## Pushing On\n```\n## Pushing On\nWide fence.\n", "Pushing On", None],
    ["## Pushing On\n\n\n\n\nGap.\n\n\n\nEnd.\n\n\n", "Pushing On", None],
    ["# \n\nEmpty heading.\n", "", None],
    ["## Pushing On   \n\nTrailing.\n#### Deep\n\nIn it.\n## Out\n", "Pushing On", None],
    ["## Pushing On #not closing\n\nHash.\n", "Pushing On #not closing", None],
    ["<!-- page 2 -->\n## A\n\nOne.\n<!-- page 3 -->\n\n## A\n\nTwo.\n", "A", "3"],
    ["  ## Pushing On\n\nIndented.\n", "Pushing On", None],
]

CLEAN = [
    "---\nname: Old Mag\n---\n# Old Mag\n",
    "---\nname: a\n---\n---\nb: c\n---\nBody\n",
    "Body\n---\nnot: front\n---\n",
    "--- \nname: a\n---\nBody\n",
    "---\n---\nBody\n",
    "---\n\n---\nBody\n",
    "A %%secret%% B\n%%gone%%\nC %%multi\nline%%\n\nD %% open\n",
    "%%%%\nE\n",
]

PATHS = [
    ["/tmp/rules", "fake"], ["/tmp/rules/", "fake"], ["/tmp//rules/./x/..", "fake"], ["rules", "fake"], ["", "fake"],
    ["//net/rules", "fake"], ["///abs", "fake"], ["/tmp/rules", "/abs/fake"], ["/", "fake"], ["./a/", "./b/"],
]

READ = [b"plain\n", b"\xef\xbb\xbfbom\n", b"crlf\r\nand cr\rend", b"bad \xff byte", b"\xed\xa0\x80 surrogate",
        b"caf\xc3\xa9", b"over \xc0\xaf long"]


def _read(data: bytes) -> str | None:
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "f.md"
        path.write_bytes(data)
        try:
            return path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            return None


def main() -> None:
    casefold = {}
    for code in range(sys.maxunicode + 1):
        char = chr(code)
        if char.casefold() != char:
            casefold[str(code)] = char.casefold()
    values = {
        "casefold": casefold,
        "normal": [[text, _normal(text)] for text in NORMAL],
        "pages": [[pages, [r.start, r.stop]] for pages in PAGES for r in [_page_range(pages)]],
        "sections": [[text, heading, pages, section(text, heading, pages)] for text, heading, pages in SECTIONS],
        "clean": [[text, records._COMMENT.sub("", records._FRONT_MATTER.sub("", text, count=1))] for text in CLEAN],
        "paths": [[base, name, str(Path(base) / name)] for base, name in PATHS],
        "read": [[data.hex(), _read(data)] for data in READ],
    }
    print(json.dumps(values, indent=1))


if __name__ == "__main__":
    main()
