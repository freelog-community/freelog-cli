/** 独立场景预期：Vitest与原生Node探针复用，不复制实现计算expected。 */
import { ApiResponseError, FServiceAPI, FUtil } from '@freelog-cli/tools-lib2/node';
import { Command } from 'commander';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { getNodes } from '../src/api/nodes.js';
import { AuthCliError } from '../src/errors.js';
import { AUTH_MODULE_PROTOCOL, type AuthRuntime, type JournalSnapshot } from '../src/module/contract.js';
import { AuthCommandError } from '../src/module/error.js';
import { registerAuthCommands } from '../src/module/register.js';
const { AxiosError } = createRequire(new URL('../../tools-lib/package.json', import.meta.url))('axios');

function fixture() {
  const state = {
    source: {
      resourceId: 'source',
      resourceName: 'author/source',
      resourceTitle: '来源标题',
      subjectType: 1,
      resourceTypeCode: 'RT006',
      latestVersion: '1.10.0',
      status: 1,
      policies: [{ policyId: 'policy', policyName: '免费', policyText: 'FOR PUBLIC', status: 1 }],
      baseUpcastResources: [],
    },
    versions: ['1.9.0', '1.10.0', '1.2.0'],
    node: { nodeId: 12, ownerUserId: 7, status: 1, nodeTitle: '节点', nodeName: 'node' },
    created: null as Record<string, unknown> | null,
    body: null as Record<string, unknown> | null,
    records: [] as JournalSnapshot[],
    events: [] as string[],
    inputs: ['展品标题', 'demo'],
    output: undefined as unknown,
    onConfirm: () => {},
    failNameLookup: undefined as Error | undefined,
    nameResponse: undefined as Record<string, unknown> | undefined,
    failPost: undefined as Error | undefined,
    createResponse: undefined as Record<string, unknown> | undefined,
    badReadback: false,
    resourceMissing: false,
    resourceHttp404: false,
    closed: 0,
    takenNames: [] as string[],
  };
  const originalAdapter = FUtil.Axios.defaults.adapter;
  FUtil.Axios.defaults.adapter = async (config) => {
    const url = config.url;
    let data: unknown;
    assert.equal(config.timeout, 15000);
    assert.ok(config.signal);
    if (url === '/v2/nodes') data = { dataList: [state.node], totalItem: 1 };
    else if (url === '/v2/nodes/12') data = state.node;
    else if (url === '/v2/resources/source') {
      if (state.resourceHttp404)
        throw new AxiosError('private', 'ERR_BAD_RESPONSE', config, undefined, {
          config,
          status: 404,
          statusText: 'Not Found',
          headers: {},
          data: {},
        });
      data = state.resourceMissing ? null : state.source;
    } else if (url === '/v2/resources/source/versions')
      data = state.versions.map((version) => ({ resourceId: 'source', version }));
    else if (url === '/v2/resources/types/getInfoByCode') data = { presentableConfig: { versionShowMode: 0 } };
    else if (url === '/v2/presentables/list') data = state.created ? [state.created] : [];
    else if (url === '/v2/presentables/detail') {
      if (state.failNameLookup) throw state.failNameLookup;
      if (state.nameResponse) return { config, status: 200, statusText: 'OK', headers: {}, data: state.nameResponse };
      data =
        state.created ??
        (state.takenNames.includes(config.params?.presentableName)
          ? {
              presentableId: 'taken',
              nodeId: 12,
              presentableName: config.params.presentableName,
              presentableTitle: '旧展品',
              version: '1.0.0',
              onlineStatus: 0,
              subjectType: 1,
              policies: [],
              resourceInfo: { resourceId: 'other' },
            }
          : null);
    } else if (url === '/v2/presentables/exhibit') data = state.badReadback ? null : state.created;
    else if (url === '/v2/contracts/list')
      data = state.created
        ? [
            {
              contractId: 'contract',
              subjectId: 'source',
              subjectType: state.source.subjectType,
              licenseeId: 12,
              licenseeIdentityType: 2,
              policyId: 'policy',
              status: 0,
              authStatus: 128,
            },
          ]
        : [];
    else if (url === '/v2/presentables' && config.method === 'post') {
      state.events.push('POST');
      state.body = JSON.parse(config.data);
      if (state.failPost) throw state.failPost;
      if (state.createResponse)
        return { config, status: 200, statusText: 'OK', headers: {}, data: state.createResponse };
      state.created = {
        ...state.body,
        presentableId: 'exhibit',
        nodeId: 12,
        subjectType: state.source.subjectType,
        onlineStatus: 0,
        policies: [],
        resourceInfo: { resourceId: 'source', resourceTypeCode: 'RT006' },
        authExcludedItems: [],
      };
      data = { presentableId: 'exhibit', nodeId: 12 };
    } else throw new Error(`unexpected fixture path ${url}`);
    // Simulate JSON serialization so later fixture mutation cannot change already observed facts.
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { ret: 0, errCode: 0, data: structuredClone(data) },
    };
  };
  const runtime: AuthRuntime = {
    account: { env: 'test', userId: 7 },
    sdk: FServiceAPI,
    assertAccount() {},
    yes: false,
    reporter: { log() {}, warn() {}, error() {} },
    prompts: {
      isInteractive: () => true,
      async askInput(message) {
        state.events.push(message.includes('标题') ? 'title' : 'name');
        return state.inputs.shift() ?? '';
      },
      async selectQuestion(message) {
        if (message.includes('节点')) {
          state.events.push('node');
          return '12';
        }
        throw new Error('Only node selection uses a single choice');
      },
      async selectMany(message, choices) {
        assert.ok(message.includes('策略'));
        assert.ok(
          choices.every((choice) => !choice.name.includes('FOR PUBLIC') && !choice.name.includes('SECOND TERMS')),
        );
        state.events.push('policy');
        return state.source.policies.map((policy) => policy.policyId);
      },
      async confirmWrite(preview) {
        if (preview.includes('是否重新输入')) {
          state.events.push('retry');
          return 'confirmed';
        }
        state.events.push('confirm');
        assert.ok(preview.includes(String(state.body?.version ?? state.source.latestVersion)));
        assert.ok(preview.includes('条款 policy: FOR PUBLIC'), 'confirmation must show selected terms');
        state.onConfirm();
        return 'confirmed';
      },
    },
    journal: {
      withLock() {
        throw new Error('exhibit add must not lock a journal');
      },
      list() {
        throw new Error('exhibit add must not list records');
      },
      create() {
        throw new Error('exhibit add must not create records');
      },
      sending() {
        throw new Error('exhibit add must not mark sending');
      },
      rejected() {
        throw new Error('exhibit add must not mark rejected');
      },
      close() {
        throw new Error('exhibit add must not close records');
      },
    },
  };
  const root = new Command('freelog-cli');
  const exhibit = root.command('exhibit');
  registerAuthCommands({
    protocolVersion: AUTH_MODULE_PROTOCOL,
    register: (_parent, command) => exhibit.addCommand(command.option('--yes').option('--json')),
    options: (command) => command.optsWithGlobals(),
    runtime: () => runtime,
    output: (value) => {
      state.output = value;
    },
  });
  return {
    state,
    runtime,
    restore: () => {
      FUtil.Axios.defaults.adapter = originalAdapter;
    },
    run: (...args: string[]) => root.parseAsync(['exhibit', 'add', 'source', ...args], { from: 'user' }),
  };
}

