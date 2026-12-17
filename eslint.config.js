// The lint rules of the TypeScript packages under packages/ and the server parts under plugins/. Each block names the
// Python check of `ruff` or the convention test that it stands in for; the table in #136 lists them all.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

// The entry points: only these read HOME, the environment or the location of a module, and only these end the
// process. A new binary goes here.
export const ENTRY_POINTS = ['packages/server/src/cli.ts', 'packages/server/src/ose-import-cli.ts', 'packages/server/src/flextale-import-cli.ts']

const PATH_LOOKUPS = [
  { selector: "MetaProperty[meta.name='import'][property.name='meta']", message: 'import.meta locates a file. Take the path as a parameter, and let an entry point pass it in.' },
  { selector: "MemberExpression[object.name='process'][property.name='env']", message: 'take the value of the environment as a parameter, and let an entry point read it.' },
  { selector: "MemberExpression[object.name='process'][property.value='env']", message: 'take the value of the environment as a parameter, and let an entry point read it.' },
  { selector: "VariableDeclarator[init.name='process'] > ObjectPattern", message: 'take the value of the environment as a parameter, and let an entry point read it.' },
  { selector: "MemberExpression[object.name='globalThis'][property.name='process']", message: 'only an entry point reads the process.' },
  { selector: "AssignmentExpression[left.object.name='process'][left.property.name='exitCode']", message: 'throw a typed error, and let the entry point turn it into an exit code.' },
]

// test_path_lookups_stay_in_allowed_files and test_only_entry_points_end_the_process.
const RESTRICTED_PROPERTIES = [
  { object: 'os', property: 'homedir', message: 'take the home folder as a parameter.' },
  { object: 'process', property: 'exit', message: 'throw a typed error, and let the entry point turn it into an exit code.' },
  { object: 'process', property: 'abort', message: 'throw a typed error, and let the entry point turn it into an exit code.' },
  { object: 'process', property: 'kill', message: 'only an entry point ends the process.' },
]

// A helper takes the working folder as a parameter. A test can change and read it, to test a relative path.
const WORKING_FOLDER = { object: 'process', property: 'cwd', message: 'take the working folder as a parameter, and let an entry point pass it in.' }

/** The imports that only an entry point uses: `homedir`, and the named exports `processNames` of `node:process`. */
function restrictedImports(processNames) {
  const processMessage = 'only an entry point reads the environment or the working folder, or ends the process.'
  return [
    { name: 'node:os', importNames: ['homedir'], message: 'take the home folder as a parameter.' },
    { name: 'os', importNames: ['homedir'], message: 'take the home folder as a parameter.' },
    { name: 'node:process', importNames: processNames, message: processMessage },
    { name: 'process', importNames: processNames, message: processMessage },
  ]
}

// No Python check: JSON.parse and Object.fromEntries make a plain object, which puts integer-like keys first, and
// structuredClone throws on a PyDict. The rule for dicts is in packages/server/README.md.
const PARSE = { object: 'JSON', property: 'parse', message: 'read JSON with loads of src/python.ts, which keeps the key order.' }
const COPIES = [
  { object: 'Object', property: 'fromEntries', message: 'build a dict with pyDict of src/python.ts.' },
  { object: 'globalThis', property: 'structuredClone', message: 'copy with pyCopy of src/python.ts.' },
]

// test_only_the_rng_tests_build_random_dice: a RandomDice built by name, through a namespace import, or under an alias.
const RANDOM_DICE_MESSAGE = 'inject ScriptedDice with explicit values.'
const RANDOM_DICE = [
  { selector: "NewExpression[callee.name='RandomDice']", message: RANDOM_DICE_MESSAGE },
  { selector: "NewExpression[callee.property.name='RandomDice']", message: RANDOM_DICE_MESSAGE },
  { selector: "ImportSpecifier[imported.name='RandomDice']", message: RANDOM_DICE_MESSAGE },
]

/** True for a type that is a PyDict of src/python.ts, or a union that holds one. */
function isPyDict(type) {
  const parts = type.isUnion() ? type.types : [type]
  return parts.some((part) => part.getProperties().some((p) => p.getName().startsWith('__@DICT@')))
}

// A spread of a PyDict, an object rest of one, or a copy of one with Object.assign into a new object, makes a plain
// object. The rest keeps the brand in its type, so tsc does not refuse it.
const keepOrder = {
  meta: { type: 'problem', messages: { copy: 'this copy of a PyDict puts integer-like keys first. Copy it with pyCopy, or set its keys on a pyDict.' } },
  create(context) {
    const services = context.sourceCode.parserServices
    const check = (node) => {
      if (isPyDict(services.getTypeAtLocation(node))) context.report({ node, messageId: 'copy' })
    }
    return {
      'ObjectExpression > SpreadElement': (node) => check(node.argument),
      'ObjectPattern > RestElement': (node) => check(node.parent),
      // The pattern of an assignment has the type of its target, so the check reads the assigned value.
      "AssignmentExpression[left.type='ObjectPattern']": (node) => {
        if (node.left.properties.some((p) => p.type === 'RestElement')) check(node.right)
      },
      "CallExpression[callee.object.name='Object'][callee.property.name='assign']": (node) => {
        if (node.arguments[0]?.type === 'ObjectExpression') node.arguments.slice(1).forEach(check)
      },
    }
  },
}

export default tseslint.config(
  // The web part of a plugin is web app code: `npm run check --workspace web` checks it, as it checks web/.
  { ignores: ['**/node_modules/', 'web/', 'plugins/*/web/', '.worktrees/', '.claude/'] },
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
      // CODING_STANDARDS.md: a helper throws a typed error. This rule refuses a thrown value that is not an Error; it allows a plain Error.
      '@typescript-eslint/only-throw-error': 'error',
      // test_path_lookups_stay_in_allowed_files: helpers take paths and settings as parameters.
      'no-restricted-syntax': ['error', ...PATH_LOOKUPS],
      // test_path_lookups_stay_in_allowed_files and test_only_entry_points_end_the_process.
      'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES],
      'no-restricted-imports': ['error', { paths: restrictedImports(['env', 'exit', 'abort']) }],
    },
  },
  {
    files: ['packages/server/**/*.ts', 'plugins/*/server/**/*.ts'],
    plugins: { pydict: { rules: { 'keep-order': keepOrder } } },
    rules: {
      'no-restricted-globals': ['error', { name: 'structuredClone', message: 'copy with pyCopy of src/python.ts.' }],
      'pydict/keep-order': 'error',
    },
  },
  {
    files: ['packages/server/src/**/*.ts', 'plugins/*/server/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES, WORKING_FOLDER, PARSE, ...COPIES],
      'no-restricted-imports': ['error', { paths: restrictedImports(['env', 'cwd', 'exit', 'abort']) }],
    },
  },
  {
    // The one JSON.parse of the server: loads reads each JSON string with it.
    files: ['packages/server/src/python.ts'],
    rules: { 'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES, WORKING_FOLDER, ...COPIES] },
  },
  {
    // Every entry point is in packages/server, so the dict rules stay on.
    files: ENTRY_POINTS,
    rules: { 'no-restricted-syntax': 'off', 'no-restricted-properties': ['error', PARSE, ...COPIES], 'no-restricted-imports': 'off' },
  },
  {
    // A test reads its data files and the source tree, so it may locate a file. Only the rng test builds seeded dice;
    // every other test injects ScriptedDice with explicit values.
    files: ['packages/*/test/**/*.ts'],
    ignores: ['packages/server/test/rng.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...RANDOM_DICE],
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
