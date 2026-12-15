/** 合集类型的命令侧菜单；树及详情校验由领域层负责。 */
import { CliError } from '../../core/errors';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import type { PromptPort } from '../../ports/interaction';
import {
  getCollectionTypeInfo,
  readCollectionTypeTree,
  searchCollectionTypeLeaves,
  hasCollectionTypeChildren,
  isCollectionTypeCandidate,
  type CollectionTypeNode,
  type CollectionTypeApis,
  type ResolvedCollectionType,
} from '../../domain/collection/resourceTypes';

/** TTY 提供分层、搜索、精确 code 三种路径，最终都回到详情接口复验。 */
export async function chooseCollectionLeafType(
  apis: CollectionTypeApis = {},
  prompts: PromptPort = terminalPrompts,
): Promise<ResolvedCollectionType> {
  const frames: Array<{ nodes: CollectionTypeNode[]; path: string[] }> = [
    { nodes: await readCollectionTypeTree(apis), path: [] },
  ];
  while (frames.length > 0) {
    const frame = frames[frames.length - 1]!;
    const action = await prompts.selectQuestion(
      `选择合集类型${frame.path.length ? `（${frame.path.join(' / ')}）` : ''}`,
      [
        ...frame.nodes.map((node) => ({
          name: `${[...frame.path, node.name].join(' / ')} (${node.code})`,
          value: `node:${node.code}`,
        })),
        { name: '搜索合集类型', value: '__search__' },
        { name: '直接输入类型编号', value: '__code__' },
        ...(frames.length > 1 ? [{ name: '返回上一级', value: '__back__' }] : []),
        { name: '取消', value: '__cancel__' },
      ],
    );
    if (action === '__cancel__') throw new CliError('已取消合集类型选择', 'COLLECTION_TYPE_CANCELLED');
    if (action === '__back__') {
      frames.pop();
      continue;
    }
    if (action === '__code__') return getCollectionTypeInfo(await prompts.askInput('输入合集最终叶子类型编号'), apis);
    if (action === '__search__') {
      const found = await searchCollectionTypeLeaves(await prompts.askInput('搜索合集类型'), apis);
      if (found.length === 0) throw new CliError('没有匹配的启用合集最终叶子类型', 'COLLECTION_TYPE_NOT_FOUND');
      const code = await prompts.selectQuestion(
        '选择搜索结果',
        found.map((item) => ({ name: `${item.label} (${item.code})`, value: item.code })),
      );
      return getCollectionTypeInfo(code, apis);
    }
    const node = frame.nodes.find((item) => `node:${item.code}` === action);
    if (!node) throw new CliError('合集类型选择无效', 'COLLECTION_TYPE_INVALID');
    if (isCollectionTypeCandidate(node)) return getCollectionTypeInfo(node.code, apis);
    if (!hasCollectionTypeChildren(node))
      throw new CliError('该类型不是可用的合集最终叶子', 'COLLECTION_TYPE_NOT_LEAF');
    frames.push({ nodes: node.children, path: [...frame.path, node.name] });
  }
  throw new CliError('已取消合集类型选择', 'COLLECTION_TYPE_CANCELLED');
}
