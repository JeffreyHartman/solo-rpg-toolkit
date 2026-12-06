import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
HOOKS = ROOT / ".githooks"
TRAILER = "Agent-Model: claude-sonnet-5-5"


def _commit_msg(tmp_path: Path, message: str) -> subprocess.CompletedProcess:
    path = tmp_path / "COMMIT_EDITMSG"
    path.write_text(message, encoding="utf-8")
    return subprocess.run(
        [str(HOOKS / "commit-msg"), str(path)], capture_output=True, text=True
    )


def _good(subject: str = "fix(harness): stop the door from jamming") -> str:
    return f"{subject}\n\n{TRAILER}\n"


def test_good_message_passes(tmp_path):
    result = _commit_msg(tmp_path, _good())
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize(
    "subject",
    ["feat: add x", "feat!: drop x", "refactor(web)!: move x", "chore(a-b): y"],
)
def test_conventional_forms_pass(tmp_path, subject):
    result = _commit_msg(tmp_path, _good(subject))
    assert result.returncode == 0, result.stderr


def test_subject_of_72_characters_passes(tmp_path):
    subject = "fix: " + "x" * 67
    assert len(subject) == 72
    assert _commit_msg(tmp_path, _good(subject)).returncode == 0


def test_subject_counts_characters_not_bytes(tmp_path):
    subject = "fix: " + "é" * 67
    assert len(subject) == 72 and len(subject.encode()) > 72
    assert _commit_msg(tmp_path, _good(subject)).returncode == 0


def test_long_subject_is_refused(tmp_path):
    subject = "fix: " + "x" * 68
    result = _commit_msg(tmp_path, _good(subject))
    assert result.returncode == 1
    assert "subject is 73 characters" in result.stderr
    assert "72 or fewer" in result.stderr


@pytest.mark.parametrize(
    "subject", ["Update the thing", "fix stuff", "wip: x", "fix:no space", "fix: "]
)
def test_non_conventional_subject_is_refused(tmp_path, subject):
    result = _commit_msg(tmp_path, _good(subject))
    assert result.returncode == 1
    assert "Conventional Commits" in result.stderr
    assert "type(scope): subject" in result.stderr


def test_missing_trailer_is_refused(tmp_path):
    result = _commit_msg(tmp_path, "fix: a thing\n")
    assert result.returncode == 1
    assert "Agent-Model:" in result.stderr
    assert "last paragraph" in result.stderr


def test_trailer_in_a_comment_does_not_count(tmp_path):
    result = _commit_msg(tmp_path, f"fix: a thing\n\n# {TRAILER}\n")
    assert result.returncode == 1
    assert "Agent-Model:" in result.stderr


def test_text_after_scissors_line_is_ignored(tmp_path):
    scissors = "# ------------------------ >8 ------------------------"
    message = f"fix: a thing\n\n{scissors}\n{TRAILER}\n"
    assert _commit_msg(tmp_path, message).returncode == 1


@pytest.mark.parametrize(
    "line", ["Co-Authored-By: A <a@b.c>", "co-authored-by: A <a@b.c>", "CO-AUTHORED-BY: A"]
)
def test_co_authored_by_is_refused_in_any_case(tmp_path, line):
    result = _commit_msg(tmp_path, f"fix: a thing\n\n{line}\n{TRAILER}\n")
    assert result.returncode == 1
    assert "Co-Authored-By" in result.stderr
    assert "Remove" in result.stderr


def test_co_authored_by_in_a_comment_is_ignored(tmp_path):
    message = f"fix: a thing\n\n{TRAILER}\n# Co-Authored-By: A\n"
    assert _commit_msg(tmp_path, message).returncode == 0


def test_merge_subject_passes_without_the_checks(tmp_path):
    subject = "Merge branch 'ticket/140-git-hooks' into feat/" + "x" * 80
    assert _commit_msg(tmp_path, subject + "\n").returncode == 0


@pytest.mark.parametrize(
    "subject",
    [
        "Merge branch 'x'",
        "Merge pull request #1 from a/b",
        "Merge ticket/137-check-command: the check command (#137)",
        "Merge remote-tracking branch 'origin/main'",
        "Merge tag 'v1'",
    ],
)
def test_git_merge_subjects_pass(tmp_path, subject):
    assert _commit_msg(tmp_path, subject + "\n").returncode == 0


