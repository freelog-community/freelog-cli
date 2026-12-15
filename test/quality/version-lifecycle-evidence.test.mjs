import assert from 'node:assert/strict';

import { existsSync } from 'node:fs';

import test from 'node:test';

import { boundFixture, fixture } from './fixtures/version-lifecycle.mjs';

const helper = new URL('../acceptance/version-lifecycle-evidence.mjs', import.meta.url);

// Synthetic read DTOs only exercise the evidence checker, never real-dev acceptance.

test('eight leaves retain design references, explicit input/side effects, and the unresolved parent matrix', async () => {
  const { versionLifecycleCases } = await import(helper);
  assert.equal(versionLifecycleCases.length, 8);
  assert.equal(new Set(versionLifecycleCases.map((item) => item.id)).size, 8);
  for (const leaf of versionLifecycleCases) {
    assert.equal(leaf.parentRule, 'VERSION.UPDATE_MATRIX');
    assert.equal(leaf.script, 'verify-theme-image-full-lifecycle.mjs');
    assert.ok(
      leaf.inputClass &&
        leaf.layer &&
        leaf.action.length &&
        leaf.preconditions.length &&
        leaf.forbiddenSideEffects.length,
    );
    assert.ok(leaf.assertionIds.length >= 10);
    for (const ref of leaf.designRefs)
      assert.ok(ref.section && existsSync(new URL(`../../${ref.path}`, import.meta.url)), ref.path);
  }
});

test('complete DTO and local observations pass with concrete expected/actual and raw readbacks', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const kind of ['theme', 'image', 'jpeg', 'plugin']) {
    const input = fixture(kind);
    const result = evaluateVersionLifecycle(kind, input);
    assert.equal(result.status, 'PASS', result.reason);
    assert.deepEqual(result.observations, input);
    assert.deepEqual(JSON.parse(JSON.stringify(result)).assertions, result.assertions);
    for (const item of result.assertions) {
      assert.equal(item.passed, true, item.id);
      assert.notEqual(typeof item.expected, 'boolean', item.id);
      assert.deepEqual(item.actual, item.expected, item.id);
    }
  }
});

test('all four fresh-project bind chains require explicit old base, complete forms and previous version preservation', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const kind of ['theme', 'image', 'jpeg', 'plugin']) {
    const input = boundFixture(kind),
      result = evaluateVersionLifecycle(`${kind}-bind`, input);
    assert.equal(result.status, 'PASS', result.reason);
    assert.equal(result.id, `VERSION.LIFECYCLE.BIND_${kind.toUpperCase()}_UPDATE`);
    assert.ok(result.assertions.every((item) => item.passed && typeof item.expected !== 'boolean'));
  }
});

test('bind evidence cannot omit bind, use latest silently, install a template, lose fields or mutate old versions', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const [mutate, id] of [
    [(value) => value.actions.shift(), 'commands-completed'],
    [
      (value) => {
        value.actions.find((item) => item.label === 'bound pull old 1.0.0').argv = [
          'version',
          'draft',
          'pull',
          '--yes',
          '--env',
          'dev',
        ];
      },
      'commands-completed',
    ],
    [
      (value) => {
        value.actions.find((item) => item.label === 'bound update-version 1.2.0').argv = [
          'update-version',
          '--version',
          '1.2.0',
          '--yes',
          '--env',
          'dev',
        ];
      },
      'commands-completed',
    ],
    [
      (value) => {
        value.actions.push({ ...value.actions[0], label: 'init disguised as bind', argv: ['init', '.'] });
      },
      'commands-completed',
    ],
    [
      (value) => {
        value.afterBind.draft = 'present';
      },
      'bind-no-draft',
    ],
    [
      (value) => {
        value.afterBind.unexpectedRootFiles = ['package.json'];
      },
      'bind-no-template',
    ],
    [
      (value) => {
        value.afterBind.unexpectedStateFiles = ['1.template.json'];
      },
      'bind-no-template',
    ],
    [
      (value) => {
        value.boundIdentity.resourceId = 'other';
      },
      'bound-identity',
    ],
    [
      (value) => {
        value.resourceId = null;
        value.boundIdentity.resourceId = null;
      },
      'bound-identity',
    ],
    [
      (value) => {
        value.resourceName = null;
        value.boundIdentity.resourceName = null;
      },
      'bound-identity',
    ],
    [
      (value) => {
        value.pulledDraft.fromVersion = '1.1.0';
      },
      'pull-old-inheritance',
    ],
    [
      (value) => {
        value.pulledDraft.customPropertyDescriptors = [];
      },
      'pull-old-inheritance',
    ],
    [
      (value) => {
        value.version.version = '1.1.0';
      },
      'bound-version',
    ],
    [
      (value) => {
        value.version.customPropertyDescriptors[1].defaultValue = 'lost';
      },
      'bound-form',
    ],
    [
      (value) => {
        value.version.dependencies = [value.dependency];
      },
      'bound-form',
    ],
    [
      (value) => {
        value.version.systemPropertyDescriptors[1].valueDisplay = 'lost';
      },
      'bound-form',
    ],
    [
      (value) => {
        value.version.fileSha1 = value.sourceVersionsBefore[0].fileSha1;
      },
      'artifact-replacement',
    ],
    [
      (value) => {
        value.version.filename = 'wrong.txt';
      },
      'bound-artifact',
    ],
    [
      (value) => {
        value.local.pending = 'present';
      },
      'bound-local-finalization',
    ],
    [
      (value) => {
        value.previousVersionsAfter[0].description = 'changed';
      },
      'previous-versions-preserved',
    ],
    [
      (value) => {
        value.actions.find((item) => item.label === 'bound version show 1.2.0').stdout = '{}';
      },
      'raw-readback-binding',
    ],
  ]) {
    const input = boundFixture();
    mutate(input);
    const result = evaluateVersionLifecycle('theme-bind', input);
    assert.equal(result.status, 'FAIL', id);
    assert.equal(result.assertions.find((item) => item.id === id).passed, false, id);
  }
});

