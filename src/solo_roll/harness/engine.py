"""The engine: the only owner of mechanical state and dice in a campaign.

UI clicks, Referee tools and triggers all call `act`. Plugins supply the
command handlers and the available action providers through the registry.
"""
import copy
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from ..rng import DiceSource
from .campaign import CampaignPaths, load_json, load_state, write_json
from . import combat as combat_frame
from .edits import EDIT_OUTCOMES, edit
from .gear import GEAR_FOUND, PARTY, apply_gear_found, party_field_specs, start_party_gear
from .fieldedits import MEMBER_RENAMED, SET_FIELD_OUTCOMES, renames, set_field
from .light import LIGHT, LIGHT_LIT, LIGHT_REQUESTED, TURN, burn, light_command, lit, renamed
from .errors import (
    ActorError,
    DerivedFieldError,
    DropError,
    IllegalActionError,
    MoveBlockedError,
    NoConnectionError,
    PluginError,
    RefereeTurnError,
    SessionError,
    SettingError,
    UnknownCommandError,
)
from .digest import Digest, digests
from .generators import make_procedure_rows
from .history import read_history, record_history
from .mapedits import set_map
from .mapmake import PLACE_OUTCOMES, make_map, place_party
from .mapstate import (
    active_map, active_map_id, area, has_map, known_exits, known_links, party_area, set_party_point, stocker,
)
from .judgment import ASK, JUDGMENT_OWNERS, OWNER_LABELS, REFEREE, empty_judgments, judgment_text
from .doors import DoorRules
from .moves import move_actions, route_card, step, take_link
from .routes import drop_area, drop_point, gap_exit, route, routes
from .outcomes import check_cards
from .rules import TOOLKIT_RULES, cite_cards
from .records import record_page, record_paths, record_search
from .rulebook import rule_page
from .tokens import token
from .proposals import ANSWER_VERBS, ANSWERS, empty_proposals, prepare, proposal_text
from .registry import (
    AUTO,
    CONFIRM_LEVELS,
    ACTORS,
    PLAYER,
    REFEREE,
    Action,
    CommandContext,
    Event,
    PluginFactory,
    Procedure,
    Registry,
    WAKE,
    Target,
    Trigger,
    build_registry,
    wake,
)
from .settings import REFEREE_DEFAULTS, REFEREE_EFFORTS, REFEREE_MODELS, CampaignSettings
from .vault import append_raw_log, append_raw_text, rename_character_note, write_character_notes, write_state_note

__all__ = ["Engine", "open_campaign"]

MAX_TRIGGER_DEPTH = 8

SESSION_STARTED = "session_started"

REFEREE_CURSOR = "referee_cursor"
"""The state key of the Referee cursor: the number of chat history entries that the Referee has seen."""

OWED_WRITEUPS = "owed_writeups"
"""The state key of the sessions that closed without a session note, so their write-up runs at the next start."""

ACTOR_COMMANDS = {
    "propose": REFEREE,
    "judgment": REFEREE,
    "make_map": REFEREE,
    "place_party": REFEREE,
    "token": REFEREE,
    "set_map": REFEREE,
    "drop": PLAYER,
    "answer_proposal": PLAYER,
    "answer_judgment": PLAYER,
    "light": PLAYER,
}
"""The engine commands that only one actor can send."""

ENGINE_TRIGGERS = {TURN: burn, LIGHT_LIT: lit, MEMBER_RENAMED: renamed}
"""The engine's own answers to an event, which run before the triggers of the plugins."""


