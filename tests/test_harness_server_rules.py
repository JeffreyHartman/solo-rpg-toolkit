"""WebSocket tests for the markdown panel's rule pages and the rule index in the snapshot (ADR 0008).

Every rule file here is synthetic text that the test writes.
"""
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP  # noqa: E402

from solo_roll.harness.campaign import create_campaign  # noqa: E402
from solo_roll.harness.cli import main  # noqa: E402
from solo_roll.harness.engine import open_campaign  # noqa: E402
from solo_roll.harness.library import Library  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402
from solo_roll.rng import ScriptedDice  # noqa: E402

FAKE_BOOK = "# Fake Rules\n\n## Pushing On\n\nA synthetic rule: roll a d6.\n\n## Resting\n\nAnother rule.\n"
PUSHING_ON = "## Pushing On\n\nA synthetic rule: roll a d6."


def fake_campaign(tmp_path):
    return create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[{"name": "Wren"}])


def write_library(root):
    (root / "fake").mkdir(parents=True)
    (root / "fake" / "fake.md").write_text(FAKE_BOOK)
    return root


def client_for(tmp_path, rules_dir):
    engine = open_campaign(fake_campaign(tmp_path), ScriptedDice([]), BUILTIN_PLUGINS, rules_dir=rules_dir)
    return TestClient(create_app(engine))


def open_rule(ws, key):
    ws.send_json({"type": "open_page", "source": "rule", "key": key})
    return ws.receive_json()


def test_open_page_sends_the_rule_section_to_the_connection_that_asked(tmp_path):
    with client_for(tmp_path, write_library(tmp_path / "rules")).websocket_connect("/ws") as ws:
        ws.receive_json()
        reply = open_rule(ws, "fake.push")

    assert reply["type"] == "page"
    assert reply["page"]["text"] == PUSHING_ON
    assert reply["page"]["section"] == "Pushing On"


def test_with_no_library_the_page_names_the_book_section_and_pages_with_the_message(tmp_path):
    with client_for(tmp_path, tmp_path / "nowhere").websocket_connect("/ws") as ws:
        ws.receive_json()
        page = open_rule(ws, "fake.push")["page"]

    assert page["text"] is None
    assert page["message"] == "No local text. See the book."
    assert (page["book"], page["section"], page["pages"]) == ("Fake Rules", "Pushing On", "3")


@pytest.mark.parametrize("message, expected", [
    ({"type": "open_page", "source": "rule", "key": "fake.nothing"}, "no rule 'fake.nothing'"),
    ({"type": "open_page", "source": "rule", "key": "../../state.json"}, "no rule"),
    ({"type": "open_page", "source": "file", "path": "engine/state.json"}, "no page source 'file'"),
])
def test_a_page_the_panel_cannot_show_returns_an_error_and_the_socket_stays_open(tmp_path, message, expected):
    with client_for(tmp_path, write_library(tmp_path / "rules")).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json(message)
        error = ws.receive_json()
        reply = open_rule(ws, "fake.push")

    assert error["type"] == "error"
    assert expected in error["message"]
    assert reply["type"] == "page"


def test_the_snapshot_holds_the_citation_of_every_rule_in_the_index(tmp_path):
    with client_for(tmp_path, None).websocket_connect("/ws") as ws:
        snapshot = ws.receive_json()

    assert snapshot["rules"]["fake.push"] == {"rule": "fake.push", "book": "Fake Rules", "section": "Pushing On", "pages": "3"}
    assert snapshot["rules"]["toolkit.edit"]["pages"] is None


def test_open_page_with_no_campaign_open_returns_an_error(tmp_path):
    library = Library(tmp_path / "campaigns", BUILTIN_PLUGINS, dice=lambda: ScriptedDice([]))
    with TestClient(create_app(None, library=library)).websocket_connect("/ws") as ws:
        ws.receive_json()
        reply = open_rule(ws, "fake.push")

    assert reply == {"type": "error", "message": "No campaign is open."}


def test_a_campaign_that_the_library_opens_reads_the_rules_library_it_was_given(tmp_path):
    fake_campaign(tmp_path / "campaigns")
    library = Library(tmp_path / "campaigns", BUILTIN_PLUGINS, dice=lambda: ScriptedDice([]),
                      rules_dir=write_library(tmp_path / "rules"))
    with TestClient(create_app(None, library=library)).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "open_campaign", "id": "c"})
        ws.receive_json()
        reply = open_rule(ws, "fake.push")

    assert reply["page"]["text"] == PUSHING_ON


def serve_and_open(tmp_path, flags, env):
    apps = []
    main(["serve", str(fake_campaign(tmp_path)), "--referee", "none", *flags],
         run=lambda app, host, port: apps.append(app), lan_ip=lambda: "10.0.0.2", env=env, home=tmp_path / "home")
    with TestClient(apps[0]).websocket_connect("/ws") as ws:
        ws.receive_json()
        return open_rule(ws, "fake.push")["page"]


def test_serve_reads_the_default_rules_library_under_the_data_folder(tmp_path):
    write_library(tmp_path / "xdg" / "solo-rpg-toolkit" / "rules")

    page = serve_and_open(tmp_path, [], {"XDG_DATA_HOME": str(tmp_path / "xdg")})

    assert page["text"] == PUSHING_ON


def test_serve_with_no_data_folder_reads_the_rules_library_under_local_share(tmp_path):
    write_library(tmp_path / "home" / ".local" / "share" / "solo-rpg-toolkit" / "rules")

    assert serve_and_open(tmp_path, [], {})["text"] == PUSHING_ON


def test_the_serve_rules_option_changes_the_rules_library_path(tmp_path):
    write_library(tmp_path / "xdg" / "solo-rpg-toolkit" / "rules")
    other = tmp_path / "other"
    other.mkdir()

    page = serve_and_open(tmp_path, ["--rules", str(other)], {"XDG_DATA_HOME": str(tmp_path / "xdg")})

    assert page["text"] is None
    assert serve_and_open(tmp_path / "second", ["--rules", str(write_library(tmp_path / "mine"))], {})["text"] == PUSHING_ON
