import { describe, expect, it } from 'vitest';
import {
  buildCreatePresentableBody,
  buildFormDefaults,
  resolvePolicyIds,
  validateExhibitFields,
} from '../src/domain/resource-to-node/form.js';
import { AuthCliError } from '../src/errors.js';
import type { ResourceInfo } from '../src/types.js';

const resource: ResourceInfo = {
  resourceId: 'rid',
  resourceTitle: '标题',
  resourceName: 'owner/demo',
  resourceTypeCode: 'image',
  subjectType: 1,
  policies: [
    { policyId: 'p1', policyName: '免费', policyText: 'FOR PUBLIC', status: 1 },
    { policyId: 'p2', policyName: '关闭', policyText: '', status: 0 },
  ],
};

describe('form and submit body', () => {
  it('builds UI-aligned defaults without linking title/name later', () => {
    expect(buildFormDefaults(resource)).toEqual({
      exhibitTitle: '标题',
      exhibitName: 'demo',
    });
  });

  it('requires at least one enabled policy id', () => {
    expect(() => resolvePolicyIds(['p1'], [])).toThrow(AuthCliError);
    expect(resolvePolicyIds(['p1'], ['p1'])).toEqual(['p1']);
  });

  it('builds create body with empty authExcludedItems and main resource only', () => {
    const fields = validateExhibitFields('标题', 'demo');
    const body = buildCreatePresentableBody({
      nodeId: 12,
      version: '1.0.0',
      resource,
      presentableTitle: fields.presentableTitle,
      presentableName: fields.presentableName,
      autoUpdateStatus: 1,
      policyIds: ['p1'],
    });
    expect(body.authExcludedItems).toEqual([]);
    expect(body.batchSignContracts).toEqual([{ resourceId: 'rid', subjectType: 1, policyIds: ['p1'] }]);
    expect(body.presentableName).toBe('demo');
  });
});
