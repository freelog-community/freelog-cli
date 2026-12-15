import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confirmLocalPath } from '../../../../src/domain/resource/version/file';
import { setIdentityFilePath } from '../../../../src/domain/resource/version/setPath';
import {
  assertArtifactAnchor,
  assertArtifactPath,
  prepareUploadPath,
  zipDirectoryContents,
} from '../../../../src/domain/resource/version/zip';
import { createIdentity } from '../../../../src/local/identity';

function zipEntryNames(zipPath: string): string[] {
  const buf = readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('zip eocd missing');
  }
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdCount = buf.readUInt16LE(eocd + 10);
  const names: string[] = [];
  let offset = cdOffset;
  for (let i = 0; i < cdCount; i += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      break;
    }
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    names.push(buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8'));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

describe('T6.1 路径确认与 zip', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-t61-'));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it('四种路径组合', async () => {
    const dist = path.join(cwd, 'dist');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'index.js'), 'ok');
    writeFileSync(path.join(cwd, 'clip.mp4'), 'bin');
    writeFileSync(path.join(cwd, 'me.zip'), 'zip');

    const zip = await zipDirectoryContents(dist);
    try {
      expect(zip.endsWith('.zip')).toBe(true);
      expect(() => assertArtifactPath('RT001', dist)).not.toThrow();

      expect(() => assertArtifactPath('RT001', path.join(cwd, 'me.zip'))).not.toThrow();
      expect(() => assertArtifactPath('RT002', path.join(cwd, 'me.zip'))).not.toThrow();
      expect(() => assertArtifactAnchor('RT001', path.join(cwd, 'me.zip'))).not.toThrow();
      expect(() => assertArtifactAnchor('RT002', path.join(cwd, 'clip.mp4'))).not.toThrow();
      await expect(prepareUploadPath('RT001', path.join(cwd, 'me.zip'))).resolves.toBe(path.join(cwd, 'me.zip'));

      expect(() => assertArtifactPath('VIDEO', dist)).toThrow(/不支持文件夹/);
      expect(() => assertArtifactPath('VIDEO', path.join(cwd, 'clip.mp4'))).not.toThrow();
    } finally {
      // 只删除本次创建的临时ZIP，不扫描或清理其它测试/用户的临时文件。
      rmSync(zip);
    }
  });

  it('zip 根没有套一层文件夹', async () => {
    const dist = path.join(cwd, 'dist');
    mkdirSync(path.join(dist, 'assets'), { recursive: true });
    writeFileSync(path.join(dist, 'index.js'), '1');
    writeFileSync(path.join(dist, 'assets', 'a.css'), 'c');
    const zip = await zipDirectoryContents(dist);
    try {
      const names = zipEntryNames(zip);
      expect(names.some((name) => name === 'index.js' || name.startsWith('index.js'))).toBe(true);
      expect(names.some((name) => name.startsWith('assets/'))).toBe(true);
      expect(names.every((name) => !name.startsWith('dist/'))).toBe(true);
      expect(names).toEqual([...names].sort());
    } finally {
      rmSync(zip);
    }
  });

  it('工程根不能打 zip；--yes 且记录不在须 --artifact', async () => {
    mkdirSync(path.join(cwd, '.freelog'));
    writeFileSync(path.join(cwd, 'package.json'), '{}');
    await expect(zipDirectoryContents(cwd)).rejects.toMatchObject({
      message: '不要把工程根当产物目录，请指定 dist 或 build。',
    });

    const identity = {
      n: 1,
      schemaVersion: 1 as const,
      subject: 'resource' as const,
      name: 'clip',
      typeCode: 'VIDEO',
      filePath: 'gone.mp4',
    };
    expect(() => confirmLocalPath(identity, undefined, true, cwd)).toThrow('请 --artifact 指定本地文件或目录');
    writeFileSync(path.join(cwd, 'gone.mp4'), 'x');
    expect(confirmLocalPath(identity, undefined, true, cwd)).toBe(path.resolve(cwd, 'gone.mp4'));
  });

  it.each(['relative', 'absolute'] as const)('version set 在写入前拒绝其它身份占用（%s路径）', (pathMode) => {
    writeFileSync(path.join(cwd, 'a.mp4'), 'a');
    writeFileSync(path.join(cwd, 'b.mp4'), 'b');
    createIdentity(cwd, { subject: 'resource', resourceId: 'res_a', name: 'a', typeCode: 'VIDEO', filePath: 'a.mp4' });
    createIdentity(cwd, { subject: 'resource', resourceId: 'res_b', name: 'b', typeCode: 'VIDEO', filePath: 'b.mp4' });

    const artifact = pathMode === 'absolute' ? path.join(cwd, 'b.mp4') : 'b.mp4';
    expect(() => setIdentityFilePath(cwd, { file: 'id:res_a', artifact })).toThrow(
      expect.objectContaining({ code: 'SET_ARTIFACT_OCCUPIED' }),
    );
  });

  it.each(['relative', 'absolute'] as const)('version set 拒绝主题目录锚点嵌套（%s路径）', (pathMode) => {
    mkdirSync(path.join(cwd, 'theme-dist', 'nested'), { recursive: true });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_theme_a',
      name: 'a',
      typeCode: 'RT001',
      filePath: 'theme-dist',
    });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_theme_b',
      name: 'b',
      typeCode: 'RT001',
      filePath: 'other-dist',
    });

    const artifact = pathMode === 'absolute' ? path.join(cwd, 'theme-dist', 'nested') : 'theme-dist/nested';
    expect(() => setIdentityFilePath(cwd, { file: 'id:res_theme_b', artifact })).toThrow(
      expect.objectContaining({ code: 'SET_ARTIFACT_OCCUPIED' }),
    );
  });

  it.each(['relative', 'absolute'] as const)('version set 拒绝软链接逃逸（%s路径）', (pathMode) => {
    const outside = mkdtempSync(path.join(tmpdir(), 'freelog-outside-'));
    try {
      writeFileSync(path.join(outside, 'outside.mp4'), 'x');
      // 构造失败必须让测试失败，不能跳过真正的逃逸校验却报告PASS。
      symlinkSync(outside, path.join(cwd, 'linked'), 'junction');
      writeFileSync(path.join(cwd, 'local.mp4'), 'x');
      createIdentity(cwd, {
        subject: 'resource',
        resourceId: 'res_local',
        name: 'local',
        typeCode: 'VIDEO',
        filePath: 'local.mp4',
      });

      const artifact = pathMode === 'absolute' ? path.join(cwd, 'linked', 'outside.mp4') : 'linked/outside.mp4';
      expect(() => setIdentityFilePath(cwd, { file: 'id:res_local', artifact })).toThrow(
        expect.objectContaining({ code: 'FILE_PATH_OUTSIDE_PROJECT' }),
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
