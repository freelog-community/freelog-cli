import { it } from 'vitest';
import { unifiedCases } from './unified-workflow-cases.js';

it.each(unifiedCases)('$name', async ({ run }) => {
  await run();
});