@pytest.mark.parametrize("subject", ["Merged the parser fix", "Merge-sort: whatever"])
def test_subject_that_only_starts_with_merge_is_refused(tmp_path, subject):
    assert _commit_msg(tmp_path, subject + "\n").returncode == 1


def test_trailer_in_the_middle_is_refused(tmp_path):
    message = f"fix: a thing\n\n{TRAILER}\n\nMore body\n"
    result = _commit_msg(tmp_path, message)
    assert result.returncode == 1
    assert "last paragraph" in result.stderr


def test_trailer_with_another_trailer_after_it_passes(tmp_path):
    message = f"fix: a thing\n\nBody\n\n{TRAILER}\nRefs: #1\nSigned-off-by: A <a@b.c>\n"
    assert _commit_msg(tmp_path, message).returncode == 0


def test_trailing_blank_lines_and_comments_are_ignored(tmp_path):
    message = f"fix: a thing\n\n{TRAILER}\n\n# note\n\n"
    assert _commit_msg(tmp_path, message).returncode == 0


def test_trailer_without_a_value_is_refused(tmp_path):
    result = _commit_msg(tmp_path, "fix: a thing\n\nAgent-Model:\n")
    assert result.returncode == 1
    assert "Agent-Model:" in result.stderr


def test_every_failed_rule_is_reported(tmp_path):
    result = _commit_msg(tmp_path, "Bad " + "x" * 80 + "\n")
    assert result.returncode == 1
    assert "characters" in result.stderr
    assert "Conventional Commits" in result.stderr
    assert "Agent-Model:" in result.stderr


@pytest.mark.parametrize("name", ["commit-msg", "pre-commit"])
def test_hook_files_are_executable(name):
    path = HOOKS / name
    assert os.access(path, os.X_OK)
    mode = subprocess.run(
        ["git", "ls-files", "--stage", name],
        cwd=HOOKS,
        env=_git_env(),
        capture_output=True,
        text=True,
    ).stdout
    assert mode.startswith("100755"), "executable bit is not in git"


def _git_env() -> dict:
    redirects = {
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_COMMON_DIR",
        "GIT_CONFIG",
        "GIT_CONFIG_COUNT",
    }
    return {
        key: value
        for key, value in os.environ.items()
        if key not in redirects
        and not key.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"))
    }


def _enable_hooks(repo: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        [str(ROOT / "scripts" / "enable-hooks")],
        cwd=repo,
        env=_git_env(),
        capture_output=True,
        text=True,
    )


def _hooks_path(repo: Path) -> str:
    return subprocess.run(
        ["git", "config", "--local", "--get", "core.hooksPath"],
        cwd=repo,
        env=_git_env(),
        capture_output=True,
        text=True,
    ).stdout.strip()


@pytest.fixture
def repo(tmp_path, monkeypatch):
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(tmp_path / "gitconfig"))
    monkeypatch.setenv("GIT_CONFIG_SYSTEM", os.devnull)
    path = tmp_path / "repo"
    path.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=path, env=_git_env(), check=True)
    return path


def test_enable_hooks_sets_an_empty_hooks_path(repo):
    assert _enable_hooks(repo).returncode == 0
    assert _hooks_path(repo) == ".githooks"


def test_enable_hooks_leaves_a_set_hooks_path_alone(repo):
    subprocess.run(
        ["git", "config", "core.hooksPath", "mine"],
        cwd=repo,
        env=_git_env(),
        check=True,
    )
    assert _enable_hooks(repo).returncode == 0
    assert _hooks_path(repo) == "mine"


def test_inherited_git_dir_does_not_redirect_the_tests(repo, tmp_path, monkeypatch):
    other = tmp_path / "other"
    other.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=other, env=_git_env(), check=True)
    monkeypatch.setenv("GIT_DIR", str(other / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(other))
    assert _enable_hooks(repo).returncode == 0
    assert _hooks_path(repo) == ".githooks"
    untouched = subprocess.run(
        ["git", "config", "--local", "--get", "core.hooksPath"],
        cwd=other,
        env=_git_env(),
        capture_output=True,
        text=True,
    )
    assert untouched.stdout.strip() == ""
