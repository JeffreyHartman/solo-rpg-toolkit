// `protocol.ts` imports its `Layout` type from `layout.svelte.ts`, which calls Svelte runes, so the server's type check
// needs Svelte's global declarations. A full port moves the layout types into a plain `.ts` file.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- a global declaration file has no module to import
/// <reference path="../../web/node_modules/svelte/types/index.d.ts" />
