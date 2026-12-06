// Lint rules of the slice; each block names the Python check it stands in for (`ruff` with F and B, `tests/test_conventions.py`).
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

const ENTRY_POINTS = ['src/cli.ts', 'src/referee-run.ts']

export default tseslint.config(
  { ignores: ['node_modules/'] },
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
      // Python has no promises; a dropped promise is the TypeScript form of an un-awaited coroutine.
      '@typescript-eslint/no-floating-promises': ['error', {
        allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'describe', 'it'] }],
      }],
      // No Python check: an SDK callback is async by contract even when it awaits nothing.
      '@typescript-eslint/require-await': 'off',
      // CODING_STANDARDS.md: a helper throws a typed error.
      '@typescript-eslint/only-throw-error': 'error',
      // test_path_lookups_stay_in_allowed_files: helpers take paths as parameters.
      'no-restricted-syntax': ['error',
        { selector: "MetaProperty[meta.name='import'][property.name='meta']", message: 'import.meta locates a file; take the path as a parameter, and let an entry point pass it in.' },
        { selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name='HOME']", message: 'take the home folder as a parameter.' },
      ],
      // test_path_lookups_stay_in_allowed_files and test_only_entry_points_end_the_process.
      'no-restricted-properties': ['error',
        { object: 'os', property: 'homedir', message: 'take the home folder as a parameter.' },
        { object: 'process', property: 'exit', message: 'throw a typed error, and let the entry point turn it into an exit code.' },
      ],
      'no-restricted-imports': ['error', { paths: [{ name: 'node:os', importNames: ['homedir'], message: 'take the home folder as a parameter.' }] }],
    },
  },
  {
    // The allowed lists of the same two convention tests: the entry points.
    files: ENTRY_POINTS,
    rules: { 'no-restricted-syntax': 'off', 'no-restricted-properties': 'off', 'no-restricted-imports': 'off' },
  },
  {
    // test_only_the_rng_tests_build_random_dice. The slice ports no dice, so this rule guards the full port.
    files: ['test/**/*.ts'],
    ignores: ['test/rng.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', { selector: "NewExpression[callee.name='RandomDice']", message: 'inject ScriptedDice with explicit values.' }],
    },
  },
  {
    files: ['eslint.config.js'],
    ...tseslint.configs.disableTypeChecked,
    rules: { ...tseslint.configs.disableTypeChecked.rules, 'no-restricted-syntax': 'off' },
  },
)
