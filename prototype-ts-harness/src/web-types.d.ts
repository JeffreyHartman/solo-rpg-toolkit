// `protocol.ts` imports its `Layout` type from `layout.svelte.ts`, which calls Svelte runes, so the server's type check
// needs Svelte's global declarations. A full port moves the layout types into a plain `.ts` file.
/// <reference path="../../web/node_modules/svelte/types/index.d.ts" />
