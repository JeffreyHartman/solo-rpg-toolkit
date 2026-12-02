# Playtest 2026-12-01: The Forces of Chaos

Build: `main` at `v0.9.0` plus the fight fix (`8223927`). Campaign: "The Forces of Chaos", OSE with the FlexTale generator, and the Agent SDK Referee. Character: Ralph, a fighter. The owner raised him to level 4 and gave him full gear by hand on the sheet.
Result: one session. Ralph went down the stairs to level 2, killed a dog, and fought an orc. The session stopped when the Referee's login expired.

## What worked

- The opening turn made the approach map and level 1 with FlexTale, and the stairs made level 2.
- A manual compact during play did not break the turn after it. The next turn waited until the compact ended.
- Fights from a wandering check ran with engine rolls for initiative, attacks, and damage.

## What the owner noted, and what happened to it

Fixed on the branch `fix/playtest-forces-of-chaos`:

| Note | Fix |
|---|---|
| The start command is long and needs a folder each time | `solo-harness` with no arguments serves the saved campaigns folder. It asks for the folder on the first start. |
| "Back to the library": what is a library? The create form keeps old values | The screen is the Main menu. The form resets. |
| The top bar cannot be hidden, and most of it does not need to be open | One slim top bar: a menu, the status line, a Map options button, and the context reading. The menu holds Main menu, sessions, Compact, Settings, and Theme. |
| A "back" button sits on the actions panel | It moved into the menu. |
| A new item gets quantity 0 | It gets quantity 1. |
| Sheet edits flood the chat | Player sheet edits do not show in the chat. They stay in the raw log. |
| "Hit points must be at most 7, got 26" after a level raise by hand | A player edit above the maximum raises the maximum. |
| Enter in the quantity box goes to the next quantity box; no scroll to a new row | Enter goes to the next item name, and a new row scrolls into view. |
| What is the "Reader" panel? | It is the "Rules & notes" panel. |
| A rule link opens nothing | The panel says that the rule text is not installed and where it goes. The text itself: [#109](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/109). |
| The Referee repeats the empty wandering check and the torch turns | The Referee prompt forbids restating a card. It mentions light only when the light goes out next turn. |
| The harness reported a problem on turn 3 | The Referee proposed `search` with an input `who` that search does not take, then retried. The tool description tells the Referee to use the inputs that the state lists, and the refusal names the inputs. A failed tool row that the Referee retried is muted. |
| On level 2 the token could not be dragged or clicked into the next area, and the move put it in the wall | A drop or a click on the gap to an unexplored area steps through it. A token lands inside an L-shaped hall, and the route line follows the hall. |
| A "Detail" button opens nothing | The button shows only when there are details, and it says "Details". |
| No button to attack | The action bar already offered one attack button for each foe in the party phase, after the dungeon actions and the moves. It now lists them first. |
| The Referee told the player the dog's HP | The Referee prompt forbids numbers that the character cannot see. |
| The Referee narrates, shows the confirm card, then narrates more | The Referee proposes first, with no text, and narrates after the answer. |
| Too many combat cards; the FlexTale targeting roll has a card | The targeting roll is a collapsed note. |
| An attack card does not say who attacks | It names the attacker and the target. |
| Combat rounds run together in the chat | A "Round N" divider starts each round. |
| "401 OAuth access token has expired" | The Agent SDK gives the resumed Referee a copy of the login with no refresh token, so the copy expires. The Referee now reconnects with a fresh copy and sends the turn again. |

Answered, no change:

- **The compact test.** The Referee log shows that the turn sent during the compact waited until the compact ended, 0.2 seconds later.
- **The 60k budget.** It is a warning only. The context reading turns red over the budget, and nothing else happens. Each turn sends the whole conversation again, so the plan usage of a turn grows with the context. The budget is a campaign setting.

Recorded for a later phase:

- Character creation: roll scores before the class, reroll, other roll methods, scores by hand, and creation before the campaign starts. Comment on [#36](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/36), phase 4.
- More than one character. Comment on [#37](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/37), phase 7.
- The campaigns folder in the browser, and a move of the folder. Comment on [#64](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/64), phase 4.
- Campaign setup inspiration (theendlessness.com). Comment on [#63](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/63), phase 4.
- A new look for the chat panel and combat cards, Pathfinder 2e style: [#108](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/108).
- The OSE rule text: [#109](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/109).
