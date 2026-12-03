"""The browse dialog of the Books screen: one folder of the server's disk, as the names of its folders and PDFs.

The path comes from the network. A listing holds names only, never file content, and it reads no file.
"""
import os
from pathlib import Path
from typing import Any

from .books import is_pdf_name
from .errors import BookError

__all__ = ["LIST_LIMIT", "list_folder"]

LIST_LIMIT = 2000
"""The most entries that one listing sends. A larger folder is cut, and the listing says so."""


def list_folder(path: str, home: Path, limit: int = LIST_LIMIT) -> dict[str, Any]:
    """`{path, parent, folders, pdfs, truncated}` for the folder `path`: an absolute path, `~/...`, or empty for `home`.

    Hidden names and broken symlinks are left out, and a symlink to a folder lists as a folder. Raises
    `BookError` for a relative path, a path that is no folder, or a folder the server cannot read. A file and
    a missing path get the same answer, so the dialog never tells whether a file that is no PDF exists.
    """
    folder = _absolute(path.strip(), home)
    if not folder.is_dir():
        raise BookError(f"No folder at {folder}.")
    folders: list[str] = []
    pdfs: list[str] = []
    truncated = False
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                if entry.name.startswith("."):
                    continue
                if len(folders) + len(pdfs) >= limit:
                    truncated = True
                    break
                try:
                    if entry.is_dir():
                        folders.append(entry.name)
                    elif is_pdf_name(entry.name) and entry.is_file():
                        pdfs.append(entry.name)
                except OSError:
                    continue
    except OSError as exc:
        raise BookError(f"Cannot read {folder}: {exc.strerror or exc}.") from exc
    parent = folder.parent
    return {
        "path": str(folder),
        "parent": str(parent) if parent != folder else None,
        "folders": sorted(folders, key=str.casefold),
        "pdfs": sorted(pdfs, key=str.casefold),
        "truncated": truncated,
    }


def _absolute(text: str, home: Path) -> Path:
    if text in ("", "~"):
        return home
    if text.startswith("~/"):
        return Path(os.path.normpath(home / text[2:]))
    if not os.path.isabs(text):
        raise BookError(f"Type a full path, starting with / or ~/: {text}")
    return Path(os.path.normpath(text))
