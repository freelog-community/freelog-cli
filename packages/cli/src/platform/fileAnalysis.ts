/** Connect to the file-analysis endpoint. Event parsing is owned by the analysis domain. */
import { FServiceAPI, withNodeStreamRequest } from './api';
import { throwPlatformReadError } from './readRequest';

/** 打开属性解析流并交给调用方消费，只在建连失败时转换平台错误。 */
export async function readFileAnalysis<T>(
  params: Parameters<typeof FServiceAPI.Storage.filesListInfoSse>[0],
  consume: (stream: AsyncIterable<Uint8Array | string>) => Promise<T>,
): Promise<T> {
  let opened = false;
  try {
    return await withNodeStreamRequest(
      (controls) => FServiceAPI.Storage.filesListInfoSse(params, controls),
      (stream) => {
        opened = true;
        return consume(stream);
      },
    );
  } catch (error) {
    if (opened) throw error;
    throwPlatformReadError(error, {
      code: 'FILE_ANALYZE_CONNECT_FAILED',
      message: '无法连接属性解析服务或连接超时，请检查网络或代理设置',
    });
  }
}
