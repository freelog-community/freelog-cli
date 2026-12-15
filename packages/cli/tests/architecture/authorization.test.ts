import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dependencyProblem, isDirectNetworkAccess, readImportEdges } from '../helpers/dependency-graph';

const src = fileURLToPath(new URL('../../src/', import.meta.url));
const repo = fileURLToPath(new URL('../../../../', import.meta.url));

describe('authorization service ownership', () => {
  it('uses the internal auth package and retains read-only facts and recovery in the host', () => {
    for (const module of ['facts', 'policies'])
      expect(existsSync(path.join(src, 'domain/authorization/contracts', `${module}.ts`)), module).toBe(true);
    const cli = JSON.parse(readFileSync(path.join(repo, 'packages/cli/package.json'), 'utf8'));
    expect(cli.devDependencies).toHaveProperty('@freelog-cli/auth-cli', 'workspace:^');
    expect(existsSync(path.join(src, 'domain/authorization/contracts/nodePlan.ts'))).toBe(false);
    expect(existsSync(path.join(src, 'domain/contracts'))).toBe(false);
  });

  it('does not depend on caller workflows or create another transport or terminal adapter', () => {
    const edges = readImportEdges(src).filter((edge) => edge.from.startsWith('domain/authorization/'));
    expect(edges.length).toBeGreaterThan(0);
    const caller = /^(?:commands|adapters)\/|^domain\/(?:exhibit|version|collection|market|node)\//u;
    const resourceCaller = /^domain\/resource\//u;
    expect(edges.filter((edge) => caller.test(edge.to))).toEqual([]);
    expect(edges.filter((edge) => resourceCaller.test(edge.to) || dependencyProblem(edge))).toEqual([]);
    const directNetwork: string[] = [];
    readImportEdges(src, (node, ast, file) => {
      if (file.startsWith('domain/authorization/') && isDirectNetworkAccess(node))
        directNetwork.push(`${file}:${ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1}`);
    });
    expect(directNetwork).toEqual([]);
    for (const module of ['facts', 'policies']) {
      const text = readFileSync(path.join(src, 'domain/authorization/contracts', `${module}.ts`), 'utf8');
      expect(text).not.toMatch(/\bfetch\s*\(|from ['"](?:axios|node:https?|@inquirer\/prompts)['"]/u);
    }
  });
});
