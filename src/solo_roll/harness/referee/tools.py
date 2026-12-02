"""The engine tools the Referee can call, and the labels the UI shows for every tool.

To add an engine tool, define an `EngineTool` and add it to `ENGINE_TOOLS`. Both
adapters pick it up: the Agent SDK adapter serves it as `mcp__engine__<name>`.
"""
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..campaign import CampaignPaths
from ..engine import Engine
from ..errors import HarnessError, IllegalActionError
from ..mapedits import CHANGES
from ..mapstate import active_map, active_map_id, find_map, has_map, maps, party_area
from ..playerview import player_state
from ..registry import REFEREE, Event
from .guard import ENGINE_TOOL_PREFIX, PathGuard

__all__ = ["END_SESSION_TOOL", "ENGINE_TOOLS", "EngineTool", "RefereeTools", "ToolOutcome"]


@dataclass(frozen=True)
class ToolOutcome:
    output: Any
    """What the model gets back, JSON-ready. Keep it to what changed."""
    events: list[Event] = field(default_factory=list)


@dataclass(frozen=True)
class EngineTool:
    name: str
    description: str
    input_schema: dict[str, Any]
    """Argument name to Python type, the simple schema form that the SDK `tool` decorator takes, or a full JSON Schema object."""
    label: Callable[[Engine, dict[str, Any]], str]
    run: Callable[[Engine, dict[str, Any]], ToolOutcome]
    """Raise a `HarnessError` to refuse; the Referee gets the message as a failed result."""


def _area_name(engine: Engine, area_id: Any) -> str:
    """The name of `area_id` on the active map when the player can see it, since the chat shows tool labels."""
    shown = player_state(engine.state())
    return _map_area_name_in(shown, active_map_id(shown), area_id)


def _map_area_name(engine: Engine, map_id: Any, area_id: Any) -> str:
    """The name of `area_id` on `map_id` when the player can see it."""
    return _map_area_name_in(player_state(engine.state()), map_id, area_id)


def _map_area_name_in(shown: dict[str, Any], map_id: Any, area_id: Any) -> str:
    found = (find_map(shown, map_id) or {}).get("areas", {}).get(area_id)
    return found["name"] if found else "an area"


MOVE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "to": {"type": "string", "description": "A connected area of the active map, by area id."},
        "link": {"type": "string", "description": "A link out of the party area, by link id. Give `to` or `link`, not both."},
        "connection": {"type": "string", "description": "With `to`: the connection to take, by id, when two join the same areas."},
    },
}


