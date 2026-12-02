"""The plugin registry: what each plugin of a campaign adds to the engine."""
import copy
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, Protocol

from ..rng import DiceSource
from .errors import PluginError
from .fields import FieldSpec, parse_fields
from .outcomes import Outcome, parse_outcomes
from .rules import Rule, parse_rules

__all__ = [
    "ACTORS",
    "AUTO",
    "CONFIRM",
    "CONFIRM_LEVELS",
    "DOOR_PROCEDURE_STATES",
    "PLAYER",
    "REFEREE",
    "WAKE",
    "Action",
    "ActionProvider",
    "MapFact",
    "CommandContext",
    "CommandHandler",
    "DoorHandler",
    "DoorProcedure",
    "Event",
    "MAKE_PARAM_TYPES",
    "MakeHandler",
    "MakeProcedure",
    "MakeRequest",
    "MoveBlock",
    "Plugin",
    "PluginFactory",
    "Procedure",
    "Registry",
    "StateDefault",
    "Target",
    "TargetSource",
    "Trigger",
    "build_registry",
    "has_wake",
    "wake",
]

COMBAT_FRAME_COLUMNS = ("id", "name", "token", "out")
"""The keys the engine owns on every combat row (`combat.py`)."""

Event = dict[str, Any]
"""One thing that happened: a `type`, a `text` line for the log, and data fields."""

Action = dict[str, Any]
"""An available action: an `id`, a `label`, and the `command` that runs it."""

PLAYER = "player"
"""The actor of a command from the web app."""

REFEREE = "referee"
"""The actor of a command from a Referee tool."""

ACTORS = (PLAYER, REFEREE)

WAKE = "wake"
"""The event type that tells the server the world must answer, so a Referee turn starts (ADR 0005)."""


def wake(reason: str) -> Event:
    """A wake event. `reason` says what the Referee must answer."""
    return {"type": WAKE, "reason": reason, "text": f"The Referee must answer: {reason}"}


def has_wake(events: list[Event]) -> bool:
    return any(event["type"] == WAKE for event in events)


@dataclass(frozen=True)
class MapFact:
    """A map fact that a plugin reads, with the value it has on a map that does not set it."""

    key: str
    default: Any
    plugin: str
    description: str = ""


@dataclass(frozen=True)
class CommandContext:
    dice: DiceSource
    settings: Any = None
    """The campaign settings store (`CampaignSettings`), for plugin code that reads a setting it registered."""
    map_facts: Mapping[str, MapFact] = field(default_factory=dict)
    """The declared map facts by key."""

    def fact(self, state: dict[str, Any], key: str) -> Any:
        """The value of map fact `key` on the active map, or its declared default when the map does not set it.

        A map with a fact set to None keeps None. Raises `PluginError` for a key that no plugin declared.
        """
        declared = self.map_facts.get(key)
        if declared is None:
            raise PluginError(f"no plugin declares the map fact '{key}'")
        active = state.get("active_map")
        facts = state["maps"][active].get("facts", {}) if active is not None else {}
        return copy.deepcopy(facts[key] if key in facts else declared.default)


CommandHandler = Callable[[dict[str, Any], dict[str, Any], CommandContext], list[Event]]
"""Takes a working copy of the state, the command and the context.

It changes the state in place and returns the events. The engine keeps the
changes only when the handler returns without raising.
"""

ActionProvider = Callable[[dict[str, Any]], list[Action]]

AUTO = "auto"
"""Confirm level of a procedure that runs without asking the player."""

CONFIRM = "confirm"
"""Confirm level of a procedure that the Referee must propose for the player to answer."""

CONFIRM_LEVELS = (AUTO, CONFIRM)

Target = dict[str, Any]
"""A target number: `{"value": int, "source": str}`, where `source` names where it came from."""

TargetSource = Callable[[dict[str, Any], dict[str, Any], CommandContext], "Target | None"]
"""Takes the state, the checked inputs of a procedure and the context, and returns a target from plugin data or None."""

Trigger = Callable[[dict[str, Any], Event, CommandContext], list[Event]]
"""Runs after an engine event of the type it was registered for.

Takes the working state, the event and the context, and returns more events. It
runs inside the same transaction as the command that caused the event.
"""