class Engine:
    def __init__(
        self,
        paths: CampaignPaths,
        state: dict[str, Any],
        registry: Registry,
        dice: DiceSource,
        rules_dir: Path | None = None,
    ):
        self._paths = paths
        self._rules_dir = rules_dir
        if not TOOLKIT_RULES.keys() & registry.rules.keys():
            registry.add_rules(TOOLKIT_RULES)
        for name, outcomes in (("edit", EDIT_OUTCOMES), ("set_field", SET_FIELD_OUTCOMES), ("place_party", PLACE_OUTCOMES)):
            if name not in registry.outcomes:
                registry.add_outcomes(name, outcomes, rule=f"toolkit.{name}")
        for key, factory in registry.state_defaults.items():
            if key not in state:
                state[key] = factory(state)
        start_party_gear(state, registry.coins)
        self._party_fields = party_field_specs(registry.coins, registry.party_fields)
        state.setdefault(LIGHT, [])
        state.setdefault("proposals", empty_proposals())
        state.setdefault("judgments", empty_judgments())
        state.setdefault(REFEREE_CURSOR, 0)
        self._state = state
        self._registry = registry
        self._settings = CampaignSettings(paths.campaign_settings)
        self._context = CommandContext(dice=dice, settings=self._settings, map_facts=dict(registry.map_facts))
        self._doors = DoorRules(registry.door_procedures, self._context)
        self.referee_turn_running = False
        """The server sets this while a Referee turn runs or waits to run. The engine then refuses player commands."""

    def act(self, command: dict[str, Any], actor: str = PLAYER) -> list[Event]:
        """Run one command for `actor`, `"player"` or `"referee"`, and return its events in order.

        The caller sets the actor; the engine never reads it from the command. The state, the raw
        log, `State.md` and the character notes' mechanical blocks change only if the command succeeds.
        """
        if actor not in ACTORS:
            raise ActorError(f"actor must be one of {', '.join(ACTORS)}, got {actor!r}")
        if actor == PLAYER and self.referee_turn_running:
            raise RefereeTurnError("the Referee is taking its turn; wait for it to finish")
        working = copy.deepcopy(self._state)
        events = self._run(working, command, actor)
        events += combat_frame.sweep(working)
        check_cards(self._registry.outcomes, events)
        cite_cards(self._registry.rules, self._registry.card_rules, events)
        self._state = working
        write_json(self._paths.state, self._state)
        append_raw_log(self._paths, self._state["session"], events)
        if events:
            record_history(self._paths, self._state["session"], [{"type": "events", "events": events}])
        write_state_note(self._paths, self._state)
        for old, new in renames(events):
            rename_character_note(self._paths, old, new)
        write_character_notes(self._paths, self._state, self._registry.member_fields)
        return events

    def _run(self, working: dict[str, Any], command: dict[str, Any], actor: str) -> list[Event]:
        """The events of `command` with the events of their triggers. A drop runs the triggers of each step itself."""
        kind = command.get("type")
        if kind in ACTOR_COMMANDS and ACTOR_COMMANDS[kind] != actor:
            raise ActorError(f"only the {ACTOR_COMMANDS[kind]} can send '{kind}'")
        if kind == "drop":
            return self._drop(working, command)
        return self._with_triggers(self._command(working, command, actor), working)

    def _command(self, working: dict[str, Any], command: dict[str, Any], actor: str) -> list[Event]:
        kind = command.get("type")
        if kind == "procedure":
            procedure = self._procedure(command.get("name"), actor)
            inputs, target = prepare(self._registry, procedure, working, command.get("inputs") or {}, "player", self._context)
            return self._run_procedure(working, procedure, inputs, target, actor)
        if kind == "propose":
            return self._propose(working, command)
        if kind == "answer_proposal":
            return self._answer(working, command)
        if kind == "judgment":
            return self._raise_judgment(working, command, None, REFEREE)
        if kind == "answer_judgment":
            return self._answer_judgment(working, command)
        if kind == "move" and "link" in command:
            return take_link(working, command.get("link"), self._registry.move_blocks, self._doors)
        if kind == "move":
            return step(working, command.get("to"), self._registry.move_blocks, self._doors, command.get("connection"))
        if kind == "door":
            return self._door(working, command)
        if kind == "make_map":
            return make_map(working, command, self._registry.make_procedures, self._context, self._registry.stockers)
        if kind == "place_party":
            return place_party(working, command)
        if kind == "token":
            return token(working, command)
        if kind == "set_map":
            return set_map(working, command, self._registry.stockers)
        if kind == "set_field" and combat_frame.find_row(working.get("combat") or {"rows": []}, str(command.get("who") or "")):
            raise DerivedFieldError("a foe in the fight is changed only by the Referee, with edit")
        if kind in ("edit", "set_field"):
            if actor == PLAYER and command.get("who") not in {PARTY, *(m["name"] for m in working["party"]["members"])}:
                raise ActorError(f"the player can edit only a party member, not '{command.get('who')}'")
        if kind == "edit":
            if command.get("change") == "light":
                self._check_light_answer()
            return edit(working, command, self._context)
        if kind == "set_field":
            if command.get("field") == "name" and command.get("who") != PARTY:
                _check_nothing_waits(working)
            return set_field(
                working, command, self._registry.member_fields, self._party_fields, raise_max=actor == PLAYER
            )
        if kind == "light":
            if command.get("op") == "light":
                self._check_light_answer()
            return light_command(working, command)
        handler = self._registry.commands.get(command.get("type", ""))
        if handler is None:
            raise UnknownCommandError(f"no plugin handles command '{command.get('type')}'")
        if actor not in self._registry.command_starters[kind]:
            raise ActorError(f"only the {' or '.join(self._registry.command_starters[kind])} can send '{kind}'")
        return handler(working, command, self._context)

    def _check_light_answer(self) -> None:
        if not self._registry.triggers.get(LIGHT_REQUESTED):
            raise IllegalActionError("no plugin in this campaign gives the burn time of a light source")

    def _drop(self, working: dict[str, Any], command: dict[str, Any]) -> list[Event]:
        """Drop the party token at `command["at"]`: a move of the token inside its area, one step, or a route.

        An optional `command["snap"]` says whether the token snaps to the grid, in place of `snap` of the map grid.

        A drop on no known area, within one grid space of the gap of a known exit out of the party area, is one
        step through that exit (`routes.gap_exit`), so the party can enter an area it has not seen.

        A route runs its steps in order, each with its triggers, and stops after a step that wakes the
        Referee, starts combat, leaves a proposal or a judgment call waiting, or after which the ruleset
        blocks the next step. A refusal of the first step refuses the whole drop. Each `moved` event of a
        route carries `route: True`, so the web app and the digest show only the route card.
        """
        if not has_map(working):
            raise NoConnectionError("the party is on no map")
        point = _drop_at(command)
        try:
            to = drop_area(working, point)
        except DropError:
            way = gap_exit(working, point)
            if way is None:
                raise
            connection, far = way
            return self._with_triggers(step(working, far, self._registry.move_blocks, self._doors, connection["id"]), working)
        at = drop_point(working, to, command["at"], command.get("snap"))
        here = party_area(working)
        if to == here:
            set_party_point(working, at)
            return []
        legs = route(working, to)
        walked, events, stop = [here], [], None
        for n, (connection, far) in enumerate(legs):
            try:
                stepped = step(working, far, self._registry.move_blocks, self._doors, connection["id"])
            except MoveBlockedError as exc:
                if n == 0:
                    raise
                stop = str(exc)
                break
            if len(legs) > 1:
                for event in stepped:
                    if event["type"] == "moved":
                        event["route"] = True
            stepped = self._with_triggers(stepped, working)
            events.extend(stepped)
            if party_area(working) != far:
                break
            walked.append(far)
            stop = _stop_reason(working, stepped) if n < len(legs) - 1 else None
            if stop:
                break
        if party_area(working) == to:
            set_party_point(working, at)
        if len(legs) == 1:
            return events
        return [route_card(working, walked, to, stop), *events]

    def routes(self) -> dict[str, dict[str, Any]]:
        """What a drop of the party token on each known or explored area of the active map would run (`routes.routes`)."""
        if not has_map(self._state) or self._state.get("combat"):
            return {}
        return routes(self._state)

    def _door(self, working: dict[str, Any], command: dict[str, Any]) -> list[Event]:
        """Run a door action on a connection or a link out of the party area, with no step."""
        if not has_map(working):
            raise NoConnectionError("the party is on no map")
        here = party_area(working)
        if "link" in command:
            carrier = next((k for k in known_links(working, here) if k["id"] == command.get("link")), None)
            if carrier is None:
                raise NoConnectionError(f"no link '{command.get('link')}' out of '{here}'")
        else:
            carrier = next((c for c, _ in known_exits(working, here) if c["id"] == command.get("connection")), None)
            if carrier is None:
                raise NoConnectionError(f"no connection '{command.get('connection')}' out of '{here}'")
        return self._doors.act(working, carrier, command.get("action"), active_map_id(working))

    def _procedure(self, name: Any, actor: str | None = None) -> Procedure:
        """The registered procedure `name`. With `actor`, refuse it unless the actor is one of its starters."""
        procedure = self._registry.procedures.get(name or "")
        if procedure is None:
            raise UnknownCommandError(f"no plugin registers procedure '{name}'")
        if actor is not None and actor not in procedure.starters:
            raise ActorError(f"only the {' or '.join(procedure.starters)} can start '{procedure.label}'")
        return procedure

    def _run_procedure(
        self,
        working: dict[str, Any],
        procedure: Procedure,
        inputs: dict[str, Any],
        target: Target | None,
        starter: str,
        judgment: dict[str, Any] | None = None,
    ) -> list[Event]:
        """Run a procedure. Its own mechanics card names the target number and the source.

        Only a mechanics card whose `procedure` is the name of this procedure gets the
        target. Other cards from the same handler get no target. A card that sets its own
        target keeps the keys it sets, for example only `compare`.

        A handler that ends with a `judgment_request` event raises a judgment call, which
        this method turns into a pending card or a Referee decision. `judgment` is the
        answer when the handler continues from one. `starter` is the actor that started the procedure.
        """
        command: dict[str, Any] = {"type": "procedure", "name": procedure.name, "inputs": inputs}
        if target is not None:
            command["target"] = {"value": target["value"], "source": target["source"]}
        if judgment is not None:
            command["judgment"] = judgment
        events = procedure.handler(working, command, self._context)
        if target is not None:
            for event in events:
                if event["type"] == "mechanics" and event.get("procedure") == procedure.name:
                    event["target"] = {**command["target"], **event.get("target", {})}
        if events and events[-1]["type"] == "judgment_request":
            request = events.pop()
            resume = {"procedure": procedure.name, "inputs": inputs, "target": target, "data": request["data"]}
            events.extend(self._raise_judgment(working, request, resume, starter))
        return events

    def _raise_judgment(
        self, working: dict[str, Any], request: dict[str, Any], resume: dict[str, Any] | None, raised_by: str
    ) -> list[Event]:
        """Keep a pending card when the player owns the category, or log the Referee's decision and go on.

        `raised_by` is the actor that started the procedure, or the Referee for its own judgment call.
        """
        category = str(request.get("category") or "")
        if category not in self._registry.judgment_categories:
            known = ", ".join(self._registry.judgment_categories) or "none registered"
            raise IllegalActionError(f"no judgment call category '{category}' (known: {known})")
        options = [str(o) for o in request.get("options") or []]
        suggestion = str(request.get("suggestion") or "")
        if not suggestion:
            raise IllegalActionError("a judgment call needs a suggestion")
        if options and suggestion not in options:
            raise IllegalActionError(f"the suggestion must be one of {', '.join(options)}, got {suggestion!r}")
        question = str(request.get("question") or "")
        reason = str(request.get("reason") or "")
        if self.judgment_owner(category) == REFEREE:
            decided: Event = {
                "type": "judgment_decided",
                "category": category,
                "question": question,
                "answer": suggestion,
                "reason": reason,
                "text": f"The Referee decided ({category}): {question} Answer: {suggestion}. Reason: {reason}",
            }
            return [decided, *self._resume(working, resume, category, suggestion, raised_by)]
        judgments = working["judgments"]
        card = {
            "id": f"j{judgments['next_id']}",
            "category": category,
            "question": question,
            "suggestion": suggestion,
            "reason": reason,
            "options": options,
            "resume": resume,
            "raised_by": raised_by,
        }
        judgments["next_id"] += 1
        judgments["pending"].append(card)
        return [{"type": "judgment_call", "judgment": card, "text": judgment_text(card)}]

    def _resume(
        self, working: dict[str, Any], resume: dict[str, Any] | None, category: str, answer: str, starter: str
    ) -> list[Event]:
        if resume is None:
            return []
        return self._run_procedure(
            working,
            self._procedure(resume["procedure"]),
            resume["inputs"],
            resume["target"],
            starter,
            {"category": category, "answer": answer, "data": resume["data"]},
        )

    def _answer_judgment(self, working: dict[str, Any], command: dict[str, Any]) -> list[Event]:
        pending = working["judgments"]["pending"]
        card = next((c for c in pending if c["id"] == command.get("id")), None)
        if card is None:
            raise IllegalActionError(f"no pending judgment call '{command.get('id')}'")
        answer = str(command.get("answer") or "").strip()
        if not answer:
            raise IllegalActionError("a judgment call needs an answer")
        if card["options"] and answer not in card["options"]:
            raise IllegalActionError(f"the answer must be one of {', '.join(card['options'])}, got {answer!r}")
        pending.remove(card)
        answered: Event = {
            "type": "judgment_answered",
            "id": card["id"],
            "category": card["category"],
            "answer": answer,
            "text": f"The player answered ({card['category']}): {card['question']} Answer: {answer}.",
        }
        raised_by = card["raised_by"]
        events = [answered, *self._resume(working, card["resume"], card["category"], answer, raised_by)]
        if raised_by == REFEREE:
            events.append(wake(f"the player answered the judgment call: {card['question']}"))
        return events

    def judgment_owner(self, category: str) -> str:
        """Who decides a category, from the campaign settings: "ask" (the player, the default) or "referee"."""
        return self._settings.get("judgment", category, ASK)

    def _propose(self, working: dict[str, Any], command: dict[str, Any]) -> list[Event]:
        """Run an Auto procedure at once, or keep a Confirm one as a pending proposal."""
        procedure = self._procedure(command.get("procedure"), REFEREE)
        inputs, target = prepare(self._registry, procedure, working, command.get("inputs") or {}, "referee", self._context)
        if self.confirm_level(procedure.name) == AUTO:
            return self._run_procedure(working, procedure, inputs, target, REFEREE)
        proposals = working["proposals"]
        proposal = {
            "id": f"p{proposals['next_id']}",
            "procedure": procedure.name,
            "label": procedure.label,
            "inputs": inputs,
            "target": target,
            "reason": str(command.get("reason") or ""),
        }
        proposals["next_id"] += 1
        proposals["pending"].append(proposal)
        return [{"type": "proposal", "proposal": proposal, "text": proposal_text(proposal)}]

    def _answer(self, working: dict[str, Any], command: dict[str, Any]) -> list[Event]:
        pending = working["proposals"]["pending"]
        proposal = next((p for p in pending if p["id"] == command.get("id")), None)
        if proposal is None:
            raise IllegalActionError(f"no pending proposal '{command.get('id')}'")
        reply = command.get("answer")
        if reply not in ANSWERS:
            raise IllegalActionError(f"answer must be one of {', '.join(ANSWERS)}, got {reply!r}")
        pending.remove(proposal)
        procedure = self._procedure(proposal["procedure"])
        answered: Event = {
            "type": "proposal_answered",
            "id": proposal["id"],
            "answer": reply,
            "text": f"The player {ANSWER_VERBS[reply]} the proposal: {proposal['label']}.",
        }
        woken = wake(f"the player {ANSWER_VERBS[reply]} the proposal: {proposal['label']}")
        if reply == "reject":
            return [answered, woken]
        inputs, target = proposal["inputs"], proposal["target"]
        if reply == "change":
            changes = dict(command.get("inputs") or {})
            fallback = target if target and target["editable"] else None
            # The card sends every field back, so an unchanged target keeps its source.
            if fallback and str(changes.get("target")) == str(fallback["value"]):
                del changes["target"]
            inputs, target = prepare(
                self._registry, procedure, working, {**inputs, **changes}, "player", self._context, fallback
            )
        events = [answered, *self._run_procedure(working, procedure, inputs, target, REFEREE)]
        # A judgment call that now waits for the player wakes the Referee when it is answered.
        if not any(e["type"] == "judgment_call" for e in events):
            events.append(woken)
        return events

    def confirm_level(self, procedure: str) -> str:
        """The confirm level from the campaign settings, or the procedure's default."""
        return self._settings.get("confirm", procedure, self._procedure(procedure).confirm)

    def procedures(self) -> list[dict[str, Any]]:
        """Each procedure with its label, inputs, whether it needs a target, its current confirm level, and its starters."""
        return [
            {
                "name": p.name,
                "label": p.label,
                "inputs": p.inputs,
                "target": p.target,
                "judgment_categories": list(p.judgment_categories),
                "confirm": self.confirm_level(p.name),
                "starters": list(p.starters),
            }
            for p in self._registry.procedures.values()
        ]

    def map_facts(self) -> list[dict[str, Any]]:
        """Each declared map fact: its key, its default, the plugin that declared it, and its description."""
        return [
            {"key": f.key, "default": copy.deepcopy(f.default), "plugin": f.plugin, "description": f.description}
            for f in self._registry.map_facts.values()
        ]

    def make_procedures(self) -> list[dict[str, Any]]:
        """Each `make` procedure of the generators, for `make_map` with source `generator` (`generators.make_procedure_rows`)."""
        return make_procedure_rows(self._registry.make_procedures)

    def stockers(self) -> list[str]:
        """The plugin name of each registered stocker, which `make_map` and `set_map` accept as a map's stocker."""
        return list(self._registry.stockers)

    def field_specs(self) -> dict[str, list[dict[str, Any]]]:
        """The field specs of the campaign's plugins as JSON, under `member`, `party`, `campaign` and `combat`.

        `combat` lists the ruleset's columns of a combat row, as list sub-fields.
        """
        registry = self._registry
        return {
            "member": [f.as_json() for f in registry.member_fields],
            "party": [f.as_json() for f in self._party_fields],
            "campaign": [f.as_json() for f in registry.campaign_fields],
            "combat": [f.as_json() for f in registry.combat_fields],
        }

    def creation_form(self) -> dict[str, Any] | None:
        """The creation procedure's name, label and inputs, in order, or None when the ruleset marks none.

        Each input is a row of `_input_rows`.
        """
        name = self._registry.creation_procedure
        if name is None:
            return None
        procedure = self._registry.procedures[name]
        return {"procedure": name, "label": procedure.label, "inputs": _input_rows(procedure)}

    def status_line(self) -> dict[str, Any]:
        """The ruleset's part of the status line: `clock`, its clock text or None, and `light_sources`, the names it lights."""
        clock = self._registry.clock
        return {
            "clock": clock(self._state) if clock is not None else None,
            "light_sources": list(self._registry.light_sources),
        }

    def procedure_menu(self) -> list[dict[str, Any]]:
        """Each procedure that the player can start, as `{name, label, target, inputs}` in registration order.

        `target` is true when the procedure rolls against a target number, which plugin data may give.
        Each input is a row of `_input_rows`.
        """
        return [
            {"name": p.name, "label": p.label, "target": p.target, "inputs": _input_rows(p)}
            for p in self._registry.procedures.values()
            if PLAYER in p.starters
        ]

    def settings(self) -> dict[str, Any]:
        """The campaign settings the engine owns, one list of rows per section, for the settings menu."""
        return {
            "confirm": [
                {"procedure": p.name, "label": p.label, "default": p.confirm, "level": self.confirm_level(p.name)}
                for p in self._registry.procedures.values()
            ],
            "options": [
                {
                    "section": section, "key": key, "label": spec["label"], "choices": spec["choices"],
                    "default": spec["default"], "value": self._settings.get(section, key, spec["default"]),
                }
                for (section, key), spec in self._registry.settings.items()
            ],
            "judgment": [
                {"category": name, "label": label, "owner": self.judgment_owner(name)}
                for name, label in self._registry.judgment_categories.items()
            ],
            "referee": {key: self._settings.get("referee", key, default) for key, default in REFEREE_DEFAULTS.items()},
        }

    def change_setting(self, section: str, key: str, value: Any) -> None:
        """Check and save one campaign setting. Raises `SettingError` and saves nothing for a bad one."""
        spec = self._registry.settings.get((section, key))
        if spec is not None:
            if value not in spec["choices"]:
                raise SettingError(f"{section}.{key} must be one of {', '.join(spec['choices'])}, got {value!r}")
            self._settings.set(section, key, value)
            return
        if section == "judgment":
            self._change_judgment_owner(key, value)
            return
        if section == "referee":
            _check_referee_setting(key, value)
            self._settings.set(section, key, value)
            return
        if section != "confirm":
            raise SettingError(f"no campaign setting section '{section}'")
        if key not in self._registry.procedures:
            raise SettingError(f"no procedure '{key}'")
        if value not in CONFIRM_LEVELS:
            raise SettingError(f"confirm level must be one of {', '.join(CONFIRM_LEVELS)}, got {value!r}")
        self._settings.set(section, key, value)

    def _change_judgment_owner(self, category: str, owner: Any) -> None:
        if category not in self._registry.judgment_categories:
            raise SettingError(f"no judgment call category '{category}'")
        if owner not in JUDGMENT_OWNERS:
            options = ", ".join(f"{o} ({OWNER_LABELS[o]})" for o in JUDGMENT_OWNERS)
            raise SettingError(f"a judgment call owner must be one of {options}, got {owner!r}")
        self._settings.set("judgment", category, owner)

    def _with_triggers(self, events: list[Event], working: dict[str, Any], depth: int = 0) -> list[Event]:
        """Insert the events of each trigger right after the event that fired it."""
        if depth > MAX_TRIGGER_DEPTH:
            raise PluginError("triggers keep firing each other")
        out: list[Event] = []
        for event in events:
            out.append(event)
            if event["type"] == GEAR_FOUND:
                apply_gear_found(working, event)
            if event["type"] == combat_frame.TOKEN_LABEL:
                combat_frame.apply_token_label(working, event)
            answer = ENGINE_TRIGGERS.get(event["type"])
            if answer is not None:
                out.extend(self._with_triggers(answer(working, event), working, depth + 1))
            for trigger in [*self._registry.triggers.get(event["type"], []), *self._stocking(working, event)]:
                out.extend(self._with_triggers(trigger(working, event, self._context), working, depth + 1))
        return out

    def _stocking(self, working: dict[str, Any], event: Event) -> list[Trigger]:
        """The stocking trigger for `event` of the stocker of the event's map, or of the active map (ADR 0006)."""
        map_id = event.get("map")
        named = stocker(working, map_id if isinstance(map_id, str) else None)
        trigger = self._registry.stockers.get(named, {}).get(event["type"]) if named else None
        return [trigger] if trigger else []

    def state(self) -> dict[str, Any]:
        return copy.deepcopy(self._state)

    @property
    def paths(self) -> CampaignPaths:
        return self._paths

    def new_session(self) -> list[Event]:
        """End the current session and start the next one, if the current session has a raw log.

        A session with no raw log has had no play, so it keeps its number and this returns no events.
        """
        session = self._state["session"]
        if not self._paths.raw_log(session).exists():
            return []
        events: list[Event] = [{"type": "session_ended", "session": session, "text": f"Session {session} ends."}]
        append_raw_log(self._paths, session, events)
        record_history(self._paths, session, [{"type": "events", "events": events}])
        self._state["session"] = session + 1
        write_json(self._paths.state, self._state)
        write_state_note(self._paths, self._state)
        return events

    def close_without_writeup(self) -> list[Event]:
        """End the current session like `new_session`, and record that it owes a write-up.

        Raises SessionError if the session has no play.
        """
        session = self._state["session"]
        if not self._paths.raw_log(session).exists():
            raise SessionError(f"Session {session} has no play to close.")
        self._state[OWED_WRITEUPS] = sorted({*self.owed_writeups(), session})
        return self.new_session()

    def owed_writeups(self) -> list[int]:
        """The sessions that owe a write-up, oldest first."""
        return list(self._state.get(OWED_WRITEUPS, []))

    def settle_writeup(self, session: int) -> None:
        """Record that `session` has its session note, so it owes no write-up."""
        self._state[OWED_WRITEUPS] = [s for s in self.owed_writeups() if s != session]
        write_json(self._paths.state, self._state)

    def session_card(self) -> Event:
        """The "Session N starts" card: the map, the party's area, and each member's HP and conditions.

        The card goes into the chat history but not into the raw log, so it leaves the session closed.
        A session records one card, so a second start of the same session records none.
        """
        state = self._state
        placed = has_map(state)
        members = [
            {"name": m["name"], "hp": m.get("hp"), "conditions": list(m.get("conditions", []))}
            for m in state["party"]["members"]
        ]
        card: Event = {
            "type": SESSION_STARTED,
            "session": state["session"],
            "map": active_map(state)["name"] if placed else None,
            "area": area(state, party_area(state))["name"] if placed else None,
            "members": members,
        }
        card["text"] = _session_card_text(card)
        carded = any(
            entry["session"] == state["session"] and entry["type"] == "events"
            and any(e["type"] == SESSION_STARTED for e in entry["events"])
            for entry in read_history(self._paths)
        )
        if not carded:
            record_history(self._paths, state["session"], [{"type": "events", "events": [card]}])
        return card

    def unseen_digest(self, skip_latest: bool = False) -> Digest:
        """The digest of the chat history after the Referee cursor, and its player copy. The cursor stays.

        With `skip_latest`, the latest entry is left out, for the command whose events the turn input already lists.
        """
        unseen = read_history(self._paths)[self._state[REFEREE_CURSOR]:]
        return digests(unseen[:-1] if skip_latest else unseen)

    def move_cursor(self) -> None:
        """Mark every event so far as seen by the Referee, for example its own tool calls after its turn."""
        self._set_cursor(len(read_history(self._paths)))

    def _set_cursor(self, position: int) -> None:
        self._state[REFEREE_CURSOR] = position
        write_json(self._paths.state, self._state)

    def log_chat(self, speaker: str, text: str) -> None:
        """Add a chat message, the player's text or the Referee's narration, to the current session's raw log and to the chat history."""
        append_raw_text(self._paths, self._state["session"], speaker, text)
        if text.strip():
            entry = {"type": "player" if speaker == "Player" else "narration", "text": text.strip()}
            record_history(self._paths, self._state["session"], [entry])

    def log_note(self, text: str) -> Event:
        """Log an out-of-character Referee note to the raw log and return its `ooc_note` event."""
        append_raw_text(self._paths, self._state["session"], "Referee (out of character)", text)
        event: Event = {"type": "ooc_note", "text": text}
        record_history(self._paths, self._state["session"], [{"type": "events", "events": [event]}])
        return event

    def rule_citations(self) -> dict[str, dict[str, Any]]:
        """The citation of every rule in the rule index, by key."""
        return {key: rule.cite() for key, rule in self._registry.rules.items()}

    def rule_page(self, key: str) -> dict[str, Any]:
        """The page of rule `key` that the markdown panel shows and `read_rule` returns (`rulebook.rule_page`)."""
        return rule_page(self._registry.rules, key, self._rules_dir)

    def record_page(self, target: str) -> dict[str, Any]:
        """The page of the record that the wiki link `target` names (`records.record_page`)."""
        return record_page(self._paths.vault, self._paths.referee, target)

    def record_search(self, query: str) -> dict[str, Any]:
        """The records whose title holds `query` (`records.record_search`)."""
        return record_search(self._paths.vault, self._paths.referee, query)

    def record_paths(self) -> list[str]:
        """The vault path of each record the markdown panel may show (`records.record_paths`)."""
        return record_paths(self._paths.vault, self._paths.referee)

    def referee_guides(self) -> list[str]:
        return list(self._registry.referee_guides)

    def available_actions(self) -> list[Action]:
        """The action buttons of the table. Before the party is placed on a map, there are none. In a fight, the plugins' actions come before the moves."""
        snapshot = self.state()
        if not has_map(snapshot):
            return []
        provided = [a for provider in self._registry.action_providers for a in provider(snapshot)]
        moves = move_actions(snapshot, self._doors)
        return [*provided, *moves] if snapshot.get("combat") else [*moves, *provided]


