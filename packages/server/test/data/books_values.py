"""Print the values that `test/books.test.ts` and `test/browse.test.ts` check the port against, as Python computes them.

Run it with Python 3.12, the version of the deleted Python harness, from the repo root and save the output. Another
version gives other messages:
`python3.12 packages/server/test/data/books_values.py > packages/server/test/data/books-values.json`
"""
import json
import os
from pathlib import Path

NORMPATH = [
    "", "/", "//", "///", "/a/b/", "//a//b", "///a", "a/../b", "../a", "a/../../b", "/../a", "/a/./b/.", "/a/b/../..",
    "/a/b/../../..", "a/..", "./", "~/x/..", "/a/..//b",
]

SORTED = [
    ["Zeta", "alpha", "Beta", "beta", "STRASSE", "straße", "Éclair", "eclair", "_x", "10", "9", "ǅ", "ǆ", "ǅa"],
]

PDF_NAMES = ["a.pdf", "A.PDF", ".a.pdf", "a.pdf.txt", "pdf", ".pdf", "x.Pdf", "İ.pdf", "a.ΡDF"]

PARENTS = ["/", "//", "/a", "/a/b", "/a/b/", "a", "a/b", ".", ""]


def main() -> None:
    values = {
        "normpath": [[p, os.path.normpath(p)] for p in NORMPATH],
        "sorted": [[names, sorted(names, key=str.casefold)] for names in SORTED],
        "pdf_names": [[n, n.lower().endswith(".pdf") and not n.startswith(".")] for n in PDF_NAMES],
        "parents": [[p, str(Path(p).parent)] for p in PARENTS],
    }
    print(json.dumps(values, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