test('bound malformed arrays produce failing structured evidence instead of successful empty defaults', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const mutate of [
    (value) => {
      value.sourceVersionsBefore = {};
    },
    (value) => {
      value.previousVersionsAfter = [];
    },
    (value) => {
      value.pulledDraft.inputAttrs = null;
    },
    (value) => {
      value.version = null;
    },
    (value) => {
      value.actions = [];
    },
    (value) => {
      value.afterBind = {};
    },
  ]) {
    const input = boundFixture();
    mutate(input);
    const result = evaluateVersionLifecycle('theme-bind', input);
    assert.equal(result.status, 'FAIL');
    assert.ok(result.assertions.some((item) => !item.passed));
  }
});

test('wrong identity, each form field, duplicate/extra descriptors and inconsistent property values fail precisely', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const [mutate, id] of [
    [
      (value) => {
        value.versions[0].resourceId = 'other';
      },
      'first-version',
    ],
    [
      (value) => {
        value.versions[1].version = '1.0.0';
      },
      'updated-version',
    ],
    ...['key', 'name', 'type', 'defaultValue', 'remark'].map((field) => [
      (value) => {
        value.versions[0].customPropertyDescriptors[0][field] = 'wrong';
      },
      'first-form',
    ]),
    [
      (value) => {
        value.versions[0].customPropertyDescriptors[1].candidateItems = ['not-text'];
      },
      'first-form',
    ],
    [
      (value) => {
        delete value.versions[0].customPropertyDescriptors[0].candidateItems;
      },
      'first-form',
    ],
    [
      (value) => {
        value.versions[0].customPropertyDescriptors[1].candidateItems = null;
      },
      'first-form',
    ],
    [
      (value) => {
        value.versions[1].customPropertyDescriptors[2].candidateItems.reverse();
      },
      'updated-form',
    ],
    [
      (value) => {
        value.versions[1].customPropertyDescriptors.push(value.versions[1].customPropertyDescriptors[0]);
      },
      'updated-form',
    ],
    [
      (value) => {
        value.versions[0].versionProperty.options_qathemeText = 'lost-empty';
      },
      'first-form',
    ],
    [
      (value) => {
        value.versions[1].dependencies.push(value.dependency);
      },
      'updated-form',
    ],
    [
      (value) => {
        value.versions[1].description = '';
      },
      'updated-form',
    ],
    [
      (value) => {
        value.versions[0].systemPropertyDescriptors[1].insertMode = '2';
      },
      'first-form',
    ],
    [
      (value) => {
        value.versions[1].versionProperty.bundleTool = 'other';
      },
      'updated-form',
    ],
    [
      (value) => {
        value.pulledDraft.customPropertyDescriptors[1].defaultValue = 'changed';
      },
      'pull-inheritance',
    ],
    [
      (value) => {
        value.pulledDraft.inputAttrs.pop();
      },
      'pull-inheritance',
    ],
    [
      (value) => {
        value.local[0].draft = 'present';
      },
      'first-local-finalization',
    ],
    [
      (value) => {
        value.local[1].identity.filePath = 'temporary.zip';
      },
      'updated-local-finalization',
    ],
    [
      (value) => {
        value.local[1].pending = 'present';
      },
      'updated-local-finalization',
    ],
  ]) {
    const input = fixture();
    mutate(input);
    const result = evaluateVersionLifecycle('theme', input);
    assert.equal(result.status, 'FAIL', id);
    assert.equal(result.assertions.find((item) => item.id === id).passed, false, id);
  }
});

