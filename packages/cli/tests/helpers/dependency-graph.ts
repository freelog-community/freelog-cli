import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export type ImportEdge = {
  from: string;
  to: string;
  names: string[];
  line: number;
  /** Older synthetic callers omit these fields and therefore describe a relative value edge. */
  typeOnly?: boolean;
  external?: boolean;
};
const portable = (file: string): string => file.replaceAll('\\', '/');

/** Read actual static/re-export/literal dynamic imports; no source execution or fixture approvals. */
export function readImportEdges(
  root: string,
  inspect?: (node: ts.Node, ast: ts.SourceFile, file: string) => void,
): ImportEdge[] {
  const result: ImportEdge[] = [];
  const visitDirectory = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visitDirectory(file);
      else if (/\.(?:ts|mts|mjs)$/u.test(file) && !/\.d\.(?:ts|mts)$/u.test(file)) {
        const ast = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
        const record = (specifier: string, names: string[], node: ts.Node, typeOnly = false): void => {
          const external = !specifier.startsWith('.');
          const base = path.resolve(path.dirname(file), specifier);
          const target = external
            ? specifier
            : [base, `${base}.ts`, `${base}.mts`, `${base}.mjs`, path.join(base, 'index.ts')].find(
                (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
              );
          if (!target)
            throw new Error(`Unresolved relative import: ${portable(path.relative(root, file))}:${specifier}`);
          result.push({
            from: portable(path.relative(root, file)),
            to: external ? target : portable(path.relative(root, target)),
            names,
            line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
            typeOnly,
            external,
          });
        };
        const visit = (node: ts.Node): void => {
          inspect?.(node, ast, portable(path.relative(root, file)));
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const bindings = node.importClause?.namedBindings;
            const names =
              bindings && ts.isNamedImports(bindings)
                ? bindings.elements.map((item) => (item.propertyName ?? item.name).text)
                : ['*'];
            const onlyNamedTypes =
              !node.importClause?.name &&
              bindings &&
              ts.isNamedImports(bindings) &&
              bindings.elements.length > 0 &&
              bindings.elements.every((item) => item.isTypeOnly);
            record(node.moduleSpecifier.text, names, node, Boolean(node.importClause?.isTypeOnly || onlyNamedTypes));
          } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
            const onlyNamedTypes =
              node.exportClause &&
              ts.isNamedExports(node.exportClause) &&
              node.exportClause.elements.length > 0 &&
              node.exportClause.elements.every((item) => item.isTypeOnly);
            record(node.moduleSpecifier.text, ['*'], node, Boolean(node.isTypeOnly || onlyNamedTypes));
          } else if (
            ts.isImportTypeNode(node) &&
            ts.isLiteralTypeNode(node.argument) &&
            ts.isStringLiteral(node.argument.literal)
          ) {
            record(node.argument.literal.text, ['*'], node, true);
          } else if (
            ts.isImportEqualsDeclaration(node) &&
            ts.isExternalModuleReference(node.moduleReference) &&
            node.moduleReference.expression &&
            ts.isStringLiteral(node.moduleReference.expression)
          ) {
            record(node.moduleReference.expression.text, ['*'], node, node.isTypeOnly);
          } else if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
            node.arguments[0] &&
            ts.isStringLiteralLike(node.arguments[0])
          )
            record(node.arguments[0].text, ['*'], node);
          ts.forEachChild(node, visit);
        };
        visit(ast);
      }
    }
  };
  visitDirectory(root);
  return result;
}

/** Return strongly connected runtime components; type edges and external packages cannot create local value cycles. */
export function findValueCycles(edges: readonly ImportEdge[]): string[][] {
  const graph = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.external || edge.typeOnly) continue;
    if (!graph.has(edge.from)) graph.set(edge.from, new Set());
    if (!graph.has(edge.to)) graph.set(edge.to, new Set());
    graph.get(edge.from)!.add(edge.to);
  }
  let index = 0;
  const indexes = new Map<string, number>(),
    low = new Map<string, number>();
  const stack: string[] = [],
    active = new Set<string>(),
    cycles: string[][] = [];
  const visit = (file: string): void => {
    indexes.set(file, index);
    low.set(file, index++);
    stack.push(file);
    active.add(file);
    for (const next of graph.get(file)!) {
      if (!indexes.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file)!, low.get(next)!));
      } else if (active.has(next)) low.set(file, Math.min(low.get(file)!, indexes.get(next)!));
    }
    if (low.get(file) !== indexes.get(file)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      active.delete(member);
      component.push(member);
    } while (member !== file);
    if (component.length > 1 || graph.get(file)!.has(file)) cycles.push(component.sort());
  };
  for (const file of [...graph.keys()].sort()) if (!indexes.has(file)) visit(file);
  return cycles.sort((a, b) => a.join().localeCompare(b.join()));
}

