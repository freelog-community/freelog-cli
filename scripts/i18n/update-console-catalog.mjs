/** Explicit developer-only refresh. Runtime commands use the bundled snapshot and never call OSS. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const consoleCatalogUrl = 'https://freelog-i18n.oss-cn-shenzhen.aliyuncs.com/configs-test/i18n.json';
const defaultTarget = fileURLToPath(new URL('../../packages/tools-lib/src/i18n/console-catalog.json', import.meta.url));

function validateCatalog(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0)
    throw new Error('词表必须是非空的key映射');
  for (const [key, entry] of Object.entries(value)) {
    if (
      !key.trim() ||
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      typeof entry.zh_CN !== 'string' ||
      Object.values(entry).some((text) => typeof text !== 'string')
    )
      throw new Error('词表包含不合法的翻译条目');
  }
}

/** Inject only transport/time/target for isolated tests; source URL and credentials policy stay fixed. */
export async function refreshConsoleCatalog({
  target = defaultTarget,
  fetchImpl = fetch,
  now = () => new Date(),
  timeoutMs = 15_000,
  maxBytes = 4 * 1024 * 1024,
} = {}) {
  const controller = new AbortController();
  let timer;
  let temporary;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('词表下载超时，保留旧快照'));
    }, timeoutMs);
  });
  try {
    const translations = await Promise.race([
      (async () => {
        const response = await fetchImpl(`${consoleCatalogUrl}?timestamp=${now().getTime()}`, {
          signal: controller.signal,
          redirect: 'error',
          credentials: 'omit',
        });
        if (response.status !== 200 || !response.body) throw new Error('词表下载失败，保留旧快照');
        const chunks = [];
        let length = 0;
        const reader = response.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > maxBytes) throw new Error('词表超过大小限制，保留旧快照');
            chunks.push(Buffer.from(value));
          }
        } finally {
          // Abort/cancel also closes a stalled body; no late response can write a snapshot.
          void reader.cancel().catch(() => undefined);
        }
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        validateCatalog(value);
        return value;
      })(),
      deadline,
    ]);
    clearTimeout(timer);
    const snapshot = {
      source: consoleCatalogUrl,
      fetchedAt: now().toISOString(),
      entryCount: Object.keys(translations).length,
      // Digest covers UTF-8 JSON.stringify(translations), excluding metadata/pretty-printing.
      sha256: createHash('sha256').update(JSON.stringify(translations)).digest('hex'),
      translations,
    };
    await mkdir(path.dirname(target), { recursive: true });
    temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: 'wx' });
    await rename(temporary, target);
    return {
      source: snapshot.source,
      fetchedAt: snapshot.fetchedAt,
      entryCount: snapshot.entryCount,
      sha256: snapshot.sha256,
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (temporary) await rm(temporary, { force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('请使用 pnpm i18n:sync，不接受额外参数');
    console.log(JSON.stringify(await refreshConsoleCatalog(), null, 2));
  } catch {
    // No arbitrary HTTP exception/response body in developer logs either.
    console.error('Console词表刷新失败；旧快照保持原样，请检查网络及词表结构后重新执行');
    process.exitCode = 1;
  }
}
