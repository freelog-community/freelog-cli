/** Real SDK endpoint contracts with an injected Request boundary; no network or credentials. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
const ts = requireTools('typescript');

function loadService(file) {
  const source = readFileSync(new URL(`../../packages/tools-lib/src/service-API/${file}.ts`, import.meta.url), 'utf8');
  const emitted = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls = [];
  const envelope = { ret: 0, errCode: 0, msg: 'success', data: { synthetic: true } };
  const exports = {};
  runInNewContext(emitted, {
    exports,
    require: (specifier) => {
      if (specifier === '../platform/runtime')
        return {
          getPlatform: () => {
            throw new Error('Unexpected platform access');
          },
        };
      assert.equal(specifier, '../utils', 'the endpoint must use the existing SDK Request boundary');
      return {
        default: {
          Request: async (request) => {
            calls.push(request);
            return envelope;
          },
        },
      };
    },
  });
  return { api: exports, calls, envelope };
}

const paymentCases = [
  {
    method: 'availablePaymentMethods',
    input: { currencyTypes: '1' },
    expected: { method: 'GET', url: '/v3/transactions/gateways/channelList', params: { currencyTypes: '1' } },
  },
  ...['A_NATIVE', 'T_MINIAPP'].map((tradeType) => ({
    method: 'prePayment',
    input: {
      contractId: 'contract-1',
      eventId: 'event-1',
      tradeType,
      transactionAmount: 12.34,
      outOrderId: 'a'.repeat(24),
    },
    expected: {
      method: 'POST',
      url: '/v2/contracts/contract-1/events/prePayment',
      data: { eventId: 'event-1', tradeType, transactionAmount: 12.34, outOrderId: 'a'.repeat(24) },
    },
  })),
  {
    method: 'queryPayment',
    input: { outOrderId: 'a'.repeat(24) },
    expected: {
      method: 'GET',
      url: '/v3/transactions/payments/query',
      params: { businessType: 'ContractRoutinePayment', outOrderId: 'a'.repeat(24) },
    },
  },
  {
    method: 'prePaymentSubsidyCalculate',
    input: { transactionAmount: 12.34 },
    expected: {
      method: 'GET',
      url: '/v3/transactions/payments/prePaymentSubsidyCalculate',
      params: { transactionAmount: 12.34 },
    },
  },
];

for (const { method, input, expected } of paymentCases) {
  test(`Payment.${method} ${input.tradeType ?? ''} preserves request DTO, envelope, and transport config`, async () => {
    const { api, calls, envelope } = loadService('payment');
    const signal = new AbortController().signal;
    const result = await api[method](input, { signal, timeout: 4321 });
    assert.equal(result, envelope, 'SDK must return the original response envelope');
    assert.equal(calls.length, 1, 'no automatic retries');
    assert.equal(calls[0].signal, signal);
    assert.equal(calls[0].timeout, 4321);
    const { signal: _signal, timeout: _timeout, ...request } = calls[0];
    assert.deepEqual(JSON.parse(JSON.stringify(request)), expected);
  });
}

for (const isTranslate of [undefined, 0, 1]) {
  test(`Contract.contractsTransitionRecord preserves batch DTO and isTranslate=${isTranslate}`, async () => {
    const { api, calls, envelope } = loadService('contracts');
    const params = { contractIds: ['contract-1', 'contract-2'], ...(isTranslate === undefined ? {} : { isTranslate }) };
    const signal = new AbortController().signal;
    assert.equal(await api.contractsTransitionRecord(params, { signal, timeout: 4321 }), envelope);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].signal, signal);
    assert.equal(calls[0].timeout, 4321);
    const { signal: _signal, timeout: _timeout, ...request } = calls[0];
    assert.deepEqual(JSON.parse(JSON.stringify(request)), {
      method: 'POST',
      url: '/v2/contracts/contractsTransitionRecord',
      data: params,
    });
  });
}

for (const withConfig of [false, true]) {
  test(`Contract.contractDetails preserves existing params and optional config=${withConfig}`, async () => {
    const { api, calls, envelope } = loadService('contracts');
    const input = {
      contractId: 'contract-1',
      isLoadPolicyInfo: 1,
      isTranslate: 0,
      projection: 'contractId,authStatus',
    };
    const signal = new AbortController().signal;
    const config = { signal, timeout: 4321 };
    assert.equal(await api.contractDetails(input, ...(withConfig ? [config] : [])), envelope);
    assert.equal(calls.length, 1);
    const { signal: actualSignal, timeout, ...request } = calls[0];
    assert.equal(actualSignal, withConfig ? signal : undefined);
    assert.equal(timeout, withConfig ? 4321 : undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(request)), {
      method: 'GET',
      url: '/v2/contracts/contract-1',
      params: { isLoadPolicyInfo: 1, isTranslate: 0, projection: 'contractId,authStatus' },
    });
  });
}