def _move(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    if args.get("link"):
        command = {"type": "move", "link": args["link"]}
    else:
        command = {"type": "move", "to": args.get("to")}
        if args.get("connection"):
            command["connection"] = args["connection"]
    events = engine.act(command, actor=REFEREE)
    state = engine.state()
    return ToolOutcome(output={"events": events, "map": active_map_id(state), "area": party_area(state)}, events=events)


def _move_label(engine: Engine, args: dict[str, Any]) -> str:
    if not args.get("link"):
        return f"Moving to {_area_name(engine, args.get('to'))}"
    state = engine.state()
    links = active_map(state).get("links", []) if has_map(state) else []
    link = next((k for k in links if k["id"] == args["link"]), None)
    return f"Taking the {link['label'] if link else args['link']}"


def _propose(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    events = engine.act(
        {
            "type": "propose",
            "procedure": args.get("procedure"),
            "inputs": args.get("inputs") or {},
            "reason": args.get("reason", ""),
        },
        actor=REFEREE,
    )
    if events and events[0]["type"] == "proposal":
        output = {"status": "waiting for the player", "proposal": events[0]["proposal"]}
    else:
        output = {"status": "ran", "events": events}
    return ToolOutcome(output=output, events=events)


def _judgment_call(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    events = engine.act(
        {
            "type": "judgment",
            "category": args.get("category"),
            "question": args.get("question", ""),
            "suggestion": args.get("suggestion", ""),
            "reason": args.get("reason", ""),
            "options": args.get("options") or [],
        },
        actor=REFEREE,
    )
    if events[0]["type"] == "judgment_decided":
        output = {"status": "decided", "answer": events[0]["answer"], "reason": events[0]["reason"]}
    else:
        output = {"status": "waiting for the player", "judgment": events[0]["judgment"]}
    return ToolOutcome(output=output, events=events)


def _procedure_label(engine: Engine, name: Any) -> str:
    return next((p["label"] for p in engine.procedures() if p["name"] == name), str(name))


def _create_character(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    form = engine.creation_form()
    if form is None:
        raise IllegalActionError("this campaign's ruleset has no creation procedure")
    command = {"type": "procedure", "name": form["procedure"], "inputs": dict(args.get("inputs") or {})}
    events = engine.act(command, actor=REFEREE)
    return ToolOutcome(output={"events": events, "party": engine.state()["party"]["members"]}, events=events)


_SHAPE = {
    "type": "array",
    "description": "Parts in map units: {\"rect\": [x, y, w, h]} or {\"poly\": [[x, y], ...]}. Leave it out to let the engine lay the area out.",
    "items": {"type": "object"},
}
_REASON = {"type": "string", "description": "Why, in one line. The raw log keeps it."}
MAKE_MAP_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "source": {
            "type": "string", "enum": ["referee", "generator"],
            "description": "referee: you give the areas and connections. generator: a make procedure of a plugin rolls the whole map.",
        },
        "map": {"type": "string", "description": "A new map id, unique in the campaign."},
        "name": {"type": "string", "description": "The map name. With source generator it replaces the name the generator gives."},
        "plugin": {"type": "string", "description": "Source generator: the plugin. The state tool lists the make procedures."},
        "procedure": {"type": "string", "description": "Source generator: the make procedure of the plugin."},
        "params": {"type": "object", "description": "Source generator: the parameters of the make procedure."},
        "reason": _REASON,
        "size": {"type": "array", "items": {"type": "number"}, "description": "[width, height]: the map bounds in map units."},
        "grid": {
            "type": "object",
            "description": "{type: square | none, size: map units per grid space, distance, units}. Default: square, 10 units, 10 ft.",
        },
        "ground": {"type": "string", "description": "The terrain outside every area, for example rock, grass or sea."},
        "facts": {"type": "object", "description": "Map facts that procedures read, for example dungeon_level. The state tool lists them."},
        "stocker": {
            "type": ["string", "null"],
            "description": "The plugin that rolls what an area holds during play, from the stockers that the state tool lists, "
            "or null for none. Default: none for source referee, the generator plugin for source generator.",
        },
        "areas": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "name": {"type": "string"},
                    "fog": {"type": "string", "enum": ["hidden", "known", "explored"], "description": "Starting fog. Default hidden."},
                    "shape": _SHAPE,
                    "terrain": {"type": "string", "description": "An open tag, for example cavern, water, chasm, road, deck."},
                    "features": {
                        "type": "array",
                        "description": "Labeled points inside the area: {label, at: [x, y], kind?}, kind an icon name such as tree, well or mast.",
                        "items": {"type": "object"},
                    },
                    "description": {"type": "string"},
                },
                "required": ["id", "name"],
            },
        },
        "connections": {
            "type": "array",
            "description": "Ways between two areas of this map: {id, a, b, label?, door?}. A door is {state, secret?, trap?}: state is open, closed or locked; secret is hidden or found, and the player does not see a hidden one; trap is {state: hidden, found or spent, text, resets?}. No door is an open gap.",
            "items": {"type": "object"},
        },
        "links": {
            "type": "array",
            "description": (
                "One-way ways from an area of this map to an area of another map, such as a staircase: "
                "{id, area, label, target?: {map, area}, at?: [x, y], door?}. Leave out the target for a map not made yet; "
                "taking that link wakes you. A return link is a second link on the other map."
            ),
            "items": {"type": "object"},
        },
    },
    "required": ["source", "map", "reason"],
}
"""Source referee also needs name, size, areas and connections; the engine names what is missing."""
PLACE_PARTY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "map": {"type": "string"},
        "area": {"type": "string", "description": "An area that a connection reaches."},
        "reason": {"type": "string", "description": "Why, in one line. The player sees it on the card."},
    },
    "required": ["map", "area", "reason"],
}


