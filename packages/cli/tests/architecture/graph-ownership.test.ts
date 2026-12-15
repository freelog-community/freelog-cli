import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  dependencyProblem,
  findValueCycles,
  isDirectNetworkAccess,
  readImportEdges,
} from '../helpers/dependency-graph';

const roots: string[] = [];
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'freelog-graph-'));
  roots.push(root);
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('resolved ownership and import kind', () => {
  it('distinguishes declaration and specifier type imports from runtime module loads', () => {
    const root = fixture({
      'main.ts': `import type Default from './types'; import { type T } from './types'; import { type T as Renamed, value } from './types'; import {} from './types'; export type { T } from './types'; export { type T } from './types'; export { value as renamed } from './types'; type X = import('./types').T;`,
      'types.ts': 'export interface T {} export const value = 1; export default value;',
    });
    expect(readImportEdges(root).map((edge) => ({ typeOnly: edge.typeOnly, external: edge.external }))).toEqual([
      { typeOnly: true, external: false },
      { typeOnly: true, external: false },
      { typeOnly: false, external: false },
      { typeOnly: false, external: false },
      { typeOnly: true, external: false },
      { typeOnly: true, external: false },
      { typeOnly: false, external: false },
      { typeOnly: true, external: false },
    ]);
  });

  it('retains bare SDK imports independently of imported symbol aliases', () => {
    const root = fixture({
      'commands/example.ts': `import { FUtil as service } from '@freelog-cli/tools-lib2/node'; service.Request({});`,
    });
    const edges = readImportEdges(root);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ to: '@freelog-cli/tools-lib2/node', external: true, typeOnly: false });
    expect(dependencyProblem(edges[0]!)).toBeTypeOf('string');
  });

  it.each([
    ['domain/resourceProperties/rules.ts', 'domain/resource/version/file.ts'],
    ['domain/artifacts/analyze.ts', 'domain/collection/publish.ts'],
    ['domain/node/pending.ts', 'domain/exhibit/manage.ts'],
  ])('shared owner cannot depend on a consumer: %s -> %s', (from, to) => {
    expect(dependencyProblem({ from, to, names: ['renamed'], line: 1 })).toBeTypeOf('string');
  });

  it('finds value SCCs through reexports/dynamic imports and self loops while ignoring type back-edges', () => {
    const root = fixture({
      'a.ts': `export { b } from './b'; export const a = 1;`,
      'b.ts': `void import('./a'); export const b = 1;`,
      'self.mjs': 'void import(`./self.mjs`);',
      'type-a.ts': `import type { B } from './type-b'; export interface A { value: B; }`,
      'type-b.ts': `import { A } from './type-a'; export interface B { value: A; }`,
    });
    const edges = readImportEdges(root);
    expect(findValueCycles(edges)).toEqual([['a.ts', 'b.ts'], ['self.mjs']]);
    expect(findValueCycles(edges.filter((edge) => edge.from.startsWith('type-')))).toEqual([]);
  });

  it('rejects external transport and SDK aliases for static, reexport, dynamic and require paths', () => {
    const root = fixture({
      'commands/alias.ts': `import request from 'axios'; export * from '@freelog-cli/tools-lib2/node'; void import('node:https'); const hidden = require('undici');`,
    });
    const edges = readImportEdges(root);
    expect(edges.map((edge) => edge.to)).toEqual(['axios', '@freelog-cli/tools-lib2/node', 'node:https', 'undici']);
    expect(edges.map((edge) => dependencyProblem(edge))).toEqual(Array(4).fill(expect.any(String)));
  });

  it('keeps existing SDK installation modules and legitimate shared/domain dependencies available', () => {
    for (const from of ['platform/api.ts', 'platform/bootstrap.ts'])
      expect(
        dependencyProblem({ from, to: '@freelog-cli/tools-lib2/node', names: ['renamed'], line: 1, external: true }),
      ).toBeUndefined();
    for (const [from, to] of [
      ['domain/resourceProperties/rules.ts', 'domain/artifacts/analyze.ts'],
      ['domain/artifacts/analyze.ts', 'platform/api.ts'],
      ['domain/exhibit/manage.ts', 'domain/node/pending.ts'],
      ['domain/resource/version/submit.ts', 'domain/authorization/contracts/facts.ts'],
    ])
      expect(dependencyProblem({ from, to, names: ['*'], line: 1 })).toBeUndefined();
  });

  it.each([
    ['fetch(url)', true],
    ['const request = fetch', true],
    ['const api = {fetch}', true],
    ['const request = fetch.bind(globalThis)', true],
    ['install(fetch)', true],
    ['const {fetch: request} = globalThis', true],
    ['globalThis.fetch(url)', true],
    ['globalThis["fetch"](url)', true],
    ['new WebSocket(url)', true],
    ['apis.fetch(url)', false],
    ['options.fetch(url)', false],
    ['const options = {fetch: injected}', false],
  ])('detects direct network references while allowing explicit ports: %s', (source, expected) => {
    const ast = ts.createSourceFile('case.ts', source, ts.ScriptTarget.Latest, true);
    let found = false;
    const visit = (node: ts.Node): void => {
      found ||= isDirectNetworkAccess(node);
      ts.forEachChild(node, visit);
    };
    visit(ast);
    expect(found).toBe(expected);
  });
});
