"""WebSocket tests for the records of the markdown panel (ADR 0008): opening a record, title search, and the
records index.

Every record here is synthetic text that the test writes.
"""
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP, turn_ends  # noqa: E402

from solo_roll.harness.campaign import create_campaign  # noqa: E402
from solo_roll.harness.engine import open_campaign  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402
from solo_roll.rng import ScriptedDice  # noqa: E402

OLD_MAG = "---\nname: Old Mag\ntype: npc\n---\n# Old Mag\n\nA ferry keeper. She knows [[Long Hall]].\n"


def campaign(tmp_path):
    root = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[{"name": "Wren"}])
    vault = root / "vault"
    (vault / "NPCs" / "Old Mag.md").write_text(OLD_MAG)
    (vault / "Locations" / "Long Hall.md").write_text("# Long Hall\n\nA cold hall.\n")
    return root


def client_for(root):
    return TestClient(create_app(open_campaign(root, ScriptedDice([]), BUILTIN_PLUGINS)))


def open_page(ws, source, key):
    ws.send_json({"type": "open_page", "source": source, "key": key})
    return ws.receive_json()


def test_a_bare_name_with_one_match_opens_the_record_without_its_front_matter(tmp_path):
    with client_for(campaign(tmp_path)).websocket_connect("/ws") as ws:
        ws.receive_json()
        reply = open_page(ws, "record", "Old Mag")

    assert reply == {"type": "page", "page": {
        "source": "record", "key": "Old Mag", "name": "Old Mag", "path": "NPCs/Old Mag",
        "text": "# Old Mag\n\nA ferry keeper. She knows [[Long Hall]].\n",
    }}


def test_a_link_with_a_folder_path_opens_that_note_when_the_name_has_two_matches(tmp_path):
    root = campaign(tmp_path)
    (root / "vault" / "Lore & World" / "Old Mag.md").write_text("# Old Mag\n\nA song.\n")
    with client_for(root).websocket_connect("/ws") as ws:
        ws.receive_json()
        page = open_page(ws, "record", "Lore & World/Old Mag#Verses")["page"]

    assert (page["path"], page["text"]) == ("Lore & World/Old Mag", "# Old Mag\n\nA song.\n")


def test_a_bare_name_with_two_matches_shows_the_list_to_pick_from(tmp_path):
    root = campaign(tmp_path)
    (root / "vault" / "Lore & World" / "Old Mag.md").write_text("# Old Mag\n\nA song.\n")
    with client_for(root).websocket_connect("/ws") as ws:
        ws.receive_json()
        page = open_page(ws, "record", "old mag")["page"]

    assert page == {"source": "matches", "key": "old mag", "matches": [
        {"name": "Old Mag", "path": "Lore & World/Old Mag"},
        {"name": "Old Mag", "path": "NPCs/Old Mag"},
    ]}


def test_the_title_search_finds_a_record_that_no_link_names(tmp_path):
    root = campaign(tmp_path)
    (root / "vault" / "Threads" / "The Drowned Bell.md").write_text("# The Drowned Bell\n")
    with client_for(root).websocket_connect("/ws") as ws:
        ws.receive_json()
        page = open_page(ws, "search", "  drowned ")["page"]

    assert page == {"source": "search", "key": "  drowned ", "matches": [
        {"name": "The Drowned Bell", "path": "Threads/The Drowned Bell"},
    ]}


def test_the_title_search_leaves_out_the_raw_logs(tmp_path):
    root = campaign(tmp_path)
    (root / "vault" / "Sessions" / "Raw" / "Session 001.md").write_text("# raw\n")
    (root / "vault" / "Sessions" / "Session 001 - The Ferry.md").write_text("# Session 1\n")
    with client_for(root).websocket_connect("/ws") as ws:
        ws.receive_json()
        page = open_page(ws, "search", "session 001")["page"]

    assert [m["path"] for m in page["matches"]] == ["Sessions/Session 001 - The Ferry"]


def secrets(root, tmp_path):
    """Write a Referee secret, a raw log, a file outside the vault, and symlinks in the vault to each."""
    vault = root / "vault"
    (root / "referee" / "Plot.md").write_text("# Plot\n\nThe ferry keeper lies.\n")
    (vault / "Sessions" / "Raw" / "Session 001.md").write_text("# Session 001 raw log\n")
    (tmp_path / "Outside.md").write_text("# Outside\n")
    (vault / ".obsidian").mkdir()
    (vault / ".obsidian" / "Config.md").write_text("# Config\n")
    (vault / "NPCs" / "Linked Plot.md").symlink_to(root / "referee" / "Plot.md")
    (vault / "NPCs" / "Linked Raw.md").symlink_to(vault / "Sessions" / "Raw" / "Session 001.md")
    (vault / "Linked Referee").symlink_to(root / "referee", target_is_directory=True)


@pytest.mark.parametrize("key", [
    "../referee/Plot",
    "Linked Referee/Plot",
    "Plot",
    "Sessions/Raw/Session 001",
    "Session 001",
    "Sessions/../Sessions/Raw/Session 001",
    "../../Outside",
    "/etc/passwd",
    "NPCs/Linked Plot",
    "Linked Plot",
    "NPCs/Linked Raw",
    ".obsidian/Config",
    "Config",
    "../engine/state.json",
    "NPCs/Old Mag\0",
    "",
])
def test_the_server_refuses_the_referee_folder_the_raw_log_and_paths_outside_the_vault(tmp_path, key):
    root = campaign(tmp_path)
    secrets(root, tmp_path)
    with client_for(root).websocket_connect("/ws") as ws:
        ws.receive_json()
        error = open_page(ws, "record", key)
        reply = open_page(ws, "record", "Old Mag")

    assert error == {"type": "error", "message": f"no record '{key}'"}
    assert reply["page"]["name"] == "Old Mag"


def test_the_search_and_the_records_index_leave_out_every_secret(tmp_path):
    root = campaign(tmp_path)
    secrets(root, tmp_path)
    with client_for(root).websocket_connect("/ws") as ws:
        snapshot = ws.receive_json()
        searched = [m["path"] for m in open_page(ws, "search", "o")["page"]["matches"]]

    assert "Plot" not in str(snapshot["records"]) and "Raw" not in str(snapshot["records"])
    assert "Locations/Long Hall" in snapshot["records"] and "NPCs/Old Mag" in snapshot["records"]
    assert not [p for p in searched if "Plot" in p or "Raw" in p or "Config" in p or "Outside" in p]


def test_after_a_referee_turn_every_connection_gets_the_records_index_with_the_new_record(tmp_path):
    root = campaign(tmp_path)

    class RecordingReferee:
        async def turn(self, player_input, digest=None):
            (root / "vault" / "NPCs" / "Bram.md").write_text("# Bram\n")
            yield {"type": "text", "text": "You meet [[Bram]]."}
            yield {"type": "done"}

        async def close(self):
            pass

    engine = open_campaign(root, ScriptedDice([]), BUILTIN_PLUGINS)
    with TestClient(create_app(engine, referee=RecordingReferee())).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "Who is there?"})
        message = ws.receive_json()
        while not turn_ends(message):
            message = ws.receive_json()

    assert "NPCs/Bram" in message["records"]
