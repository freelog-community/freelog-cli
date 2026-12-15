/** UE09：存储读取区分后端明确原因与未知传输；不得消费失败data。 */
import { expect, it } from 'vitest';
import { ApiResponseError } from '../../../src/platform/api';
import { storageRead } from '../../../src/domain/storage/read';

const denied = { ret: 0, errCode: 2, msg: '当前存储空间不允许访问', data: [] };
it.each(['response', 'sdk'] as const)('存储查询%s业务失败返回后端msg，不冒充空列表', async (mode) => {
  await expect(
    storageRead(
      {
        cwd: 'unused',
        apis: {
          bucketList: async () => {
            if (mode === 'sdk') throw new ApiResponseError('private diagnostic', denied, 2);
            return denied;
          },
        },
      },
      'bucketList',
    ),
  ).rejects.toMatchObject({ message: '当前存储空间不允许访问' });
});
it('未知传输异常仍用受控存储提示，不透传异常message', async () => {
  await expect(
    storageRead(
      {
        cwd: 'unused',
        apis: {
          bucketList: async () => {
            throw new Error('synthetic private');
          },
        },
      },
      'bucketList',
    ),
  ).rejects.toMatchObject({ code: 'STORAGE_READ_INVALID', message: '存储查询失败或结果不完整，已停止' });
});
