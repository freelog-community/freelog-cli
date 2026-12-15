import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { terminalPrompts, terminalReporter } from '../../../src/adapters/terminalInteraction';
import { chooseLeafType } from '../../../src/commands/shared/resourceTypePicker';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCreateCommand } from '../../../src/commands/create/create';
import { askInput, confirmQuestion, isInteractive, selectQuestion } from '../../../src/core/tty';
import { loginAccount } from '../../../src/domain/account/login';
import { createResource } from '../../../src/domain/resource/create';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { createIdentity, listIdentities, readIdentity } from '../../../src/local/identity';
import { writeDraft } from '../../../src/local/draft';
import { lockFilePath } from '../../../src/local/lock';
import { FServiceAPI } from '../../../src/platform/api';

vi.mock('../../../src/core/tty', async (original) => ({
  ...(await original<typeof import('../../../src/core/tty')>()),
  isInteractive: vi.fn(),
  askInput: vi.fn(),
  confirmQuestion: vi.fn(),
  selectQuestion: vi.fn(),
}));
vi.mock('../../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: {
        ...actual.FServiceAPI.Resource,
        info: vi.fn(),
        create: vi.fn(),
        getResourceTypeInfoByCode: vi.fn(),
        resourceTypes: vi.fn(),
        ListSimpleByParentCode: vi.fn(),
      },
    },
  };
});

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  function walk(directory: string) {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  }
  walk(root);
  return files;
}

