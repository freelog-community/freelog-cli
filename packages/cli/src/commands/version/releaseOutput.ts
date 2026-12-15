import type { VersionReleaseResult } from '../../domain/resource/version/releaseResult';

/** 只格式化用例的完成结果，保留普通终端的备稿、取消及变稿保留提示。 */
export function formatVersionReleaseResult(result: VersionReleaseResult): string {
  if (result.outcome === 'prepared') return '已备稿，未提交';
  if (result.outcome === 'cancelled') return '已取消';
  return result.draftRetained
    ? `${result.version} 已提交；工作稿已变化并完整保留，请检查后准备下一版，勿重复提交此版本`
    : result.version;
}