test('artifact keywords elsewhere, bad SHA, unchanged upload and MIME contradictions cannot pass', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const [kind, mutate, id] of [
    [
      'theme',
      (value) => {
        value.versions[0].filename = 'not-a-zip.txt';
        value.versions[0].description = '.zip';
      },
      'first-artifact',
    ],
    [
      'image',
      (value) => {
        value.versions[1].filename = 'wrong.png';
        value.versions[1].description += ' photo-v2.png';
      },
      'updated-artifact',
    ],
    [
      'jpeg',
      (value) => {
        value.versions[0].fileSha1 = 'not-a-sha';
      },
      'first-artifact',
    ],
    [
      'theme',
      (value) => {
        value.versions[1].fileSha1 = value.versions[0].fileSha1;
      },
      'artifact-replacement',
    ],
    [
      'image',
      (value) => {
        value.versions[0].fileSha1 = 'c'.repeat(40);
      },
      'first-artifact',
    ],
    [
      'jpeg',
      (value) => {
        value.versions[1].systemPropertyDescriptors[0].valueDisplay = 'image/png';
      },
      'updated-artifact',
    ],
    [
      'theme',
      (value) => {
        value.versions[0].versionProperty.mime = 'text/plain';
      },
      'first-artifact',
    ],
  ]) {
    const input = fixture(kind);
    mutate(input);
    const result = evaluateVersionLifecycle(kind, input);
    assert.equal(result.status, 'FAIL', id);
    assert.equal(result.assertions.find((item) => item.id === id).passed, false, id);
  }
});

test('crash, timeout, failed expected rejection and missing stages cannot pass as command completion', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const mutate of [
    (value) => {
      value.actions[0].process.signal = 'SIGTERM';
    },
    (value) => {
      value.actions[0].process.timedOut = true;
    },
    (value) => {
      value.actions[0].process.error = 'spawn failed';
    },
    (value) => {
      value.actions[0].process.exitCode = null;
    },
    (value) => {
      value.actions.pop();
    },
    (value) => {
      value.actions.push({
        label: 'negative',
        expectedExit: 1,
        process: { exitCode: 0, signal: null, error: null, timedOut: false },
      });
    },
  ]) {
    const input = fixture();
    mutate(input);
    const result = evaluateVersionLifecycle('theme', input);
    assert.equal(result.status, 'FAIL');
    assert.equal(result.assertions.find((item) => item.id === 'commands-completed').passed, false);
  }
});

test('required stages cannot relabel rejection, replace argv with help or contradict the original readback', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const mutate of [
    (value) => {
      const action = value.actions.find((item) => item.label === 'create-version 1.0.0');
      action.expectedExit = 1;
      action.process.exitCode = 1;
    },
    (value) => {
      for (const action of value.actions) action.argv = ['--help'];
    },
    (value) => {
      value.actions.find((item) => item.label === 'version show 1.0.0').stdout = JSON.stringify({
        resourceId: 'other',
        version: '9.9.9',
      });
    },
    (value) => {
      value.actions.reverse();
    },
    (value) => {
      value.actions.push(value.actions[0]);
    },
    (value) => {
      value.actions[0].argv[value.actions[0].argv.length - 1] = 'prod';
    },
    (value) => {
      value.actions.shift();
    },
    (value) => {
      value.actions[0].argv[4] = 'another-template';
    },
  ]) {
    const input = fixture();
    mutate(input);
    assert.equal(evaluateVersionLifecycle('theme', input).status, 'FAIL');
  }
});

