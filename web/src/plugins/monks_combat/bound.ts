/** PROTOTYPE (#169). The client API that `register` gave Monk's Combat Details, for its components. */
import type { ClientApi } from '../../plugin-api/api.svelte'

export let api: ClientApi | null = null

export function bind(given: ClientApi): void {
  api = given
}
