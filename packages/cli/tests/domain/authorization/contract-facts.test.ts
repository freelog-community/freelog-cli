import { describe, expect, it, vi } from 'vitest';
import { querySubjectContracts } from '../../../src/domain/authorization/contracts/facts';

const fact = {
  contractId: 'contract-a',
  subjectId: 'source',
  subjectType: 1,
  licenseeId: 'owner',
  licenseeIdentityType: 1,
  policyId: 'policy',
  status: 0,
  authStatus: 128,
};
const envelope = (data: unknown) => ({ ret: 0, errCode: 0, data });
describe('共享合同主体事实', () => {
  it('按真实乙方查询，待支付合同保留为已签事实', async () => {
    const query = vi.fn(async () => envelope([fact]));
    const result = await querySubjectContracts({
      subjects: [{ id: 'source', type: 1 }],
      licensee: { id: 'owner', type: 1 },
      query,
    });
    expect(query).toHaveBeenCalledExactlyOnceWith({
      subjectIds: 'source',
      licenseeId: 'owner',
      licenseeIdentityType: 1,
      isLoadPolicyInfo: 1,
      isTranslate: 1,
    });
    expect(result).toEqual([fact]);
  });
  it.each([1, 2, 4] as const)('三类乙方不混为个人身份：%s', async (type) => {
    const licenseeId = type === 2 ? 81 : 'owner';
    const query = vi.fn(async () => envelope([{ ...fact, subjectType: 4, licenseeId, licenseeIdentityType: type }]));
    const result = await querySubjectContracts({
      subjects: [{ id: 'source', type: 4 }],
      licensee: { id: licenseeId, type },
      query,
    });
    expect(result[0]).toMatchObject({ subjectType: 4, licenseeId: String(licenseeId), licenseeIdentityType: type });
  });
  it.each([
    { subjectId: 'other' },
    { subjectType: 4 },
    { licenseeId: 'other' },
    { licenseeIdentityType: 3 },
    { policyId: '' },
    { contractId: ' contract-a' },
    { status: '0' },
    { authStatus: undefined },
    { subjectId: 'unrequested', subjectType: undefined },
  ])('坏记录不能变成未签约后再次创建：%j', async (change) => {
    await expect(
      querySubjectContracts({
        subjects: [{ id: 'source', type: 1 }],
        licensee: { id: 'owner', type: 1 },
        query: async () => envelope([{ ...fact, ...change }]),
      }),
    ).rejects.toMatchObject({ code: 'CONTRACT_RESPONSE_INVALID' });
  });
  it.each([
    [],
    { data: [fact] },
    { ret: 1, errCode: 0, data: [fact] },
    { ret: 0, errCode: '0', data: [fact] },
    envelope({ dataList: [fact] }),
    envelope([fact, fact]),
  ])('失败信封、猜测结构、重复合同均拒绝', async (response) => {
    await expect(
      querySubjectContracts({
        subjects: [{ id: 'source', type: 1 }],
        licensee: { id: 'owner', type: 1 },
        query: async () => response,
      }),
    ).rejects.toMatchObject({ code: 'CONTRACT_RESPONSE_INVALID' });
  });
  it('不展开原始认证异常', async () => {
    await expect(
      querySubjectContracts({
        subjects: [{ id: 'source', type: 1 }],
        licensee: { id: 'owner', type: 1 },
        query: async () => {
          throw new Error('SYNTHETIC_PRIVATE_HTTP');
        },
      }),
    ).rejects.toMatchObject({ code: 'CONTRACT_QUERY_FAILED', message: '合同查询失败，未执行签约' });
  });
});
