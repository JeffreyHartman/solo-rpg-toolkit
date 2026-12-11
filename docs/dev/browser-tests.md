# Browser tests

`web/e2e/fixtures.ts` gives every spec its harness:

- `launch(options)` makes a demo campaign and serves it (`startHarness` in `harness.ts`). Options: `ruleset` (`demo --ruleset`), `editState` and `editCampaign` (change `engine/state.json` or `campaign.json` first), `dice` (fixed dice and the scripted Referee, in place of `seed`), `referee` (the scripted Referee's turns with `dice`; default none), `rules` (the rules library; default empty), `testImporters` (`serve --test-importers`: the Books screen shows the hidden `fake` importer).
- `launchScripted({dice, referee})` serves an empty campaigns folder with the scripted Referee (`startScriptedHarness`). A Referee step is `{say}`, `{call: {tool, input}}`, `{pause: seconds}` (the turn stays open), or `{fail: error}` (the turn ends with an error, as a plan limit does). Turns past the script only end.
- `fakeShelf()` (`harness.ts`) makes a temp folder of small fake PDFs that the `fake` importer reads, and `goTo(dialog, path)` opens a folder in the browse dialog.
- `enterTable(page)` clicks the one offer of the campaign screen. `sendMessage(harness, message)` sends one WebSocket message from Node, for what the browser cannot send.

The specs run `packages/server/bin/solo-harness`. `npm run e2e --workspace web` builds the app and runs every spec. To run one file, run `npx playwright test e2e/<name>.spec.ts` in `web/` after a build.
