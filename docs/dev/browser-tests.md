# Browser tests

`web/e2e/fixtures.ts` gives every spec its harness:

- `launch(options)` makes a demo campaign and serves it (`startHarness` in `harness.ts`). Options: `ruleset` (`demo --ruleset`), `editState` and `editCampaign` (change `engine/state.json` or `campaign.json` first), `dice` (fixed dice and the scripted Referee, in place of `seed`), `referee` (with `dice`: the scripted Referee's turns, in the step format of `launchScripted`; none by default), `rules` (the rules library; default empty), `testImporters` (`serve --test-importers`: the Books screen shows the hidden `fake` importer).
- `launchScripted({dice, referee})` serves an empty campaigns folder with the scripted Referee (`startScriptedHarness`). A Referee step is `{say}`, `{call: {tool, input}}`, `{pause: seconds}` (the turn stays open), `{tokens: n}` (the context reading from this turn on), or `{fail: error}` (the turn ends with an error, as a plan limit does). Turns past the script only end.
- `fakeShelf()` (`harness.ts`) makes a temp folder of small fake PDFs that the `fake` importer reads, and `goTo(dialog, path)` opens a folder in the browse dialog.
- `giveItems(state, carrier, [[name, quantity], ...])` adds item records to an `editState`, on a member id or `party`, with the ids that the engine would give.
- `litTorch(state, bearer)` puts a lit torch in the hand of a member in an `editState`, and `lightTorch(page)` lights the torch of a new OSE campaign with the light line.
- `foreignRequests(page, url)` collects the requests to a host other than the one of `url`.
- `enterTable(page)` clicks the one offer of the campaign screen. `sendMessage(harness, message)` sends one WebSocket message from Node, for what the browser cannot send.

`web/e2e/data/` holds what more than one spec sets up: `BRANNOC`, a level 1 Fighter (`brannoc.ts`), the fights (`fights.ts`), the fog looks of the demo map (`fog.ts`), and the dice and the opening turn of Tess at the gate (`gate.ts`).

The specs run `packages/server/bin/solo-harness`. `npm run e2e --workspace web` builds the app and runs every spec. To run one file, run `npx playwright test e2e/<name>.spec.ts` in `web/` after a build. Both use one worker; `--workers=<n>` runs that many spec files at the same time.

`scripts/check` runs no spec. The `browser` job of `.github/workflows/check.yml` runs every spec on each pull request and each push to `main`, with three workers. When a spec fails, the job uploads `web/e2e-output/` as the artifact `playwright-output`: `gh run download <run id> -n playwright-output`.
