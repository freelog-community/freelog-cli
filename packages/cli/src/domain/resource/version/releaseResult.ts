/** 版本用例的真实完成分支；备稿和取消均留稿，只有提交成功才携带已发行版本号。 */
export type VersionReleaseResult =
  | { resourceId: string; outcome: 'prepared' | 'cancelled'; version: null; draftRetained: true }
  | { resourceId: string; outcome: 'published'; version: string; draftRetained: boolean };
