"""Finds the git work tree that holds a folder, so an importer never writes book text into a repository."""
from pathlib import Path

__all__ = ["git_work_tree"]


def git_work_tree(folder: Path) -> Path | None:
    """The nearest folder at or above `folder` that holds `.git`, or None."""
    resolved = folder.resolve()
    return next((p for p in (resolved, *resolved.parents) if (p / ".git").exists()), None)
