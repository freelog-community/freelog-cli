/** 以Console实际最终请求为预期，SDK必须完整携带显式资料和四字段覆盖，不回传展品读对象。 */
import { afterEach, expect, it } from 'vitest';
import { FServiceAPI, FUtil } from '../../src/platform/api';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';

const previous = FUtil.Axios.defaults.adapter;
afterEach(() => {
  FUtil.Axios.defaults.adapter = previous;
  resetEnvForTests();
});
it('资料及覆盖PUT有不同路径，路径身份不进入body，name及空串不丢失', async () => {
  applyCliEnv({ flag: 'test' });
  const calls: unknown[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    calls.push({ method: config.method, url: config.url, data: JSON.parse(config.data) });
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: true } };
  };
  await FServiceAPI.Exhibit.updatePresentable({
    presentableId: 'exact-exhibit',
    presentableTitle: '标题',
    presentableIntro: '',
    tags: [],
    coverImages: ['https://image.freelog.cn/one.png'],
  });
  await FServiceAPI.Exhibit.updateRewriteProperty({
    presentableId: 'exact-exhibit',
    rewriteProperty: [{ key: 'options_text', name: '文本', value: '', remark: '来自定义' }],
  });
  expect(calls).toEqual([
    {
      method: 'put',
      url: '/v2/presentables/exact-exhibit',
      data: {
        presentableTitle: '标题',
        presentableIntro: '',
        tags: [],
        coverImages: ['https://image.freelog.cn/one.png'],
      },
    },
    {
      method: 'put',
      url: '/v2/presentables/exact-exhibit/rewriteProperty',
      data: { rewriteProperty: [{ key: 'options_text', name: '文本', value: '', remark: '来自定义' }] },
    },
  ]);
});
