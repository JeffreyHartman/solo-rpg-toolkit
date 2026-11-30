"""OSE dungeon turn for the harness: Search, Listen, Rest, the torch, and the wandering check.

The clock and the light come from `solo_roll.dungeon` and are campaign state in `state["dungeon"]`. The
wandering check is a trigger on the `turn` event, so any procedure that takes time gets it. The dungeon
level and the wandering settings are map facts of the active map (`map_facts`).
"""
from pathlib import Path
from typing import Any

from ....dungeon import DungeonError, advance_clock, check_wandering
from ....tables import TableError, roll_table
from ... import party
from ...errors import IllegalActionError, PluginError
from ...mapstate import search_doors
from ...registry import Action, CommandContext, Event, wake

__all__ = [
    "DEFAULT_WANDERING",
    "OUTCOMES",
    "RULES",
    "ROLLS",
    "map_facts",
    "dungeon_actions",
    "initial_dungeon",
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
    bearer = state["party"]["members"][0]["name"] if state["party"]["members"] else None
    return {
        "turn": 0,
        "room": None,
        "light": [{"kind": "torch", "bearer": bearer, "turns_left": TORCH_TURNS}],
        "turns_since_rest": 0,
    }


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
    """Answer a `light_requested` edit: the member's torch or lantern burns in the party's light."""
    kind = event["item"]
    if kind not in LIGHT_TURNS:
        raise IllegalActionError(f"OSE has no burn time for '{kind}' (known: {', '.join(LIGHT_TURNS)})")
    member = party.member(state, event["who"])
    source = {"kind": kind, "bearer": member["name"], "turns_left": LIGHT_TURNS[kind]}
    state["dungeon"]["light"].append(source)
    return [{"type": "light_lit", **source, "text": f"{member['name']}'s {kind} burns for {source['turns_left']} turns."}]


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
    events: list[Event] = [
        {"type": "turn", "turn": payload["turn"], "rested": rest, "rest_due": payload["rest_due"], "text": text}
    ]
    for source in payload["light_expired"]:
        events.append(
            {"type": "light_out", **source, "text": f"{source['bearer']}'s {source['kind']} burns out."}
        )
    if payload["in_darkness"]:
        events.append({"type": "darkness", "text": "The party is in darkness."})
    return events