def _drop_at(command: dict[str, Any]) -> tuple[float, float]:
    at = command.get("at")
    if not (isinstance(at, list) and len(at) == 2 and all(type(v) in (int, float) for v in at)):
        raise IllegalActionError(f"a drop needs a point [x, y] in map units, got {at!r}")
    return at[0], at[1]


def _stop_reason(working: dict[str, Any], events: list[Event]) -> str | None:
    """Why a route stops after a step with `events`, or None when it goes on."""
    if working.get("combat"):
        return "combat started"
    if any(e["type"] == "judgment_call" for e in events):
        return "a judgment call waits for the player"
    if any(e["type"] == "proposal" for e in events):
        return "a proposal waits for the player"
    return next((e["reason"] for e in events if e["type"] == WAKE), None)


def _input_rows(procedure: Procedure) -> list[dict[str, Any]]:
    """Each input of `procedure` in order as `{name, type, label, required}`, plus `choices` and `default` when it has them."""
    rows = []
    for key, spec in procedure.inputs.items():
        row = {"name": key, "type": spec.get("type", "string"), "label": spec.get("label", key)}
        if "choices" in spec:
            row["choices"] = list(spec["choices"])
        if "default" in spec:
            row["default"] = spec["default"]
        rows.append(row | {"required": "default" not in spec})
    return rows


