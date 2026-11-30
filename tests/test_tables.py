import json
from pathlib import Path

import pytest

from solo_roll.rng import ScriptedDice
from solo_roll.tables import (
    TableDataError,
    TableNotFoundError,
    load_table,
    roll_table,
)



def _write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload))


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    root = tmp_path / "data"
    (root / "tables").mkdir(parents=True)
    return root


def test_load_flat_table(data_dir: Path):
    _write_json(
        data_dir / "tables" / "sample.json",
        {
            "name": "sample",
            "display_name": "Sample",
            "dice": "d4",
            "source": "test",
            "entries": ["a", "b", "c", "d"],
        },
    )
    table = load_table("sample", data_dir)
    assert table["name"] == "sample"
    assert table["entries"] == ["a", "b", "c", "d"]
    assert table["dice"] == "d4"


def test_roll_table_names_the_rule_key_that_the_table_cites(data_dir: Path):
    _write_json(
        data_dir / "tables" / "ruled.json",
        {"name": "ruled", "dice": "d2", "rule": "test.toss", "entries": ["a", "b"]},
    )
    _write_json(data_dir / "tables" / "unruled.json", {"name": "unruled", "dice": "d2", "entries": ["a", "b"]})

    assert roll_table("ruled", data_dir, ScriptedDice([1]))["rule"] == "test.toss"
    assert "rule" not in roll_table("unruled", data_dir, ScriptedDice([1]))


def test_load_table_non_string_rule_raises(data_dir: Path):
    _write_json(data_dir / "tables" / "badrule.json", {"name": "badrule", "dice": "d2", "rule": 7, "entries": ["a", "b"]})

    with pytest.raises(TableDataError, match="'rule' must be a string"):
        load_table("badrule", data_dir)


def test_load_table_with_description(data_dir: Path):
    _write_json(
        data_dir / "tables" / "described.json",
        {
            "name": "described",
            "dice": "d4",
            "description": "A handy one-line summary.",
            "entries": ["a", "b", "c", "d"],
        },
    )
    table = load_table("described", data_dir)
    assert table["description"] == "A handy one-line summary."


def test_load_table_without_description(data_dir: Path):
    _write_json(
        data_dir / "tables" / "undescribed.json",
        {
            "name": "undescribed",
            "dice": "d4",
            "entries": ["a", "b", "c", "d"],
        },
    )
    table = load_table("undescribed", data_dir)
    assert "description" not in table or table.get("description") is None


def test_load_table_non_string_description_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "baddesc.json",
        {
            "name": "baddesc",
            "dice": "d4",
            "description": 42,
            "entries": ["a", "b", "c", "d"],
        },
    )
    with pytest.raises(TableDataError):
        load_table("baddesc", data_dir)


def test_load_nested_table(data_dir: Path):
    _write_json(
        data_dir / "tables" / "nested" / "child.json",
        {"name": "child", "dice": "d4", "entries": ["w", "x", "y", "z"]},
    )
    table = load_table("nested/child", data_dir)
    assert table["name"] == "child"


def test_flat_table_entry_count_mismatch_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "bad.json",
        {"name": "bad", "dice": "d6", "entries": ["only", "three", "entries"]},
    )
    with pytest.raises(TableDataError):
        load_table("bad", data_dir)


def test_ranged_table_loads_and_validates_coverage(data_dir: Path):
    _write_json(
        data_dir / "tables" / "ranged.json",
        {
            "name": "ranged",
            "dice": "d10",
            "ranges": [
                {"min": 1, "max": 3, "result": "low"},
                {"min": 4, "max": 7, "result": "mid"},
                {"min": 8, "max": 10, "result": "high"},
            ],
        },
    )
    table = load_table("ranged", data_dir)
    assert len(table["ranges"]) == 3


def test_ranged_table_gap_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "gap.json",
        {
            "name": "gap",
            "dice": "d10",
            "ranges": [
                {"min": 1, "max": 3, "result": "low"},
                {"min": 5, "max": 10, "result": "high"},  # missing 4
            ],
        },
    )
    with pytest.raises(TableDataError):
        load_table("gap", data_dir)


def test_ranged_table_overlap_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "overlap.json",
        {
            "name": "overlap",
            "dice": "d10",
            "ranges": [
                {"min": 1, "max": 5, "result": "low"},
                {"min": 5, "max": 10, "result": "high"},  # 5 in both
            ],
        },
    )
    with pytest.raises(TableDataError):
        load_table("overlap", data_dir)


