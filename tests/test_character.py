"""Tests for `solo_roll.character`: `roll_character` scores, hit points and class
minimums, and `CharacterError` for a bad class or ability score."""
import pytest

from solo_roll.character import CharacterError, ability_modifier, roll_character
from solo_roll.rng import ScriptedDice


def test_ability_modifier_rejects_a_score_off_the_table():
    with pytest.raises(CharacterError, match="out of range: 25"):
        ability_modifier(25)

class TestCharacter:
    def test_rolls_six_scores_in_order(self):
        rolled = roll_character(ScriptedDice([3, 3, 3] * 6 + [5]))
        assert list(rolled["abilities"]) == ["STR", "INT", "WIS", "DEX", "CON", "CHA"]
        assert rolled["abilities"]["STR"] == 9

    def test_three_dice_per_score(self):
        rolled = roll_character(ScriptedDice([1, 2, 3, 4, 5, 6, 1, 1, 1, 6, 6, 6, 2, 2, 2, 3, 3, 3, 4]))
        assert rolled["abilities"]["STR"] == 6
        assert rolled["abilities"]["INT"] == 15
        assert rolled["abilities"]["WIS"] == 3
        assert rolled["abilities"]["CON"] == 6

    def test_hit_points_use_the_class_hit_die(self):
        rolled = roll_character(ScriptedDice([3] * 18 + [7]), character_class="Fighter")
        assert rolled["hit_die"] == "d8"
        assert rolled["hit_points"] == 7

    def test_hit_points_never_below_one(self):
        rolled = roll_character(ScriptedDice([1, 1, 1] + [3] * 15 + [1]), character_class="Magic-User")
        assert rolled["hit_points"] >= 1

    def test_constitution_modifies_hit_points(self):
        # CON 18 is +3 in OSE.
        dice = ScriptedDice([3] * 12 + [6, 6, 6] + [3] * 3 + [4])
        rolled = roll_character(dice, character_class="Fighter")
        assert rolled["abilities"]["CON"] == 18
        assert rolled["hit_points"] == 7

    def test_rejects_unknown_class(self):
        with pytest.raises(CharacterError):
            roll_character(ScriptedDice([3] * 19), character_class="Warlock")


class TestClassRequirements:
    """`roll_character` reports `eligible` and `unmet_requirements` against the
    class minimums of OSE. Audit finding 19."""

    def rolled(self, scores, cls):
        dice = [d for score in scores for d in (score // 3,) * 3]
        return roll_character(ScriptedDice(dice + [1]), character_class=cls)

    def test_dwarf_with_low_con_is_not_eligible(self):
        out = self.rolled([10, 10, 10, 10, 6, 10], "Dwarf")
        assert out["eligible"] is False
        assert out["unmet_requirements"] == ["CON 9 (rolled 6)"]

    def test_dwarf_meeting_the_minimum_is_eligible(self):
        out = self.rolled([10, 10, 10, 10, 9, 10], "Dwarf")
        assert out["eligible"] is True and out["unmet_requirements"] == []

    def test_halfling_needs_both_con_and_dex(self):
        out = self.rolled([10, 10, 10, 6, 6, 10], "Halfling")
        assert len(out["unmet_requirements"]) == 2

    def test_fighter_has_no_minimums(self):
        assert self.rolled([3, 3, 3, 3, 3, 3], "Fighter")["eligible"] is True

    def test_int_is_not_given_a_modifier(self):
        out = self.rolled([10, 6, 10, 10, 10, 10], "Fighter")
        assert "INT" not in out["modifiers"]
        assert out["modifiers"]["STR"] == 0
