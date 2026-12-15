import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  dependencyProblem,
  readImportEdges,
  isDirectTerminalAccess,
  isDirectNetworkAccess,
  findValueCycles,
  type ImportEdge,
} from '../helpers/dependency-graph';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

describe('resolved module responsibilities', () => {
  it('source imports respect layers across TypeScript and direct Node ESM', () => {
    const edges = readImportEdges(root);
    expect(edges.length).toBeGreaterThan(100);
    expect(
      edges
        .filter((edge) => dependencyProblem(edge))
        .map((edge) => `${edge.from}:${edge.line} → ${edge.to}: ${dependencyProblem(edge)}`),
    ).toEqual([]);
  });

  it('runtime imports form an acyclic graph; type-only references do not load a module', () => {
    expect(findValueCycles(readImportEdges(root))).toEqual([]);
  });

  it('direct network access remains restricted to the explicit cookie-preserving login exception', () => {
    const access: string[] = [];
    readImportEdges(root, (node, ast, file) => {
      if (file !== 'domain/account/login.ts' && isDirectNetworkAccess(node))
        access.push(`${file}:${ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1}`);
    });
    expect(access).toEqual([]);
  });

  it.each([
    ['commands/project/status.ts', 'platform/api.ts', ['FServiceAPI']],
    ['local/draft.ts', 'domain/resource/create.ts', ['createResource']],
    ['core/example.ts', 'local/auth.ts', ['loadAuth']],
    ['domain/example.ts', 'core/tty.ts', ['confirmWrite']],
    ['domain/example.ts', 'adapters/terminalInteraction.ts', ['terminalPrompts']],
    ['domain/example.ts', 'commands/shared/picker.ts', ['choose']],
    ['commands/example.ts', 'domain/account/login.ts', ['resolveCwd']],
    ['domain/resourceProperties/optionKey.ts', 'domain/resource/version/form/parseLine.ts', ['assertValidKey']],
  ])('rejects responsibility crossing %s → %s', (from, to, names) => {
    expect(dependencyProblem({ from, to, names, line: 1 } as ImportEdge)).toBeTypeOf('string');
  });

  it('permits use-case ports, login itself and the centralized OS adapter', () => {
    for (const edge of [
      { from: 'domain/resource/create.ts', to: 'ports/interaction.ts', names: ['PromptPort'], line: 1 },
      { from: 'commands/account/login.ts', to: 'domain/account/login.ts', names: ['loginAccount'], line: 1 },
      { from: 'core/atomicWrite.ts', to: 'platform/os/filesystem.mjs', names: ['syncDirectory'], line: 1 },
    ])
      expect(dependencyProblem(edge)).toBeUndefined();
  });

  it('domain output and prompts use explicit capabilities instead of global terminal objects', () => {
    const access: string[] = [];
    readImportEdges(root, (node, ast, file) => {
      if (file.startsWith('domain/') && isDirectTerminalAccess(node))
        access.push(`${file}:${ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1}`);
    });
    expect(access).toEqual([]);
  });

  it.each(['console.log("text")', 'console.error("text")', 'process.stderr.write("text")', 'process.stdin.isTTY'])(
    'detects direct terminal access in %s',
    (source) => {
      const ast = ts.createSourceFile('synthetic.ts', source, ts.ScriptTarget.Latest, true);
      let found = false;
      const visit = (node: ts.Node): void => {
        found ||= isDirectTerminalAccess(node);
        ts.forEachChild(node, visit);
      };
      visit(ast);
      expect(found).toBe(true);
    },
  );
});
