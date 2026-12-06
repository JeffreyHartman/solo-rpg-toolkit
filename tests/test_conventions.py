"""Convention tests: each test reads the real source tree and fails when a file breaks one repository rule.

A file that needs an exception goes in the allowed dict of its test; the dict value gives the reason.
A test also fails on an entry that its file no longer needs.
"""

import ast
import io
import re
import subprocess
import sys
import tokenize
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SRC = REPO / "src" / "solo_roll"
TESTS = REPO / "tests"
WEB_SRC = REPO / "web" / "src"

SKIPPED_FOLDERS = {"node_modules", "dist", ".worktrees", ".git", "__pycache__", "e2e-output", ".venv"}


def _files(root: Path, suffixes: tuple[str, ...]) -> list[Path]:
    return sorted(
        p
        for p in root.rglob("*")
        if p.is_file()
        and p.suffix in suffixes
        and not SKIPPED_FOLDERS.intersection(p.relative_to(root).parts)
    )


def _rel(path: Path) -> str:
    return path.relative_to(REPO).as_posix()


def _parse(path: Path) -> ast.AST:
    return ast.parse(path.read_text(encoding="utf-8"), filename=str(path))


def _offenders(paths, find, allowed) -> tuple[list[str], list[str]]:
    """Return `path:line` for each hit of `find(path)` outside `allowed`, and the entries of `allowed` with no hit."""
    found = []
    unused = set(allowed)
    for path in paths:
        hits = [f"{_rel(path)}:{line}" for line in find(path)]
        if _rel(path) in allowed:
            if hits:
                unused.discard(_rel(path))
            continue
        found.extend(hits)
    return found, sorted(unused)


def _report(
    rule: str, offenders: list[str], instead: str, allowed_in: str, unused: list[str], unused_in: str | None = None
) -> str:
    parts = []
    if offenders:
        parts.append(
            f"{rule}\n  "
            + "\n  ".join(offenders)
            + f"\nInstead: {instead}\nIf the exception is real, add the file to the allowed list in "
            f"{allowed_in} with the reason as its value."
        )
    if unused:
        parts.append(
            "An allowed list holds an entry that no longer breaks the rule.\n  "
            + "\n  ".join(unused)
            + f"\nInstead: delete the entry from {unused_in or allowed_in}."
        )
    return "\n".join(parts)


THIRD_PARTY_IMPORT_ALLOWED: dict[str, str] = {}


def _third_party_imports(path: Path) -> list[int]:
    lines = []
    for node in ast.walk(_parse(path)):
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            names = [node.module or ""]
        else:
            continue
        for name in names:
            top = name.split(".")[0]
            if top not in sys.stdlib_module_names and top != "solo_roll":
                lines.append(node.lineno)
    return lines


def test_only_the_harness_imports_third_party_packages():
    modules = [p for p in _files(SRC, (".py",)) if "harness" not in p.relative_to(SRC).parts]
    bad, unused = _offenders(modules, _third_party_imports, THIRD_PARTY_IMPORT_ALLOWED)
    assert not bad and not unused, _report(
        "A module outside src/solo_roll/harness imports a third-party package; the package has zero runtime dependencies.",
        bad,
        "use the standard library, or move the code into src/solo_roll/harness, whose `harness` extra holds the dependency.",
        "THIRD_PARTY_IMPORT_ALLOWED",
        unused,
    )


# Scope is web/src only. The e2e specs and their data drive the demo rulesets by name, so they are not web app code.
GAME_NAME_ALLOWED: dict[str, str] = {}

GAME_NAMES = {"ose", "flextale", "ironsworn", "mythic"}

