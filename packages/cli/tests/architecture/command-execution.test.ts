import type { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/bin/program';
import {
  commandExecution,
  executeCommandContract,
  executionAllowsPending,
  executionIsQuery,
  withCommandExecution,
} from '../../src/commands/shared/execution';
import { CliError } from '../../src/core/errors';
import baseline from './fixtures/command-execution-baseline.json';

const trace = vi.hoisted(() => ({ events: undefined as string[] | undefined }));
vi.mock('../../src/domain/collection/tags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/domain/collection/tags')>();
  return {
    ...actual,
    assertCollectionTagMode: (...args: Parameters<typeof actual.assertCollectionTagMode>) => {
      trace.events?.push('validate-collection-tag-mode');
      return actual.assertCollectionTagMode(...args);
    },
  };
});

function entries(command: Command, parents: string[] = []): Array<{ path: string; command: Command }> {
  const parts = command.parent ? [...parents, command.name()] : [];
  const hasAction = typeof (command as Command & { _actionHandler?: unknown })._actionHandler === 'function';
  return [
    ...(hasAction ? [{ path: parts.join(' '), command }] : []),
    ...command.commands.flatMap((child) => entries(child, parts)),
  ];
}
function find(root: Command, path: string): Command {
  return path.split(' ').reduce((command, name) => command.commands.find((child) => child.name() === name)!, root);
}
type Probe =
  'baseline' | 'explicitResource' | 'emptyResource' | 'noYes' | 'noArguments' | 'conflictingTags' | 'editTags';
async function observation(
  path: string,
  json: boolean,
  tty: boolean,
  probe: Probe,
  overrides: Record<string, unknown> = {},
) {
  const root = createProgram();
  const command = find(root, path);
  root.setOptionValue('json', json);
  root.setOptionValue('yes', probe !== 'noYes');
  if (probe === 'explicitResource') command.setOptionValue('resource', 'id:SYNTHETIC_RESOURCE');
  if (probe === 'emptyResource') command.setOptionValue('resource', '');
  if (probe === 'conflictingTags') {
    command.setOptionValue('tag', ['synthetic']);
    command.setOptionValue('clearTags', true);
  }
  if (probe === 'editTags') command.setOptionValue('editTags', true);
  for (const [name, value] of Object.entries(overrides)) command.setOptionValue(name, value);
  command.args = probe === 'noArguments' ? [] : command.registeredArguments.map((_, i) => `SYNTHETIC_ARGUMENT_${i}`);
  const events = ['resolve-environment', 'set-auth-search-cwd'];
  let errorCode: string | null = null;
  trace.events = events;
  try {
    await executeCommandContract(command, () => tty, {
      validateSelector: (selector) => {
        events.push('validate-explicit-selector');
        if (selector === '') throw new CliError('synthetic empty selector', 'IDENTITY_RESOURCE_NOT_FOUND');
      },
      restoreBeforeSelection: () => {
        events.push('project-lock:preselect-resource');
      },
      assertNoPending: () => {
        events.push('project-lock:pending-operation-gate', 'assert-no-pending-operation');
      },
      chooseAuthorResource: async (recovery) => {
        events.push(`choose-author-resource:${recovery ? 'recovery' : 'normal'}`);
      },
    });
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    if (typeof error.code !== 'string') throw error;
    errorCode = error.code;
  } finally {
    trace.events = undefined;
  }
  const contract = commandExecution(command);
  const query = executionIsQuery(contract, json, tty);
  return {
    pureQuery: query,
    pendingReadAllowed: executionAllowsPending(contract, query),
    resourceFree: contract.scope !== 'author',
    events,
    errorCode,
  };
}