/** Direct global fetch calls/references are not injected API ports; login deliberately preserves Set-Cookie via fetch. */
export function isDirectNetworkAccess(node: ts.Node): boolean {
  if (ts.isIdentifier(node) && node.text === 'fetch') {
    const parent = node.parent;
    return (
      (ts.isCallExpression(parent) && (parent.expression === node || parent.arguments.includes(node))) ||
      (ts.isVariableDeclaration(parent) && parent.initializer === node) ||
      (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
      ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node) ||
      ts.isShorthandPropertyAssignment(parent)
    );
  }
  if (
    ts.isVariableDeclaration(node) &&
    ts.isObjectBindingPattern(node.name) &&
    node.initializer &&
    ts.isIdentifier(node.initializer) &&
    ['globalThis', 'global'].includes(node.initializer.text)
  ) {
    return node.name.elements.some((element) => {
      const name = element.propertyName ?? element.name;
      return (
        (ts.isIdentifier(name) || ts.isStringLiteral(name)) &&
        ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].includes(name.text)
      );
    });
  }
  if (
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
    ts.isIdentifier(node.expression) &&
    ['globalThis', 'global'].includes(node.expression.text)
  ) {
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : node.argumentExpression && ts.isStringLiteral(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined;
    return ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].includes(key ?? '');
  }
  return (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ['XMLHttpRequest', 'WebSocket', 'EventSource'].includes(node.expression.text)
  );
}

/** Package identity is checked before imported aliases; only existing bootstrap/API modules may directly install the SDK. */
export function externalDependencyProblem(edge: ImportEdge): string | undefined {
  if (!edge.external) return undefined;
  if (
    /^@freelog-cli\/tools-lib2(?:\/|$)/u.test(edge.to) &&
    !['platform/api.ts', 'platform/bootstrap.ts'].includes(edge.from)
  )
    return 'SDK imports must use platform/api';
  if (
    /^(?:(?:node:)?(?:http|https|net|tls|dgram|http2)(?:\/|$)|axios(?:\/|$)|undici(?:\/|$)|node-fetch(?:\/|$)|got(?:\/|$)|ky(?:\/|$))/u.test(
      edge.to,
    )
  )
    return 'platform transport must use the Node SDK entrypoint';
  return undefined;
}

/** Direct global terminal access is distinguishable from an injected reporter or decision port. */
export function isDirectTerminalAccess(node: ts.Node): boolean {
  if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) return false;
  return (
    node.expression.text === 'console' ||
    (node.expression.text === 'process' && ['stdin', 'stdout', 'stderr'].includes(node.name.text))
  );
}

/** Layer contracts are about resolved targets, independent of import spelling and aliases. */
export function dependencyProblem(edge: ImportEdge): string | undefined {
  const external = externalDependencyProblem(edge);
  if (edge.external) return external;
  const from = edge.from.split('/')[0],
    to = edge.to.split('/')[0];
  if (from === 'commands' && to === 'platform') return 'commands must use domain entrypoints';
  if (from === 'local' && ['domain', 'commands'].includes(to)) return 'local must not depend on business orchestration';
  if (from === 'core' && ['domain', 'commands', 'local'].includes(to))
    return 'core must not depend on business or local state';
  if (
    from === 'domain' &&
    (to === 'commands' || edge.to === 'core/tty.ts' || edge.to === 'adapters/terminalInteraction.ts')
  ) {
    return 'domain must receive decisions through explicit ports';
  }
  if (
    edge.to === 'domain/account/login.ts' &&
    edge.names.some((name) => ['resolveCwd', 'requireAuth', '*'].includes(name))
  ) {
    return 'shared context and authentication checks must not live in login use case';
  }
  if (edge.from.startsWith('domain/resourceProperties/') && edge.to.startsWith('domain/resource/version/')) {
    return 'shared property rules must not depend on one consumer';
  }
  if (
    /^domain\/(?:resourceProperties|artifacts)\//u.test(edge.from) &&
    /^domain\/(?:resource|version|collection|exhibit|node|storage|init|create|bind|listing|online)\//u.test(edge.to)
  )
    return 'shared resource capabilities must not depend on consuming workflows';
  if (edge.from.startsWith('domain/node/') && edge.to.startsWith('domain/exhibit/'))
    return 'node ownership and pending scope must not depend on exhibit workflows';
  return undefined;
}
