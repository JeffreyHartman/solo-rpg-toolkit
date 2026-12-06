/**
 * Tests for the records index of the snapshot, `records`. Ported from `tests/test_harness_server_records.py`. The
 * search half of `the search and the records index leave out every secret`, and each test that opens a record or
 * searches, come with #159. The test after a Referee turn comes with #153.
 */
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths } from '../src/campaign.ts'
import { openCampaign } from '../src/engine.ts'
import { makeCampaign, serveApp, tempFolder } from './fixtures.ts'

const OLD_MAG = '---\nname: Old Mag\ntype: npc\n---\n# Old Mag\n\nA ferry keeper. She knows [[Long Hall]].\n'

/** A campaign in a temp folder of `t` with two records, and the temp folder. */
function campaign(t: TestContext): [CampaignPaths, string] {
  const temp = tempFolder(t)
  const paths = new CampaignPaths(makeCampaign(join(temp, 'c')))
  for (const folder of ['NPCs', 'Locations', join('Sessions', 'Raw')]) mkdirSync(join(paths.vault, folder), { recursive: true })
  mkdirSync(paths.referee, { recursive: true })
  writeFileSync(join(paths.vault, 'NPCs', 'Old Mag.md'), OLD_MAG)
  writeFileSync(join(paths.vault, 'Locations', 'Long Hall.md'), '# Long Hall\n\nA cold hall.\n')
  return [paths, temp]
}

/** Write a Referee secret, a raw log, a file outside the vault, and symlinks in the vault to each. */
function secrets(paths: CampaignPaths, temp: string): void {
  const { vault, referee } = paths
  writeFileSync(join(referee, 'Plot.md'), '# Plot\n\nThe ferry keeper lies.\n')
  writeFileSync(join(vault, 'Sessions', 'Raw', 'Session 001.md'), '# Session 001 raw log\n')
  writeFileSync(join(temp, 'Outside.md'), '# Outside\n')
  mkdirSync(join(vault, '.obsidian'))
  writeFileSync(join(vault, '.obsidian', 'Config.md'), '# Config\n')
  symlinkSync(join(referee, 'Plot.md'), join(vault, 'NPCs', 'Linked Plot.md'))
  symlinkSync(join(vault, 'Sessions', 'Raw', 'Session 001.md'), join(vault, 'NPCs', 'Linked Raw.md'))
  symlinkSync(join(temp, 'Outside.md'), join(vault, 'NPCs', 'Linked Outside.md'))
  symlinkSync(referee, join(vault, 'Linked Referee'))
}

test('the search and the records index leave out every secret', async (t) => {
  const [paths, temp] = campaign(t)
  secrets(paths, temp)
  const client = await (await serveApp(t, openCampaign(paths.root))).connect()

  const snapshot = await client.receive()

  assert.ok(snapshot.type === 'snapshot')
  assert.deepEqual(snapshot.records, ['Locations/Long Hall', 'NPCs/Old Mag'])
})