def _make_map(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    events = engine.act({**args, "type": "make_map"}, actor=REFEREE)
    map_id = events[0]["map"]
    made = maps(engine.state())[map_id]
    areas = made["areas"]
    laid_out = {area_id: areas[area_id]["shape"] for area_id in events[0]["laid_out"]}
    output: dict[str, Any] = {"map": map_id, "laid_out": laid_out}
    if events[0]["entrance"] is not None:
        output["entrance"] = events[0]["entrance"]
        output["links"] = made["links"]
    return ToolOutcome(output=output, events=events)


def _place_party(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    command = {"type": "place_party", **{key: args.get(key) for key in PLACE_PARTY_SCHEMA["properties"]}}
    events = engine.act(command, actor=REFEREE)
    return ToolOutcome(output={"map": command["map"], "area": command["area"], "events": events}, events=events)


TOKEN_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "change": {"type": "string", "enum": ["place", "move", "remove"]},
        "reason": _REASON,
        "kind": {"type": "string", "enum": ["monster", "npc"], "description": "place only."},
        "ref": {
            "type": "string",
            "description": "place only. A monster: its bestiary key. An NPC: the name of its vault record.",
        },
        "label": {
            "type": "string",
            "description": "place only. Required for a monster: one token stands for one group, for example '3 goblins'.",
        },
        "map": {"type": "string", "description": "place only. Default: the active map."},
        "area": {"type": "string", "description": "place and move: the area the token stands in."},
        "id": {"type": "string", "description": "move and remove: the token id."},
    },
    "required": ["change", "reason"],
}


def _token(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    command = {"type": "token", **{key: args[key] for key in TOKEN_SCHEMA["properties"] if key in args}}
    events = engine.act(command, actor=REFEREE)
    shown = any(not e.get("hidden") for e in events)
    return ToolOutcome(output={"token": events[0]["token"], "shown": shown}, events=events)


def _token_label(engine: Engine, args: dict[str, Any]) -> str:
    verb = {"place": "Placing", "move": "Moving", "remove": "Removing"}.get(str(args.get("change")), "Changing")
    return f"{verb} a token"


SET_MAP_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "change": {
            "type": "string",
            "enum": list(CHANGES),
        },
        "reason": {"type": "string", "description": "Why, in one line. The player sees it when the change shows a card."},
        "map": {"type": "string", "description": "The map to change. Default: the active map."},
        "area": {
            "description": (
                "fog: the area id; leave it out to set the fog of the map. add_area: the new area "
                "{id, name, fog?, shape?, terrain?, features?, description?}, as in make_map."
            ),
        },
        "fog": {
            "type": "string", "enum": ["hidden", "known", "explored"],
            "description": "fog only. A map is hidden or known. An explored area cannot become hidden.",
        },
        "key": {"type": "string", "description": "fact only: the map fact key. The state tool lists the facts plugins read."},
        "value": {"description": "fact only: the new value."},
        "record": {"type": ["string", "null"], "description": "record only: the name of the vault record of the map, or null."},
        "connections": {
            "type": "array", "items": {"type": "object"},
            "description": "add_area only: connections {id, a, b, label?, door?} that join the new area to areas of the map.",
        },
        "link": {
            "description": (
                "add_link: the new link {id, area, label, target?: {map, area}, at?, door?}. "
                "link_target, remove_link and door: the link id."
            ),
        },
        "target": {
            "type": ["object", "null"],
            "description": "link_target only: {map, area}, or null for a link that leads to no map yet.",
        },
        "connection": {"type": "string", "description": "door only: the connection id. Give connection or link."},
        "door": {
            "type": ["object", "null"],
            "description": (
                "door only: the fields to set, {state?, secret?, trap?, lock_known?}, each null to clear it, "
                "or null for no door. A door needs a state."
            ),
        },
        "stocker": {"type": ["string", "null"], "description": "stocker only: a registered stocker plugin, or null for none."},
    },
    "required": ["change", "reason"],
}


