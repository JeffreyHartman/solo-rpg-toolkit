/**
 * One entry of a Mythic Adventure List, in its own file with no imports so that the Mythic web panel can import the
 * type too.
 */

/** One entry of a list. `record` is the wiki link target of a record, as `[[target]]` names it, or null. */
export interface ListEntry {
  /** `e1`, `e2` and so on, shared by both lists and never reused. */
  id: string
  text: string
  lines: number
  record: string | null
}
