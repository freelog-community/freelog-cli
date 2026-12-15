import { afterEach, expect, it, vi } from 'vitest';
import { FServiceAPI, FUtil } from '@freelog-cli/tools-lib2/node';
import { readResourceInfo } from '../../src/domain/resource/readInfo';

const originalAdapter = FUtil.Axios.defaults.adapter;
afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
});

it.each([undefined, null, '', '  ', 'undefined', 'null', 42])(
  'invalid resource target %j never reaches transport',
  async (target) => {
    const adapter = vi.fn();
    FUtil.Axios.defaults.adapter = adapter;
    expect(() => FServiceAPI.Resource.info({ resourceIdOrName: target as string })).toThrow(TypeError);
    expect(adapter).not.toHaveBeenCalled();
    const read = vi.fn();
    await expect(readResourceInfo(read, target as string)).rejects.toMatchObject({ code: 'CLI_ARGUMENT_INVALID' });
    expect(read).not.toHaveBeenCalled();
  },
);

it('resource full names retain URL encoding', async () => {
  const adapter = vi.fn(async (config) => ({
    config,
    status: 200,
    statusText: 'OK',
    headers: {},
    data: { ret: 0, errCode: 0, data: null },
  }));
  FUtil.Axios.defaults.adapter = adapter;
  await FServiceAPI.Resource.info({ resourceIdOrName: 'author/资源' });
  expect(adapter).toHaveBeenCalledOnce();
  expect(adapter).toHaveBeenLastCalledWith(
    expect.objectContaining({ url: '/v2/resources/author%2F%E8%B5%84%E6%BA%90' }),
  );
});
