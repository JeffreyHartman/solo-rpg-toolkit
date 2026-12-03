"""Tests for `harness.cli.main`: the demo campaign and the server bind address."""
import pytest

pytest.importorskip("fastapi")

from harness_fixtures import make_campaign, open_engine  # noqa: E402

from solo_roll.harness.cli import main  # noqa: E402
from solo_roll.harness.mapstate import party_area


def test_serve_binds_all_interfaces_and_prints_the_lan_url(tmp_path, capsys):
    campaign = make_campaign(tmp_path)
    calls = []

    code = main(
        ["serve", str(campaign), "--port", "8123"],
        run=lambda app, host, port: calls.append((host, port)),
        lan_ip=lambda: "192.168.1.40",
    )

    assert code == 0
    assert calls == [("0.0.0.0", 8123)]
    assert "http://192.168.1.40:8123/" in capsys.readouterr().out


def test_serve_on_a_folder_with_no_campaign_exits_with_an_error(tmp_path, capsys):
    code = main(["serve", str(tmp_path)], run=lambda *a, **k: None, lan_ip=lambda: "10.0.0.2")

    assert code == 1
    assert "campaign.json" in capsys.readouterr().err


def test_demo_creates_a_campaign_the_engine_can_walk(tmp_path):
    assert main(["demo", str(tmp_path / "demo")]) == 0

    engine = open_engine(tmp_path / "demo")
    first = engine.available_actions()[0]
    engine.act(first["command"])

    assert party_area(engine.state()) == first["command"]["to"]


def test_the_demo_campaign_saves_its_fixed_map_in_the_new_format(tmp_path):
    from solo_roll.harness.campaign import STATE_VERSION, CampaignPaths, load_json
    from solo_roll.harness.mapstate import active_map

    main(["demo", str(tmp_path / "demo")])

    state = load_json(CampaignPaths(tmp_path / "demo").state)
    assert state["version"] == STATE_VERSION
    assert set(active_map(state)["areas"]) == {"gate", "hall", "well", "crypt", "cells", "vault"}
    assert party_area(state) == "gate"


def test_the_demo_map_has_a_polygon_terrain_tags_a_ground_and_features(tmp_path):
    from solo_roll.harness.campaign import CampaignPaths, load_json
    from solo_roll.harness.mapstate import active_map

    main(["demo", str(tmp_path / "demo")])

    demo = active_map(load_json(CampaignPaths(tmp_path / "demo").state))
    areas = demo["areas"].values()
    assert demo["ground"]
    assert any("poly" in part for a in areas for part in a.get("shape", []))
    assert len({a["terrain"] for a in areas if "terrain" in a}) >= 2
    assert len({f["kind"] for a in areas for f in a.get("features", []) if "kind" in f}) >= 2


def test_the_demo_map_has_a_door_of_each_state_a_secret_door_a_trap_and_an_open_gap(tmp_path):
    from solo_roll.harness.campaign import CampaignPaths, load_json
    from solo_roll.harness.mapstate import active_map

    main(["demo", str(tmp_path / "demo")])

    connections = active_map(load_json(CampaignPaths(tmp_path / "demo").state))["connections"]
    doors = [c["door"] for c in connections if "door" in c]
    assert {d["state"] for d in doors} == {"closed", "locked", "open"}
    assert any(d.get("secret") == "hidden" for d in doors)
    assert any(d.get("trap", {}).get("state") == "hidden" for d in doors)
    assert any("door" not in c for c in connections)


def test_the_demo_campaign_turns_on_both_ose_optional_rules(tmp_path):
    main(["demo", str(tmp_path / "demo")])

    rules = {r["key"]: r["value"] for r in open_engine(tmp_path / "demo").settings()["options"] if r["section"] == "ose"}
    assert rules == {"ascending_ac": "on", "variable_weapon_damage": "on"}


@pytest.fixture
def referee_args(monkeypatch):
    pytest.importorskip("claude_agent_sdk")
    seen = []

    class Recorder:
        def __init__(self, engine, paths, model, effort):
            seen.append((model, effort))

        async def close(self):
            pass

    monkeypatch.setattr("solo_roll.harness.referee.sdk.AgentSdkReferee", Recorder)
    return seen


def serve(campaign, *flags):
    return main(["serve", str(campaign), *flags], run=lambda *a, **k: None, lan_ip=lambda: "10.0.0.2")


