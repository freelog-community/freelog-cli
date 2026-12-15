/**
 * 合集本地表单稿及显式导入/导出文件的唯一持久化边界。
 * 路径仍按工程、环境和合集ID隔离；读取摘要与解析来自同一份字节，收尾只删发送时未变稿。
 * 不调用平台或反向依赖用例；写稿调用者仍负责在原有时机持项目锁。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFile } from '../../../core/atomicWrite';
import { CliError } from '../../../core/errors';
import { freelogDir } from '../../../local/statePaths';
import { withProjectLock } from '../../../local/lock';
import { normalizeProjectPath, resolveExistingProjectPath } from '../../../local/projectPath';
import { getEnv } from '../../env';
import { collectionFormFingerprint, draftSchema, validateForm, type CollectionForm, type FormDraft } from './model';

/** 定位当前合集工作稿；该文件不承载历史版本管理。 */
export function collectionFormDraftPath(cwd: string, resourceId: string): string {
  return path.join(freelogDir(cwd), 'collection-forms', getEnv(), `${encodeURIComponent(resourceId)}.json`);
}

const draftPath = collectionFormDraftPath;

/** 在调用者已持项目锁时校验并写完整稿，保持既有schema字段和序列化顺序。 */
export function writeDraft(cwd: string, draft: FormDraft): FormDraft {
  const parsed = draftSchema.safeParse(draft);
  if (!parsed.success) throw new CliError('合集本地表单草稿无效', 'COLLECTION_FORM_DRAFT_INVALID');
  atomicWriteFile(draftPath(cwd, draft.resourceId), `${JSON.stringify(parsed.data, null, 2)}\n`);
  return parsed.data;
}

/** 读取与当前环境、合集 immutable ID 严格匹配的本地操作稿。 */
export function readCollectionFormDraft(cwd: string, resourceId: string): FormDraft | undefined {
  return readCollectionFormDraftSnapshot(cwd, resourceId).draft;
}

/** 摘要与解析共享一次读盘，不能在异步预检后认领后来写入的稿。 */
export function readCollectionFormDraftSnapshot(
  cwd: string,
  resourceId: string,
): { draft?: FormDraft; sha256: string | null } {
  const source = draftPath(cwd, resourceId);
  if (!existsSync(source)) return { sha256: null };
  let raw: unknown;
  let bytes: Buffer;
  try {
    bytes = readFileSync(source);
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new CliError('合集本地表单草稿无法解析', 'COLLECTION_FORM_DRAFT_INVALID');
  }
  const parsed = draftSchema.safeParse(raw);
  if (!parsed.success || parsed.data.resourceId !== resourceId || parsed.data.env !== getEnv())
    throw new CliError('合集本地表单草稿与当前目标或环境不一致', 'COLLECTION_FORM_DRAFT_INVALID');
  if (collectionFormFingerprint(parsed.data.baseline) !== parsed.data.publishedBaselineFingerprint)
    throw new CliError('合集操作稿基线摘要不一致', 'COLLECTION_FORM_DRAFT_INVALID');
  return { draft: parsed.data, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** 不解析后来可能尚未写完的JSON；它不是本次发送稿就必须保留。 */
export function collectionFormDraftSha256(cwd: string, resourceId: string): string | null {
  const file = draftPath(cwd, resourceId);
  return existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
}

/** 仅删除与发送时字节摘要相同的稿；后来变稿或无法证明未变的稿完整保留。 */
export function clearUnchangedCollectionFormDraft(
  cwd: string,
  resourceId: string,
  expected: string | null,
): 'unchanged' | 'changed' | 'absent' {
  const current = collectionFormDraftSha256(cwd, resourceId);
  if (current === null) return 'absent';
  if (current !== expected) return 'changed';
  unlinkSync(draftPath(cwd, resourceId));
  return 'unchanged';
}

/** 在已存在的本地表单操作稿上原子修改完整表单；供 dep 等同一表单域命令复用。 */
export function mutateCollectionFormDraft(
  cwd: string,
  resourceId: string,
  mutate: (form: CollectionForm) => CollectionForm,
): CollectionForm {
  return withProjectLock(
    cwd,
    () => {
      const draft = readCollectionFormDraft(cwd, resourceId);
      if (!draft)
        throw new CliError('没有本地合集表单草稿，请先 collection form pull', 'COLLECTION_FORM_DRAFT_MISSING');
      const form = validateForm(mutate(draft.form), true);
      writeDraft(cwd, { ...draft, form, updatedAt: new Date().toISOString() });
      return form;
    },
    'collection-form-mutate',
  );
}

/** 只有 publish 读回确认后才能清除本地操作稿；不存在视为已清理。 */
export function deleteCollectionFormDraft(cwd: string, resourceId: string): boolean {
  return withProjectLock(
    cwd,
    () => {
      const source = draftPath(cwd, resourceId);
      if (!existsSync(source)) return false;
      unlinkSync(source);
      return true;
    },
    'collection-form-delete',
  );
}

/** 读取用户明确指定的工程内JSON；这里只校验路径及解析，值协议由模型校验。 */
export function readExternalForm(cwd: string, source: string): unknown {
  const normalized = normalizeProjectPath(cwd, source, {
    code: 'COLLECTION_FORM_OUTSIDE',
    message: '表单文件必须位于当前工程内',
  });
  const resolved = resolveExistingProjectPath(cwd, path.resolve(cwd, normalized), {
    code: 'COLLECTION_FORM_OUTSIDE',
    message: '表单文件必须位于当前工程内',
  });
  try {
    return JSON.parse(readFileSync(resolved, 'utf8'));
  } catch {
    throw new CliError('表单文件必须是有效 JSON', 'COLLECTION_FORM_INVALID');
  }
}

/** 输出表单到用户显式指定的工程内文件。 */
export function writeCollectionFormExport(cwd: string, out: string, form: CollectionForm): void {
  const normalized = normalizeProjectPath(cwd, out, {
    code: 'COLLECTION_FORM_OUTSIDE',
    message: '输出文件必须位于当前工程内且不在 .freelog/',
  });
  atomicWriteFile(path.resolve(cwd, normalized), `${JSON.stringify(form, null, 2)}\n`);
}