def test_table_with_both_entries_and_ranges_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "both.json",
        {
            "name": "both",
            "dice": "d4",
            "entries": ["a", "b", "c", "d"],
            "ranges": [{"min": 1, "max": 4, "result": "x"}],
        },
    )
    with pytest.raises(TableDataError):
        load_table("both", data_dir)


def test_unknown_table_raises(data_dir: Path):
    with pytest.raises(TableNotFoundError):
        load_table("missing", data_dir)


def test_roll_table_flat_returns_index_and_result(data_dir: Path, scripted_dice):
    _write_json(
        data_dir / "tables" / "sample.json",
        {"name": "sample", "dice": "d4", "entries": ["a", "b", "c", "d"]},
    )
    result = roll_table("sample", data_dir, scripted_dice([3]))
    assert result["table"] == "sample"
    assert result["dice"] == "d4"
    assert result["roll"] == 3
    assert result["result"] == "c"


def test_roll_table_flat_edge_positions(data_dir: Path, scripted_dice):
    _write_json(
        data_dir / "tables" / "sample.json",
        {"name": "sample", "dice": "d4", "entries": ["a", "b", "c", "d"]},
    )
    assert roll_table("sample", data_dir, scripted_dice([1]))["result"] == "a"
    assert roll_table("sample", data_dir, scripted_dice([4]))["result"] == "d"


def test_dice_faces_is_complete():
    from solo_roll.tables import DICE_FACES
    expected_dice = {"d4", "d6", "d8", "d10", "d12", "d20", "d100"}
    assert set(DICE_FACES.keys()) == expected_dice
    for key, faces in DICE_FACES.items():
        assert int(key[1:]) == faces


def test_ranged_table_missing_result_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "noResult.json",
        {
            "name": "noResult",
            "dice": "d4",
            "ranges": [{"min": 1, "max": 4}],  # missing result
        },
    )
    with pytest.raises(TableDataError):
        load_table("noResult", data_dir)


def test_non_dict_json_raises(data_dir: Path):
    (data_dir / "tables" / "array.json").write_text("[1, 2, 3]")
    with pytest.raises(TableDataError):
        load_table("array", data_dir)


def test_table_missing_name_raises(data_dir: Path):
    _write_json(
        data_dir / "tables" / "noName.json",
        {"dice": "d4", "entries": ["a", "b", "c", "d"]},  # no "name"
    )
    with pytest.raises(TableDataError):
        load_table("noName", data_dir)


def test_roll_table_ranged_returns_correct_result(data_dir: Path, scripted_dice):
    _write_json(
        data_dir / "tables" / "ranged.json",
        {
            "name": "ranged",
            "dice": "d10",
            "ranges": [
                {"min": 1, "max": 3, "result": "low"},
                {"min": 4, "max": 7, "result": "mid"},
                {"min": 8, "max": 10, "result": "high"},
            ],
        },
    )
    # Roll 5 should land in "mid" band
    result = roll_table("ranged", data_dir, scripted_dice([5]))
    assert result["roll"] == 5
    assert result["result"] == "mid"
    # Roll 1 = "low", roll 10 = "high"
    assert roll_table("ranged", data_dir, scripted_dice([1]))["result"] == "low"
    assert roll_table("ranged", data_dir, scripted_dice([10]))["result"] == "high"


def test_all_shipped_tables_load_from_real_data():
    from solo_roll import DEFAULT_DATA_DIR
    tables_root = DEFAULT_DATA_DIR / "tables"
    json_files = sorted(tables_root.rglob("*.json"))
    assert len(json_files) >= 49, f"expected at least 49 shipped tables, found {len(json_files)}"
    for path in json_files:
        rel_name = path.relative_to(tables_root).with_suffix("").as_posix()
        table = load_table(rel_name, DEFAULT_DATA_DIR)
        assert "entries" in table or "ranges" in table


def test_all_shipped_tables_have_description():
    from solo_roll import DEFAULT_DATA_DIR
    tables_root = DEFAULT_DATA_DIR / "tables"
    json_files = sorted(tables_root.rglob("*.json"))
    missing: list[str] = []
    for path in json_files:
        rel_name = path.relative_to(tables_root).with_suffix("").as_posix()
        table = load_table(rel_name, DEFAULT_DATA_DIR)
        desc = table.get("description")
        if not isinstance(desc, str) or not desc.strip():
            missing.append(rel_name)
    assert not missing, f"tables missing description: {missing}"