def _set_map(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    command = {"type": "set_map", **{key: args[key] for key in SET_MAP_SCHEMA["properties"] if key in args}}
    events = engine.act(command, actor=REFEREE)
    return ToolOutcome(output={"events": events, "shown": not events[0].get("hidden")}, events=events)


EDIT_INPUT = {"who": str, "change": str, "value": str, "reason": str}
MONSTER_ACTION_INPUT = {"monster": str, "kind": str, "action": str, "target": str, "reason": str}


START_FIGHT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "tokens": {"type": "array", "items": {"type": "string"},
                   "description": "Ids of monster tokens in the party's area, from the token tool or the state."},
        "reason": {"type": "string", "description": "Why the fight starts."},
    },
    "required": ["tokens", "reason"],
}


def _start_fight(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    command = {"type": "start_fight", "tokens": args.get("tokens"), "reason": args.get("reason")}
    events = engine.act(command, actor=REFEREE)
    return ToolOutcome(output={"events": events, "combat": engine.state().get("combat")}, events=events)


def _edit(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    command = {"type": "edit", **{key: args.get(key) for key in EDIT_INPUT}}
    events = engine.act(command, actor=REFEREE)
    return ToolOutcome(output={"events": events}, events=events)


def _monster_action(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    command = {"type": "monster_action", **{key: args.get(key) for key in MONSTER_ACTION_INPUT}}
    events = engine.act(command, actor=REFEREE)
    return ToolOutcome(output={"events": events, "combat": engine.state().get("combat")}, events=events)


def _out_of_character_note(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    text = str(args.get("text") or "").strip()
    if not text:
        raise HarnessError("The note is empty.")
    return ToolOutcome(output={"status": "noted"}, events=[engine.log_note(text)])


END_SESSION_TOOL = ENGINE_TOOL_PREFIX + "end_session"
SECRET_NOTES = "the Referee's secret notes"


def _rule_label(engine: Engine, args: dict[str, Any]) -> str:
    key = str(args.get("key") or "")
    cite = engine.rule_citations().get(key)
    return f"Reading the rule {cite['section'] if cite else key}".strip()


def _end_session(engine: Engine, args: dict[str, Any]) -> ToolOutcome:
    session = engine.state()["session"]
    if not engine.paths.raw_log(session).exists():
        raise HarnessError(f"Session {session} has no play to write up yet.")
    return ToolOutcome(
        output={"status": "The session ends after this turn. Say goodbye and end your turn; "
                "the harness then asks you to write the session note."}
    )


ENGINE_TOOLS: tuple[EngineTool, ...] = (
    EngineTool(
        name="state",
        description=(
            "Return the engine state snapshot, the available actions, the procedures you can propose, the creation "
            "procedure and its inputs, the map "
            "facts that the plugins read, with the default of each on a map that does not set it, and the make "
            "procedures of the generators, with their parameters, for make_map with source generator, and the "
            "stockers, for the stocker of make_map and set_map."
        ),
        input_schema={},
        label=lambda engine, args: "Checking the state",
        run=lambda engine, args: ToolOutcome(
            output={
                "state": engine.state(),
                "actions": engine.available_actions(),
                "procedures": engine.procedures(),
                "creation": engine.creation_form(),
                "judgment_categories": engine.settings()["judgment"],
                "map_facts": engine.map_facts(),
                "make_procedures": engine.make_procedures(),
                "stockers": engine.stockers(),
            }
        ),
    ),
    EngineTool(
        name="propose",
        description=(
            "Propose a procedure for the player's action, by procedure name, with its inputs and a short reason. "
            "Use only the inputs that `procedures` in the state tool lists for that procedure, and pass {} for a "
            "procedure with no inputs. "
            "An Auto procedure runs at once and returns its events. A Confirm procedure becomes a proposal "
            "card that waits for the player to confirm, change, or reject it."
        ),
        input_schema={"procedure": str, "inputs": dict, "reason": str},
        label=lambda engine, args: f"Proposing {_procedure_label(engine, args.get('procedure'))}",
        run=_propose,
    ),
    EngineTool(
        name="judgment_call",
        description=(
            "Raise a judgment call for a decision the rules leave open, with your suggested answer and the reason. "
            "When the player owns the category, a card waits for the player's answer. When the Referee "
            "owns it, your suggestion is the decision and the log records your reason. `options` lists the "
            "answers the player may pick from; pass [] to leave the answer free."
        ),
        input_schema={"category": str, "question": str, "suggestion": str, "reason": str, "options": list[str]},
        label=lambda engine, args: "Raising a judgment call",
        run=_judgment_call,
    ),
    EngineTool(
        name="move",
        description=(
            "Move the party one step: to a connected area by area id (`to`), or through a link out of the party "
            "area by link id (`link`). A link moves the party to its target map, which becomes the active map. "
            "A link with no target moves nothing and wakes you to make the map. Refused during combat."
        ),
        input_schema=MOVE_SCHEMA,
        label=_move_label,
        run=_move,
    ),
    EngineTool(
        name="make_map",
        description=(
            "Make a new map: by hand (source referee) for a dungeon, a cave, a town, a ship, a wilderness, or with "
            "a make procedure of a generator plugin (source generator), which rolls a whole map. The map starts "
            "hidden and the active map does not change; use place_party to put the party on it. The engine checks "
            "only ids, connections and bounds, and lays out each area with no shape next to its connections. The "
            "result gives the shapes it laid out, and for a generator map its entrance area and its links. The "
            "player sees no card."
        ),
        input_schema=MAKE_MAP_SCHEMA,
        label=lambda engine, args: "Making a map",
        run=_make_map,
    ),
    EngineTool(
        name="place_party",
        description=(
            "Put the party in an area of a map with no link: the map becomes the active map and known, and the area "
            "becomes explored. The player sees a card with the reason. Refused during combat."
        ),
        input_schema=PLACE_PARTY_SCHEMA,
        label=lambda engine, args: f"Placing the party in {_map_area_name(engine, args.get('map'), args.get('area'))}",
        run=_place_party,
    ),
    EngineTool(
        name="token",
        description=(
            "Place, move, or remove a monster or NPC token that you add to the world yourself; an encounter "
            "procedure places its own monster tokens. A monster token stands for one group and needs a label. "
            "The player sees a card only when the token is in the party's area or leaves it, and sees the token "
            "only while the party stands in its area."
        ),
        input_schema=TOKEN_SCHEMA,
        label=_token_label,
        run=_token,
    ),
    EngineTool(
        name="set_map",
        description=(
            "Change one map or one of its areas as the world changes: fog, a map fact, the vault record of the map, "
            "a new area, a new link, the target of a link, a removed link, a door, or the stocker. The engine checks "
            "the structure as make_map does, and refuses hidden fog for an explored area or for the map the party "
            "is on. The player sees a card only for fog that becomes known and for a door change in the party's area; "
            "the raw log keeps the rest."
        ),
        input_schema=SET_MAP_SCHEMA,
        label=lambda engine, args: "Changing the map",
        run=_set_map,
    ),
    EngineTool(
        name="create_character",
        description=(
            "Make the player's character with the ruleset's creation procedure, once the player has agreed on "
            "its choices. `inputs` holds the inputs that the state tool lists under `creation`. The engine rolls "
            "any dice, and the result lists the events and the party."
        ),
        input_schema={"inputs": dict},
        label=lambda engine, args: "Creating a character",
        run=_create_character,
    ),
    EngineTool(
        name="edit",
        description=(
            "Change a party member, a monster, or the party gear when no procedure fits, with a one-line reason the player sees. "
            "`who` is a member's name, a monster id, or `party` for the party gear and coins. `change` is add_item, remove_item, "
            "light (a member lights a torch or lantern that joins the party's light), hp, condition, clear_condition, or "
            "coins (the party only). `value` is the item, the condition, for coins a signed amount and coin such as +30 gp, "
            "or for hp a signed change such as -3 or -1d6: the engine rolls any dice. Never pass a die result."
        ),
        input_schema=EDIT_INPUT,
        label=lambda engine, args: f"Changing {args.get('who') or 'the state'}",
        run=_edit,
    ),
    EngineTool(
        name="monster_action",
        description=(
            "Take the turn of a monster that waits for you, where the ruleset guide says, when no plugin runs the "
            "monsters. `kind` is "
            "attack (name the party member in `target`), flee, or other (pass target \"\"). `action` says what it "
            "does, and `reason` why. The engine rolls any attack and damage with the campaign's rules."
        ),
        input_schema=MONSTER_ACTION_INPUT,
        label=lambda engine, args: f"Acting for monster {args.get('monster') or ''}".strip(),
        run=_monster_action,
    ),
    EngineTool(
        name="start_fight",
        description=(
            "Start a fight against monster tokens in the party's area, where the ruleset guide says: the monsters "
            "join the combat frame and the engine rolls their hit points and initiative. During a fight, the tokens "
            "join it. Place each token first with the token tool."
        ),
        input_schema=START_FIGHT_SCHEMA,
        label=lambda engine, args: "Starting a fight",
        run=_start_fight,
    ),
    EngineTool(
        name="out_of_character_note",
        description=(
            "Tell the player something about the harness, not the story: a tool you lack or a rule the engine "
            "cannot run. The chat shows it collapsed and the raw log keeps it. Never put it in narration."
        ),
        input_schema={"text": str},
        label=lambda engine, args: "Noting a harness gap",
        run=_out_of_character_note,
    ),
    EngineTool(
        name="read_rule",
        description=(
            "Read one rule of the rule index by key: the section of the player's local copy of the book, the same "
            "text that the player's rules panel shows, or the toolkit's own text for a procedure with no page. "
            "With no local text, `text` is null and `message` says so; rule from the book, section and pages then."
        ),
        input_schema={"key": str},
        label=_rule_label,
        run=lambda engine, args: ToolOutcome(output=engine.rule_page(str(args.get("key") or ""))),
    ),
    EngineTool(
        name="end_session",
        description=(
            "End the session when the player asks to stop. After this turn the harness runs End session: "
            "you write the clean session note and update the records, then the next session starts."
        ),
        input_schema={},
        label=lambda engine, args: "Ending the session",
        run=_end_session,
    ),
)


class RefereeTools:
    """What both adapters share: the path guard, the engine tools, and tool labels."""

    def __init__(self, engine: Engine, paths: CampaignPaths, tools: tuple[EngineTool, ...] = ENGINE_TOOLS):
        self.engine = engine
        self.paths = paths
        self.guard = PathGuard(paths)
        self.engine_tools = {t.name: t for t in tools}

    @property
    def engine_tool_names(self) -> list[str]:
        return [ENGINE_TOOL_PREFIX + name for name in self.engine_tools]

    def run_engine(self, tool: str, args: dict[str, Any]) -> ToolOutcome:
        """Run an engine tool by its full or short name. Raises `HarnessError` on refusal."""
        engine_tool = self.engine_tools.get(tool.removeprefix(ENGINE_TOOL_PREFIX))
        if engine_tool is None:
            raise HarnessError(f"no engine tool '{tool}'")
        return engine_tool.run(self.engine, args)

    def label(self, tool: str, tool_input: dict[str, Any]) -> str:
        short = tool.removeprefix(ENGINE_TOOL_PREFIX)
        if tool.startswith(ENGINE_TOOL_PREFIX) and short in self.engine_tools:
            return self.engine_tools[short].label(self.engine, tool_input)
        target = tool_input.get("file_path") or tool_input.get("path") or ""
        place = self._display(target) if target else "the notes"
        if tool == "Read":
            return f"Reading {place}"
        if tool == "Write":
            return f"Writing {place}"
        if tool == "Edit":
            return f"Editing {place}"
        if tool in ("Glob", "Grep") and (place == SECRET_NOTES or self.paths.referee.name in str(tool_input.get("pattern", ""))):
            return f"Searching {SECRET_NOTES}"
        if tool == "Glob":
            return f"Looking for {tool_input.get('pattern', 'notes')}"
        if tool == "Grep":
            return f"Searching {place} for '{tool_input.get('pattern', '')}'"
        return f"Using {tool}"

    def _display(self, raw: str) -> str:
        """Name a path for the player: vault-relative, and never a referee folder file name."""
        path = Path(raw)
        if not path.is_absolute():
            path = self.paths.vault / path
        path = path.resolve()
        if path.is_relative_to(self.paths.referee.resolve()):
            return SECRET_NOTES
        if path.is_relative_to(self.paths.vault.resolve()):
            relative = path.relative_to(self.paths.vault.resolve()).as_posix()
            return "the notes" if relative == "." else relative
        return raw
