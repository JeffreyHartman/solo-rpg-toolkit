"""Tests for the engine commands `make_map` (source `referee`) and `place_party`, and the scenery fog rule.

Each test sends commands to an engine on a temporary campaign and reads the state and events back.
"""
import copy
import math

import pytest

from harness_fixtures import make_campaign, open_engine

from solo_roll.harness.campaign import CampaignPaths, write_json
from solo_roll.harness.errors import ActorError, IllegalActionError
from solo_roll.harness.registry import has_wake

GROTTO = {
    "type": "make_map",
    "source": "referee",
    "map": "grotto",
    "name": "The Drowned Grotto",
    "reason": "The party will need a way under the keep.",
    "facts": {"dungeon_level": 1},
    "grid": {"type": "square", "size": 10, "distance": 10, "units": "ft"},
    "size": [200, 100],
    "ground": "rock",
    "areas": [
        {"id": "mouth", "name": "Root-choked mouth", "terrain": "cavern", "fog": "known",
         "shape": [{"poly": [[0, 0], [60, 0], [60, 60], [0, 60]]}],
         "features": [{"label": "tangled roots", "at": [20, 20], "kind": "tree"}]},
        {"id": "pool", "name": "Black pool", "terrain": "water",
         "shape": [{"rect": [60, 0, 60, 60]}],
         "features": [{"label": "sunken idol", "at": [90, 30], "kind": "statue"}]},
        {"id": "split", "name": "The Split", "terrain": "chasm", "shape": [{"rect": [0, 60, 120, 20]}]},
        {"id": "shrine", "name": "Drowned shrine", "terrain": "stone", "shape": [{"rect": [150, 0, 40, 40]}]},
    ],
    "connections": [
        {"id": "c1", "a": "mouth", "b": "pool", "label": "shelving shore"},
        {"id": "c2", "a": "pool", "b": "shrine", "label": "flooded crawl"},
    ],
}


@pytest.fixture
def campaign(tmp_path):
    return make_campaign(tmp_path)


class RefereeEngine:
    """An engine that sends every command as the Referee, the only actor of the map commands."""

    def __init__(self, engine):
        self.engine = engine

    def act(self, command):
        return self.engine.act(command, actor="referee")

    def state(self):
        return self.engine.state()


@pytest.fixture
def engine(campaign):
    return RefereeEngine(open_engine(campaign))


def grotto(**changes):
    command = copy.deepcopy(GROTTO)
    command.update(changes)
    return command


def refusal(engine, command) -> str:
    with pytest.raises(IllegalActionError) as caught:
        engine.act(command)
    return str(caught.value)


def test_make_map_stores_a_hidden_map_with_shapes_terrain_and_features_and_keeps_the_active_map(engine):
    engine.act(grotto())

    state = engine.state()
    made = state["maps"]["grotto"]
    assert state["active_map"] == "level-1"
    assert made["fog"] == "hidden"
    assert made["source"] == {"kind": "referee"}
    assert made["name"] == "The Drowned Grotto"
    assert made["facts"] == {"dungeon_level": 1}
    assert made["size"] == [200, 100]
    assert made["ground"] == "rock"
    assert made["grid"]["size"] == 10
    assert made["areas"]["mouth"] == {
        "name": "Root-choked mouth", "terrain": "cavern", "fog": "known",
        "shape": [{"poly": [[0, 0], [60, 0], [60, 60], [0, 60]]}],
        "features": [{"label": "tangled roots", "at": [20, 20], "kind": "tree"}],
    }
    assert made["areas"]["pool"]["fog"] == "hidden"
    assert made["connections"][0] == {"id": "c1", "a": "mouth", "b": "pool", "label": "shelving shore"}
    assert made["tokens"] == []


def test_make_map_shows_no_card_and_the_raw_log_keeps_the_reason(engine, campaign):
    events = engine.act(grotto())

    assert [e["type"] for e in events] == ["map_made"]
    assert events[0]["hidden"] is True
    log = CampaignPaths(campaign).raw_log(engine.state()["session"]).read_text()
    assert "The Drowned Grotto" in log
    assert "The party will need a way under the keep." in log


