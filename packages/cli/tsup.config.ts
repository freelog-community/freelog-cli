import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    'bin/index': 'src/bin/index.ts',
  },
  format: ['esm'],
  target: 'node22',
  dts: false,
  sourcemap: true,
  clean: true,
  splitting: false,
  // 两个内部工作区包随主CLI内联，安装者无需访问工作区或另装授权包。
  noExternal: ['@freelog-cli/tools-lib2', '@freelog-cli/auth-cli'],
  banner: {
    // 被捆绑的 tools-lib2 依赖含 CommonJS 动态 require；ESM CLI 用 Node 原生 require 兼容它。
    js: '#!/usr/bin/env node\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);',
  },
});
