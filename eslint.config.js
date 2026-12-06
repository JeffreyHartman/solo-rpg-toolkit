// The lint rules of the TypeScript packages under packages/. Each block names the Python check in `ruff` or `tests/test_conventions.py`
// that it stands in for; the table in #136 lists them all.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

// The entry points: only these read HOME, the environment or the location of a module, and only these end the
// process. A new binary goes here.
const ENTRY_POINTS = ['packages/server/src/cli.ts', 'packages/server/scripts/*.ts']

const PATH_LOOKUPS = [
  { selector: "MetaProperty[meta.name='import'][property.name='meta']", message: 'import.meta locates a file. Take the path as a parameter, and let an entry point pass it in.' },
  { selector: "MemberExpression[object.name='process'][property.name='env']", message: 'take the value of the environment as a parameter, and let an entry point read it.' },
]

export default tseslint.config(
  { ignores: ['**/node_modules/', 'web/', 'src/', 'tests/', '.venv/', '.worktrees/'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      // ruff F401, F841, B007: unused imports, variables and loop variables. An underscore name is a deliberate drop.
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      // ruff B018, B015: an expression or comparison whose value is thrown away.
      '@typescript-eslint/no-unused-expressions': 'error',
      // ruff B904: an error thrown inside a catch keeps the caught one as its cause.
      'preserve-caught-error': 'error',
      // No Python check: a dropped promise is the TypeScript form of an un-awaited coroutine.
      '@typescript-eslint/no-floating-promises': ['error', {
        allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'describe', 'it', 'suite'] }],
      }],
      // CODING_STANDARDS.md: a helper throws a typed error.
      '@typescript-eslint/only-throw-error': 'error',
      // test_path_lookups_stay_in_allowed_files: helpers take paths and settings as parameters.
      'no-restricted-syntax': ['error', ...PATH_LOOKUPS],
      // test_path_lookups_stay_in_allowed_files and test_only_entry_points_end_the_process.
      'no-restricted-properties': ['error',
        { object: 'os', property: 'homedir', message: 'take the home folder as a parameter.' },
        { object: 'process', property: 'exit', message: 'throw a typed error, and let the entry point turn it into an exit code.' },
        { object: 'process', property: 'abort', message: 'throw a typed error, and let the entry point turn it into an exit code.' },
      ],
      'no-restricted-imports': ['error', {
        paths: [
          { name: 'node:os', importNames: ['homedir'], message: 'take the home folder as a parameter.' },
          { name: 'os', importNames: ['homedir'], message: 'take the home folder as a parameter.' },
          { name: 'node:process', importNames: ['env', 'exit', 'abort'], message: 'only an entry point reads the environment or ends the process.' },
          { name: 'process', importNames: ['env', 'exit', 'abort'], message: 'only an entry point reads the environment or ends the process.' },
        ],
      }],
    },
  },
  {
    // No Python check: a copy of the state keeps the key order of each dict (`pyCopy` in src/python.ts).
    files: ['packages/server/**/*.ts'],
    rules: { 'no-restricted-globals': ['error', { name: 'structuredClone', message: 'use pyCopy, which keeps the key order of a dict.' }] },
  },
  {
    files: ENTRY_POINTS,
    rules: { 'no-restricted-syntax': 'off', 'no-restricted-properties': 'off', 'no-restricted-imports': 'off' },
  },
  {
    // A test reads its data files and the source tree, so it may locate a file. test_only_the_rng_tests_build_random_dice:
    // only the rng test builds seeded dice; every other test injects ScriptedDice with explicit values.
    files: ['packages/*/test/**/*.ts'],
    ignores: ['packages/server/test/rng.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', { selector: "NewExpression[callee.name='RandomDice']", message: 'inject ScriptedDice with explicit values.' }],
    },
  },
  {
    files: ['packages/server/test/rng.test.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['eslint.config.js'],
    ...tseslint.configs.disableTypeChecked,
    rules: { ...tseslint.configs.disableTypeChecked.rules, 'no-restricted-syntax': 'off' },
  },
)
