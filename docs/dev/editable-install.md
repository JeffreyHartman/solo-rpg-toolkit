# Installing the CLIs during dev
`npm install` links `solo-harness`, `solo-ose-import` and `solo-flextale-import` into `node_modules/.bin`, so `npx <name>` runs each one from the repo. To run them from any folder, link the server package once:
```bash
npm link --workspace @solo-rpg/server
```
The links point at the checkout, so an edit under `packages/server/src/` or `plugins/` needs no reinstall. A new entry point is a Node file in `packages/server/bin/` that imports its module under `packages/server/src/`, an entry in `bin` of `packages/server/package.json`, and an entry in `ENTRY_POINTS` of `eslint.config.js`. Run `npm install` after you add one.