MoveBlock = Callable[[dict[str, Any], Event], "str | None"]
"""Takes the state and the `moved` event that a step of the party token would emit, before the step.

Returns the reason that the step cannot happen, or None to let it pass.
"""

DoorHandler = Callable[[dict[str, Any], Event, CommandContext], "tuple[bool, list[Event]]"]
"""Takes the working state, the door try and the context, and returns whether the door gives way, and the events.

The door try has `map`, `connection` or `link`, `label` (the label of the connection or link, or "door"),
and `door`, a copy of the door. A try in a step also has the
`from` and `to` of the `moved` event. True opens a closed door, or makes a locked door closed.
"""

DOOR_PROCEDURE_STATES = ("closed", "locked")


@dataclass(frozen=True)
class DoorProcedure:
    """A rule of the ruleset for a closed or a locked door. The engine runs a closed-door procedure in each step
    through a closed door, and offers each locked-door procedure as a door action."""

    name: str
    handler: DoorHandler
    label: str


@dataclass(frozen=True)
class MakeRequest:
    """What the engine gives a `make` procedure of a generator."""

    params: dict[str, Any]
    """The checked parameters, with the defaults of the schema filled in."""
    facts: dict[str, Any]
    """The map facts of the new map: each declared default, then the facts that `make_map` names."""
    settings: Any
    """The campaign settings store (`CampaignSettings`)."""
    dice: DiceSource


MakeHandler = Callable[[MakeRequest], dict[str, Any]]
"""Returns `{"map": a whole map in the save format of `mapstate`, with its starting fog, "entrance": area id}`.

The engine checks the structure of the map, lays out each area with no shape, and stores it hidden.
"""

MAKE_PARAM_TYPES = ("integer", "boolean", "string")


@dataclass(frozen=True)
class MakeProcedure:
    """A `make` procedure of a generator: it makes a whole map from the generator's tables (ADR 0006)."""

    plugin: str
    name: str
    handler: MakeHandler
    label: str
    params: dict[str, dict[str, Any]]
    """Parameter name to spec: `type` (one of `MAKE_PARAM_TYPES`), `label`, and optional `choices` and `default`.

    A parameter with no `default` is required.
    """


StateDefault = Callable[[dict[str, Any]], Any]
"""Builds the value of a state key that is missing, from the state loaded so far."""


@dataclass(frozen=True)
class Procedure:
    """A named sequence of rule steps. Run it with `{"type": "procedure", "name": name}`."""

    name: str
    handler: CommandHandler
    confirm: str = AUTO
    """The default confirm level. The campaign settings can change it."""
    label: str = ""
    inputs: dict[str, dict[str, Any]] = field(default_factory=dict)
    """Input name to spec: `type` ("string" or "integer"), `label`, and optional `choices` and `default`.

    An input with no `default` is required.
    """
    target: bool = False
    """True when the procedure rolls against a target number. The handler gets it as `command["target"]`."""
    judgment_categories: tuple[str, ...] = ()
    """The judgment call categories the procedure can raise."""
    starters: tuple[str, ...] = ACTORS
    """The actors that can start the procedure: `"player"`, `"referee"`, or both."""
    outcomes: tuple[Outcome, ...] = ()
    """The outcomes its own mechanics card can name, in order."""


class Plugin(Protocol):
    """A plugin may also have `campaign_settings`, `section -> key -> value`, which a new campaign starts with,
    and `hidden = True`, which leaves it out of the plugin lists of the Main menu while a campaign can still name it.
    """

    name: str
    kind: str  # "ruleset", "generator" or "module"

    def register(self, registry: "Registry") -> None: ...


Clock = Callable[[dict[str, Any]], str]
"""Gives the ruleset's clock text for the status line, for example "turn 3", from the state."""

PluginFactory = Callable[[], Plugin]
"""Builds a plugin. Bind any paths the plugin needs (a data folder) when you make the factory."""


