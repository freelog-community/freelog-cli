/** Resource type menu only; domain APIs retain all type qualification rules. */
import { CliError } from '../../core/errors';
import type { PromptPort } from '../../ports/interaction';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import {
  getTypeInfo,
  searchLeafTypes,
  resourceTypeTree,
  isEnabledResourceLeafCandidate,
  hasChildren,
  type TypeNode,
  type TypeApis,
} from '../../domain/resourceTypes/service';

type TreeFrame = { nodes: TypeNode[]; title: string };

async function selectFromLeaves(
  items: TypeNode[],
  message: string,
  prompts: Pick<PromptPort, 'askInput' | 'selectQuestion'>,
): Promise<TypeNode> {
  if (items.length === 0) {
    throw new CliError('没有匹配的启用最终叶子类型', 'TYPE_NOT_FOUND');
  }
  const byCode = new Map(items.map((item) => [item.code, item]));
  const code = await prompts.selectQuestion(
    message,
    items.map((item) => ({
      name: `${item.nameChain ?? item.name} (${item.code})`,
      value: item.code,
    })),
  );
  const selected = byCode.get(code);
  if (!selected) throw new CliError('资源类型选择无效', 'TYPE_PICK_INVALID');
  return selected;
}

/**
 * TTY 统一选择器：逐级树形选择，同时在每一层可搜索或精确输入 code；只有叶子才能确认。
 * 搜索结果和直接输入都再走 getTypeInfo，避免把显示数据当作最终契约。
 */
export async function chooseLeafType(
  apis: TypeApis = {},
  prompts: Pick<PromptPort, 'askInput' | 'selectQuestion'> = terminalPrompts,
): Promise<TypeNode> {
  const frames: TreeFrame[] = [{ nodes: await resourceTypeTree(apis), title: '资源类型' }];
  while (frames.length > 0) {
    const frame = frames[frames.length - 1]!;
    const choices = [
      ...frame.nodes.map((node) => ({
        name: `${node.name}${node.code ? ` (${node.code})` : ''}`,
        value: `node:${node.code}`,
      })),
      { name: '搜索资源类型', value: '__search__' },
      { name: '直接输入类型编号', value: '__code__' },
      ...(frames.length > 1 ? [{ name: '返回上一级', value: '__back__' }] : []),
      { name: '取消', value: '__cancel__' },
    ];
    const picked = await prompts.selectQuestion(`选择${frame.title}`, choices);
    if (picked === '__cancel__') {
      throw new CliError('已取消资源类型选择', 'TYPE_PICK_CANCELLED');
    }
    if (picked === '__back__') {
      frames.pop();
      continue;
    }
    if (picked === '__code__') {
      return getTypeInfo(await prompts.askInput('输入最终叶子类型编号'), apis);
    }
    if (picked === '__search__') {
      const keyword = (await prompts.askInput('搜索资源类型')).trim();
      const result = await selectFromLeaves(await searchLeafTypes(keyword, apis), '选择搜索结果', prompts);
      return getTypeInfo(result.code, apis);
    }
    const node = frame.nodes.find((item) => `node:${item.code}` === picked);
    if (!node) {
      throw new CliError('资源类型选择无效', 'TYPE_PICK_INVALID');
    }
    if (isEnabledResourceLeafCandidate(node)) {
      return getTypeInfo(node.code, apis);
    }
    if (!hasChildren(node)) {
      throw new CliError('该类型不是可用的最终叶子', 'TYPE_NOT_LEAF');
    }
    frames.push({ nodes: node.children, title: node.nameChain ?? node.name });
  }
  throw new CliError('已取消资源类型选择', 'TYPE_PICK_CANCELLED');
}
