/** 作者资源状态：官方Resource.info/update契约；与节点访问状态、策略状态分开。 */
import { CliError } from '../../core/errors';

export type ResourceStatus = 0 | 1 | 2 | 4 | 8;
export type ListedResourceStatus = 1 | 8;
export type ResourceVisibility = 'public' | 'unlisted';

/** 仅数值枚举合法，不将字符串或未知位组合解释成已发行状态。 */
export function isResourceStatus(value: unknown): value is ResourceStatus {
  return value === 0 || value === 1 || value === 2 || value === 4 || value === 8;
}

/** 非公开影响市场发现，不影响精确来源的上架资格；授权仍另行核验。 */
export function isListedResourceStatus(value: unknown): value is ListedResourceStatus {
  return value === 1 || value === 8;
}

/** 参数和领域调用共用映射；默认公开，不根据旧状态猜测用户意图。 */
export function resourceVisibilityStatus(visibility: unknown = 'public'): ListedResourceStatus {
  if (visibility === 'public') return 1;
  if (visibility === 'unlisted') return 8;
  throw new CliError('公开范围只能是 public（公开）或 unlisted（非公开）', 'RESOURCE_VISIBILITY_INVALID');
}

/** 将已核实的上架状态用于预览与结果提示，不能把下架或未知值当作非公开。 */
export function resourceVisibilityLabel(status: ListedResourceStatus): '公开上架' | '非公开上架' {
  return status === 1 ? '公开上架' : '非公开上架';
}
