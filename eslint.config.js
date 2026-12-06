// R144: ESLint checks for bugs only (a name that does not exist, code that can never run, a comparison that is always
// false and so on), never for style. Run it with `npm run lint`; CI runs it on every push.
// Formatting is left alone here: Prettier formats each file as it moves in Sprints 4 to 6.
import globals from 'globals';

const bugs = {
  'constructor-super': 'error', 'for-direction': 'error', 'getter-return': 'error', 'no-async-promise-executor': 'error',
  'no-class-assign': 'error', 'no-compare-neg-zero': 'error', 'no-cond-assign': ['error', 'except-parens'],
  'no-const-assign': 'error', 'no-constant-binary-expression': 'error', 'no-constant-condition': ['error', { checkLoops: false }],
  'no-debugger': 'error', 'no-dupe-args': 'error', 'no-dupe-class-members': 'error', 'no-dupe-else-if': 'error',
  'no-dupe-keys': 'error', 'no-duplicate-case': 'error', 'no-empty-character-class': 'error', 'no-ex-assign': 'error',
  'no-func-assign': 'error', 'no-import-assign': 'error', 'no-invalid-regexp': 'error', 'no-loss-of-precision': 'error',
  'no-misleading-character-class': 'error', 'no-new-native-nonconstructor': 'error', 'no-obj-calls': 'error',
  'no-redeclare': 'error', 'no-self-assign': 'error', 'no-self-compare': 'error', 'no-setter-return': 'error',
  'no-shadow-restricted-names': 'error', 'no-sparse-arrays': 'error', 'no-this-before-super': 'error', 'no-undef': 'error',
  'no-unexpected-multiline': 'error', 'no-unreachable': 'error', 'no-unsafe-finally': 'error', 'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error', 'no-unused-private-class-members': 'error', 'use-isnan': 'error', 'valid-typeof': 'error',
};

export default [
  { ignores: ['node_modules/**', 'data/**', 'tmp/**', 'output/**', 'outputs/**', 'coverage/**', 'public/vendor/**', '**/*.min.js'] },
  { files: ['**/*.js', '**/*.mjs'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } }, rules: bugs },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } }, rules: bugs },
  { files: ['public/**/*.js'], languageOptions: { globals: { ...globals.browser } } },
  { files: ['public/sw.js'], languageOptions: { globals: { ...globals.serviceworker } } },
];