describe('命令自声明执行契约', () => {
  it('每个可执行入口都有有效契约，历史入口保留且只增加已批准命令', () => {
    const current = entries(createProgram());
    expect(current.map((entry) => entry.path).sort()).toEqual(
      [
        ...baseline.commands.map((command) => command.path),
        'resource show',
        'exhibit update',
        'exhibit properties show',
        'exhibit properties set',
        'exhibit collection create',
        'exhibit collection type list',
        'exhibit collection list',
        'exhibit collection show',
        'exhibit collection item list',
        'exhibit collection item add',
        'exhibit collection item remove',
        'exhibit collection sort move',
        'exhibit collection sort quick',
        'exhibit collection sort direction',
        'exhibit collection auto show',
        'exhibit collection auto set',
        'exhibit collection auto on',
        'exhibit collection auto off',
      ].sort(),
    );
    for (const { path, command } of current) expect(commandExecution(command).scope, path).toBeTruthy();
  });

  it('保留入口四组合七探针保留重构前的执行属性、错误码和阶段顺序', async () => {
    expect(baseline.provenance.sourceCommit).toBe('b4027dcb7807d06070938a513ffd4c2f88b3b515');
    const profiles = new Map(baseline.effectProfiles.map(({ id, ...value }) => [id, value]));
    const probes: Probe[] = [
      'baseline',
      'explicitResource',
      'emptyResource',
      'noYes',
      'noArguments',
      'conflictingTags',
      'editTags',
    ];
    let count = 0;
    for (const command of baseline.commands)
      for (const mode of command.modes)
        for (const probe of probes) {
          // 只替换本轮正式采用的早期JSON配置确认规则，历史重构快照保持原字节。
          const expected =
            mode.json &&
            probe === 'noYes' &&
            ['version option add', 'version option set', 'version option rm'].includes(command.path)
              ? {
                  pureQuery: false,
                  pendingReadAllowed: false,
                  resourceFree: false,
                  events: ['resolve-environment', 'set-auth-search-cwd'],
                  errorCode: 'FORM_NEED_YES',
                }
              : profiles.get(mode[probe]);
          expect(
            await observation(command.path, mode.json, mode.tty, probe),
            `${command.path}/${JSON.stringify(mode)}/${probe}`,
          ).toEqual(expected);
          count++;
        }
    expect(count).toBe(3024);
  }, 60000);

  it('没有主体声明的入口和不存在的子命令声明不能静默放行', async () => {
    const { Command } = await import('commander');
    expect(() => commandExecution(new Command('undeclared'))).toThrowError(
      expect.objectContaining({ code: 'COMMAND_EXECUTION_INVALID' }),
    );
    expect(() =>
      withCommandExecution(new Command('group'), { scope: 'workspace' }, { absent: { query: 'always' } }),
    ).toThrowError(expect.objectContaining({ code: 'COMMAND_EXECUTION_INVALID' }));
    const malformed = withCommandExecution(new Command('malformed'), { scope: 'workspace', query: 'unknown' } as never);
    expect(() => commandExecution(malformed)).toThrowError(
      expect.objectContaining({ code: 'COMMAND_EXECUTION_INVALID' }),
    );
  });

  it('组合误用仍先返回原参数错误，不能为判断目标提前前滚或校验selector', async () => {
    const attribute = await observation('version attr set', true, true, 'noYes', { resource: '' });
    expect(attribute.errorCode).toBe('FORM_NEED_YES');
    expect(attribute.events).toEqual(['resolve-environment', 'set-auth-search-cwd']);
    const create = await observation('collection create', false, true, 'emptyResource');
    expect(create.errorCode).toBe('COLLECTION_RESOURCE_NOT_SUPPORTED');
    expect(create.events).toEqual(['resolve-environment', 'set-auth-search-cwd']);
  });

  it('组声明被叶子覆盖，属性查看和修改保留各自执行规则', () => {
    const program = createProgram();
    expect(commandExecution(find(program, 'version attr add')).jsonSelection).toBe('allow-menu');
    expect(commandExecution(find(program, 'version attr review')).query).toBe('always');
    expect(commandExecution(find(program, 'version attr review discard')).query).toBe('never');
  });
});