export const unifiedCases: { name: string; run: () => Promise<void> }[] = [
  {
    name: 'explicit empty and whitespace names never fall back to the source name',
    async run() {
      for (const name of ['', '  \t ']) {
        const f = fixture();
        try {
          await assert.rejects(
            f.run('--node', '12', '--name', name, '--sign-policy', 'source=policy', '--yes', '--json'),
            { code: 'EXHIBIT_NAME_INVALID', category: 'input' },
          );
          assert.equal(f.state.events.includes('POST'), false);
        } finally {
          f.restore();
        }
      }
    },
  },
  {
    name: 'successful null means missing; HTTP 404 remains a request failure and neither creates',
    async run() {
      for (const field of ['resourceMissing', 'resourceHttp404'] as const) {
        const f = fixture();
        try {
          f.state[field] = true;
          await assert.rejects(
            f.run('--node', '12', '--name', 'demo', '--sign-policy', 'source=policy', '--yes'),
            field === 'resourceMissing'
              ? {
                  code: 'RESOURCE_NOT_FOUND',
                  category: 'not_found',
                }
              : (error: unknown) => {
                  const failure = error as { isAxiosError?: boolean; response?: { status?: number } };
                  return failure.isAxiosError === true && failure.response?.status === 404;
                },
          );
          assert.equal(f.state.events.includes('POST'), false);
        } finally {
          f.restore();
        }
      }
    },
  },
  {
    name: 'tab-only title is rejected before confirmation and writing',
    async run() {
      const f = fixture();
      try {
        await assert.rejects(
          f.run('--node', '12', '--title', '\t', '--name', 'demo', '--sign-policy', 'source=policy'),
          { code: 'EXHIBIT_NAME_INVALID', category: 'input' },
        );
        assert.equal(f.state.body, null);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'title edges retain the original full-whitespace trimming guarantee',
    async run() {
      const f = fixture();
      try {
        await f.run('--node', '12', '--title', '\t标题\n', '--name', 'demo', '--sign-policy', 'source=policy');
        assert.equal(f.state.body?.presentableTitle, '标题');
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'interactive node/title/name/policy/confirm order and exact latest default',
    async run() {
      const f = fixture();
      try {
        await f.run();
        assert.deepEqual(f.state.events, ['node', 'title', 'name', 'policy', 'confirm', 'POST']);
        assert.equal(f.state.body?.version, '1.10.0');
        assert.equal(f.state.body?.presentableTitle, '展品标题');
        assert.equal(f.state.body?.presentableName, 'demo');
        assert.deepEqual(f.state.body?.batchSignContracts, [
          { resourceId: 'source', subjectType: 1, policyIds: ['policy'] },
        ]);
        assert.deepEqual(f.state.records, []);
        assert.equal(f.state.closed, 0);
        assert.equal((f.state.output as Record<string, unknown>).paymentPerformed, false);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'interactive explicit fields without sign-policy still select a policy before confirmation',
    async run() {
      const f = fixture();
      try {
        await f.run('--node', '12', '--title', '标题', '--name', 'demo');
        assert.deepEqual(f.state.events, ['policy', 'confirm', 'POST']);
        assert.deepEqual(f.state.body?.batchSignContracts, [
          { resourceId: 'source', subjectType: 1, policyIds: ['policy'] },
        ]);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'interactive checkbox selects two distinct policies in one prompt',
    async run() {
      const f = fixture();
      try {
        f.state.source.policies.push({
          policyId: 'second',
          policyName: 'Second',
          policyText: 'SECOND TERMS',
          status: 1,
        });
        f.runtime.prompts.confirmWrite = async (preview) => {
          assert.ok(preview.includes('SECOND TERMS'));
          f.state.events.push('confirm');
          return preview;
        };
        await f.run('--node', '12', '--title', 'Title', '--name', 'demo');
        assert.deepEqual(f.state.events, ['policy', 'confirm', 'POST']);
        assert.deepEqual(f.state.body?.batchSignContracts, [
          { resourceId: 'source', subjectType: 1, policyIds: ['policy', 'second'] },
        ]);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'headless without sign-policy refuses to create or prompt',
    async run() {
      const f = fixture();
      try {
        f.runtime.prompts.isInteractive = () => false;
        f.runtime.prompts.selectQuestion = async () => {
          throw new Error('must not prompt');
        };
        await assert.rejects(f.run('--node', '12', '--name', 'demo', '--json'), {
          code: 'EXHIBIT_SIGN_POLICY_REQUIRED',
          category: 'input',
        });
        assert.equal(f.state.body, null);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'explicit older version remains valid without a version menu',
    async run() {
      const f = fixture();
      try {
        f.runtime.prompts.confirmWrite = async () => 'confirmed';
        await f.run(
          '--node',
          '12',
          '--title',
          '标题',
          '--name',
          'demo',
          '--version',
          '1.9.0',
          '--sign-policy',
          'source=policy',
        );
        assert.equal(f.state.body?.version, '1.9.0');
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'a newly published version during confirmation never changes the confirmed version',
    async run() {
      const f = fixture();
      try {
        f.state.onConfirm = () => {
          f.state.source.latestVersion = '1.11.0';
          f.state.versions.push('1.11.0');
        };
        await f.run();
        assert.equal(f.state.body?.version, '1.10.0');
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'a latestVersion absent from the published list is rejected before writing',
    async run() {
      const f = fixture();
      try {
        f.state.source.latestVersion = '9.0.0';
        await assert.rejects(f.run(), (error: { code?: string }) => error.code === 'EXHIBIT_VERSION_INVALID');
        assert.equal(f.state.body, null);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'collection defaults to 1.0.0',
    async run() {
      const f = fixture();
      try {
        f.state.source.subjectType = 4;
        f.state.source.latestVersion = '1.0.0';
        await f.run();
        assert.equal(f.state.body?.version, '1.0.0');
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'a read error bridges without credentials, a journal, or a write',
    async run() {
      const f = fixture();
      try {
        f.state.failNameLookup = new AuthCliError('FAKE_PRIVATE_MESSAGE', 'HTTP_ERROR', {
          password: 'FAKE_PRIVATE_PASSWORD',
        });
        await assert.rejects(f.run(), (error: unknown) => {
          assert.ok(error instanceof AuthCommandError);
          assert.equal(error.code, 'HTTP_ERROR');
          assert.equal(error.category, 'other');
          assert.equal('details' in error, false);
          assert.equal('cause' in error, false);
          assert.doesNotMatch(String(error), /FAKE_PRIVATE/);
          assert.doesNotMatch(JSON.stringify(error), /FAKE_PRIVATE/);
          return true;
        });
        assert.equal(f.state.body, null);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'name lookup with conflicting error-code aliases stops before confirmation and writing',
    async run() {
      const f = fixture();
      try {
        f.state.nameResponse = { ret: 0, errCode: 0, errcode: 2, data: null };
        await assert.rejects(f.run(), { code: 'EXHIBIT_NAME_QUERY_INVALID', category: 'other' });
        assert.deepEqual(f.state.events, ['node', 'title', 'name']);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'headless name conflict remains an input error and performs no write',
    async run() {
      const f = fixture();
      try {
        f.runtime.prompts.isInteractive = () => false;
        f.state.takenNames = ['demo'];
        await assert.rejects(f.run('--node', '12', '--name', 'demo', '--sign-policy', 'source=policy', '--yes'), {
          code: 'EXHIBIT_NAME_CONFLICT',
          category: 'input',
        });
        assert.equal(f.state.body, null);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'transport failure leaves the creation result unknown without a journal or retry',
    async run() {
      const f = fixture();
      try {
        f.state.failPost = new Error('FAKE_PRIVATE_TRANSPORT');
        await assert.rejects(f.run(), (error: unknown) => {
          assert.ok(error instanceof AuthCommandError);
          assert.equal(error.code, 'EXHIBIT_CREATE_UNKNOWN');
          assert.equal(error.category, 'result_unknown');
          assert.equal('cause' in error, false);
          assert.doesNotMatch(String(error), /FAKE_PRIVATE/);
          return true;
        });
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'SDK clear rejection is returned without journaling or retry',
    async run() {
      const f = fixture();
      try {
        f.state.createResponse = { ret: 1, errCode: 2, msg: 'synthetic rejection' };
        await assert.rejects(
          f.run(),
          (error: unknown) =>
            error instanceof ApiResponseError && error.rejection?.ret === 1 && error.rejection.errCode === 2,
        );
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'a structured write error keeps its known category',
    async run() {
      const f = fixture();
      try {
        const rejected = new AuthCommandError('平台拒绝创建展品', 'CREATE_FAILED', { category: 'rejected' });
        f.state.failPost = rejected;
        await assert.rejects(f.run(), (error: unknown) => error === rejected);
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  ...[
    { name: 'missing exhibit ID', response: { ret: 0, errCode: 0, data: {} } },
    { name: 'blank exhibit ID', response: { ret: 0, errCode: 0, data: { presentableId: ' \t ' } } },
    { name: 'fractional status', response: { ret: 1.5, errCode: 2 } },
    { name: 'nonfinite status', response: { ret: Number.NaN, errCode: 0 } },
    { name: 'nonfinite error code', response: { ret: 1, errCode: Number.POSITIVE_INFINITY } },
    {
      name: 'conflicting error-code aliases',
      response: { ret: 0, errCode: 0, errcode: 2, data: { presentableId: 'exhibit' } },
    },
  ].map(({ name, response }) => ({
    name: `create response with ${name} leaves the result unknown without a retry`,
    async run() {
      const f = fixture();
      try {
        f.state.createResponse = response;
        await assert.rejects(f.run(), { code: 'EXHIBIT_CREATE_UNKNOWN', category: 'result_unknown' });
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  })),
  {
    name: 'create accepts the SDK lowercase error-code alias on a valid response',
    async run() {
      const f = fixture();
      try {
        f.state.createResponse = { ret: 0, errcode: 0, data: { presentableId: ' exhibit ' } };
        await f.run();
        assert.equal((f.state.output as Record<string, unknown>).exhibitId, ' exhibit ');
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'successful create does not require a recovery readback',
    async run() {
      const f = fixture();
      try {
        f.state.badReadback = true;
        await f.run();
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'headless JSON without version defaults to the published latest and never prompts',
    async run() {
      const f = fixture();
      try {
        f.runtime.prompts.isInteractive = () => false;
        f.runtime.prompts.askInput = async () => {
          throw new Error('must not prompt');
        };
        f.runtime.prompts.selectQuestion = async () => {
          throw new Error('must not prompt');
        };
        await f.run('--node', '12', '--name', 'demo', '--sign-policy', 'source=policy', '--yes', '--json');
        assert.equal(f.state.body?.version, '1.10.0');
        assert.equal(f.state.body?.presentableTitle, '来源标题');
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'repeated sign-policy flags create contracts for both selected policies',
    async run() {
      const f = fixture();
      try {
        f.state.source.policies.push({
          policyId: 'policy-2',
          policyName: '第二策略',
          policyText: 'SECOND TERMS',
          status: 1,
        });
        await f.run(
          '--node',
          '12',
          '--name',
          'demo',
          '--sign-policy',
          'source=policy',
          '--sign-policy',
          'source=policy-2',
          '--yes',
          '--json',
        );
        assert.deepEqual((f.state.body?.batchSignContracts as { policyIds: string[] }[])[0].policyIds, [
          'policy',
          'policy-2',
        ]);
        assert.equal(f.state.events.filter((event) => event === 'policy').length, 0);
        assert.equal(f.state.events.filter((event) => event === 'POST').length, 1);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'duplicate explicit policies remain rejected before writing',
    async run() {
      const f = fixture();
      try {
        await assert.rejects(
          f.run('--node', '12', '--name', 'demo', '--sign-policy', 'source=policy', '--sign-policy', 'source=policy'),
          { code: 'EXHIBIT_SIGN_POLICY_INVALID', category: 'input' },
        );
        assert.equal(f.state.body, null);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'empty published list refuses the default before writing',
    async run() {
      const f = fixture();
      try {
        f.state.versions = [];
        await assert.rejects(f.run(), (error: { code?: string }) => error.code === 'EXHIBIT_VERSION_INVALID');
        assert.equal(f.state.body, null);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'node ownership checks are left to the backend',
    async run() {
      const f = fixture();
      try {
        f.state.onConfirm = () => {
          f.state.node.ownerUserId = 8;
        };
        await f.run();
        assert.equal(f.state.body?.nodeId, 12);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'name conflict can be re-entered before selecting policies',
    async run() {
      const f = fixture();
      try {
        f.state.inputs = ['标题', 'used', 'fresh'];
        f.state.takenNames = ['used'];
        await f.run();
        assert.equal(f.state.body?.presentableName, 'fresh');
        assert.deepEqual(f.state.events.slice(0, 6), ['node', 'title', 'name', 'retry', 'name', 'policy']);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'cancelled confirmation performs no write and creates no record',
    async run() {
      const f = fixture();
      try {
        f.runtime.prompts.confirmWrite = async () => {
          throw new AuthCommandError('用户取消', 'CANCELLED', { category: 'cancelled' });
        };
        await assert.rejects(f.run(), { code: 'CANCELLED', category: 'cancelled' });
        assert.equal(f.state.body, null);
        assert.deepEqual(f.state.records, []);
      } finally {
        f.restore();
      }
    },
  },
  {
    name: 'transport deadline aborts the real adapter and ignores late completion',
    async run() {
      const original = FUtil.Axios.defaults.adapter;
      let release: (() => void) | undefined;
      let signal: { readonly aborted: boolean } | undefined;
      let calls = 0;
      try {
        FUtil.Axios.defaults.adapter = (config) => {
          calls++;
          signal = config.signal as AbortSignal;
          return new Promise((resolve) => {
            release = () =>
              resolve({ config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: [] } });
          });
        };
        await assert.rejects(getNodes({}, { timeout: 5 }), { code: 'AUTH_REQUEST_TIMEOUT', category: 'other' });
        assert.equal(signal?.aborted, true);
        assert.equal(calls, 1);
        release?.();
        await new Promise((resolve) => setTimeout(resolve, 1));
        assert.equal(calls, 1);
      } finally {
        release?.();
        FUtil.Axios.defaults.adapter = original;
      }
    },
  },
  {
    name: 'external cancellation aborts the same platform request without retry',
    async run() {
      const original = FUtil.Axios.defaults.adapter;
      const controller = new AbortController();
      let signal: { readonly aborted: boolean } | undefined;
      let release: (() => void) | undefined;
      try {
        FUtil.Axios.defaults.adapter = (config) => {
          signal = config.signal as AbortSignal;
          return new Promise((resolve) => {
            release = () =>
              resolve({ config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: [] } });
          });
        };
        const pending = getNodes({}, { signal: controller.signal });
        const checked = assert.rejects(pending, { code: 'CANCELLED', category: 'cancelled' });
        await new Promise((resolve) => setTimeout(resolve, 1));
        controller.abort();
        await checked;
        assert.equal(signal?.aborted, true);
      } finally {
        release?.();
        FUtil.Axios.defaults.adapter = original;
      }
    },
  },
];