test('every first-release and bind show readback requires explicit json rather than human presentation', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const kind of ['theme', 'image', 'jpeg', 'plugin']) {
    for (const [caseKind, create] of [
      [kind, () => fixture(kind)],
      [`${kind}-bind`, () => boundFixture(kind)],
    ]) {
      const input = create();
      const reads = input.actions.filter((item) => item.argv[0] === 'version' && item.argv[1] === 'show');
      assert.ok(reads.length > 0);
      for (const read of reads) {
        const changed = create();
        const action = changed.actions.find((item) => item.label === read.label);
        action.argv = action.argv.filter((arg) => arg !== '--json');
        const result = evaluateVersionLifecycle(caseKind, changed);
        assert.equal(result.status, 'FAIL', `${caseKind}/${read.label} must not accept human output as a DTO`);
        assert.equal(result.assertions.find((item) => item.id === 'commands-completed').passed, false);
      }
    }
  }
});

test('lifecycle readback rejects human prefixes and suffixes around otherwise correct version JSON', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const [kind, create] of [
    ['theme', () => fixture()],
    ['theme-bind', () => boundFixture()],
  ]) {
    for (const surround of [(text) => `本地有未提交稿\n${text}`, (text) => `${text}\n本地有未提交稿`]) {
      const input = create();
      const action = input.actions.find((item) => item.argv[0] === 'version' && item.argv[1] === 'show');
      action.stdout = surround(action.stdout);
      const result = evaluateVersionLifecycle(kind, input);
      assert.equal(result.status, 'FAIL', kind);
      assert.equal(result.assertions.find((item) => item.id === 'raw-readback-binding').passed, false);
    }
  }
});

test('missing or malformed read DTO arrays fail with structured assertions', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  for (const mutate of [
    (value) => {
      value.versions[0].systemPropertyDescriptors = {};
    },
    (value) => {
      value.versions[0].customPropertyDescriptors = null;
    },
    (value) => {
      value.versions[1].dependencies = {};
    },
    (value) => {
      value.pulledDraft.inputAttrs = [null];
    },
    (value) => {
      value.versions = [];
    },
    (value) => {
      value.versions = {};
    },
  ]) {
    const input = fixture();
    mutate(input);
    const result = evaluateVersionLifecycle('theme', input);
    assert.equal(result.status, 'FAIL');
    assert.ok(result.assertions.some((item) => item.passed === false));
  }
});

test('additional attribute values come from valueDisplay, independent of the definition default', async () => {
  const { evaluateVersionLifecycle } = await import(helper);
  const input = fixture();
  for (const version of input.versions) {
    version.systemPropertyDescriptors.find((item) => item.key === 'bundleTool').defaultValue = 'definition-default';
  }
  input.actions.find((item) => item.label === 'version show 1.0.0').stdout = JSON.stringify(input.versions[0]);
  input.actions.find((item) => item.label === 'version show 1.1.0').stdout = JSON.stringify(input.versions[1]);
  assert.equal(evaluateVersionLifecycle('theme', input).status, 'PASS');
});

test('subset and interrupted chain reports keep all unexecuted leaves NOT_TESTED', async () => {
  const { initialVersionLifecycleCases, replaceVersionLifecycleResult, evaluateVersionLifecycle } = await import(
    helper
  );
  const cases = initialVersionLifecycleCases('image');
  replaceVersionLifecycleResult(cases, evaluateVersionLifecycle('image', fixture('image')));
  assert.deepEqual(
    cases.map((item) => item.status),
    ['NOT_TESTED', 'PASS', ...Array(6).fill('NOT_TESTED')],
  );
  assert.throws(() => replaceVersionLifecycleResult(cases, { id: 'unknown', status: 'PASS' }), /Unknown/u);
  const failed = initialVersionLifecycleCases();
  replaceVersionLifecycleResult(failed, {
    id: failed[0].id,
    status: 'BLOCKED',
    reason: 'missing prerequisite',
    assertions: [],
  });
  assert.deepEqual(
    failed.map((item) => item.status),
    ['BLOCKED', ...Array(7).fill('NOT_TESTED')],
  );
  const laterFailure = initialVersionLifecycleCases();
  replaceVersionLifecycleResult(laterFailure, evaluateVersionLifecycle('theme', fixture()));
  replaceVersionLifecycleResult(laterFailure, {
    id: laterFailure[1].id,
    status: 'FAIL',
    reason: 'second chain failed',
    assertions: [],
  });
  assert.deepEqual(
    laterFailure.map((item) => item.status),
    ['PASS', 'FAIL', ...Array(6).fill('NOT_TESTED')],
  );
});
