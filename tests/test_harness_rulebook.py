"""Tests for `Engine.rule_page`: the section of a rule's text that the rules library holds (ADR 0008).

Every rule file here is synthetic text that the test writes.
"""
import pytest
from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import PageNotFoundError
from solo_roll.rng import ScriptedDice

FAKE_BOOK = """# Fake Rules

Front matter of the fake book.

## Pushing On

A synthetic rule: roll a d6 to keep going.

### Pushing Hard

A sub-rule that belongs to Pushing On.

## Resting

A section that the citation does not name.
"""

NO_TEXT = "No local text. See the book."


def write_library(root, files):
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return root


def engine_with(tmp_path, rules_dir, plugins=("fake",), factories=BUILTIN_PLUGINS):
    campaign = create_campaign(tmp_path / "c", list(plugins), HAND_MADE_MAP, "gate", party=[{"name": "Wren"}])
    return open_campaign(campaign, ScriptedDice([]), factories, rules_dir=rules_dir)


def test_a_rule_page_holds_only_the_section_that_the_rule_names(tmp_path):
    library = write_library(tmp_path / "rules", {"fake/fake.md": FAKE_BOOK})

    page = engine_with(tmp_path, library).rule_page("fake.push")

    assert page["text"] == (
        "## Pushing On\n\nA synthetic rule: roll a d6 to keep going.\n\n"
        "### Pushing Hard\n\nA sub-rule that belongs to Pushing On."
    )
    assert (page["source"], page["key"], page["book"], page["section"], page["pages"]) == (
        "rule", "fake.push", "Fake Rules", "Pushing On", "3")
    assert "message" not in page


def test_a_heading_inside_a_code_fence_does_not_start_or_end_the_section(tmp_path):
    text = "```\n## Pushing On\n```\n\n## Pushing On\n\n```\n## Not a heading\n```\nStill the rule.\n\n## Next\n"
    library = write_library(tmp_path / "rules", {"fake/fake.md": text})

    page = engine_with(tmp_path, library).rule_page("fake.push")

    assert page["text"] == "## Pushing On\n\n```\n## Not a heading\n```\nStill the rule."


@pytest.mark.parametrize("files", [
    {},
    {"fake/other.md": FAKE_BOOK},
    {"fake/fake.md": "# Fake Rules\n\n## Resting\n\nNo pushing here.\n"},
    {"fake.md": FAKE_BOOK},
], ids=["empty library", "file missing", "heading missing", "file outside the plugin folder"])
def test_with_no_local_text_the_page_names_the_book_section_and_pages_with_the_message(tmp_path, files):
    library = write_library(tmp_path / "rules", files)

    page = engine_with(tmp_path, library).rule_page("fake.push")

    assert page["text"] is None
    assert page["message"] == NO_TEXT
    assert (page["book"], page["section"], page["pages"]) == ("Fake Rules", "Pushing On", "3")


def test_with_no_rules_library_at_all_every_book_rule_has_no_local_text(tmp_path):
    page = engine_with(tmp_path, None).rule_page("fake.push")

    assert page["text"] is None
    assert page["message"] == NO_TEXT


def test_a_page_with_no_local_text_names_the_folder_where_the_plugin_text_goes(tmp_path):
    library = write_library(tmp_path / "rules", {})

    page = engine_with(tmp_path, library).rule_page("fake.push")

    assert page["folder"] == str(library / "fake")


def test_a_page_with_local_text_has_no_folder(tmp_path):
    library = write_library(tmp_path / "rules", {"fake/fake.md": FAKE_BOOK})

    assert "folder" not in engine_with(tmp_path, library).rule_page("fake.push")


class EscapingPlugin:
    """A generator whose rule files point out of its folder in the rules library."""

    name = "escaping"
    kind = "generator"

    def register(self, registry):
        rule = {"book": "Test Book", "section": "Secret", "pages": "1", "heading": "Secret"}
        registry.add_rules({
            "escape.up": {**rule, "file": "../fake/fake.md"},
            "escape.out": {**rule, "file": "../../secret.md"},
            "escape.absolute": {**rule, "file": str(EscapingPlugin.absolute)},
        })

    absolute = None


@pytest.mark.parametrize("key", ["escape.up", "escape.out", "escape.absolute"])
def test_a_rule_file_outside_the_plugin_folder_of_the_library_is_never_read(tmp_path, key):
    secret = "# Secret\n\nThe Referee's plans.\n"
    library = write_library(tmp_path / "rules", {"fake/fake.md": "## Secret\n\nAnother plugin's text.\n"})
    (tmp_path / "secret.md").write_text(secret)
    EscapingPlugin.absolute = tmp_path / "secret.md"
    engine = engine_with(tmp_path, library, ("fake", "escaping"), {**BUILTIN_PLUGINS, "escaping": EscapingPlugin})

    page = engine.rule_page(key)

    assert page["text"] is None
    assert page["message"] == NO_TEXT


def test_a_rule_file_that_links_out_of_the_library_is_never_read(tmp_path):
    (tmp_path / "secret.md").write_text("## Pushing On\n\nThe Referee's plans.\n")
    library = write_library(tmp_path / "rules", {})
    (library / "fake").mkdir(parents=True)
    (library / "fake" / "fake.md").symlink_to(tmp_path / "secret.md")

    page = engine_with(tmp_path, library).rule_page("fake.push")

    assert page["text"] is None


def test_a_toolkit_procedure_shows_its_about_text_and_the_book_rules_that_it_uses(tmp_path):
    engine = engine_with(tmp_path, None, ("ose",))

    page = engine.rule_page("ose.wandering_check")

    assert page["pages"] is None
    assert page["text"].startswith("Every few dungeon turns")
    assert page["uses"] == [{"rule": "ose.wandering_monsters", "book": engine.rule_page("ose.wandering_monsters")["book"],
                             "section": "Wandering Monsters", "pages": "13"}]
    assert "message" not in page


def test_an_unknown_rule_key_is_refused(tmp_path):
    with pytest.raises(PageNotFoundError, match="no rule 'fake.nothing'"):
        engine_with(tmp_path, None).rule_page("fake.nothing")


REPEATED = """# Hazards

## Wandering Monsters

Early text.

<!-- page 13 -->

## Wandering Monsters

Cited text.

## Next

Other.
"""


def test_a_repeated_heading_resolves_to_the_one_on_the_cited_page():
    from solo_roll.harness.rulebook import section
    assert section(REPEATED, "Wandering Monsters", "13") == "## Wandering Monsters\n\nCited text."


def test_a_page_range_matches_any_page_in_it():
    from solo_roll.harness.rulebook import section
    assert section(REPEATED, "Wandering Monsters", "12-14") == "## Wandering Monsters\n\nCited text."


def test_a_cited_page_with_no_such_heading_falls_back_to_the_first_match():
    from solo_roll.harness.rulebook import section
    assert section(REPEATED, "Wandering Monsters", "40") == "## Wandering Monsters\n\nEarly text."


def test_text_with_no_page_markers_resolves_to_the_first_match():
    from solo_roll.harness.rulebook import section
    plain = REPEATED.replace("<!-- page 13 -->\n\n", "")
    assert section(plain, "Wandering Monsters", "13") == "## Wandering Monsters\n\nEarly text."


def test_page_markers_are_not_part_of_the_section_text():
    from solo_roll.harness.rulebook import section
    assert section(REPEATED, "Hazards") is not None
    assert "<!--" not in section(REPEATED, "Hazards")
