import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    target: 'node22',
    dts: true,
    sourcemap: true,
    clean: true,
    splitting: false,
    // 与主CLI共享同一SDK实例和错误类型，不能在授权包内复制一份已配置的传输。
    external: ['@freelog-cli/tools-lib2/node'],
  },
  {
    entry: { 'bin/cli': 'src/bin/cli.ts' },
    format: ['esm'],
    target: 'node22',
    dts: false,
    sourcemap: true,
    clean: false,
    splitting: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
  },
]);
