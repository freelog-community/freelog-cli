import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    env: { FREELOG_ENV: 'dev' },
    passWithNoTests: false,
  },
});
