/** Tests for `parseCoinSlot`, the reader shared by the coin roll and the import check. Ported from `tests/test_coins.py`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCoinSlot } from '../src/coins.ts'

const CASES: [string, number, [number, number, number] | null][] = [
  ['1d4 gp / 2d6 x 10 gp', 0, [1, 4, 1]],
  ['1d4 gp / 2d6 x 10 gp', 1, [2, 6, 10]],
  ['1d4 gp / 2d6 x 10 gp', 2, null],
  ['2d6x10', 0, [2, 6, 10]],
  ['2d6 x10 gp', 0, [2, 6, 10]],
  ['2d6 x 10', 0, [2, 6, 10]],
  ['1d4 x 2k', 0, [1, 4, 2000]],
  ['1d4x2k gp', 0, [1, 4, 2000]],
  ['3d4', 0, [3, 4, 1]],
  ['Some prose.', 0, null],
  ['Reroll twice', 0, null],
  ['1d4 gp / many', 1, null],
  // Python's `\d` and `\s` are Unicode, and `str.strip` drops Unicode spaces.
  ['٢d٦ x 10 gp', 0, [2, 6, 10]],
  ['1d4 gp / 2d6', 1, [2, 6, 1]],
]

for (const [result, index, expected] of CASES) {
  test(`parse coin slot [${result}-${index}]`, () => {
    assert.deepEqual(parseCoinSlot(result, index), expected)
  })
}