def test_serve_starts_the_referee_with_the_campaign_model_and_effort(tmp_path, referee_args):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    engine.change_setting("referee", "model", "opus")
    engine.change_setting("referee", "effort", "high")

    serve(campaign)

    assert referee_args == [("opus", "high")]


def test_serve_flags_change_the_campaign_model_and_effort(tmp_path, referee_args):
    campaign = make_campaign(tmp_path)

    serve(campaign, "--model", "haiku", "--effort", "medium")

    assert referee_args == [("haiku", "medium")]
    assert open_engine(campaign).settings()["referee"]["model"] == "haiku"


def test_serve_with_a_campaign_folder_and_no_campaign_starts_on_the_library(tmp_path, capsys):
    apps = []

    code = main(
        ["serve", "--campaigns", str(tmp_path / "campaigns"), "--referee", "none"],
        run=lambda app, host, port: apps.append(app),
        lan_ip=lambda: "10.0.0.2",
    )

    assert code == 0
    from fastapi.testclient import TestClient

    with TestClient(apps[0]).websocket_connect("/ws") as ws:
        assert ws.receive_json()["type"] == "library"


def test_serve_needs_a_campaign_or_a_campaign_folder(capsys):
    assert main(["serve"], run=lambda *a, **k: None) == 1
    assert "--campaigns" in capsys.readouterr().err


def test_serve_reads_flextale_tables_from_the_data_folder_main_is_given(tmp_path):
    from fastapi.testclient import TestClient
    from flextale_fakes import DEFAULT_TABLES, MAP, write_tables

    from solo_roll.harness.campaign import create_campaign

    # The server rolls unseeded dice, so every encounter roll must land on a table this test writes.
    quiet = [(1, 20, "No Encounter")]
    tables = {**DEFAULT_TABLES, **{f"{k}-encounter-a": quiet for k in ("hallway", "chamber", "dead-end")}}
    write_tables(tmp_path / "xdg" / "solo-rpg-toolkit" / "flextale", tables)
    campaign = create_campaign(tmp_path / "campaign", ["ose", "flextale"], MAP, "start", [{"name": "Brannoc"}])
    apps = []

    main(
        ["serve", str(campaign), "--referee", "none"],
        run=lambda app, host, port: apps.append(app),
        lan_ip=lambda: "10.0.0.2",
        env={"XDG_DATA_HOME": str(tmp_path / "xdg")},
        home=tmp_path / "home",
    )

    with TestClient(apps[0]).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "area-2"}})
        reply = ws.receive_json()

    assert reply["type"] == "events", reply


def test_each_campaign_the_library_opens_gets_its_own_dice(tmp_path):
    from fastapi.testclient import TestClient

    apps = []
    main(
        ["serve", "--campaigns", str(tmp_path / "campaigns"), "--referee", "none", "--seed", "7"],
        run=lambda app, host, port: apps.append(app),
        lan_ip=lambda: "10.0.0.2",
        env={},
        home=tmp_path / "home",
    )
    abilities = []
    with TestClient(apps[0]).websocket_connect("/ws") as ws:
        ws.receive_json()
        for name in ("First Delve", "Second Delve"):
            ws.send_json({"type": "new_campaign", "name": name, "ruleset": "ose", "generators": []})
            ws.receive_json()
            ws.send_json({"type": "act", "command": {
                "type": "procedure", "name": "create_character",
                "inputs": {"class": "Fighter", "character_name": "Brannoc"}}})
            abilities.append(ws.receive_json()["state"]["party"]["members"][0]["abilities"])

    assert abilities[0] != abilities[1]


def test_a_script_file_sets_the_dice_and_the_scripted_referee_turns(tmp_path):
    import json

    from fastapi.testclient import TestClient

    script = tmp_path / "script.json"
    script.write_text(json.dumps({
        "dice": [3] * 18 + [4],
        "referee": [[{"say": "Welcome."}, {"call": {"tool": "mcp__engine__state", "input": {}}}]],
    }))
    apps = []
    main(
        ["serve", "--campaigns", str(tmp_path / "campaigns"), "--referee", "scripted", "--script", str(script)],
        run=lambda app, host, port: apps.append(app),
        lan_ip=lambda: "10.0.0.2",
        env={},
        home=tmp_path / "home",
    )
    with TestClient(apps[0]).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "new_campaign", "name": "Scripted", "ruleset": "ose", "generators": []})
        ws.receive_json()
        ws.send_json({"type": "act", "command": {
            "type": "procedure", "name": "create_character",
            "inputs": {"class": "Fighter", "character_name": "Brannoc"}}})
        member = ws.receive_json()["state"]["party"]["members"][0]
        ws.send_json({"type": "ask"})
        seen = [ws.receive_json() for _ in range(5)]

    assert member["abilities"]["STR"] == 9
    texts = [m["event"]["text"] for m in seen if m["type"] == "referee" and m["event"]["type"] == "text"]
    assert texts == ["Welcome."]