@dataclass
class Registry:
    plugins: list[str] = field(default_factory=list)
    commands: dict[str, CommandHandler] = field(default_factory=dict)
    command_starters: dict[str, tuple[str, ...]] = field(default_factory=dict)
    action_providers: list[ActionProvider] = field(default_factory=list)
    referee_guides: list[str] = field(default_factory=list)
    procedures: dict[str, Procedure] = field(default_factory=dict)
    triggers: dict[str, list[Trigger]] = field(default_factory=dict)
    state_defaults: dict[str, StateDefault] = field(default_factory=dict)
    move_blocks: list[MoveBlock] = field(default_factory=list)
    target_sources: dict[str, list[TargetSource]] = field(default_factory=dict)
    settings: dict[tuple[str, str], dict[str, Any]] = field(default_factory=dict)
    judgment_categories: dict[str, str] = field(default_factory=dict)
    member_fields: list[FieldSpec] = field(default_factory=list)
    party_fields: list[FieldSpec] = field(default_factory=list)
    campaign_fields: list[FieldSpec] = field(default_factory=list)
    coins: tuple[tuple[str, str], ...] = ()
    """The ruleset's coins as `(key, label)` pairs, in order: the parts of `state["party"]["coins"]`."""
    combat_fields: list[FieldSpec] = field(default_factory=list)
    """The ruleset's columns of a combat row. Each is `derived`: only the Referee changes a foe, with `edit`."""
    creation_procedure: str | None = None
    clock: Clock | None = None
    light_sources: tuple[str, ...] = ()
    """The names of the light sources the ruleset gives a burn time for, in the order the light editor offers them."""
    map_facts: dict[str, MapFact] = field(default_factory=dict)
    door_procedures: dict[str, dict[str, DoorProcedure]] = field(default_factory=dict)
    make_procedures: dict[tuple[str, str], MakeProcedure] = field(default_factory=dict)
    """The `make` procedures of the generators, by `(plugin name, procedure name)`."""
    stockers: dict[str, dict[str, Trigger]] = field(default_factory=dict)
    """The stocking triggers of each stocker, by plugin name and then by event type.

    The engine runs them only for an event on a map whose `stocker` is that plugin.
    """
    outcomes: dict[str, tuple[Outcome, ...]] = field(default_factory=dict)
    """Card `procedure` name to its outcomes in order, for procedures and for steps added with `add_outcomes`."""
    rules: dict[str, Rule] = field(default_factory=dict)
    """The rule index of every plugin, by key."""
    card_rules: dict[str, str] = field(default_factory=dict)
    """Card `procedure` name to the rule key that its card cites when the card names none."""

    def add_command(
        self, command_type: str, handler: CommandHandler, *, starters: tuple[str, ...] = ACTORS
    ) -> None:
        """Register a command type with the actors that can send it."""
        if command_type in self.commands:
            raise PluginError(f"command '{command_type}' is already registered")
        self.commands[command_type] = handler
        self.command_starters[command_type] = _check_starters(f"command '{command_type}'", starters)

    def add_action_provider(self, provider: ActionProvider) -> None:
        self.action_providers.append(provider)

    def add_referee_guide(self, markdown: str) -> None:
        """Add markdown to the Referee's system prompt, in plugin order."""
        self.referee_guides.append(markdown)

    def add_procedure(
        self,
        name: str,
        handler: CommandHandler,
        confirm: str = AUTO,
        *,
        label: str = "",
        inputs: dict[str, dict[str, Any]] | None = None,
        target: bool = False,
        judgment_categories: tuple[str, ...] = (),
        starters: tuple[str, ...] = ACTORS,
        outcomes: Sequence[Mapping[str, Any]] = (),
        rule: str | None = None,
    ) -> None:
        """Register a procedure with its default confirm level, its inputs, whether it needs a target number,
        the judgment call categories it can raise, and the actors that can start it.

        `outcomes` lists `{id, label, tone}` in order: what its mechanics card can name. A procedure
        that shows no card of its own registers none. `rule` is the key that its card cites.
        """
        if name in self.procedures:
            raise PluginError(f"procedure '{name}' is already registered")
        if confirm not in CONFIRM_LEVELS:
            raise PluginError(f"procedure '{name}': confirm level '{confirm}' is not one of {CONFIRM_LEVELS}")
        parsed = parse_outcomes(name, outcomes) if outcomes else ()
        self.procedures[name] = Procedure(
            name, handler, confirm, label or name, dict(inputs or {}), target, tuple(judgment_categories),
            _check_starters(f"procedure '{name}'", starters), parsed,
        )
        if parsed:
            self._keep_outcomes(name, parsed)
        if rule is not None:
            self.card_rules[name] = rule

    def add_outcomes(self, name: str, outcomes: Sequence[Mapping[str, Any]], *, rule: str | None = None) -> None:
        """Register the outcomes of the cards whose `procedure` is `name`, `{id, label, tone}` in order.

        `add_procedure` calls it for a procedure. A plugin calls it directly for a roll that is a step
        of other rules and that nobody runs on its own, for example damage or a wandering check.
        `rule` is the key that those cards cite.
        """
        self._keep_outcomes(name, parse_outcomes(name, outcomes))
        if rule is not None:
            self.card_rules[name] = rule

    def add_rules(self, specs: Mapping[str, Mapping[str, Any]]) -> None:
        """Add rules to the rule index, `key -> {book, section, pages, file, heading, about?, uses?}`.

        `rules.py` describes a spec. The index holds names and page numbers, never book text.
        """
        parsed = parse_rules(specs)
        for key in parsed:
            if key in self.rules:
                raise PluginError(f"rule '{key}' is already in the rule index")
        self.rules.update(parsed)

    def check_citations(self) -> None:
        """Refuse a procedure, a card name or a toolkit rule that cites a key that no rule index holds."""
        cited = [(f"'{name}'", key) for name, key in self.card_rules.items()]
        cited += [(f"rule '{rule.key}'", key) for rule in self.rules.values() for key in rule.uses]
        for who, key in cited:
            if key not in self.rules:
                raise PluginError(f"{who} cites rule '{key}', which no rule index holds")

    def _keep_outcomes(self, name: str, outcomes: tuple[Outcome, ...]) -> None:
        if name in self.outcomes:
            raise PluginError(f"outcomes of '{name}' are already registered")
        self.outcomes[name] = outcomes

    def set_creation_procedure(self, plugin: Plugin, name: str) -> None:
        """Mark the registered procedure `name` as the one that makes a character. Only the ruleset calls it, once.

        The web app draws the creation form from its inputs.
        """
        _require_ruleset(plugin, "the creation procedure", verb="marks")
        if self.creation_procedure is not None:
            raise PluginError(f"the creation procedure is already '{self.creation_procedure}'")
        if name not in self.procedures:
            raise PluginError(f"no procedure '{name}' to mark as the creation procedure")
        self.creation_procedure = name

    def set_clock(self, plugin: Plugin, clock: Clock) -> None:
        """Give the clock text of the status line. Only the ruleset calls it, once."""
        _require_ruleset(plugin, "the clock", verb="sets")
        if self.clock is not None:
            raise PluginError("the clock is already set")
        self.clock = clock

    def set_light_sources(self, plugin: Plugin, names: Sequence[str]) -> None:
        """Name the light sources the ruleset answers `light_requested` for. Only the ruleset calls it, once."""
        _require_ruleset(plugin, "the light sources", verb="names")
        if self.light_sources:
            raise PluginError("the light sources are already named")
        self.light_sources = tuple(str(n) for n in names)

    def add_target_source(self, procedure: str, source: TargetSource) -> None:
        """Supply target numbers for a procedure from plugin data.

        Any plugin can add one, for its own procedure or another plugin's. The
        engine asks the sources in registration order and takes the first target.
        When none gives one, the target number is a proposal input.
        """
        self.target_sources.setdefault(procedure, []).append(source)

    def add_setting(self, section: str, key: str, label: str, choices: list[str], default: str) -> None:
        """Register a campaign setting with a fixed list of choices. The player changes it in the settings menu."""
        if (section, key) in self.settings:
            raise PluginError(f"setting '{section}.{key}' is already registered")
        if default not in choices:
            raise PluginError(f"setting '{section}.{key}': default '{default}' is not one of its choices")
        self.settings[(section, key)] = {"label": label, "choices": list(choices), "default": default}

    def add_judgment_category(self, name: str, label: str) -> None:
        """Name a category of judgment call. The campaign settings give each category an owner."""
        if name in self.judgment_categories:
            raise PluginError(f"judgment category '{name}' is already registered")
        self.judgment_categories[name] = label

    def add_member_fields(self, plugin: Plugin, specs: Mapping[str, Mapping[str, Any]]) -> None:
        """Describe the fields of a party member: the character sheet. Only the ruleset calls it, once.

        `specs` is `key -> spec dict` in display order; `fields.py` lists the keys of a spec dict.
        """
        _require_ruleset(plugin, "member fields")
        if self.member_fields:
            raise PluginError("member fields are already registered")
        self.member_fields = parse_fields(specs)

    def add_party_fields(self, plugin: Plugin, specs: Mapping[str, Mapping[str, Any]]) -> None:
        """Describe the fields of `state["party"]`. Only the ruleset calls it, once."""
        _require_ruleset(plugin, "party fields")
        if self.party_fields:
            raise PluginError("party fields are already registered")
        self.party_fields = parse_fields(specs)

    def set_coins(self, plugin: Plugin, coins: Mapping[str, str]) -> None:
        """Name the party coins, `key -> label` in display order, for example `{"gp": "Gold"}`. Only the ruleset calls it, once."""
        _require_ruleset(plugin, "the party coins", verb="names")
        if self.coins:
            raise PluginError("the party coins are already named")
        if not coins:
            raise PluginError("the party coins need at least one coin")
        self.coins = tuple((str(k), str(v)) for k, v in coins.items())

    def add_campaign_fields(self, plugin: Plugin, specs: Mapping[str, Mapping[str, Any]]) -> None:
        """Describe fields that `plugin` keeps under `state[plugin.name]`. Any plugin can call it."""
        self.campaign_fields.extend(parse_fields(specs, plugin=plugin.name))

    def add_map_fact(self, plugin: Plugin, key: str, default: Any, description: str = "") -> None:
        """Declare map fact `key`, which `plugin` reads with `CommandContext.fact`, and its value on a map that does not set it.

        Two plugins can declare one key only with the same default.
        """
        known = self.map_facts.get(key)
        if known is not None and known.default != default:
            raise PluginError(
                f"map fact '{key}' is declared by '{known.plugin}' with default {known.default!r}, "
                f"and by '{plugin.name}' with default {default!r}"
            )
        if known is None:
            self.map_facts[key] = MapFact(key, copy.deepcopy(default), plugin.name, description)

    def add_combat_fields(self, plugin: Plugin, specs: Mapping[str, Mapping[str, Any]]) -> None:
        """Describe the columns that the ruleset adds to each row of `state["combat"]["rows"]`. Only the ruleset calls it, once.

        `specs` is `key -> list sub-field spec` in column order (see `fields.py`), with no `edit`.
        """
        _require_ruleset(plugin, "combat fields")
        if self.combat_fields:
            raise PluginError("combat fields are already registered")
        reserved = [key for key in specs if key in COMBAT_FRAME_COLUMNS]
        if reserved:
            raise PluginError(f"combat field '{reserved[0]}' is a column of the engine's combat frame")
        frame = {"id": {"type": "string", "label": "Id"}}
        [rows] = parse_fields({"rows": {"type": "list", "label": "Foes", "edit": "derived", "row_key": "id",
                                        "fields": {**frame, **specs}}})
        self.combat_fields = list(rows.fields[1:])

    def add_trigger(self, event_type: str, trigger: Trigger) -> None:
        self.triggers.setdefault(event_type, []).append(trigger)

    def add_move_block(self, block: MoveBlock) -> None:
        """Let a ruleset refuse a step of the party token. The engine asks each block in registration order."""
        self.move_blocks.append(block)

    def add_door_procedure(
        self,
        plugin: Plugin,
        door_state: str,
        name: str,
        handler: DoorHandler,
        *,
        label: str = "",
        outcomes: Sequence[Mapping[str, Any]] = (),
        rule: str | None = None,
    ) -> None:
        """Register a door procedure of the ruleset for a `closed` or a `locked` door.

        A ruleset has at most one closed-door procedure; with none, a closed door opens with no roll.
        It can have many locked-door procedures; with none, the player asks the Referee. `outcomes` are
        those of its mechanics card, whose `procedure` is `name`, as for `add_procedure`. `rule` is the key that the card cites.
        """
        _require_ruleset(plugin, "door procedures")
        if door_state not in DOOR_PROCEDURE_STATES:
            raise PluginError(f"door procedure '{name}': door state must be one of {DOOR_PROCEDURE_STATES}")
        registered = self.door_procedures.setdefault(door_state, {})
        if door_state == "closed" and registered:
            raise PluginError(f"the closed-door procedure is already '{next(iter(registered))}'")
        if name in registered:
            raise PluginError(f"{door_state}-door procedure '{name}' is already registered")
        if outcomes:
            self._keep_outcomes(name, parse_outcomes(name, outcomes))
        if rule is not None:
            self.card_rules[name] = rule
        registered[name] = DoorProcedure(name, handler, label or name)

    def add_make_procedure(
        self,
        plugin: Plugin,
        name: str,
        handler: MakeHandler,
        *,
        label: str = "",
        params: Mapping[str, Mapping[str, Any]] | None = None,
    ) -> None:
        """Register a `make` procedure of the generator `plugin`, which `make_map` with source `generator` runs."""
        if plugin.kind != "generator":
            raise PluginError(f"only a generator registers a make procedure, not the {plugin.kind} '{plugin.name}'")
        if (plugin.name, name) in self.make_procedures:
            raise PluginError(f"make procedure '{plugin.name}/{name}' is already registered")
        specs = {key: dict(spec) for key, spec in (params or {}).items()}
        for key, spec in specs.items():
            if spec.get("type") not in MAKE_PARAM_TYPES:
                raise PluginError(f"make procedure '{plugin.name}/{name}': parameter '{key}' needs a type of {MAKE_PARAM_TYPES}")
        self.make_procedures[(plugin.name, name)] = MakeProcedure(plugin.name, name, handler, label or name, specs)

    def add_stocker(self, plugin: Plugin, triggers: Mapping[str, Trigger]) -> None:
        """Register `plugin` as a stocker with its stocking triggers, `event type -> trigger`.

        The engine runs a stocking trigger only for an event on a map that names `plugin` as its stocker:
        the map of the event's `map` field, or else the active map.
        """
        if plugin.name in self.stockers:
            raise PluginError(f"'{plugin.name}' is already a stocker")
        self.stockers[plugin.name] = dict(triggers)

    def add_state_default(self, key: str, factory: StateDefault) -> None:
        if key in self.state_defaults:
            raise PluginError(f"state key '{key}' already has a default")
        self.state_defaults[key] = factory


