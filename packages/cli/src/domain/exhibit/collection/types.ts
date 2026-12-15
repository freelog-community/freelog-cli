/** 主体5的类型选择；不复用作者主体1/4的资格规则，也不开放自定义类型。 */
import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import { FServiceAPI } from '../../../platform/api';
import { object, request } from '../../../platform/response';
import { withCollectionActor, type CollectionInput } from './access';

export type CollectionType = { code: string; name: string; path: string[]; children: CollectionType[] };

/** 公开查询入口固定登录主体与环境；类型树只帮助发现code，创建仍复验启用最终叶子。 */
export async function listExhibitCollectionTypes(input: CollectionInput) {
  return withCollectionActor(input, async () => ({ data: await readExhibitCollectionTypes(input) }));
}

/** 整棵树验证路径和唯一code，叶子最终还必须由详情确认主体5及启用状态。 */
export async function readExhibitCollectionTypes(input: CollectionInput): Promise<CollectionType[]> {
  const raw = await request(
    input.apis?.resourceTypes ?? ((p) => FServiceAPI.Resource.resourceTypes(p)),
    { category: 1, status: 1, subjectType: 5 },
    'EXHIBIT_COLLECTION_TYPE_INVALID',
  );
  const codes = new Set<string>();
  const decode = (values: unknown, parents: string[]): CollectionType[] => {
    if (!Array.isArray(values)) throw new CliError('类型树不完整', 'EXHIBIT_COLLECTION_TYPE_INVALID');
    return values.map((value) => {
      if (
        !object(value) ||
        typeof value.code !== 'string' ||
        !value.code.trim() ||
        typeof value.name !== 'string' ||
        !value.name.trim() ||
        codes.has(value.code)
      )
        throw new CliError('类型树存在缺失或重复身份', 'EXHIBIT_COLLECTION_TYPE_INVALID');
      codes.add(value.code);
      const path = [...parents, value.name];
      return {
        code: value.code,
        name: value.name,
        path,
        children: value.children === undefined || value.children === '' ? [] : decode(value.children, path),
      };
    });
  };
  return decode(raw, []);
}
const leaves = (nodes: CollectionType[]): CollectionType[] =>
  nodes.flatMap((node) => (node.children.length ? leaves(node.children) : [node]));

/** 直接输入和交互选择共用最终验证，列表候选不能代替启用叶子详情。 */
export async function resolveExhibitCollectionType(input: CollectionInput, code: string): Promise<CollectionType> {
  if (!code.trim()) throw new CliError('请提供展品合集类型', 'EXHIBIT_COLLECTION_TYPE_REQUIRED');
  const tree = await readExhibitCollectionTypes(input);
  const selected = leaves(tree).find((node) => node.code === code.trim());
  const raw = await request(
    input.apis?.getTypeInfo ?? ((p) => FServiceAPI.Resource.getResourceTypeInfoByCode(p as never)),
    { code: code.trim() },
    'EXHIBIT_COLLECTION_TYPE_INVALID',
  );
  if (
    !object(raw) ||
    raw.code !== code.trim() ||
    raw.status !== 1 ||
    raw.isTerminate !== true ||
    !(Array.isArray(raw.subjectType) ? raw.subjectType : [raw.subjectType]).some(
      (type) => type === 5 || type === '5',
    ) ||
    !selected
  )
    throw new CliError('必须选择启用的展品合集最终叶子类型', 'EXHIBIT_COLLECTION_TYPE_NOT_LEAF');
  return selected;
}

/** 层级、搜索和直接输入都返回code，最终资格仍由resolve重新核验。 */
export async function chooseExhibitCollectionType(input: CollectionInput): Promise<string> {
  const prompts = input.prompts ?? headlessPrompts;
  if (!prompts.isInteractive()) throw new CliError('请显式提供 --type <叶子code>', 'EXHIBIT_COLLECTION_TYPE_REQUIRED');
  const tree = await readExhibitCollectionTypes(input);
  const frames = [tree];
  for (;;) {
    const nodes = frames[frames.length - 1]!;
    const picked = await prompts.selectQuestion(
      '选择展品合集类型',
      [
        ...nodes.map((node) => ({ name: `${node.name} (${node.code})`, value: `node:${node.code}` })),
        { name: '搜索类型', value: 'search' },
        { name: '直接输入类型编号', value: 'code' },
        ...(frames.length > 1 ? [{ name: '返回上一级', value: 'back' }] : []),
        { name: '取消', value: 'cancel' },
      ],
      'stderr',
    );
    if (picked === 'cancel') throw new CliError('已取消创建展品合集', 'CANCELLED');
    if (picked === 'back' && frames.length > 1) {
      frames.pop();
      continue;
    }
    if (picked === 'code') return prompts.askInput('展品合集叶子类型编号', 'stderr');
    if (picked === 'search') {
      const text = (await prompts.askInput('搜索类型名称', 'stderr')).trim();
      const candidates = leaves(tree).filter((node) => node.path.join(' / ').includes(text));
      if (!text || !candidates.length)
        throw new CliError('没有匹配的展品合集类型', 'EXHIBIT_COLLECTION_TYPE_NOT_FOUND');
      const result = await prompts.selectQuestion(
        '选择类型完整路径',
        candidates.map((node) => ({ name: `${node.path.join(' / ')} (${node.code})`, value: node.code })),
        'stderr',
      );
      if (!candidates.some((node) => node.code === result))
        throw new CliError('类型选择无效', 'EXHIBIT_COLLECTION_TYPE_INVALID');
      return result;
    }
    const selected = nodes.find((node) => `node:${node.code}` === picked);
    if (!selected) throw new CliError('类型选择无效', 'EXHIBIT_COLLECTION_TYPE_INVALID');
    if (!selected.children.length) return selected.code;
    frames.push(selected.children);
  }
}
