import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confirmLocalPath } from '../../src/domain/resource/version/file';
import { setIdentityFilePath } from '../../src/domain/resource/version/setPath';
import { createIdentity, identityFilePath, readIdentity } from '../../src/local/identity';
import { normalizeArtifactPath, normalizeProjectPath, resolveExistingProjectPath } from '../../src/local/projectPath';
import { resolveIdentity } from '../../src/local/resolve';

describe('ARCH06/08：产物输入与持久化路径分开', () => {
  let fixture: string;
  let cwd: string;

  beforeEach(() => {
    fixture = mkdtempSync(path.join(tmpdir(), 'freelog-artifact-input-'));
    cwd = path.join(fixture, 'workspace');
    mkdirSync(cwd);
    writeFileSync(path.join(cwd, 'clip.mp4'), 'original');
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'clip.mp4' });
  });

  afterEach(() => {
    rmSync(fixture, { recursive: true, force: true });
  });

  it('绝对产物输入指向同一文件，version set仍只保存相对路径', () => {
    const absolute = path.join(cwd, 'clip.mp4');
    expect(confirmLocalPath(readIdentity(cwd, 1), absolute, true, cwd)).toBe(absolute);
    expect(setIdentityFilePath(cwd, { artifact: absolute })).toMatchObject({ n: 1, filePath: 'clip.mp4' });
    expect(JSON.parse(readFileSync(identityFilePath(cwd, 1), 'utf8')).filePath).toBe('clip.mp4');
  });

  it('绝对artifact选择器能在产物删除后定位原身份而不改盘', () => {
    const absolute = path.join(cwd, 'clip.mp4');
    unlinkSync(absolute);
    const before = readFileSync(identityFilePath(cwd, 1));
    expect(resolveIdentity(cwd, `artifact:${absolute}`).n).toBe(1);
    expect(resolveIdentity(cwd, 'artifact:clip.mp4').n).toBe(1);
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  });

  it('磁盘绝对filePath仍非法，不能借输入归一静默修盘', () => {
    const identity = identityFilePath(cwd, 1);
    const raw = JSON.parse(readFileSync(identity, 'utf8'));
    writeFileSync(identity, JSON.stringify({ ...raw, filePath: path.join(cwd, 'clip.mp4') }));
    const before = readFileSync(identity);
    expect(() => resolveIdentity(cwd)).toThrowError(expect.objectContaining({ code: 'FILE_PATH_OUTSIDE_PROJECT' }));
    expect(readFileSync(identity)).toEqual(before);
    expect(() => normalizeProjectPath(cwd, path.join(cwd, 'clip.mp4'))).toThrow();
  });

  it('工程内中文空格文件两种输入等价，非artifact入口仍拒绝绝对输入', () => {
    const relative = '章节 目录/封面 图.png';
    const absolute = path.join(cwd, '章节 目录', '封面 图.png');
    expect(normalizeArtifactPath(cwd, relative)).toBe(relative);
    expect(normalizeArtifactPath(cwd, absolute)).toBe(relative);
    expect(() =>
      normalizeProjectPath(cwd, absolute, { code: 'OTHER_FILE_OUTSIDE', message: '其它文件入口' }),
    ).toThrowError(expect.objectContaining({ code: 'OTHER_FILE_OUTSIDE' }));
  });

  it.each([
    '',
    '  ',
    '.',
    '..',
    '../outside.mp4',
    '.freelog',
    '.freelog/1.json',
    'C:clip.mp4',
    'Z:/outside.mp4',
    '\\\\server\\share\\outside.mp4',
  ])('危险或不明确输入%s不能产生缓存路径', (input) => {
    expect(() => normalizeArtifactPath(cwd, input)).toThrowError(
      expect.objectContaining({ code: 'FILE_PATH_OUTSIDE_PROJECT' }),
    );
  });

  it('本机绝对根、工程外和状态目录不能借转换绕过边界', () => {
    for (const input of [cwd, path.join(fixture, 'outside.mp4'), path.join(cwd, '.freelog', '1.json')]) {
      expect(() => normalizeArtifactPath(cwd, input)).toThrowError(
        expect.objectContaining({ code: 'FILE_PATH_OUTSIDE_PROJECT' }),
      );
    }
  });

  it('真实链接不能从工程内别名访问.freelog内容', () => {
    symlinkSync(path.join(cwd, '.freelog'), path.join(cwd, 'state-alias'), 'junction');
    expect(() => resolveExistingProjectPath(cwd, path.join(cwd, 'state-alias', '1.json'))).toThrowError(
      expect.objectContaining({ code: 'FILE_PATH_OUTSIDE_PROJECT' }),
    );
    const before = readFileSync(identityFilePath(cwd, 1));
    expect(() => setIdentityFilePath(cwd, { artifact: 'state-alias/1.json' })).toThrowError(
      expect.objectContaining({ code: 'FILE_PATH_OUTSIDE_PROJECT' }),
    );
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  });

  it('工程外链接仍拒绝，普通工程内目录别名仍可使用', () => {
    const outside = path.join(fixture, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'outside.mp4'), 'outside');
    symlinkSync(outside, path.join(cwd, 'outside-alias'), 'junction');
    expect(() => resolveExistingProjectPath(cwd, path.join(cwd, 'outside-alias', 'outside.mp4'))).toThrow();
    mkdirSync(path.join(cwd, 'media'));
    writeFileSync(path.join(cwd, 'media', 'inside.mp4'), 'inside');
    symlinkSync(path.join(cwd, 'media'), path.join(cwd, 'media-alias'), 'junction');
    expect(resolveExistingProjectPath(cwd, path.join(cwd, 'media-alias', 'inside.mp4'))).toBe(
      path.join(cwd, 'media', 'inside.mp4'),
    );
  });
});