describe('create实际TTY流程与CLI接线（Step1§0–5，问句边界替身）', () => {
  let cwd: string, homeDir: string;
  let events: string[];
  let output: string[];
  const leaf = (code = 'VIDEO') => ({
    code,
    name: code === 'IMAGE' ? '图片' : '视频',
    nameChain: '不可信路径',
    isTerminate: true,
    status: 1,
    subjectType: 1,
  });
  const tree = () => ({
    ret: 0,
    errCode: 0,
    data: [{ code: 'GROUP', name: '内容', children: ['VIDEO', 'IMAGE', 'RT001', 'RT002'].map((code) => leaf(code)) }],
  });
  beforeEach(async () => {
    vi.resetAllMocks();
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-create-interactive-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-create-interactive-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic-token' } }),
    });
    writeFileSync(path.join(cwd, 'artifact.mp4'), 'synthetic artifact');
    events = [];
    output = [];
    vi.spyOn(console, 'log').mockImplementation((message) => {
      output.push(String(message));
    });
    vi.mocked(isInteractive).mockReturnValue(true);
    vi.mocked(askInput).mockImplementation(async () => {
      throw new Error('UNEXPECTED_QUESTION');
    });
    vi.mocked(selectQuestion).mockImplementation(async () => {
      throw new Error('UNEXPECTED_SELECTION');
    });
    vi.mocked(confirmQuestion).mockImplementation(async () => {
      events.push('confirm');
      return true;
    });
    vi.mocked(FServiceAPI.Resource.getResourceTypeInfoByCode).mockImplementation(async ({ code }) => {
      events.push(`type:${code}`);
      return { ret: 0, errCode: 0, data: leaf(code) } as never;
    });
    vi.mocked(FServiceAPI.Resource.resourceTypes).mockResolvedValue(tree() as never);
    vi.mocked(FServiceAPI.Resource.ListSimpleByParentCode).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: [{ code: 'VIDEO', name: '视频' }],
    } as never);
    vi.mocked(FServiceAPI.Resource.info).mockImplementation(async () => {
      events.push('lookup');
      return { ret: 0, errCode: 0, data: null } as never;
    });
    vi.mocked(FServiceAPI.Resource.create).mockImplementation(async ({ name }) => {
      events.push('post');
      return { ret: 0, errCode: 0, data: { resourceId: 'new_id', resourceName: 'alice/' + name } } as never;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });
  const input = () => ({
    cwd,
    homeDir,
    file: 'artifact.mp4',
    prompts: terminalPrompts,
    reporter: terminalReporter,
    chooseType: async () => (await chooseLeafType()).code,
  });
  const explicit = () => ({ ...input(), type: 'VIDEO', title: '标题', name: 'new' });
  const noPost = (before: Record<string, string>) => {
    expect(FServiceAPI.Resource.create).not.toHaveBeenCalled();
    expect(snapshot(cwd)).toEqual(before);
  };

  it('create的绝对产物接续同一路径未绑定身份，不重复登记或缓存绝对路径', async () => {
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
    const created = await createResource({ ...explicit(), file: path.join(cwd, 'artifact.mp4'), yes: true });
    expect(created).toMatchObject({ n: 1, resourceId: 'new_id', filePath: 'artifact.mp4' });
    expect(listIdentities(cwd)).toHaveLength(1);
    expect(readIdentity(cwd, 1).filePath).toBe('artifact.mp4');
    expect(FServiceAPI.Resource.create).toHaveBeenCalledOnce();
  });

  it.each(['tree', 'code', 'search'] as const)(
    '缺少type/title/name经%s共用选择器、默认标识与最终确认创建',
    async (mode) => {
      if (mode === 'tree')
        vi.mocked(selectQuestion).mockResolvedValueOnce('node:GROUP').mockResolvedValueOnce('node:VIDEO');
      else
        vi.mocked(selectQuestion)
          .mockResolvedValueOnce(mode === 'code' ? '__code__' : '__search__')
          .mockResolvedValueOnce('VIDEO');
      const answers = [...(mode === 'tree' ? [] : [mode === 'code' ? 'VIDEO' : '视频']), '  标题  ', ''];
      vi.mocked(askInput).mockImplementation(async (message) => {
        events.push(`ask:${message}`);
        return answers.shift()!;
      });
      const saved = await createResource(input());
      expect(saved).toMatchObject({ resourceId: 'new_id', name: '标题', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
      expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
        resourceTitle: '标题',
        name: '标题',
        resourceTypeCode: 'VIDEO',
      });
      expect(confirmQuestion).toHaveBeenCalledOnce();
      expect(vi.mocked(confirmQuestion).mock.calls[0]![0]).toContain('立即创建');
      expect(output.join('\n')).toContain('内容 / 视频（VIDEO）');
      expect(output.join('\n')).toContain('alice/标题');
      expect(events.slice(-3)).toEqual(['type:VIDEO', 'lookup', 'post']);
      expect(events.indexOf('confirm')).toBeLessThan(events.lastIndexOf('type:VIDEO'));
    },
  );

  it('已有合法参数不重复问；最终确认后复验类型与查重', async () => {
    await createResource(explicit());
    expect(askInput).not.toHaveBeenCalled();
    expect(selectQuestion).not.toHaveBeenCalled();
    expect(events).toEqual(['type:VIDEO', 'lookup', 'confirm', 'type:VIDEO', 'lookup', 'post']);
  });

  it('已验证工程类型复用并显示完整路径，仍在线复验后才POST', async () => {
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
    await createResource({ ...input(), title: '标题', name: 'new' });
    expect(selectQuestion).not.toHaveBeenCalled();
    expect(output.join('\n')).toContain('已使用工程类型：内容 / 视频（VIDEO）');
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).toHaveBeenCalledTimes(2);
    expect(listIdentities(cwd)).toHaveLength(1);
  });

  it.each([false, 'throw'] as const)('最终确认%s保持全部原字节且零POST', async (answer) => {
    writeFileSync(path.join(cwd, 'other.mp4'), 'unrelated existing artifact');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'old',
      resourceName: 'alice/old',
      name: 'old',
      typeCode: 'VIDEO',
      filePath: 'other.mp4',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fileSha1: 'synthetic-sha',
      filename: 'other.mp4',
      customPropertyDescriptors: [{ key: 'keep', value: 'draft' }],
    });
    const before = snapshot(cwd);
    if (answer === false) vi.mocked(confirmQuestion).mockResolvedValueOnce(false);
    else vi.mocked(confirmQuestion).mockRejectedValueOnce(new Error('SYNTHETIC_PROMPT_CANCEL'));
    await expect(createResource(explicit())).rejects.toBeDefined();
    expect(confirmQuestion).toHaveBeenCalledOnce();
    noPost(before);
  });

  it.each(['title', 'name', 'type'] as const)('%s问句取消零POST且保留原字节', async (at) => {
    const before = snapshot(cwd);
    vi.mocked(askInput).mockRejectedValue(new Error('SYNTHETIC_PROMPT_CANCEL'));
    vi.mocked(selectQuestion).mockRejectedValue(new Error('SYNTHETIC_PROMPT_CANCEL'));
    const request = {
      ...input(),
      ...(at === 'type' ? {} : { type: 'VIDEO' }),
      ...(at === 'name' ? { title: '标题' } : {}),
    };
    await expect(createResource(request)).rejects.toBeDefined();
    expect(at === 'type' ? selectQuestion : askInput).toHaveBeenCalled();
    noPost(before);
  });

  it('标题空白/超长必须重问，保留显式name不被新标题覆盖', async () => {
    vi.mocked(askInput)
      .mockResolvedValueOnce('   ')
      .mockResolvedValueOnce('长'.repeat(101))
      .mockResolvedValueOnce('新标题');
    await createResource({ ...input(), type: 'VIDEO', name: 'explicit' });
    expect(askInput).toHaveBeenCalledTimes(3);
    expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
      resourceTitle: '新标题',
      name: 'explicit',
      resourceTypeCode: 'VIDEO',
    });
  });

  it('默认标识来自标题前60；规范化提示与请求键一致', async () => {
    vi.mocked(askInput).mockResolvedValueOnce('');
    const title = `${'题'.repeat(58)} @尾巴`;
    await createResource({ ...input(), type: 'VIDEO', title });
    expect(vi.mocked(askInput).mock.calls[0]![0]).toContain(title.slice(0, 60));
    expect(output.join('\n')).toContain(`您的资源授权标识将自动转换为${'题'.repeat(58)}_`);
    expect(vi.mocked(FServiceAPI.Resource.create).mock.lastCall?.[0]).toMatchObject({ name: `${'题'.repeat(58)}_` });
  });

  it.each([false, true])('显式超长标识yes=%s在类型查询前拒绝并保留稿', async (yes) => {
    writeFileSync(path.join(cwd, 'other.mp4'), 'other');
    createIdentity(cwd, {
      subject: 'resource',
      typeCode: 'VIDEO',
      filePath: 'other.mp4',
      resourceId: 'old',
      resourceName: 'alice/old',
      name: 'old',
      env: 'test',
    });
    writeDraft(cwd, 1, { description: 'keep draft' });
    const before = snapshot(cwd);
    await expect(createResource({ ...explicit(), name: ' x'.repeat(31), yes })).rejects.toMatchObject({
      code: 'CREATE_NAME_TOO_LONG',
    });
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(askInput).not.toHaveBeenCalled();
    noPost(before);
  });

  it('TTY超长标识重问，不能截断后查询或提交', async () => {
    vi.mocked(askInput).mockResolvedValueOnce('x'.repeat(61)).mockResolvedValueOnce('valid__name');
    await createResource({ ...input(), type: 'VIDEO', title: '标题' });
    expect(askInput).toHaveBeenCalledTimes(2);
    expect(output.join('\n')).toContain('不超过60个字符');
    expect(FServiceAPI.Resource.info).toHaveBeenCalledTimes(2);
    for (const [params] of vi.mocked(FServiceAPI.Resource.info).mock.calls) {
      expect(params.resourceIdOrName).toBe('alice/valid__name');
    }
    expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
      resourceTitle: '标题',
      name: 'valid__name',
      resourceTypeCode: 'VIDEO',
    });
  });

  it('别人的占用标识TTY重问，自己的壳不允许换名再创建', async () => {
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValueOnce({
      ret: 0,
      errCode: 0,
      data: { resourceId: 'other', userId: 8 },
    } as never);
    vi.mocked(askInput).mockResolvedValueOnce('replacement');
    await createResource(explicit());
    expect(vi.mocked(FServiceAPI.Resource.create).mock.lastCall?.[0]).toMatchObject({ name: 'replacement' });
    expect(askInput).toHaveBeenCalledOnce();
  });

  it.each([false, true])('自己的线上壳latest=%s不能改名绕过；保留现场', async (published) => {
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValueOnce({
      ret: 0,
      errCode: 0,
      data: { resourceId: 'mine', userId: 7, ...(published ? { latestVersion: '1.0.0' } : {}) },
    } as never);
    const before = snapshot(cwd);
    await expect(createResource(explicit())).rejects.toMatchObject({ code: 'CREATE_OWN_SHELL' });
    expect(askInput).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    noPost(before);
  });

  it('授权标识空白重新问；显式非法字符规范化不覆盖标题', async () => {
    vi.mocked(askInput).mockResolvedValueOnce('   ').mockResolvedValueOnce('my @clip');
    await createResource({ ...input(), type: 'VIDEO', title: '保持原标题' });
    expect(askInput).toHaveBeenCalledTimes(2);
    expect(output.join('\n')).toContain('您的资源授权标识将自动转换为my_clip');
    expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
      resourceTitle: '保持原标题',
      name: 'my_clip',
      resourceTypeCode: 'VIDEO',
    });
  });

  it.each([false, true])('HTTP404在确认前或确认后均不得触发创建：%s', async (afterConfirmation) => {
    if (afterConfirmation)
      vi.mocked(FServiceAPI.Resource.info).mockResolvedValueOnce({ ret: 0, errCode: 0, data: null } as never);
    vi.mocked(FServiceAPI.Resource.info).mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    const before = snapshot(cwd);
    await expect(createResource(explicit())).rejects.toMatchObject({ code: 'PLATFORM_HTTP_NOT_FOUND' });
    noPost(before);
  });

  it('查重失败不当作占用重问或创建成功', async () => {
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValueOnce({ ret: 1, errCode: 0, data: {} } as never);
    const before = snapshot(cwd);
    await expect(createResource(explicit())).rejects.toMatchObject({ code: 'CREATE_LOOKUP_FAILED' });
    expect(askInput).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    noPost(before);
  });

  it.each(['type', 'name'] as const)('确认后%s线上变化安全失败，不能凭确认前快照POST', async (changed) => {
    const before = snapshot(cwd);
    if (changed === 'type')
      vi.mocked(FServiceAPI.Resource.getResourceTypeInfoByCode)
        .mockResolvedValueOnce({ ret: 0, errCode: 0, data: leaf() } as never)
        .mockResolvedValueOnce({ ret: 0, errCode: 0, data: { ...leaf(), status: 0 } } as never);
    else
      vi.mocked(FServiceAPI.Resource.info)
        .mockResolvedValueOnce({ ret: 0, errCode: 0, data: null } as never)
        .mockResolvedValueOnce({ ret: 0, errCode: 0, data: { resourceId: 'occupied', userId: 7 } } as never);
    await expect(createResource(explicit())).rejects.toBeDefined();
    expect(confirmQuestion).toHaveBeenCalledOnce();
    noPost(before);
  });

  it.each(['valid', 'invalid'] as const)('确认期间外部%s身份变化必须拒绝，保留外部当前字节', async (change) => {
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
    let external: Record<string, string> = {};
    vi.mocked(confirmQuestion).mockImplementationOnce(async () => {
      const file = path.join(cwd, '.freelog/1.json');
      writeFileSync(
        file,
        change === 'invalid' ? '{' : JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), typeCode: 'IMAGE' }),
      );
      external = snapshot(cwd);
      delete external[path.relative(cwd, lockFilePath(cwd))];
      return true;
    });
    await expect(createResource(explicit())).rejects.toMatchObject(
      change === 'invalid'
        ? { code: 'IDENTITY_INVALID' }
        : { code: 'CREATE_LOCAL_STATE_CHANGED', message: '创建期间本地资源状态已变化，请核对后重新执行' },
    );
    noPost(external);
  });

  it.each(['identity', 'artifact'] as const)(
    '最后查重GET回调修改%s也必须在POST前拒绝且不覆盖外部修改',
    async (change) => {
      createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
      let external: Record<string, string> = {};
      let gets = 0;
      vi.mocked(FServiceAPI.Resource.info).mockImplementation(async () => {
        if (++gets === 2) {
          if (change === 'artifact') unlinkSync(path.join(cwd, 'artifact.mp4'));
          else {
            const file = path.join(cwd, '.freelog/1.json');
            writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), typeCode: 'IMAGE' }));
          }
          external = snapshot(cwd);
          delete external[path.relative(cwd, lockFilePath(cwd))];
        }
        return { ret: 0, errCode: 0, data: null } as never;
      });
      await expect(createResource(explicit())).rejects.toMatchObject({
        code: change === 'artifact' ? 'ARTIFACT_ANCHOR_MISSING' : 'CREATE_LOCAL_STATE_CHANGED',
      });
      expect(gets).toBe(2);
      noPost(external);
    },
  );

  it.each([false, true])('未绑定普通工程显式改类型确认%s，仅最终成功时保存新类型', async (accept) => {
    createIdentity(cwd, { subject: 'resource', typeCode: 'IMAGE', filePath: 'artifact.mp4' });
    const before = snapshot(cwd);
    vi.mocked(confirmQuestion).mockResolvedValueOnce(accept).mockResolvedValueOnce(true);
    if (accept) {
      await createResource(explicit());
      expect(readIdentity(cwd, 1).typeCode).toBe('VIDEO');
      expect(confirmQuestion).toHaveBeenCalledTimes(2);
    } else {
      await expect(createResource(explicit())).rejects.toBeDefined();
      noPost(before);
    }
    const question = vi.mocked(confirmQuestion).mock.calls[0]![0];
    expect(question).toContain('IMAGE');
    expect(question).toContain('VIDEO');
  });

  it.each(['RT001', 'RT002'])('工程类型%s仍固定，不能因交互放宽', async (typeCode) => {
    createIdentity(cwd, { subject: 'resource', typeCode, filePath: 'artifact.mp4' });
    const before = snapshot(cwd);
    await expect(createResource(explicit())).rejects.toMatchObject({ code: 'CREATE_FIXED_TYPE' });
    expect(confirmQuestion).not.toHaveBeenCalled();
    noPost(before);
  });

  it.each(['slash', 'artifact', 'bound', 'bad-state'] as const)('前置%s失败在问句与类型查询前拒绝', async (failure) => {
    let request = input();
    if (failure === 'slash') Object.assign(request, { name: 'alice/full' });
    if (failure === 'artifact') request = { cwd, homeDir } as typeof request;
    if (failure === 'bound')
      createIdentity(cwd, {
        subject: 'resource',
        resourceId: 'old',
        resourceName: 'alice/old',
        name: 'old',
        typeCode: 'VIDEO',
        filePath: 'artifact.mp4',
        env: 'test',
      });
    if (failure === 'bad-state') {
      createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
      writeFileSync(path.join(cwd, '.freelog/1.json'), '{');
    }
    const before = snapshot(cwd);
    await expect(createResource(request)).rejects.toBeDefined();
    expect(askInput).not.toHaveBeenCalled();
    expect(selectQuestion).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    noPost(before);
  });

  it('产物被其它身份占用时不能借交互改写目标', async () => {
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'artifact.mp4' });
    writeFileSync(path.join(cwd, 'second.mp4'), 'second artifact');
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'second.mp4' });
    const before = snapshot(cwd);
    await expect(createResource({ ...explicit(), selector: 'file:2.json' })).rejects.toMatchObject({
      code: 'CREATE_FILE_OCCUPIED',
    });
    expect(askInput).not.toHaveBeenCalled();
    expect(selectQuestion).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    noPost(before);
  });

  it.each([false, true])('非TTY/yes=%s缺失参数仍按既有错误拒绝，不自动询问', async (yes) => {
    vi.mocked(isInteractive).mockReturnValue(yes);
    const before = snapshot(cwd);
    await expect(createResource({ ...input(), yes })).rejects.toMatchObject({
      code: yes ? 'CREATE_YES_FLAGS' : 'CREATE_TITLE_REQUIRED',
    });
    expect(askInput).not.toHaveBeenCalled();
    expect(selectQuestion).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    noPost(before);
  });

  it.each([false, true])('非TTY或yes=%s保持原参数及请求行为，不问句', async (yes) => {
    vi.mocked(isInteractive).mockReturnValue(yes);
    await createResource({ ...explicit(), yes });
    expect(askInput).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    expect(events).toEqual(['type:VIDEO', 'lookup', 'post']);
  });

  it('无端口默认非交互，不探测宿主TTY也不隐式输出', async () => {
    vi.mocked(isInteractive).mockImplementation(() => {
      throw new Error('HOST_TTY_MUST_NOT_BE_READ');
    });
    await createResource({ ...explicit(), prompts: undefined, reporter: undefined, chooseType: undefined });
    expect(askInput).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
    expect(output).toEqual([]);
    expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
      resourceTitle: '标题',
      name: 'new',
      resourceTypeCode: 'VIDEO',
    });
  });

  it('注入的类型选择只返回code，领域仍复验叶子，伪造父类型零写', async () => {
    const before = snapshot(cwd);
    vi.mocked(FServiceAPI.Resource.getResourceTypeInfoByCode).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { ...leaf('PARENT'), isTerminate: false },
    } as never);
    const chooseType = vi.fn(async () => 'PARENT');
    await expect(
      createResource({
        ...explicit(),
        type: undefined,
        chooseType,
        prompts: { ...headlessPrompts, isInteractive: () => true },
        reporter: undefined,
      }),
    ).rejects.toMatchObject({ code: 'TYPE_NOT_LEAF' });
    expect(chooseType).toHaveBeenCalledOnce();
    noPost(before);
  });

  it.each([false, true])('纯决定端口填写字段、最终确认=%s，保持零写取消或完整提交', async (confirmed) => {
    const before = snapshot(cwd),
      answers = ['端口标题', 'port-name'];
    const ask = vi.fn(async () => answers.shift()!);
    const confirm = vi.fn(async () => confirmed);
    const request = createResource({
      ...explicit(),
      title: undefined,
      name: undefined,
      reporter: undefined,
      prompts: { ...headlessPrompts, isInteractive: () => true, askInput: ask, confirmQuestion: confirm },
    });
    if (confirmed) {
      await expect(request).resolves.toMatchObject({ resourceId: 'new_id', title: '端口标题' });
      expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
        resourceTitle: '端口标题',
        name: 'port-name',
        resourceTypeCode: 'VIDEO',
      });
    } else {
      await expect(request).rejects.toMatchObject({ code: 'CREATE_CANCELLED' });
      noPost(before);
    }
    expect(ask).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledOnce();
    expect(askInput).not.toHaveBeenCalled();
    expect(confirmQuestion).not.toHaveBeenCalled();
  });

  it('真实create命令把缺省字段交给真实domain问句并输出创建ID', async () => {
    vi.mocked(selectQuestion).mockResolvedValueOnce('node:GROUP').mockResolvedValueOnce('node:VIDEO');
    vi.mocked(askInput).mockResolvedValueOnce('命令标题').mockResolvedValueOnce('command-name');
    await createCreateCommand().parseAsync(['node', 'freelog-cli', '--cwd', cwd, '--artifact', 'artifact.mp4']);
    expect(confirmQuestion).toHaveBeenCalledOnce();
    expect(FServiceAPI.Resource.create).toHaveBeenCalledExactlyOnceWith({
      resourceTitle: '命令标题',
      name: 'command-name',
      resourceTypeCode: 'VIDEO',
    });
    expect(output.at(-1)).toBe('new_id');
  });
});