def test_make_map_refuses_a_repeated_area_id_and_names_it(engine):
    areas = GROTTO["areas"] + [{"id": "pool", "name": "Second pool", "shape": [{"rect": [150, 50, 20, 20]}]}]

    message = refusal(engine, grotto(areas=areas))

    assert "area id 'pool'" in message
    assert "grotto" not in engine.state()["maps"]


def test_make_map_refuses_a_repeated_connection_id(engine):
    connections = GROTTO["connections"] + [{"id": "c1", "a": "mouth", "b": "split"}]

    assert "connection id 'c1'" in refusal(engine, grotto(connections=connections))


def test_make_map_refuses_a_map_id_that_is_taken(engine):
    assert "map id 'level-1'" in refusal(engine, grotto(map="level-1"))


def test_make_map_refuses_a_connection_to_a_missing_area_and_names_both(engine):
    connections = GROTTO["connections"] + [{"id": "c9", "a": "pool", "b": "vault"}]

    message = refusal(engine, grotto(connections=connections))

    assert "connection 'c9'" in message
    assert "'vault'" in message


def test_make_map_refuses_a_shape_outside_the_bounds_and_names_the_area(engine):
    areas = copy.deepcopy(GROTTO["areas"])
    areas[3]["shape"] = [{"rect": [180, 0, 40, 40]}]

    message = refusal(engine, grotto(areas=areas))

    assert "'shrine'" in message
    assert "200 x 100" in message


def test_make_map_reports_every_problem_at_once(engine):
    areas = copy.deepcopy(GROTTO["areas"])
    areas[3]["shape"] = [{"poly": [[150, 0], [250, 0], [150, 40]]}]
    connections = GROTTO["connections"] + [{"id": "c9", "a": "pool", "b": "vault"}]

    message = refusal(engine, grotto(areas=areas, connections=connections))

    assert "'shrine'" in message
    assert "'vault'" in message


def test_make_map_needs_a_reason_and_a_size(engine):
    assert "reason" in refusal(engine, grotto(reason=" "))
    assert "size" in refusal(engine, grotto(size=None))


def test_make_map_refuses_a_source_other_than_referee(engine):
    assert "module" in refusal(engine, grotto(source="module"))


FEN = {
    "type": "make_map",
    "source": "referee",
    "map": "fen",
    "name": "The Fenwold",
    "reason": "The road north crosses the fen.",
    "grid": {"type": "none", "size": 1, "distance": 1, "units": "mi"},
    "size": [60, 40],
    "areas": [{"id": name, "name": name.title()} for name in ("inn", "ferry", "abbey", "tree", "stones", "tower")]
    + [{"id": "mere", "name": "The Mere", "terrain": "water", "shape": [{"rect": [24, 12, 12, 12]}]}],
    "connections": [
        {"id": "c1", "a": "inn", "b": "ferry"},
        {"id": "c2", "a": "ferry", "b": "abbey"},
        {"id": "c3", "a": "abbey", "b": "tree"},
        {"id": "c4", "a": "tree", "b": "stones"},
        {"id": "c5", "a": "stones", "b": "tower"},
        {"id": "c6", "a": "ferry", "b": "mere", "label": "punt"},
    ],
}


def box(shape):
    """The `(x0, y0, x1, y1)` box around every point of `shape`."""
    points = []
    for part in shape:
        if "rect" in part:
            x, y, w, h = part["rect"]
            points += [(x, y), (x + w, y + h)]
        else:
            points += [tuple(p) for p in part["poly"]]
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def centre(shape):
    x0, y0, x1, y1 = box(shape)
    return (x0 + x1) / 2, (y0 + y1) / 2


