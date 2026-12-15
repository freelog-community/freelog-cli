/** 显式导入：属性适配当前模板后按组替换；确认及复核后原子写稿。 */
import { isDeepStrictEqual } from 'node:util';
import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import { platformResponseMessage } from '../../../core/platformError';
import { writeDraft } from '../../../local/draft';
import { withProjectLock } from '../../../local/lock';
import type { VersionDraft } from '../../../local/types';
import { FServiceAPI, classifyApiResponse } from '../../../platform/api';
import { throwPlatformReadError } from '../../../platform/readRequest';
import type { InteractionOptions } from '../../../ports/interaction';
import {
  assertNoSystemAttributeConflict,
  assertSystemAttributeValue,
  loadAttributeNamespace,
  type SystemAttribute,
  type SystemAttributeApis,
} from '../../resourceProperties/systemAttributes';
import type { TypeApis } from '../../resourceTypes/service';
import { withStorageTimeout } from '../../storage/read';
import { beginDraftEdit, type DraftEditApis } from './draftEdit';
import { assertCustomPropertyDescriptors } from './form/customProperties';
import { assertDraftOptionsAllowed } from './form/option';
import { readStorageObjectSnapshot, type StorageSourceApis } from './storageSource';

type Group = 'attributes' | 'options';
type Apis = StorageSourceApis & DraftEditApis & SystemAttributeApis & TypeApis;
export type StorageMetadataInput = InteractionOptions & {
  cwd: string;
  objectId: string;
  groups: string;
  file?: string;
  homeDir?: string;
  yes?: boolean;
  apis?: Apis;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function rows(value: unknown, field: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(record))
    throw new CliError(`对象缺少完整的 ${field}，不能当作空组导入`, 'STORAGE_METADATA_INVALID');
  return value;
}
function groupsFrom(raw: string): Group[] {
  const values = raw.split(',');
  if (
    !values.length ||
    values.some((v) => !['attributes', 'options'].includes(v)) ||
    new Set(values).size !== values.length
  )
    throw new CliError('groups须为attributes/options的不重复逗号组合', 'STORAGE_METADATA_GROUPS');
  return values as Group[];
}

