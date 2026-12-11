/**
 * `solo-ose-import`: converts the player's OSE booklet and tome PDFs into the rules library (ADR 0008), ported from
 * `ose_import/__init__.py`.
 *
 * `spec` says what each booklet looks like, `layout` reads `pdftohtml -xml`, `markdown` writes the text, and `cli`
 * ties them to the rule index and the command line.
 */
export { importBook, main, OseImportError, pdftohtmlExtract, type Report } from './cli.ts'
