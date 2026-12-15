import { expect } from 'vitest';

/** Explicit remote resource facts for draft edits; the caller chooses the published latest independently of the local draft. */
export function draftEditResourceInfo(resourceId: string, userId: number, latestVersion?: string) {
  return async (params: Record<string, unknown>) => {
    expect(params).toEqual({ resourceIdOrName: resourceId, isLoadLatestVersionInfo: 1 });
    return {
      ret: 0,
      errCode: 0,
      data: {
        resourceId,
        userId,
        subjectType: 1,
        status: 4,
        baseUpcastResources: [],
        ...(latestVersion === undefined ? {} : { latestVersion }),
      },
    };
  };
}