def test_the_engine_lays_out_areas_with_no_shape_inside_the_bounds_with_no_overlap(engine):
    engine.act(FEN)

    made = engine.state()["maps"]["fen"]["areas"]
    assert made["mere"]["shape"] == [{"rect": [24, 12, 12, 12]}]
    boxes = {area_id: box(a["shape"]) for area_id, a in made.items()}
    for area_id, (x0, y0, x1, y1) in boxes.items():
        assert 0 <= x0 < x1 <= 60 and 0 <= y0 < y1 <= 40, area_id
    ids = sorted(boxes)
    for i, one in enumerate(ids):
        for other in ids[i + 1:]:
            a, b = boxes[one], boxes[other]
            assert a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1], (one, other)


def test_the_layout_puts_connected_areas_nearer_than_the_ends_of_a_long_chain(engine):
    engine.act(FEN)

    made = engine.state()["maps"]["fen"]["areas"]
    gap = lambda one, other: math.dist(centre(made[one]["shape"]), centre(made[other]["shape"]))
    for one, other in [("inn", "ferry"), ("ferry", "abbey"), ("abbey", "tree"), ("tree", "stones"), ("stones", "tower")]:
        assert gap(one, other) < gap("inn", "tower"), (one, other)


def test_the_make_map_event_names_the_areas_that_the_engine_laid_out(engine):
    [event] = engine.act(FEN)

    assert sorted(event["laid_out"]) == ["abbey", "ferry", "inn", "stones", "tower", "tree"]


def place(**changes):
    return {"type": "place_party", "map": "grotto", "area": "mouth", "reason": "The party climbs down the well.", **changes}


def test_place_party_moves_the_party_with_no_link_and_shows_a_card_with_the_reason(engine):
    engine.act(grotto())

    events = engine.act(place())

    state = engine.state()
    assert state["active_map"] == "grotto"
    assert state["maps"]["grotto"]["fog"] == "known"
    assert state["maps"]["grotto"]["areas"]["mouth"]["fog"] == "explored"
    assert [t["area"] for t in state["maps"]["grotto"]["tokens"] if t["kind"] == "party"] == ["mouth"]
    assert [t for t in state["maps"]["level-1"]["tokens"] if t["kind"] == "party"] == []
    card, *scenery = events
    assert card["type"] == "mechanics"
    assert {e["type"] for e in scenery} <= {"area_known"}
    assert card["reason"] == "The party climbs down the well."
    assert "Root-choked mouth" in card["text"]
    assert not card.get("hidden")
    assert not has_wake(events)


def test_only_the_referee_can_make_a_map_or_place_the_party(engine):
    with pytest.raises(ActorError):
        engine.engine.act(grotto())
    engine.act(grotto())
    with pytest.raises(ActorError):
        engine.engine.act(place())


def test_place_party_refuses_with_no_reason_and_changes_nothing(engine):
    engine.act(grotto())

    assert "reason" in refusal(engine, place(reason=""))
    assert engine.state()["active_map"] == "level-1"


def test_place_party_refuses_during_combat(engine, campaign):
    engine.act(grotto())
    state = engine.state()
    state["combat"] = {"map": state["active_map"], "round": 1, "phase_label": "", "rows": [], "plugins": {}}
    write_json(CampaignPaths(campaign).state, state)
    engine = RefereeEngine(open_engine(campaign))

    assert "combat" in refusal(engine, place())


def test_place_party_refuses_a_missing_map_or_area(engine):
    engine.act(grotto())

    assert "'cellar'" in refusal(engine, place(map="cellar"))
    assert "'vault'" in refusal(engine, place(area="vault"))


def test_place_party_refuses_an_area_with_no_connection(engine):
    engine.act(grotto())

    assert "'split'" in refusal(engine, place(area="split"))


def test_an_area_with_no_connection_becomes_known_when_a_touching_area_becomes_explored(engine):
    engine.act(grotto())
    engine.act(place(area="shrine"))
    split = lambda: engine.state()["maps"]["grotto"]["areas"]["split"]["fog"]
    assert split() == "hidden"

    engine.act({"type": "move", "to": "pool"})

    assert split() == "known"


