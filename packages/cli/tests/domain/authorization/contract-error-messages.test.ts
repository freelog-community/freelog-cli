/** UE07：合同读取失败不能假装无合同，后端安全原因须进入真实查询出口。 */
import { expect, it } from 'vitest';
import { ApiResponseError } from '../../../src/platform/api';
import { contractResponseData, querySubjectContracts } from '../../../src/domain/authorization/contracts/facts';
import { readContractSubjects } from '../../../src/domain/authorization/contracts/subjects';
it('失败合同信封保留平台原因，即使带空数组也不能成为无合同', () => {
  expect(() => contractResponseData({ ret: 0, errCode: 2, msg: '当前账号不能查询该主体的合同', data: [] })).toThrow(
    expect.objectContaining({ code: 'CONTRACT_RESPONSE_INVALID', message: '当前账号不能查询该主体的合同' }),
  );
});
it('默认查询编排保留SDK业务拒绝原因且不消费合同数据', async () => {
  await expect(
    querySubjectContracts({
      subjects: [{ id: 'r1', type: 1 }],
      licensee: { id: 'r2', type: 1 },
      query: async () => {
        throw new ApiResponseError('private', { ret: 0, errCode: 2, msg: '不允许查询该合同', data: null });
      },
    }),
  ).rejects.toMatchObject({ code: 'PLATFORM_REQUEST_REJECTED', message: '不允许查询该合同' });
});
it('签约来源读取保留平台明确原因，不伪装成身份无效', async () => {
  await expect(
    readContractSubjects(['r1'], async () => {
      throw new ApiResponseError('private', { ret: 0, errCode: 2, msg: '该来源暂不可查询', data: null });
    }),
  ).rejects.toMatchObject({ code: 'PLATFORM_REQUEST_REJECTED', message: '该来源暂不可查询' });
});
