"""`solo-ose-import`: converts the player's OSE booklet PDFs into the rules library (ADR 0008).

`spec` says what each booklet looks like, `layout` reads `pdftohtml -xml`, `markdown` writes the
text, and `cli` ties them to the rule index and the command line.
"""
from .cli import OseImportError, Report, import_book, main, pdftohtml_extract

__all__ = ["OseImportError", "Report", "import_book", "main", "pdftohtml_extract"]
