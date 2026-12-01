"""Tests for `records.record_page`: which wiki link targets the markdown panel refuses."""
import pytest

from solo_roll.harness.errors import PageNotFoundError
from solo_roll.harness.records import record_page


@pytest.mark.parametrize("target", ["Nobody", "NPCs/Nobody", "Plot"])
def test_a_missing_record_or_one_in_the_referee_folder_is_not_found(tmp_path, target):
    vault, referee = tmp_path / "vault", tmp_path / "referee"
    (vault / "NPCs").mkdir(parents=True)
    referee.mkdir()
    (referee / "Plot.md").write_text("The secret.")
    (vault / "Plot.md").symlink_to(referee / "Plot.md")

    with pytest.raises(PageNotFoundError, match=f"no record '{target}'"):
        record_page(vault, referee, target)
