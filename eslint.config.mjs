import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier/flat';
import globals from 'globals';

const code = [
  'packages/auth-cli/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}',
  'packages/cli/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}',
  'packages/tools-lib/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}',
  'packages/tools-lib/tsup.config.ts',
  'scripts/**/*.{js,mjs,cjs,ts,mts,cts}',
  'test/**/*.{js,mjs,cjs,ts,mts,cts,tsx}',
  '*.config.mjs',
];
const unused = {
  argsIgnorePattern: '^_',
  caughtErrorsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
  ignoreRestSiblings: true,
};

// Exact upstream dynamic contracts: preserve Console-shared transport/translation API shapes.
// This is not an exemption for CLI-owned code, whole SDK directories, or other lint rules.
export const sdkDynamicContractFiles = Object.freeze([
  'packages/tools-lib/src/i18n/I18nNext.core.ts',
  'packages/tools-lib/src/utils/axios.ts',
  'packages/tools-lib/src/utils/linkTo.ts',
  'packages/tools-lib/src/platform/node.ts',
  'packages/tools-lib/src/platform/types.ts',
  'packages/tools-lib/src/service-API/activities.ts',
  'packages/tools-lib/src/service-API/captcha.ts',
  'packages/tools-lib/src/service-API/policies.ts',
  'packages/tools-lib/src/service-API/resources.ts',
  'packages/tools-lib/src/service-API/recombinations/index.ts',
  'packages/tools-lib/src/service-API/storages.ts',
]);

// Upstream marker interfaces intentionally preserve the Console-shared public contract.
const sdkMarkerInterfaceFiles = [
  'packages/tools-lib/src/service-API/activities.ts',
  'packages/tools-lib/src/service-API/resources.ts',
  'packages/tools-lib/src/service-API/storages.ts',
  'packages/tools-lib/src/service-API/testQualifications.ts',
  'packages/tools-lib/src/service-API/user.ts',
  'packages/tools-lib/src/utils/linkTo.ts',
];

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/archive/**',
      '**/__snapshots__/**',
      'test/fixtures/**',
    ],
  },
  {
    files: code,
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
    rules: { 'no-unused-vars': ['error', unused] },
  },
  {
    files: ['**/*.{ts,mts,cts,tsx}'],
    extends: [tseslint.configs.recommended],
    rules: { '@typescript-eslint/no-unused-vars': ['error', unused] },
  },
  {
    files: [
      'packages/tools-lib/src/browser.ts',
      'packages/tools-lib/src/platform/browser.ts',
      'packages/tools-lib/src/i18n/*browser.ts',
      'packages/tools-lib/src/utils/hooks.ts',
    ],
    languageOptions: { globals: globals.browser },
  },
  { files: sdkDynamicContractFiles, rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  {
    files: sdkMarkerInterfaceFiles,
    rules: { '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'always' }] },
  },
  prettier,
);
