/** 守卫职责边界；不将静态守卫当作业务行为或任意动态依赖的证明。 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../src/', import.meta.url));
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : file.endsWith('.ts') ? [file] : [];
  });
}

it('keeps registration, command execution, domain and endpoint dependencies separate', () => {
  for (const file of files(root)) {
    const relative = path.relative(root, file).replaceAll(path.sep, '/');
    const source = readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text;
        const resolved = spec.startsWith('.')
          ? path.relative(root, path.resolve(path.dirname(file), spec)).replaceAll(path.sep, '/')
          : spec;
        if (relative === 'module/register.ts' || relative === 'commands/register.ts') {
          expect(resolved, relative).not.toMatch(/^(domain|api|http)\//u);
        }
        if (relative.startsWith('domain/')) expect(resolved, relative).not.toMatch(/^commands\//u);
        if (relative.startsWith('api/')) expect(resolved, relative).not.toMatch(/^(commands|domain|module)\//u);
        if (
          spec === '@freelog-cli/tools-lib2/node' &&
          !node.importClause?.isTypeOnly &&
          !relative.startsWith('api/') &&
          relative !== 'http/request.ts'
        ) {
          const permittedBindings: Record<string, string> = {
            // 浏览器指引沿用平台环境域名，实际请求仍统一由 http/request.ts 发出。
            'http/env.ts': '{ FUtil }',
            // 仅核对成功信封；HTTP状态不能解释为资源不存在。
            'domain/resource-to-node/queries.ts': '{ classifyApiResponse }',
            'domain/resource-to-node/submit.ts': '{ ApiResponseError, classifyApiResponse }',
          };
          expect(Object.hasOwn(permittedBindings, relative), relative).toBe(true);
          expect(node.importClause?.namedBindings?.getText(ast), relative).toBe(permittedBindings[relative]);
        }
      }
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(ast);
        expect(callee, relative).not.toMatch(/(?:sdk|FServiceAPI)\.(?:Node|Resource|ResourceType|Exhibit|Contract)\./u);
        if (callee === 'FUtil.Request') expect(relative).toBe('http/request.ts');
        if (relative === 'module/register.ts' || relative === 'commands/register.ts') {
          expect(callee, relative).not.toMatch(/^host\.(runtime|options|output)$/u);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
});

it('stores each literal endpoint under the first path key', () => {
  let endpoints = 0;
  for (const file of files(root)) {
    if (!file.includes(`${path.sep}api${path.sep}`)) continue;
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) {
        const key = /^\/v\d+\/([^/]+)/u.exec(node.text)?.[1];
        if (key) {
          endpoints++;
          expect(path.basename(file), node.text).toBe(`${key}.ts`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  expect(endpoints).toBeGreaterThan(0);
  expect(readdirSync(root)).not.toContain('node');
  expect(readdirSync(root)).not.toContain('scenes');
  expect(readdirSync(path.join(root, 'domain'))).not.toContain('node');
  expect(readdirSync(path.join(root, 'domain', 'resource-to-node'))).not.toContain('readControls.ts');
  expect(readdirSync(path.join(root, 'http'))).not.toContain('api.ts');
});