/** 导入只更改选定元数据组，文件来源与身份保持不变；锁内复用既有稿CAS与主体门禁。 */
export async function importStorageMetadata(
  input: StorageMetadataInput,
): Promise<{ imported: boolean; groups: Group[] }> {
  const groups = groupsFrom(input.groups);
  return withProjectLock(
    input.cwd,
    async () => {
      const edit = await beginDraftEdit(input.cwd, input);
      const snapshot = await readStorageObjectSnapshot(input);
      const object = snapshot.object;
      const candidate: VersionDraft = structuredClone(edit.draft);
      const changes: string[] = [];
      let namespace: SystemAttribute[] | undefined;
      const nameDefinitions = new Map<string, Record<string, unknown>>();
      const readNameDefinition = async (key: string) => {
        try {
          const raw = await withStorageTimeout(
            () =>
              (
                input.apis?.getAttrsInfoByKey ??
                ((params) =>
                  FServiceAPI.Resource.getAttrsInfoByKey(params, {
                    timeout: 30_000,
                    signal: AbortSignal.timeout(30_000),
                  }))
              )({ key }),
            30_000,
          );
          if (
            !record(raw) ||
            classifyApiResponse(raw).kind !== 'success' ||
            !record(raw.data) ||
            raw.data.key !== key ||
            typeof raw.data.name !== 'string' ||
            !raw.data.name.trim() ||
            raw.data.name.length > 50
          )
            throw new CliError(
              platformResponseMessage(raw) ?? `旧手录属性 ${key} 缺少可靠名称，无法转为补充属性`,
              'STORAGE_METADATA_INVALID',
            );
          return raw.data;
        } catch (error) {
          throwPlatformReadError(error, {
            code: 'STORAGE_METADATA_INVALID',
            message: `旧手录属性 ${key} 缺少可靠名称，无法转为补充属性`,
          });
        }
      };
      if (groups.includes('attributes') || groups.includes('options')) {
        if (groups.includes('attributes') && !candidate.fileSha1)
          throw new CliError('请先准备或拉取带文件的版本稿，再导入属性', 'STORAGE_METADATA_FILE_REQUIRED');
        namespace = await loadAttributeNamespace({
          typeCode: edit.identity.typeCode,
          metadataSource: 'type',
          apis: input.apis,
        });
        const descriptors = rows(object.customPropertyDescriptors, 'customPropertyDescriptors');
        let imported = descriptors
          .filter((item) => groups.includes(item.type === 'readonlyText' ? 'attributes' : 'options'))
          .map((item) => ({
            key: item.key,
            name: item.name,
            type: item.type,
            defaultValue: item.defaultValue,
            ...(item.remark !== undefined ? { remark: item.remark } : {}),
            ...(item.candidateItems !== undefined ? { candidateItems: item.candidateItems } : {}),
          }));
        if (groups.includes('attributes')) {
          const attrs = rows(object.systemPropertyDescriptors, 'systemPropertyDescriptors');
          const seen = new Set<unknown>();
          for (const item of [...attrs, ...descriptors]) {
            if (typeof item.key !== 'string' || !item.key || item.key.trim() !== item.key || seen.has(item.key))
              throw new CliError('来源属性缺键或存在重复定义', 'STORAGE_METADATA_INVALID');
            seen.add(item.key);
          }
          const values: Array<{ key: string; value: string }> = [];
          const custom = imported.filter((item) => item.type !== 'readonlyText');
          const convert = async (item: Record<string, unknown>, standard: boolean) => {
            const key = item.key as string;
            const value = standard ? item.valueDisplay : item.defaultValue;
            if (typeof value !== 'string') throw new CliError(`属性 ${key} 的值不是文本`, 'STORAGE_METADATA_INVALID');
            const current = namespace!.find((field) => field.key === key);
            if (current && current.insertMode !== 1 && current.insertMode !== 2)
              throw new CliError(`当前属性 ${key} 缺少明确解析/手录模式，请重新准备文件`, 'STORAGE_METADATA_INVALID');
            if (current?.insertMode === 1) {
              changes.push(`未导入 ${key}：当前字段由文件解析，只读结果优先`);
              return;
            }
            if (current) {
              assertSystemAttributeValue(current, value);
              values.push({ key, value });
              changes.push(`${key}：${standard ? '标准属性适配当前模板' : '补充属性转标准属性'}`);
              return;
            }
            let name = item.name;
            if (standard && (typeof name !== 'string' || !name.trim())) {
              const definition = await readNameDefinition(key);
              nameDefinitions.set(key, definition);
              name = definition.name;
            }
            custom.push({
              key,
              name,
              type: 'readonlyText',
              defaultValue: value,
              ...(item.remark !== undefined ? { remark: item.remark } : {}),
            });
            changes.push(`${key}：${standard ? '旧手录标准属性转补充属性' : '保留补充属性'}`);
          };
          for (const attr of attrs) {
            if (attr.insertMode !== 1 && attr.insertMode !== 2)
              throw new CliError('对象系统属性插入方式无效', 'STORAGE_METADATA_INVALID');
            if (attr.insertMode === 1) changes.push(`未导入 ${String(attr.key)}：不复制对象旧解析值`);
            else await convert(attr, true);
          }
          for (const item of descriptors.filter((row) => row.type === 'readonlyText')) await convert(item, false);
          imported = custom as typeof imported;
          candidate.inputAttrs = values;
          candidate.orphanedInputAttrs = [];
        }
        candidate.customPropertyDescriptors = [
          ...(candidate.customPropertyDescriptors ?? []).filter(
            (item) => !groups.includes(item.type === 'readonlyText' ? 'attributes' : 'options'),
          ),
          ...imported,
        ];
        assertCustomPropertyDescriptors(candidate.customPropertyDescriptors);
        await assertDraftOptionsAllowed({
          cwd: input.cwd,
          homeDir: input.homeDir,
          typeCode: edit.identity.typeCode,
          customPropertyDescriptors: candidate.customPropertyDescriptors,
          apis: input.apis,
        });
        for (const item of candidate.customPropertyDescriptors)
          assertNoSystemAttributeConflict(namespace, { key: item.key as string, name: item.name as string });
        const nextKeys = new Set(
          [...(candidate.inputAttrs ?? []), ...candidate.customPropertyDescriptors].map((row) => row.key),
        );
        for (const row of [...(edit.draft.inputAttrs ?? []), ...(edit.draft.customPropertyDescriptors ?? [])])
          if (!nextKeys.has(row.key)) changes.push(`移除字段 ${String(row.key)}`);
        if (groups.includes('attributes') && edit.draft.orphanedInputAttrs?.length)
          changes.push(`替换待复核附加值：${JSON.stringify(edit.draft.orphanedInputAttrs)}`);
      }
      const unselected = (['attributes', 'options', 'dependencies'] as const).filter(
        (group) => !(groups as readonly string[]).includes(group),
      );
      const preview = `导入存储元数据：选定属性/配置适配后替换；所选组：${groups.join(',')}；未选组保留：${unselected.join(',') || '无'}\n${changes.join('\n')}\n${JSON.stringify({ before: edit.draft, after: candidate }, null, 2)}`;
      input.reporter?.log(preview);
      const prompts = input.prompts ?? headlessPrompts;
      if (
        !(await prompts.confirmDestructive(
          input.reporter ? '' : preview,
          '导入所选元数据',
          input.yes,
          prompts.isInteractive(),
          (message, defaultYes) => prompts.confirmQuestion(message, defaultYes),
        ))
      )
        return { imported: false, groups };
      const current = await readStorageObjectSnapshot(input);
      if (!isDeepStrictEqual(current, snapshot))
        throw new CliError('确认期间对象内容或元数据已变化，未覆盖工作稿', 'STORAGE_METADATA_CHANGED');
      if (namespace) {
        const fresh = await loadAttributeNamespace({
          typeCode: edit.identity.typeCode,
          metadataSource: 'type',
          apis: input.apis,
        });
        if (!isDeepStrictEqual(fresh, namespace))
          throw new CliError('确认期间当前类型或属性定义变化，未更新工作稿', 'STORAGE_METADATA_CHANGED');
        await assertDraftOptionsAllowed({
          cwd: input.cwd,
          homeDir: input.homeDir,
          typeCode: edit.identity.typeCode,
          customPropertyDescriptors: candidate.customPropertyDescriptors,
          apis: input.apis,
        });
        for (const [key, definition] of nameDefinitions)
          if (!isDeepStrictEqual(await readNameDefinition(key), definition))
            throw new CliError('确认期间旧属性名称定义变化', 'STORAGE_METADATA_CHANGED');
      }
      await edit.commitCheck();
      writeDraft(input.cwd, edit.identity.n, candidate);
      return { imported: true, groups };
    },
    'version-draft-import-storage',
  );
}
