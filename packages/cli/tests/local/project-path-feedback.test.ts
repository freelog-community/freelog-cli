import { describe, expect, it } from 'vitest';
import { normalizeProjectPath } from '../../src/local/projectPath';

describe('产物路径提示区分绝对路径与真正越界', () => {
  const error = { code: 'CREATE_FILE_OUTSIDE', message: '--artifact 必须落在当前工程里' };

  it.each(['C:/novel/chapters/01.md', '/novel/chapters/01.md', '\\\\server\\share\\01.md'])(
    '绝对路径%s保持原错误码，并说明相对--cwd',
    (file) => {
      expect(() => normalizeProjectPath(process.cwd(), file, error)).toThrowError(
        expect.objectContaining({ code: error.code, message: expect.stringContaining('相对于 --cwd') }),
      );
    },
  );

  it('合法相对路径仍可用，真正越界仍拒绝', () => {
    expect(normalizeProjectPath(process.cwd(), './chapters/01.md', error)).toBe('chapters/01.md');
    expect(() => normalizeProjectPath(process.cwd(), '../01.md', error)).toThrowError(expect.objectContaining(error));
    expect(() => normalizeProjectPath(process.cwd(), '.freelog/1.json', error)).toThrowError(
      expect.objectContaining(error),
    );
  });
});