def test_scripted_referee_needs_a_script(tmp_path, capsys):
    assert main(["serve", "--campaigns", str(tmp_path), "--referee", "scripted"], run=lambda *a, **k: None) == 1
    assert "--script" in capsys.readouterr().err


@pytest.mark.parametrize(
    "content, expected",
    [
        (None, "cannot read"),
        ("{not json", "not valid JSON"),
        ("[]", "JSON object"),
        ('{"dice": "abc"}', "dice"),
        ('{"dice": [1, "x"]}', "dice"),
        ('{"referee": {}}', "referee"),
    ],
)
def test_a_bad_script_file_exits_one_with_a_message(tmp_path, capsys, content, expected):
    script = tmp_path / "script.json"
    if content is not None:
        script.write_text(content)

    code = main(
        ["serve", "--campaigns", str(tmp_path / "c"), "--referee", "scripted", "--script", str(script)],
        run=lambda *a, **k: None, env={}, home=tmp_path,
    )

    assert code == 1
    assert expected in capsys.readouterr().err


def test_the_demo_takes_another_ruleset_by_name(tmp_path):
    assert main(["demo", str(tmp_path / "demo"), "--ruleset", "fake"]) == 0

    engine = open_engine(tmp_path / "demo")
    assert [f["key"] for f in engine.field_specs()["member"]] == ["name", "grit", "pack"]


def test_the_demo_campaign_has_a_staircase_down_to_a_second_map_and_back(tmp_path):
    from solo_roll.harness.mapstate import active_map_id

    main(["demo", str(tmp_path / "demo")])
    engine = open_engine(tmp_path / "demo")
    for step in ("hall", "crypt"):
        engine.act({"type": "move", "to": step})
    [down] = [a for a in engine.available_actions() if "link" in a["command"]]

    engine.act(down["command"])
    [up] = [a for a in engine.available_actions() if "link" in a["command"]]
    engine.act(up["command"])

    assert active_map_id(engine.state()) == "level-1"
    assert party_area(engine.state()) == "crypt"
    assert engine.state()["maps"]["level-2"]["facts"]["dungeon_level"] == 2


def config_env(tmp_path):
    return {"XDG_CONFIG_HOME": str(tmp_path / "config")}


def saved_folder(tmp_path):
    import json

    return json.loads((tmp_path / "config" / "solo-rpg-toolkit" / "harness.json").read_text())["campaigns"]


def library_main(tmp_path, argv, prompt=None, served=None):
    served = [] if served is None else served
    return main(
        argv, run=lambda app, host, port: served.append(app), lan_ip=lambda: "10.0.0.2",
        env=config_env(tmp_path), home=tmp_path / "home", prompt=prompt,
    )


def test_serve_with_campaigns_saves_the_folder_and_a_bare_command_serves_it(tmp_path, capsys):
    campaigns = tmp_path / "mine"

    assert library_main(tmp_path, ["serve", "--campaigns", str(campaigns), "--referee", "none"]) == 0
    assert saved_folder(tmp_path) == str(campaigns)

    assert library_main(tmp_path, ["--referee", "none"]) == 0
    assert capsys.readouterr().out.splitlines()[-1].startswith(f"Harness for {campaigns}:")


def test_a_bare_command_with_nothing_saved_asks_once_makes_the_folder_and_saves_it(tmp_path, capsys):
    questions = []

    def prompt(question):
        questions.append(question)
        return ""

    assert library_main(tmp_path, [], prompt=prompt) == 0
    assert library_main(tmp_path, [], prompt=prompt) == 0

    folder = tmp_path / "home" / "solo-campaigns"
    assert questions == ["Where do you want to keep your campaigns? [~/solo-campaigns] "]
    assert folder.is_dir()
    assert saved_folder(tmp_path) == str(folder)


