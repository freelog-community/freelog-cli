/** Prettier checks are read-only; explicit writes retain originals and refuse syntax/comment changes. */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import { activeCodeFiles, assertCodeFileList, repositoryRoot } from './code-targets.mjs';

const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const ts = require('typescript');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// These fields belong to the parsed language, including operators that forEachChild does not visit.
const semanticPrimitiveFields = new Set([
  'kind',
  'flags',
  'text',
  'rawText',
  'escapedText',
  'operator',
  'token',
  'keywordToken',
  'phaseModifier',
  'isTypeOnly',
  'isTypeOf',
  'isExportEquals',
  'templateFlags',
  'numericLiteralFlags',
  'possiblyExhaustive',
  'isDeclarationFile',
  'hasNoDefaultLib',
  'languageVersion',
  'languageVariant',
  'scriptKind',
  'containsOnlyTriviaWhiteSpaces',
  'isUnterminated',
]);
const parserOrPrinterFields = new Set([
  'pos',
  'end',
  'id',
  'modifierFlagsCache',
  'transformFlags',
  'multiLine',
  'singleQuote',
  'hasExtendedUnicodeEscape',
]);
const sourceFileMetadata = new Set([
  'text',
  'fileName',
  'originalFileName',
  'path',
  'resolvedPath',
  'jsDocParsingMode',
  'nodeCount',
  'identifierCount',
  'symbolCount',
]);

/** Closed classification: new defined primitive fields require review rather than silently escaping the proof. */
export function syntaxNodePrimitives(node) {
  const result = {};
  for (const key of Object.keys(node).sort()) {
    const value = node[key];
    // Child nodes/arrays are visited by forEachChild; parent, binder and parser caches are not syntax edges.
    if (value === undefined || (value !== null && (typeof value === 'object' || typeof value === 'function'))) continue;
    if (parserOrPrinterFields.has(key) || (ts.isSourceFile(node) && sourceFileMetadata.has(key))) continue;
    if (
      !semanticPrimitiveFields.has(key) ||
      value === null ||
      !['string', 'number', 'boolean'].includes(typeof value)
    ) {
      throw new Error(`QUALITY_FORMAT_UNKNOWN_PRIMITIVE: ${ts.SyntaxKind[node.kind] ?? node.kind}.${key}`);
    }
    // TypeScript changes only this parser-context bit when Prettier parenthesizes an async arrow parameter.
    // Actual async/await syntax and AwaitUsing remain in child nodes and the other declaration flags.
    result[key] = key === 'flags' ? value & ~ts.NodeFlags.AwaitContext : value;
  }
  return result;
}

/** Preserve literal/raw template/regex/JSX values and declaration-kind flags, not printer positions or quote trivia. */
export function syntaxFingerprint(source, file) {
  const kind = /\.[cm]?tsx?$/u.test(file)
    ? /\.tsx$/u.test(file)
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS
    : /\.jsx$/u.test(file)
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.JS;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  if (ast.parseDiagnostics.length) throw new Error(`QUALITY_FORMAT_SYNTAX_INVALID: ${file}`);
  const pack = (node) => {
    const primitives = syntaxNodePrimitives(node);
    // Parentheses may be printed differently, while parsed operator nesting and optional-chain flags must remain.
    if (ts.isParenthesizedExpression(node)) return pack(node.expression);
    if (ts.isParenthesizedTypeNode(node)) return pack(node.type);
    // Prettier may remove quotes from the same noncomputed property name.
    if (
      (ts.isStringLiteral(node) || ts.isIdentifier(node)) &&
      node.parent?.name === node &&
      (ts.isPropertyAssignment(node.parent) ||
        ts.isPropertyDeclaration(node.parent) ||
        ts.isPropertySignature(node.parent) ||
        ts.isMethodDeclaration(node.parent) ||
        ts.isMethodSignature(node.parent) ||
        ts.isGetAccessor(node.parent) ||
        ts.isSetAccessor(node.parent))
    ) {
      const { kind: _kind, text: _text, escapedText: _escapedText, ...semantics } = primitives;
      return { ...semantics, kind: 'propertyName', text: node.text, children: [] };
    }
    const children = [];
    ts.forEachChild(node, (child) => {
      children.push(pack(child));
    });
    return { ...primitives, children };
  };
  return sha256(JSON.stringify(pack(ast)));
}

