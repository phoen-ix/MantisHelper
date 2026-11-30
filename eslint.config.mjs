import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// The extension and its tools (JavaScript): ESLint's recommended rules. The e2e suites (TypeScript): type-aware
// linting with the strict and stylistic presets of typescript-eslint, against e2e/tsconfig.json. Violations that
// existed when this was switched on are recorded in eslint-suppressions.json: they don't fail `npm run lint`, but any
// new one does. Rewritten code sheds its entries; drop them with `npx eslint . --prune-suppressions`. Never add
// entries by hand.
export default defineConfig(
  { ignores: ['dist/', 'web-ext-artifacts/', 'e2e/test-results/', 'e2e/playwright-report/'] },
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  },
  {
    // Classic scripts: the background (Chrome's service worker, Firefox's background page) and the options page
    files: ['data/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.serviceworker, ...globals.webextensions },
    },
  },
  { files: ['scripts/**/*.mjs', 'tests/**/*.mjs'], languageOptions: { globals: globals.node } },
  eslintConfigPrettier,
);