def _check_starters(what: str, starters: tuple[str, ...]) -> tuple[str, ...]:
    if not starters or any(s not in ACTORS for s in starters):
        raise PluginError(f"{what}: starters must be one or both of {ACTORS}, got {starters!r}")
    return tuple(a for a in ACTORS if a in starters)


def _require_ruleset(plugin: Plugin, what: str, verb: str = "defines") -> None:
    if plugin.kind != "ruleset":
        raise PluginError(f"only the ruleset {verb} {what}, not the {plugin.kind} '{plugin.name}'")


def build_registry(names: list[str], factories: Mapping[str, PluginFactory]) -> Registry:
    """Register the named plugins in order. Discovery is explicit: unknown names fail."""
    registry = Registry()
    for name in names:
        if name not in factories:
            raise PluginError(f"unknown plugin '{name}' (known: {', '.join(sorted(factories))})")
        before = set(registry.rules)
        factories[name]().register(registry)
        registry.plugins.append(name)
        for key in registry.rules.keys() - before:
            registry.rules[key] = replace(registry.rules[key], plugin=name)
    _check_rolls(registry)
    registry.check_citations()
    return registry


def _check_rolls(registry: Registry) -> None:
    """Check each field's roll button against the procedure it names, once every plugin has registered."""
    for spec in [*registry.member_fields, *registry.party_fields, *registry.campaign_fields]:
        if not spec.roll:
            continue
        roll = dict(spec.roll)
        procedure = registry.procedures.get(roll["procedure"])
        if procedure is None:
            raise PluginError(f"field '{spec.key}': its roll names no procedure '{roll['procedure']}'")
        if PLAYER not in procedure.starters:
            raise PluginError(f"field '{spec.key}': the player cannot start '{procedure.name}', so it has no roll button")
        for role in ("member", "part"):
            if role in roll and roll[role] not in procedure.inputs:
                raise PluginError(f"field '{spec.key}': '{procedure.name}' has no input '{roll[role]}'")
        choices = procedure.inputs.get(roll.get("part", ""), {}).get("choices")
        missing = [key for key, _ in spec.parts if choices is not None and key not in choices]
        if missing:
            raise PluginError(
                f"field '{spec.key}': part {', '.join(missing)} is not a choice of the input '{roll['part']}'"
            )
