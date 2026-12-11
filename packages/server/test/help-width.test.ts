/**
 * Tests that `solo-harness`, `solo-ose-import` and `solo-flextale-import` wrap their usage and help at the width that
 * argparse takes: `COLUMNS`, else the terminal width, minus 2.
 *
 * The expected texts are the output of Python 3.12's argparse for the Python CLIs at `COLUMNS=60`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { main as flextaleMain } from '../src/flextale-import.ts'
import { main as harnessMain, type MainDeps } from '../src/main.ts'
import { main as oseMain } from '../src/ose-import/cli.ts'

const TOP = `usage: solo-harness [-h] {serve,demo} ...

With no subcommand, runs serve.

positional arguments:
  {serve,demo}
    serve       serve a campaign on the LAN (the default
                subcommand)
    demo        create a campaign with a small hand-made
                map

options:
  -h, --help    show this help message and exit`

const SERVE = `usage: solo-harness serve [-h] [--campaigns CAMPAIGNS]
                          [--port PORT] [--seed SEED]
                          [--web-dist WEB_DIST]
                          [--referee {sdk,none,scripted}]
                          [--script SCRIPT]
                          [--rules RULES] [--model MODEL]
                          [--effort EFFORT]
                          [campaign]

Serve one campaign folder, or a folder of campaigns. With
neither, serve the saved campaigns folder; with none
saved, ask for one in a terminal and save it.

positional arguments:
  campaign              a campaign folder to open at
                        start; it does not change the
                        saved campaigns folder

options:
  -h, --help            show this help message and exit
  --campaigns CAMPAIGNS
                        a folder of campaigns: the browser
                        can create and open campaigns in
                        it. It is saved as the default for
                        the next serve, in
                        $XDG_CONFIG_HOME/solo-rpg-
                        toolkit/harness.json (default:
                        ~/.config/solo-rpg-
                        toolkit/harness.json)
  --port PORT           port to serve on (default: the
                        first free port from 8765 up)
  --seed SEED           seed for the dice; each opened
                        campaign draws its own dice seed
                        from it
  --web-dist WEB_DIST   built web app folder (default:
                        web/dist in this checkout)
  --referee {sdk,none,scripted}
                        sdk: Claude through the Agent SDK
                        on your plan; none: no Referee;
                        scripted: the turns of --script,
                        for tests
  --script SCRIPT       JSON {"dice": [...], "referee":
                        [[{"say": text} | {"call": {tool,
                        input}} | {"pause": seconds} |
                        {"fail": error}, ...], ...]}:
                        fixed dice for every campaign, and
                        one list of steps per Referee turn
  --rules RULES         the rules library: one folder of
                        markdown for each plugin (default:
                        $XDG_DATA_HOME/solo-rpg-
                        toolkit/rules, or
                        ~/.local/share/solo-rpg-
                        toolkit/rules)
  --model MODEL         set the campaign's Referee model
                        (default: keep it)
  --effort EFFORT       set the campaign's Referee effort
                        (default: keep it)`

const DEMO = `usage: solo-harness demo [-h] [--ruleset RULESET] campaign

positional arguments:
  campaign

options:
  -h, --help         show this help message and exit
  --ruleset RULESET  the ruleset by name (default: ose,
                     with the FlexTale generator)`

const SERVE_ERROR = `usage: solo-harness serve [-h] [--campaigns CAMPAIGNS]
                          [--port PORT] [--seed SEED]
                          [--web-dist WEB_DIST]
                          [--referee {sdk,none,scripted}]
                          [--script SCRIPT]
                          [--rules RULES] [--model MODEL]
                          [--effort EFFORT]
                          [campaign]
solo-harness serve: error: argument --port: invalid int value: 'x'`

const DEMO_ERROR = `usage: solo-harness demo [-h] [--ruleset RULESET] campaign
solo-harness demo: error: the following arguments are required: campaign`

const OSE = `usage: solo-ose-import [-h] [--out OUT] path [path ...]

Write the rules library text of your Old-School Essentials
booklets and tomes from your PDFs.

positional arguments:
  path        a booklet or tome PDF, or a folder that is
              searched with its subfolders for them

options:
  -h, --help  show this help message and exit
  --out OUT   rules library folder (default:
              $XDG_DATA_HOME/solo-rpg-toolkit/rules); the
              text goes to <out>/ose/`

const FLEXTALE = `usage: solo-flextale-import [-h] [--overrides OVERRIDES]
                            pdf [out]

Write the FlexTale QuickStart tables from your PDF as
table JSON.

positional arguments:
  pdf                   path to the FlexTale Solo
                        Adventuring Toolkit PDF
  out                   output data folder (default:
                        $XDG_DATA_HOME/solo-rpg-
                        toolkit/flextale)

options:
  -h, --help            show this help message and exit
  --overrides OVERRIDES
                        JSON file of corrections for the
                        book's range errors (default:
                        <out>/overrides.json if present)`
async function harness(argv: string[], env: Record<string, string>, columns?: number) {
  const out: string[] = []
  const err: string[] = []
  const deps: MainDeps = {
    repo: '/repo',
    run: () => Promise.resolve(),
    lanIp: () => Promise.resolve('10.0.0.2'),
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    env,
    home: '/home/nobody',
    cwd: '/nonexistent-cwd',
    ...(columns === undefined ? {} : { columns }),
  }
  const code = await harnessMain(argv, deps)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

for (const [argv, want] of [[['-h'], TOP], [['serve', '-h'], SERVE], [['demo', '-h'], DEMO]] as const) {
  test(`solo-harness ${argv.join(' ')} wraps its help at COLUMNS minus 2`, async () => {
    assert.deepEqual(await harness([...argv], { COLUMNS: '60' }), { code: 0, out: want, err: '' })
  })
}

test('solo-harness wraps its help at the terminal width minus 2 when COLUMNS is not set', async () => {
  assert.deepEqual(await harness(['serve', '-h'], {}, 60), { code: 0, out: SERVE, err: '' })
})

test('COLUMNS goes before the terminal width, as in shutil.get_terminal_size', async () => {
  assert.deepEqual(await harness(['serve', '-h'], { COLUMNS: '60' }, 200), { code: 0, out: SERVE, err: '' })
})

for (const [argv, want] of [[['serve', '--port', 'x'], SERVE_ERROR], [['demo'], DEMO_ERROR]] as const) {
  test(`solo-harness ${argv.join(' ')} wraps the usage of its error at COLUMNS minus 2`, async () => {
    assert.deepEqual(await harness([...argv], { COLUMNS: '60' }), { code: 2, out: '', err: want })
  })
}

test('solo-ose-import -h wraps its help at COLUMNS minus 2', async () => {
  const out: string[] = []
  const code = await oseMain(['-h'], { env: { COLUMNS: '60' }, home: '/nonexistent-home', stdout: (line) => out.push(line), stderr: () => {} })
  assert.equal(code, 0)
  assert.equal(out.join('\n'), OSE)
})

test('solo-flextale-import -h wraps its help at COLUMNS minus 2', async () => {
  const out: string[] = []
  const code = await flextaleMain(['-h'], { env: { COLUMNS: '60' }, home: '/nonexistent-home', stdout: (line) => out.push(line), stderr: () => {} })
  assert.equal(code, 0)
  assert.equal(out.join('\n'), FLEXTALE)
})
