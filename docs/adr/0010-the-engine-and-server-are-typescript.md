# The engine and the server are TypeScript

The engine, the server and the Referee move from Python to TypeScript, the language of the web app. Python came from the first proof of concept, which was built on the old `solo-roll` command-line tool, and was never chosen for the harness. We chose TypeScript because a plugin can then be one package in one language, with a server half and a client half that share types, and because the server and the web app then share one set of message types, where two copies drifted apart in five places. The cost is a port of about 15 to 25 agent sessions, measured by the [thin-slice spike (#136)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/136), and two Python checks that have no TypeScript equal.

## Consequences

- **The port is its own phase, 2.5, before phase 3 builds.** The port keeps the behavior the same, so the unchanged Playwright specs prove it. Phase 3 then rebuilds the plugin system in TypeScript. The phase ends when every spec passes against the TypeScript server and the Python server is deleted.
- **The stack.** A Node server with `ws`, the existing Vite and Svelte web app, and shared types in npm workspaces. Messages are a union type in the shared package, checked with Zod where they arrive. No SvelteKit, Next.js or tRPC: the harness is one page on one machine, with a push protocol.
- **The Referee.** The TypeScript Agent SDK keeps ADR 0002 and ADR 0007 as they are. Its `env` option replaces the whole environment, so the Referee passes `process.env` with its own variables added.
- **The checks.** `tsc` in strict mode, ESLint with type-checked rules, and `node --test` replace ruff and pytest. The convention tests become ESLint rules or `node --test` tests. ESLint does not report an override that no file needs, and every module of a TypeScript server is harness code, so the "unused allowed list entry" failure and `test_only_the_harness_imports_third_party_packages` have no equal.
- **ADR 0009.** One reason of ADR 0009, that the plugins are Python on the server, no longer holds. Phase 3 decides whether a plugin ships web code.