def test_the_answer_to_the_question_names_the_campaigns_folder(tmp_path):
    assert library_main(tmp_path, ["serve"], prompt=lambda q: "~/games/osr") == 0

    assert saved_folder(tmp_path) == str(tmp_path / "home" / "games" / "osr")
    assert (tmp_path / "home" / "games" / "osr").is_dir()


def test_serve_with_nothing_saved_and_no_terminal_names_the_campaigns_flag(tmp_path, capsys):
    assert library_main(tmp_path, ["serve"], prompt=None) == 1

    assert "--campaigns" in capsys.readouterr().err
    assert not (tmp_path / "config").exists()


def test_a_single_campaign_folder_does_not_change_the_saved_folder(tmp_path):
    library_main(tmp_path, ["serve", "--campaigns", str(tmp_path / "mine"), "--referee", "none"])
    campaign = make_campaign(tmp_path)

    assert library_main(tmp_path, ["serve", str(campaign), "--referee", "none"]) == 0
    assert library_main(tmp_path, [str(campaign), "--referee", "none"]) == 0

    assert saved_folder(tmp_path) == str(tmp_path / "mine")


def test_a_bad_script_does_not_change_the_saved_campaigns_folder(tmp_path, capsys):
    library_main(tmp_path, ["serve", "--campaigns", str(tmp_path / "mine"), "--referee", "none"])

    argv = ["serve", "--campaigns", str(tmp_path / "other"), "--referee", "scripted", "--script", "missing.json"]
    assert library_main(tmp_path, argv) == 1

    assert "missing.json" in capsys.readouterr().err
    assert saved_folder(tmp_path) == str(tmp_path / "mine")


def test_campaigns_that_names_a_file_fails_and_keeps_the_saved_folder(tmp_path, capsys):
    library_main(tmp_path, ["serve", "--campaigns", str(tmp_path / "mine"), "--referee", "none"])
    (tmp_path / "notes.txt").write_text("x")

    assert library_main(tmp_path, ["serve", "--campaigns", str(tmp_path / "notes.txt"), "--referee", "none"]) == 1

    assert "notes.txt" in capsys.readouterr().err
    assert saved_folder(tmp_path) == str(tmp_path / "mine")


def test_an_answer_that_names_a_file_is_an_error(tmp_path, capsys):
    (tmp_path / "notes.txt").write_text("x")

    assert library_main(tmp_path, ["serve"], prompt=lambda q: str(tmp_path / "notes.txt")) == 1

    assert "notes.txt" in capsys.readouterr().err
    assert not (tmp_path / "config").exists()


def test_a_config_folder_that_cannot_be_made_is_an_error(tmp_path, capsys):
    (tmp_path / "config").write_text("not a folder")

    assert library_main(tmp_path, ["serve", "--campaigns", str(tmp_path / "mine"), "--referee", "none"]) == 1

    assert "harness config" in capsys.readouterr().err


def test_serve_with_campaigns_replaces_a_config_that_does_not_parse(tmp_path):
    config = tmp_path / "config" / "solo-rpg-toolkit" / "harness.json"
    config.parent.mkdir(parents=True)
    config.write_text("{ not json")

    assert library_main(tmp_path, ["serve", "--campaigns", str(tmp_path / "mine"), "--referee", "none"]) == 0

    assert saved_folder(tmp_path) == str(tmp_path / "mine")


def _book_rows(app) -> list[str]:
    from fastapi.testclient import TestClient

    with TestClient(app).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "books"})
        return [(row["id"], row["title"]) for row in ws.receive_json()["importers"]]


@pytest.mark.parametrize("flags, rows", [
    ([], [("ose-classic", "OSE Classic Fantasy"), ("ose-advanced", "OSE Advanced Fantasy"),
          ("flextale", "FlexTale QuickStart")]),
    (["--test-importers"], [("ose-classic", "OSE Classic Fantasy"), ("ose-advanced", "OSE Advanced Fantasy"),
                            ("flextale", "FlexTale QuickStart"), ("fake", "Fake Rules")]),
])
def test_serve_gives_the_books_screen_the_ose_rows_and_the_test_row_only_on_request(tmp_path, flags, rows):
    apps = []

    main(
        ["serve", "--campaigns", str(tmp_path / "c"), "--rules", str(tmp_path / "rules"), *flags],
        run=lambda app, host, port: apps.append(app), lan_ip=lambda: "10.0.0.2",
        env={"XDG_CONFIG_HOME": str(tmp_path / "config")}, home=tmp_path,
    )

    assert _book_rows(apps[0]) == rows
