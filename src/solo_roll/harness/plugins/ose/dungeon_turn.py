"""OSE dungeon turn for the harness: Search, Listen, Rest, the burn time of a light source, and the wandering check.

The clock comes from `solo_roll.dungeon` and is campaign state in `state["dungeon"]`. The engine burns its
light list on the `turn` event, and the darkness and wandering checks are triggers on that event, so any
procedure that takes time gets them. The dungeon level and the wandering settings are map facts of the active
map (`map_facts`).
"""
from pathlib import Path
from typing import Any

from ....dungeon import DungeonError, advance_clock, check_wandering
from ....tables import TableError, roll_table
from ... import party
from ...light import LIGHT, LIGHT_LIT, new_source
from ...errors import IllegalActionError, PluginError
from ...mapstate import search_doors
from ...registry import Action, CommandContext, Event, wake

__all__ = [
    "DEFAULT_WANDERING",
    "OUTCOMES",
    "RULES",
    "ROLLS",
    "darkness_trigger",
    "map_facts",
    "dungeon_actions",
    "initial_dungeon",
    "initial_light",
    "light_trigger",
    "listen",
    "move_trigger",
    "rest",
    "search",
    "wandering_trigger",
]

DEFAULT_WANDERING = {"table": "ose/wandering-generic", "interval": 2, "die": 6, "chance": 1}
TORCH_TURNS = 6  # OSE: a torch burns for 1 hour, which is 6 turns
LIGHT_TURNS = {"torch": TORCH_TURNS, "lantern": 24}  # OSE: a lantern flask of oil burns for 4 hours

PROCEDURE_LABELS = {"search": "Search", "listen": "Listen at the door", "rest": "Rest"}
OUTCOMES = {
    "search": [{"id": "found", "label": "Found", "tone": "good"}, {"id": "nothing", "label": "Nothing found", "tone": "mixed"}],
    "listen": [{"id": "heard", "label": "A sound", "tone": "good"}, {"id": "nothing", "label": "Nothing heard", "tone": "mixed"}],
    "wandering_check": [
        {"id": "none", "label": "No encounter", "tone": "good"},
        {"id": "encounter", "label": "Wandering monster", "tone": "bad"},
    ],
}
"""Outcomes of the 1-in-6 rolls. A roll of 1 finds or hears something."""

RULES = {"search": "ose.searching", "listen": "ose.doors"}
"""The rule that a search or listen card cites when its table names none."""

FOUND_REASONS = {"search": "the search finds something", "listen": "the party hears a sound beyond the door"}
"""The wake reason when a search or listen roll succeeds. OSE gives both a 1-in-6 chance, so only a 1 succeeds."""


WANDERING_FACTS = {"table": "wandering_table", "interval": "wandering_interval", "die": "wandering_die", "chance": "wandering_chance"}
"""The map fact of each key of a wandering config."""


def map_facts(wandering: dict[str, Any] | None) -> dict[str, tuple[Any, str]]:
    """The map facts that OSE reads, `key -> (default, description)`, with defaults from the wandering config.

    With `wandering` None the default `wandering_table` is None, which means no wandering checks.
    """
    config = {**DEFAULT_WANDERING, **(wandering or {}), **({} if wandering else {"table": None})}
    return {
        "dungeon_level": (1, "The dungeon level of the map."),
        "wandering_table": (config["table"], "The wandering monster table, or null for no wandering checks."),
        "wandering_interval": (config["interval"], "Turns between two wandering checks."),
        "wandering_die": (config["die"], "The die of the wandering check."),
        "wandering_chance": (config["chance"], "A wandering monster comes on this roll or lower."),
    }


def initial_dungeon(state: dict[str, Any]) -> dict[str, Any]:
    return {"turn": 0, "room": None, "turns_since_rest": 0}


def clock(state: dict[str, Any]) -> str:
    return f"turn {state['dungeon']['turn']}"


def initial_light(state: dict[str, Any]) -> list[dict[str, Any]]:
    """One lit torch, held by the first party member, or by the first character created when the party is empty."""
    bearer = state["party"]["members"][0]["name"] if state["party"]["members"] else None
    return [new_source([], "torch", bearer, TORCH_TURNS)]


def dungeon_actions(state: dict[str, Any]) -> list[Action]:
    return [
        {"id": name, "label": label, "command": {"type": "procedure", "name": name}}
        for name, label in PROCEDURE_LABELS.items()
    ]


def search(data_dir: Path):
    return lambda state, command, ctx: _roll_then_turn("search", "ose/searching", data_dir, state, ctx)


def listen(data_dir: Path):
    return lambda state, command, ctx: _roll_then_turn("listen", "ose/listen-at-door", data_dir, state, ctx)


ROLLS = {"search": search, "listen": listen}


