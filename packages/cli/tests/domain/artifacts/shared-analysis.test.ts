import { describe, expect, it, vi } from 'vitest';
import { waitAnalyze, waitAnalyzeSse } from '../../../src/domain/artifacts/analyze';

describe('共享分析能力只返回同SHA的SSE终态', () => {
  it.each([2, 3])('请求保留目标类型且status %s终态不被重新解释', async (status) => {
    const destroy = vi.fn();
    const stream = Object.assign(
      (async function* () {
        yield `data: ${JSON.stringify({ sha1: 'other', metaAnalyzeStatus: 2 })}\n\n`;
        yield `data: ${JSON.stringify({ sha1: 'sha', metaAnalyzeStatus: 1 })}\n\n`;
        const payload = Buffer.from(
          `data: ${JSON.stringify({ sha1: 'sha', metaAnalyzeStatus: status, label: '原著作者' })}\n\n`,
        );
        const split = payload.indexOf(Buffer.from('著')) + 1;
        yield payload.subarray(0, split);
        yield payload.subarray(split);
      })(),
      { destroy },
    );
    const filesListInfoSse = vi.fn(async () => stream);
    await expect(waitAnalyze('sha', 'RT003012', { filesListInfoSse })).resolves.toEqual({
      sha1: 'sha',
      metaAnalyzeStatus: status,
      label: '原著作者',
    });
    expect(filesListInfoSse).toHaveBeenCalledExactlyOnceWith({ sha1: 'sha', resourceTypeCode: 'RT003012' });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('无终态及坏JSON分别失败且关闭原流，不缓存或重发', async () => {
    const destroy = vi.fn();
    const incomplete = Object.assign(
      (async function* () {
        yield 'data: {"status":1}\n\n';
      })(),
      { destroy },
    );
    await expect(waitAnalyzeSse(incomplete, 'sha')).rejects.toMatchObject({ code: 'FILE_ANALYZE_STREAM_INCOMPLETE' });
    expect(destroy).toHaveBeenCalledOnce();
    const failedDestroy = vi.fn();
    const invalid = Object.assign(
      (async function* () {
        yield 'data: INVALID_SYNTHETIC_JSON\n\n';
      })(),
      { destroy: failedDestroy },
    );
    await expect(waitAnalyzeSse(invalid, 'sha')).rejects.toMatchObject({
      code: 'FILE_ANALYZE_STREAM_INVALID',
      message: '属性解析流返回了无效数据',
    });
    expect(failedDestroy).toHaveBeenCalledOnce();
  });
});
