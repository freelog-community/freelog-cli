/** 策略模板快照的纯分页与文本投影；不读取主体、不请求平台或选择签约策略。 */
import { CliError } from '../../core/errors';
import type { PolicyTemplate } from './template';

export type PolicyTemplatePage = {
  page: number;
  pageCount: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  items: PolicyTemplate[];
};

/** 作者侧保持20条，展品侧显式选择50条；资源自身策略不使用此分页。 */
export const POLICY_TEMPLATE_PAGE_SIZE = 20;

/** 在同一内存快照上切页，页码失败不得触发重新请求。 */
export function policyTemplatePage(
  templates: readonly PolicyTemplate[],
  page: number,
  pageSize: 20 | 50 = POLICY_TEMPLATE_PAGE_SIZE,
): PolicyTemplatePage {
  const pageCount = Math.max(1, Math.ceil(templates.length / pageSize));
  if (!Number.isInteger(page) || page < 1 || page > pageCount) {
    throw new CliError(`策略模板页码超出范围，当前共 ${pageCount} 页`, 'POLICY_TEMPLATE_PAGE');
  }
  return {
    page,
    pageCount,
    total: templates.length,
    hasPrevious: page > 1,
    hasNext: page < pageCount,
    items: templates.slice((page - 1) * pageSize, page * pageSize),
  };
}

/** 作者侧的非交互文本格式；其它主体可以保留自己的展示方式。 */
export function formatPolicyTemplatePage(page: PolicyTemplatePage): string {
  const header = `第 ${page.page}/${page.pageCount} 页，共 ${page.total} 个授权策略模板`;
  if (page.items.length === 0) return `${header}\n没有可用授权策略模板`;
  return [
    header,
    ...page.items.map((item) =>
      [item.id, item.name, `${item.fields.length} 个参数`, item.summary].filter(Boolean).join('\t'),
    ),
  ].join('\n');
}
