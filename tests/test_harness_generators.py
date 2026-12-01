"""Tests for the generator `make` contract: a plugin registers a `make` procedure, and `make_map` with source
`generator` runs it and stores the map it returns.

`Burrow` is a fake generator. Its `warren` procedure lays a chain of dens and records what it was called with.
"""
import json

import pytest

from harness_fixtures import NO_WANDERING_PLUGINS, make_campaign

from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import IllegalActionError, PluginError
from solo_roll.harness.registry import Registry
from solo_roll.rng import ScriptedDice


def warren(request):
    rooms = request.params["rooms"]
    depth = request.dice.roll(1, 6)
    areas = {f"den-{i}": {"name": f"Den {i}", "shape": [{"rect": [i * 20, 0, 20, 20]}]} for i in range(1, rooms + 1)}
    if request.params["loose"]:
        areas["den-1"].pop("shape")
    connections = [{"id": f"tunnel-{i}", "a": f"den-{i}", "b": f"den-{i + 1}"} for i in range(1, rooms)]
    if request.params["broken"]:
        connections.append({"id": "tunnel-x", "a": "den-1", "b": "nowhere"})
    links = [{"id": "hatch", "area": "den-1", "label": "hatch"}] if request.params["hatch"] else []
    return {
        "map": {
            "name": "The Warren",
            "links": links,
            "size": [20 * rooms + 20, 40],
            "areas": areas,
            "connections": connections,
            "plugins": {"burrow": {"depth": depth, "facts": request.facts, "dug_by": request.settings.get("burrow", "digger", "nobody")}},
        },
        "entrance": request.params.get("entrance") or "den-1",
    }


class Burrow:
    name = "burrow"
    kind = "generator"

    def register(self, registry: Registry) -> None:
        registry.add_map_fact(self, "softness", 3, "How soft the earth is.")
        registry.add_make_procedure(self, "warren", warren, label="Dig a warren", params={
            "rooms": {"type": "integer", "label": "Rooms", "default": 2},
            "loose": {"type": "boolean", "label": "Leave the first den unshaped", "default": False},
            "broken": {"type": "boolean", "label": "Dig a tunnel to nowhere", "default": False},
            "entrance": {"type": "string", "label": "Entrance", "default": ""},
            "hatch": {"type": "boolean", "label": "Dig a hatch that leads to no map yet", "default": False},
        })


@pytest.fixture
def engine(tmp_path):
    campaign = make_campaign(tmp_path)
    settings = campaign / "campaign.json"
    data = json.loads(settings.read_text())
    data["plugins"].append("burrow")
    settings.write_text(json.dumps(data))
    return open_campaign(campaign, ScriptedDice([4, 4, 4]), {**NO_WANDERING_PLUGINS, "burrow": Burrow})


def dig(engine, **changes):
    command = {"type": "make_map", "source": "generator", "plugin": "burrow", "procedure": "warren",
               "map": "warren", "reason": "The party hears scratching below.", **changes}
    return engine.act(command, actor="referee")


def refusal(engine, **changes) -> str:
    before = engine.state()
    with pytest.raises(IllegalActionError) as caught:
        dig(engine, **changes)
    assert engine.state() == before
    return str(caught.value)


def test_make_map_stores_the_map_of_a_make_procedure_with_source_generator(engine):
    events = dig(engine, params={"rooms": 3})

    state = engine.state()
    made = state["maps"]["warren"]
    assert state["active_map"] == "level-1"
    assert made["fog"] == "hidden"
    assert made["source"] == {"kind": "generator", "plugin": "burrow", "procedure": "warren"}
    assert made["name"] == "The Warren"
    assert list(made["areas"]) == ["den-1", "den-2", "den-3"]
    assert {a["fog"] for a in made["areas"].values()} == {"hidden"}
    assert made["plugins"]["burrow"]["depth"] == 4
    [made_event] = events
    assert (made_event["type"], made_event["map"], made_event["entrance"], made_event["source"]) == (
        "map_made", "warren", "den-1", "generator"
    )
    assert made_event["hidden"] is True


def test_a_make_procedure_gets_the_map_facts_with_their_defaults_and_the_campaign_settings(engine):
    dig(engine, facts={"dungeon_level": 2})

    made = engine.state()["maps"]["warren"]
    given = made["plugins"]["burrow"]["facts"]
    assert (given["softness"], given["dungeon_level"]) == (3, 2)
    assert made["plugins"]["burrow"]["dug_by"] == "nobody"
    assert made["facts"] == {"dungeon_level": 2}


def test_a_generator_link_with_no_target_is_stored_with_target_none(engine):
    dig(engine, params={"hatch": True})

    assert engine.state()["maps"]["warren"]["links"] == [{"id": "hatch", "area": "den-1", "label": "hatch", "target": None}]


def test_make_map_with_a_generator_takes_a_name_that_overrides_the_made_one(engine):
    dig(engine, name="The Mole Halls")

    assert engine.state()["maps"]["warren"]["name"] == "The Mole Halls"


def test_the_parameters_of_a_make_procedure_are_checked_against_its_schema(engine):
    assert "no parameter 'depth'" in refusal(engine, params={"depth": 2})
    assert "rooms must be a whole number" in refusal(engine, params={"rooms": "many"})
    assert "loose must be true or false" in refusal(engine, params={"loose": "yes"})


def test_make_map_refuses_an_unknown_generator_or_procedure_and_names_the_known_ones(engine):
    assert "burrow/warren" in refusal(engine, plugin="mole")
    assert "burrow/warren" in refusal(engine, procedure="tunnel")


def test_the_engine_refuses_a_generator_map_that_fails_the_structure_check(engine):
    message = refusal(engine, params={"broken": True})

    assert "nowhere" in message
    assert "warren" not in engine.state()["maps"]


def test_the_engine_refuses_a_generator_map_whose_entrance_is_not_an_area(engine):
    assert "entrance" in refusal(engine, params={"entrance": "den-9"})


def test_the_engine_lays_out_an_area_of_a_generator_map_with_no_shape(engine):
    [made] = dig(engine, params={"loose": True})

    assert made["laid_out"] == ["den-1"]
    assert engine.state()["maps"]["warren"]["areas"]["den-1"]["shape"]


def test_the_party_can_be_placed_at_the_entrance_of_a_generator_map(engine):
    dig(engine)
    engine.act({"type": "place_party", "map": "warren", "area": "den-1", "reason": "They climb down."}, actor="referee")

    assert engine.state()["active_map"] == "warren"


def test_the_engine_lists_each_make_procedure_with_its_parameters(engine):
    [maker] = engine.make_procedures()

    assert (maker["plugin"], maker["procedure"], maker["label"]) == ("burrow", "warren", "Dig a warren")
    assert maker["params"][0] == {"name": "rooms", "type": "integer", "label": "Rooms", "default": 2, "required": False}


def test_only_a_generator_registers_a_make_procedure():
    class Ruleset:
        name, kind = "rules", "ruleset"

    with pytest.raises(PluginError, match="generator"):
        Registry().add_make_procedure(Ruleset(), "warren", warren)
