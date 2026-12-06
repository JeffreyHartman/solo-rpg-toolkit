"""Tests for `pyproject.toml` and the import graph: the package declares no runtime
dependencies, ships only the harness and importer scripts, and the engine imports
without the server stack."""
import subprocess
import sys
import pytest

from solo_roll import REPO_ROOT


@pytest.fixture
def pyproject() -> dict:
    tomllib = pytest.importorskip("tomllib")
    return tomllib.loads((REPO_ROOT / "pyproject.toml").read_text())


def test_package_declares_no_runtime_dependencies(pyproject):
    assert pyproject["project"]["dependencies"] == []
    assert "fastapi" in " ".join(pyproject["project"]["optional-dependencies"]["harness"])


def test_package_ships_no_solo_roll_or_solo_campaign_script(pyproject):
    """The CLIs live in the JeffreyHartman/solo-roll repo (#132)."""
    scripts = pyproject["project"]["scripts"]

    assert "solo-roll" not in scripts
    assert "solo-campaign" not in scripts
    assert "solo-harness" in scripts


def test_engine_and_plugins_import_without_the_server_stack():
    probe = (
        "import sys, solo_roll.harness.engine, solo_roll.harness.plugins;"
        "print(sorted(m for m in ('fastapi', 'starlette', 'uvicorn') if m in sys.modules))"
    )
    out = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, check=True)

    assert out.stdout.strip() == "[]"
