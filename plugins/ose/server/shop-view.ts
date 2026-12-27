/** The part of the player view of `state.ose` that the shop panel reads, in its own file with no imports so that the panel can import it. */

/** What the shop shows of one row of the equipment list. */
export interface ShopRow {
  /** The name in the singular. */
  name: string
  kind: string
  /** The fields of its kind that are not empty, such as the damage of a weapon. */
  data?: Record<string, unknown>
  /** What one purchase costs, in gp. */
  price: number
  /** How many one purchase gives. */
  count: number
}

export interface ShopView {
  /** The equipment list, while the party can buy from it. */
  shop?: ShopRow[]
}

/** The equipment list in the browser's `state`, or undefined while the party cannot buy from it. */
export const shopOf = (state: object | null): ShopRow[] | undefined => (state as { ose?: ShopView } | null)?.ose?.shop