def _session_card_text(card: Event) -> str:
    parts = [f"Session {card['session']} starts."]
    if card["map"] is not None:
        parts.append(f"{card['map']}, {card['area']}.")
    for member in card["members"]:
        hp = member["hp"]
        details = ([f"HP {hp['value']}/{hp['max']}"] if isinstance(hp, dict) else []) + member["conditions"]
        parts.append(f"{member['name']}: {', '.join(details)}." if details else f"{member['name']}.")
    return " ".join(parts)


def _check_nothing_waits(state: dict[str, Any]) -> None:
    """Refuse a rename while a proposal or a judgment call waits, since either may name the member."""
    if state["proposals"]["pending"] or state["judgments"]["pending"]:
        raise IllegalActionError("answer the waiting proposal or judgment call before renaming a member")


def _check_referee_setting(key: str, value: Any) -> None:
    if key == "model" and value not in REFEREE_MODELS:
        raise SettingError(f"model must be one of {', '.join(REFEREE_MODELS)}, got {value!r}")
    if key == "effort" and value not in REFEREE_EFFORTS:
        raise SettingError(f"effort must be one of {', '.join(REFEREE_EFFORTS)}, got {value!r}")
    if key == "budget" and (type(value) is not int or value <= 0):
        raise SettingError(f"budget must be a positive whole number of tokens, got {value!r}")
    if key not in REFEREE_DEFAULTS:
        raise SettingError(f"no Referee setting '{key}'")


def open_campaign(
    root: Path, dice: DiceSource, factories: Mapping[str, PluginFactory], rules_dir: Path | None = None
) -> Engine:
    """Load a campaign folder and register the plugins its `campaign.json` names.

    `rules_dir` is the rules library; with None, no book rule has local text.

    Raises `CampaignVersionError` for a state with no `version` or another version.
    """
    paths = CampaignPaths(Path(root))
    settings = load_json(paths.settings)
    registry = build_registry(list(settings.get("plugins", [])), factories)
    return Engine(paths, load_state(paths), registry, dice, rules_dir)