def rest(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    return _take_turn(state, rest=True)


def move_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    """A step between areas, or a try at a door that holds (`door_held`), takes a dungeon turn."""
    return _take_turn(state, rest=False)


def wandering_trigger(data_dir: Path):
    def run(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
        config = {key: ctx.fact(state, fact) for key, fact in WANDERING_FACTS.items()}
        clock = {"turn": state["dungeon"]["turn"], "wandering": config if config["table"] else None}
        try:
            report = check_wandering(clock, data_dir, ctx.dice)
        except (DungeonError, TableError) as exc:
            raise PluginError(f"wandering check failed: {exc}") from exc
        if not report["checked"]:
            return []
        roll = report["check"]["roll"]
        interval = config["interval"]
        level = ctx.fact(state, "dungeon_level")
        result = "Wandering monster" if report["encounter"] else "No encounter"
        chance = config["chance"]
        events: list[Event] = [
            {
                "type": "mechanics",
                "procedure": "wandering_check",
                "outcome": "encounter" if report["encounter"] else "none",
                "dice": f"d{config['die']}",
                "rolls": [roll],
                "total": roll,
                "target": {
                    "value": chance, "compare": "<=",
                    "source": f"{report['check']['needs']}, every {interval} turns, dungeon level {level}",
                },
                "ranges": [{"outcome": "encounter", "max": chance}, {"outcome": "none", "min": chance + 1}],
                "detail": f"d{config.get('die', 6)} {roll}, {report['check']['needs']}, every {interval} turns",
                "text": f"Wandering monster check: rolled {roll}, needs {report['check']['needs']}. {result}.",
            }
        ]
        if report["encounter"]:
            monster = report["monster"]["result"]
            events.append(
                {
                    "type": "wandering_encounter",
                    "monster": monster,
                    "distance_feet": report["distance_feet"],
                    "surprise": report["surprise"],
                    "reaction": report["reaction"]["result"],
                    "text": f"A wandering encounter: {monster}, {report['distance_feet']} feet away. "
                    f"Reaction: {report['reaction']['result']}.",
                }
            )
            events.append(wake(f"a wandering monster appears: {monster}"))
        return events

    return run


def light_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    """Answer `light_requested` with the burn time of a torch or a lantern, which the engine adds to its light."""
    kind = event["source"]
    if kind not in LIGHT_TURNS:
        raise IllegalActionError(f"OSE has no burn time for '{kind}' (known: {', '.join(LIGHT_TURNS)})")
    name = party.member(state, event["who"])["name"]
    turns = LIGHT_TURNS[kind]
    return [{"type": LIGHT_LIT, "source": kind, "bearer": name, "turns": turns,
             "text": f"{name}'s {kind} burns for {turns} turns."}]


def darkness_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    """After the engine burns the light on a turn, say so when no source burns."""
    return [] if state.get(LIGHT) else [{"type": "darkness", "text": "The party is in darkness."}]


def _roll_then_turn(
    name: str, table: str, data_dir: Path, state: dict[str, Any], ctx: CommandContext
) -> list[Event]:
    try:
        rolled = roll_table(table, data_dir, ctx.dice)
    except TableError as exc:
        raise PluginError(f"{name}: {exc}") from exc
    hit = rolled["roll"] <= 1
    card: Event = {
        "type": "mechanics",
        "procedure": name,
        "outcome": OUTCOMES[name][0 if hit else 1]["id"],
        "dice": rolled["dice"],
        "rolls": rolled["rolls"],
        "total": rolled["roll"],
        "target": {"value": 1, "compare": "<=", "source": "1-in-6"},
        "ranges": [{"outcome": OUTCOMES[name][0]["id"], "max": 1}, {"outcome": OUTCOMES[name][1]["id"], "min": 2}],
        "detail": f"{rolled['dice']} {rolled['roll']}, a 1 succeeds",
        "text": f"{PROCEDURE_LABELS[name]}: rolled {rolled['roll']} on {rolled['dice']}. {rolled['result']}",
    }
    if "rule" in rolled:
        card["rule"] = rolled["rule"]
    found = [wake(FOUND_REASONS[name])] if hit else []
    if hit and name == "search":
        found = [*search_doors(state), *found]
    return [card, *found, *_take_turn(state, rest=False)]


def _take_turn(state: dict[str, Any], rest: bool) -> list[Event]:
    try:
        payload = advance_clock(state["dungeon"], rest=rest)
    except DungeonError as exc:
        raise PluginError(str(exc)) from exc
    state["dungeon"] = payload["state"]
    text = f"Turn {payload['turn']}."
    if rest:
        text += " The party rests."
    elif payload["rest_due"]:
        text += " The party must rest."
    return [{"type": "turn", "turn": payload["turn"], "rested": rest, "rest_due": payload["rest_due"], "text": text}]
