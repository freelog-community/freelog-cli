import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { Header, type HeaderData } from 'tar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractTemplateArchive } from '../../src/core/templateArchive';

/** Encode actual tar headers without filesystem path normalization hiding hostile names. */
function tgz(entries: Array<HeaderData & { content?: string }>): Buffer {
  const blocks: Buffer[] = [];
  for (const data of entries) {
    const body = Buffer.from(data.content ?? '');
    const header = new Header({ mode: 0o644, mtime: new Date(0), type: 'File', ...data, size: body.length });
    const block = Buffer.alloc(512);
    header.encode(block);
    blocks.push(block, body);
    if (body.length % 512) blocks.push(Buffer.alloc(512 - (body.length % 512)));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

describe('真实tar库隔离提取：整包预验后才写盘', () => {
  let root: string, destination: string, archive: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'freelog-template-archive-'));
    destination = path.join(root, '用户 &(safe)^%!');
    mkdirSync(destination);
    archive = path.join(root, '包 &(safe)^%!.tgz');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('真实Node子进程处理合法tgz，中文及shell字符路径无损，不依赖系统tar', async () => {
    writeFileSync(
      archive,
      tgz([
        { path: 'package/', type: 'Directory' },
        { path: 'package/template/', type: 'Directory' },
        { path: 'package/template/中文 &(safe)^%!.txt', content: '字节保持\r\n<%= projectName %>' },
      ]),
    );
    await extractTemplateArchive(archive, destination);
    expect(readFileSync(path.join(destination, 'package/template/中文 &(safe)^%!.txt'), 'utf8')).toBe(
      '字节保持\r\n<%= projectName %>',
    );
  });

  it('npm包没有Directory条目时，仍完整保留源码、静态资源与深层目录字节', async () => {
    // npm pack的真实4.0.0模板只有File头；不能依靠显式目录头才能提取嵌套内容。
    const entries = [
      { path: 'package/template/src/style.css', content: 'body { color: red; }\r\n' },
      { path: 'package/template/index.html', content: '<script type="module" src="/src/main.js"></script>' },
      { path: 'package/template/src/main.js', content: 'import "./style.css";\n' },
      { path: 'package/template/package.json', content: '{"name":"<%= projectName %>"}' },
      { path: 'package/template/public/icons.svg', content: '<svg>静态字节</svg>\n' },
      { path: 'package/template/src/assets/中文 图标.bin', content: '\u0000图\u0001\u00ff\r\n' },
      { path: 'package/template/src/components/deep/View.vue', content: '<template>完整子目录</template>\n' },
    ];
    writeFileSync(archive, tgz(entries));
    await extractTemplateArchive(archive, destination);
    for (const entry of entries) {
      expect(readFileSync(path.join(destination, entry.path))).toEqual(Buffer.from(entry.content));
    }
  });

  it.each([
    '../outside',
    '/outside',
    'C:/outside',
    'C:outside',
    '\\\\server\\share\\outside',
    'package/../outside',
    'package\\..\\outside',
    'other/file',
  ])('拒绝路径%s且先出现的合法文件也没有提取', async (name) => {
    writeFileSync(
      archive,
      tgz([
        { path: 'package/template/first.txt', content: 'must not be extracted' },
        { path: name, content: 'bad' },
      ]),
    );
    await expect(extractTemplateArchive(archive, destination)).rejects.toMatchObject({ exitCode: 1 });
    expect(readdirSync(destination)).toEqual([]);
    expect(readdirSync(root).sort()).toEqual([path.basename(archive), path.basename(destination)].sort());
  });

  it.each(['SymbolicLink', 'Link', 'FIFO', 'CharacterDevice'] as const)('拒绝%s，不先提取其它文件', async (type) => {
    writeFileSync(
      archive,
      tgz([
        { path: 'package/template/first.txt', content: 'unchanged' },
        {
          path: 'package/template/link',
          type,
          ...(type === 'SymbolicLink' || type === 'Link' ? { linkpath: 'package/template/first.txt' } : {}),
        },
      ]),
    );
    await expect(extractTemplateArchive(archive, destination)).rejects.toMatchObject({ exitCode: 1 });
    expect(readdirSync(destination)).toEqual([]);
  });

  it.each(['corrupt', 'empty'] as const)('%s归档固定拒绝且不写目标', async (kind) => {
    writeFileSync(archive, kind === 'empty' ? tgz([]) : Buffer.from('not an archive'));
    await expect(extractTemplateArchive(archive, destination)).rejects.toMatchObject({ exitCode: 1 });
    expect(readdirSync(destination)).toEqual([]);
  });
});