def test_an_area_with_no_connection_beside_an_area_that_starts_explored_starts_known(engine):
    command = grotto()
    command["areas"][1]["fog"] = "explored"

    engine.act(command)
    engine.act(place(area="pool"))

    assert engine.state()["maps"]["grotto"]["areas"]["split"]["fog"] == "known"


def test_make_map_stores_links_with_and_without_a_target(engine):
    links = [
        {"id": "up", "area": "mouth", "label": "root ladder", "target": {"map": "level-1", "area": "gate"}},
        {"id": "down", "area": "shrine", "label": "stairs down"},
    ]

    engine.act(grotto(links=links))

    assert engine.state()["maps"]["grotto"]["links"] == [{**links[0]}, {**links[1], "target": None}]


def test_make_map_refuses_a_link_that_names_a_missing_area_or_target(engine):
    links = [
        {"id": "a", "area": "nowhere", "label": "hole"},
        {"id": "b", "area": "mouth", "label": "hole", "target": {"map": "cellar", "area": "x"}},
        {"id": "c", "area": "mouth", "label": "hole", "target": {"map": "level-1", "area": "attic"}},
        {"id": "c", "area": "mouth", "label": "hole"},
        {"id": "e", "area": "mouth"},
    ]

    message = refusal(engine, grotto(links=links))

    assert "'nowhere'" in message
    assert "'cellar'" in message
    assert "'attic'" in message
    assert "link id 'c' is used twice" in message
    assert "link 'e' needs a label" in message
    assert "grotto" not in engine.state()["maps"]


def test_a_link_makes_its_area_and_its_target_area_places_the_party_can_stand(engine):
    engine.act(grotto(links=[{"id": "rope", "area": "split", "label": "rope down"}]))

    engine.act(place(area="split"))

    assert engine.state()["active_map"] == "grotto"


def test_a_link_target_counts_as_a_connection_for_the_scenery_rule(engine):
    engine.act(grotto(links=[{"id": "rope", "area": "pool", "label": "rope down", "target": {"map": "grotto", "area": "split"}}]))
    engine.act(place(area="shrine"))

    engine.act({"type": "move", "to": "pool"})

    assert engine.state()["maps"]["grotto"]["areas"]["split"]["fog"] == "hidden"


def test_make_map_keeps_the_door_of_a_connection(engine):
    connections = [{**GROTTO["connections"][0], "door": {"state": "locked"}}, GROTTO["connections"][1]]

    engine.act(grotto(connections=connections))

    assert engine.state()["maps"]["grotto"]["connections"][0]["door"] == {"state": "locked"}


def test_make_map_refuses_a_door_with_no_known_state_and_names_the_connection(engine):
    connections = [{**GROTTO["connections"][0], "door": {"state": "ajar"}}, GROTTO["connections"][1]]

    message = refusal(engine, grotto(connections=connections))

    assert "connection 'c1'" in message
    assert "door" in message


def test_make_map_keeps_a_secret_door_with_a_trap(engine):
    door = {"state": "closed", "secret": "hidden", "trap": {"state": "hidden", "text": "Darts.", "resets": True}}
    connections = [{**GROTTO["connections"][0], "door": door}, GROTTO["connections"][1]]

    engine.act(grotto(connections=connections))

    assert engine.state()["maps"]["grotto"]["connections"][0]["door"] == door


@pytest.mark.parametrize(("door", "names"), [
    ({"state": "closed", "secret": "lost"}, "secret"),
    ({"state": "closed", "trap": {"state": "armed", "text": "Darts."}}, "trap"),
    ({"state": "closed", "trap": {"state": "hidden"}}, "trap"),
    ({"state": "closed", "trap": "darts"}, "trap"),
])
def test_make_map_refuses_a_door_with_a_bad_secret_or_trap_and_names_the_connection(engine, door, names):
    connections = [{**GROTTO["connections"][0], "door": door}, GROTTO["connections"][1]]

    message = refusal(engine, grotto(connections=connections))

    assert "connection 'c1'" in message
    assert names in message