WORD_PART = re.compile(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+")


def _game_names(path: Path) -> list[int]:
    return [
        n
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
        if GAME_NAMES.intersection(part.lower() for part in WORD_PART.findall(line))
    ]


def test_web_app_source_names_no_game():
    bad, unused = _offenders(_files(WEB_SRC, (".ts", ".svelte", ".css", ".html", ".js")), _game_names, GAME_NAME_ALLOWED)
    assert not bad and not unused, _report(
        "The web app source names a game (ose, flextale, ironsworn, mythic); ADR 0009 says it draws every game from plugin data.",
        bad,
        "read the name, label or field spec from the plugin data the server sends, or move the game-specific part into a plugin under src/solo_roll/harness/plugins.",
        "GAME_NAME_ALLOWED",
        unused,
    )


# Scope is src/solo_roll. Tests and scripts find the repo root with `__file__` as a matter of course.
PATH_LOOKUP_ALLOWED: dict[str, str] = {
    "src/solo_roll/__init__.py": "locates the packaged data folder next to the package",
    "src/solo_roll/flextale_import.py": "entry point helper: falls back to the home folder only when the caller gave none",
    "src/solo_roll/harness/cli.py": "entry point: defaults the home folder and the web build folder",
    "src/solo_roll/ose_import/cli.py": "entry point helper: falls back to the home folder only when the caller gave none",
}


def _is_path_class(node: ast.expr) -> bool:
    return (isinstance(node, ast.Name) and node.id == "Path") or (
        isinstance(node, ast.Attribute) and node.attr == "Path"
    )


def _path_lookups(path: Path) -> list[int]:
    lines = []
    for node in ast.walk(_parse(path)):
        if isinstance(node, ast.Name) and node.id == "__file__":
            lines.append(node.lineno)
        elif isinstance(node, ast.Call):
            func = node.func
            home = isinstance(func, ast.Attribute) and func.attr == "home" and _is_path_class(func.value)
            expanduser = (isinstance(func, ast.Attribute) and func.attr == "expanduser") or (
                isinstance(func, ast.Name) and func.id == "expanduser"
            )
            if home or expanduser:
                lines.append(node.lineno)
    return lines


def test_path_lookups_stay_in_allowed_files():
    bad, unused = _offenders(_files(SRC, (".py",)), _path_lookups, PATH_LOOKUP_ALLOWED)
    assert not bad and not unused, _report(
        "`Path.home()`, `expanduser()` or `__file__` appears in a helper; helpers take paths as parameters.",
        bad,
        "add a path parameter and have the entry point pass the home folder (`Path.home()`, `expanduser()`) or the file location in.",
        "PATH_LOOKUP_ALLOWED",
        unused,
    )


# Scope is src/solo_roll; scripts are standalone programs.
EXIT_ALLOWED: dict[str, str] = {
    "src/solo_roll/flextale_import.py": "entry point `solo-flextale-import`",
    "src/solo_roll/harness/cli.py": "entry point `solo-harness`",
}


def _exits(path: Path) -> list[int]:
    lines = []
    for node in ast.walk(_parse(path)):
        if isinstance(node, ast.Name) and node.id == "SystemExit":
            lines.append(node.lineno)
        elif (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and (node.value.id, node.attr) in {("sys", "exit"), ("os", "_exit")}
        ):
            lines.append(node.lineno)
        elif (
            isinstance(node, ast.ImportFrom)
            and node.module in {"sys", "os"}
            and any(a.name in {"exit", "_exit"} for a in node.names)
        ):
            lines.append(node.lineno)
    return lines


def test_only_entry_points_end_the_process():
    bad, unused = _offenders(_files(SRC, (".py",)), _exits, EXIT_ALLOWED)
    assert not bad and not unused, _report(
        "`sys.exit`, `os._exit` or `SystemExit` appears outside an entry point; only `main()` turns an error into an exit code.",
        bad,
        "raise a typed exception (such as `CharacterError`) and let the entry point's `main()` translate it to an exit code.",
        "EXIT_ALLOWED",
        unused,
    )


RANDOM_DICE_ALLOWED: dict[str, str] = {
    "tests/test_rng.py": "tests `RandomDice` itself",
}


def _random_dice_calls(path: Path) -> list[int]:
    return [
        node.lineno
        for node in ast.walk(_parse(path))
        if isinstance(node, ast.Call)
        and (
            (isinstance(node.func, ast.Name) and node.func.id == "RandomDice")
            or (isinstance(node.func, ast.Attribute) and node.func.attr == "RandomDice")
        )
    ]


def test_only_the_rng_tests_build_random_dice():
    bad, unused = _offenders(_files(TESTS, (".py",)), _random_dice_calls, RANDOM_DICE_ALLOWED)
    assert not bad and not unused, _report(
        "A test outside tests/test_rng.py builds a `RandomDice`; seeded or not, that tests CPython's `random`, not our code.",
        bad,
        "inject `ScriptedDice([...])` from solo_roll.rng with explicit values.",
        "RANDOM_DICE_ALLOWED",
        unused,
    )


EM_DASH_COMMENT_ALLOWED: dict[str, str] = {}

WEB_COMMENT = re.compile(r"(?<!:)//[^\n]*|/\*.*?\*/|<!--.*?-->", re.DOTALL)


def _python_comment_dashes(path: Path) -> list[int]:
    source = path.read_text(encoding="utf-8")
    return [
        tok.start[0]
        for tok in tokenize.generate_tokens(io.StringIO(source).readline)
        if tok.type == tokenize.COMMENT and "—" in tok.string
    ]


def _web_comment_dashes(path: Path) -> list[int]:
    source = path.read_text(encoding="utf-8")
    return [
        source.count("\n", 0, m.start() + m.group().index("—")) + 1
        for m in WEB_COMMENT.finditer(source)
        if "—" in m.group()
    ]


def _comment_dashes(path: Path) -> list[int]:
    return _python_comment_dashes(path) if path.suffix == ".py" else _web_comment_dashes(path)


def test_no_comment_holds_an_em_dash():
    sources = _files(SRC, (".py",)) + _files(WEB_SRC, (".ts", ".svelte", ".css", ".html", ".js"))
    bad, unused = _offenders(sources, _comment_dashes, EM_DASH_COMMENT_ALLOWED)
    assert not bad and not unused, _report(
        "A code comment holds an em dash.",
        bad,
        "write the comment with a period, a comma or a colon in its place.",
        "EM_DASH_COMMENT_ALLOWED",
        unused,
    )


# Docs and doc folders that record a past state: such a doc can name a path that does not exist.
DOC_PATH_ALLOWED: dict[str, str] = {
    "docs/bugs/ironsworn-skill-architecture.md": "bug report on the Ironsworn skill, which moved to JeffreyHartman/solo-roll (#132); it proposes a script that was never written",
    "docs/superpowers/": "plans and specs of the `solo-roll` CLI and the skills, which moved to JeffreyHartman/solo-roll (#132)",
}

# Paths that the docs name on purpose and that a clean clone does not hold (a repo-relative path or folder prefix).
DOC_PATH_UNTRACKED_ALLOWED: dict[str, str] = {
    "reference/": "ignored by git: copyrighted books, extracted text and datasets kept on the author's disk",
    "pdfs/": "ignored by git: source PDFs, never committed",
    "data/mythic2e.md": "ignored by git: extracted book text, never committed",
    "web/dist": "ignored by git: the build output that the server serves",
    "web/e2e-output/": "ignored by git: Playwright screenshots and traces",
}

IGNORED_TOP_LEVEL_FOLDERS = tuple(
    prefix.rstrip("/") for prefix in DOC_PATH_UNTRACKED_ALLOWED if prefix.endswith("/") and prefix.count("/") == 1
)

PATH_PLACEHOLDER = re.compile(r"[<>*{}$]|YYYY|\.\.\.")


def _top_level_folders() -> list[str]:
    tracked = subprocess.run(
        ["git", "ls-files"], cwd=REPO, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    return sorted({line.split("/")[0] for line in tracked if "/" in line} | set(IGNORED_TOP_LEVEL_FOLDERS))


def _missing_doc_paths(path: Path) -> list[str]:
    folders = "|".join(map(re.escape, _top_level_folders()))
    named = re.compile(rf"(?<![\w./@-])(?:{folders})/[^\s`'\"()\[\],;:|]*")
    missing = []
    for match in named.finditer(path.read_text(encoding="utf-8")):
        named_path = match.group().rstrip(".")
        if PATH_PLACEHOLDER.search(named_path) or (REPO / named_path).exists():
            continue
        if any(named_path.startswith(prefix) for prefix in DOC_PATH_UNTRACKED_ALLOWED):
            continue
        missing.append(named_path)
    return missing


def test_docs_name_only_paths_that_exist():
    docs = [REPO / "CLAUDE.md", *_files(REPO / "docs", (".md",))]
    bad = []
    unused = set(DOC_PATH_ALLOWED)
    for doc in docs:
        missing = sorted(set(_missing_doc_paths(doc)))
        entry = next((prefix for prefix in DOC_PATH_ALLOWED if _rel(doc).startswith(prefix)), None)
        if entry is None:
            bad.extend(f"{_rel(doc)}: {named}" for named in missing)
        elif missing:
            unused.discard(entry)
    assert not bad and not unused, _report(
        "A doc names a path of this repository that does not exist.",
        bad,
        "correct the path, or delete the sentence.",
        "DOC_PATH_ALLOWED (a doc or a doc folder that records a past state) or DOC_PATH_UNTRACKED_ALLOWED (a path that a clean clone lacks)",
        sorted(unused),
        "DOC_PATH_ALLOWED",
    )