/** Collect real syntax trivia once; preserving normalized comment content also protects i18n marker order. */
export function commentFingerprint(source, file) {
  const ast = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    /\.tsx$/u.test(file) ? ts.ScriptKind.TSX : /\.jsx$/u.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.TS,
  );
  const ranges = new Map();
  const take = (at) => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(source, at) ?? []),
      ...(ts.getTrailingCommentRanges(source, at) ?? []),
    ]) {
      ranges.set(
        range.pos,
        source
          .slice(range.pos, range.end)
          .replace(/^\/\*\*?|\*\/$|^\/\//gu, '')
          .replace(/^\s*\*\s?/gmu, '')
          .replace(/\s+/gu, ' ')
          .trim(),
      );
    }
  };
  const visit = (node) => {
    take(node.pos);
    take(node.end);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  take(0);
  take(source.length);
  return sha256(JSON.stringify([...ranges.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text)));
}

/** A failed proof aborts before any file write; it cannot be bypassed by a formatter option. */
export function assertFormattingOnly(before, after, file) {
  if (
    syntaxFingerprint(before, file) !== syntaxFingerprint(after, file) ||
    commentFingerprint(before, file) !== commentFingerprint(after, file)
  ) {
    throw new Error(`QUALITY_FORMAT_SEMANTICS_CHANGED: ${file}`);
  }
}

/** Upstream formatting may need another pass; at most three calls converge in memory or fail before any write. */
export async function stableFormat(text, options, formatter = prettier.format) {
  let current = text;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const next = await formatter(current, options);
    if (next === current) return current;
    current = next;
  }
  throw new Error(`QUALITY_FORMAT_NOT_STABLE: ${options.filepath}`);
}

export async function formatSources({
  root = repositoryRoot,
  files = activeCodeFiles(root),
  write = false,
  configFile = path.join(root, 'prettier.config.mjs'),
  formatter = prettier.format,
} = {}) {
  assertCodeFileList(files, root);
  const config = await prettier.resolveConfig(path.join(root, files[0]), { config: configFile, useCache: false });
  if (!config) throw new Error('QUALITY_FORMAT_CONFIG_MISSING');
  const changes = [];
  for (const file of files) {
    const before = readFileSync(path.join(root, file));
    const text = before.toString('utf8');
    const after = await stableFormat(text, { ...config, filepath: path.join(root, file) }, formatter);
    if (text !== after) {
      if (write) assertFormattingOnly(text, after, file);
      changes.push({ file, before, after, beforeSha256: sha256(before), afterSha256: sha256(after) });
    }
  }
  if (!write) return { filesChecked: files.length, unformatted: changes.map((change) => change.file) };
  if (!changes.length) return { filesChecked: files.length, filesWritten: 0, evidenceDirectory: null };
  const evidenceDirectory = path.join(root, '.artifacts/quality', `format-${Date.now()}-${randomUUID()}`);
  mkdirSync(evidenceDirectory, { recursive: true });
  const manifest = {
    schemaVersion: 1,
    scope: files,
    completed: false,
    files: changes.map(({ file, beforeSha256, afterSha256 }) => ({ file, beforeSha256, afterSha256 })),
  };
  for (const change of changes) {
    const backup = path.join(evidenceDirectory, 'originals', change.file);
    mkdirSync(path.dirname(backup), { recursive: true });
    writeFileSync(backup, change.before, { flag: 'wx' });
  }
  const manifestFile = path.join(evidenceDirectory, 'manifest.json');
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  for (const change of changes) {
    if (sha256(readFileSync(path.join(root, change.file))) !== change.beforeSha256)
      throw new Error(`QUALITY_FORMAT_SOURCE_CHANGED: ${change.file}`);
    writeFileSync(path.join(root, change.file), change.after);
  }
  manifest.completed = true;
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { filesChecked: files.length, filesWritten: changes.length, evidenceDirectory };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3 || !['--check', '--write'].includes(process.argv[2]))
      throw new Error('QUALITY_FORMAT_ARGUMENTS: use --check or explicit --write');
    const result = await formatSources({ write: process.argv[2] === '--write' });
    console.log(JSON.stringify(result, null, 2));
    if (result.unformatted?.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
