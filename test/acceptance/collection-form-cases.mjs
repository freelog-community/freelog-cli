/** F source-fixed stimuli and independent expected forms; no product imports or execution. */
const clone = (value) => structuredClone(value);
export const schema = 'freelog-cli.collection-form.v1';
export const baseForm = () => ({
  $schema: schema,
  inputs: [{ key: 'artist', value: '作者' }],
  properties: [{ key: 'copyright', name: '版权', value: '', description: '' }],
  options: [
    { key: 'caption', name: '文字', kind: 'input', value: '', description: '' },
    { key: 'language', name: '语言', kind: 'select', values: ['zh', 'en'], description: '' },
  ],
  description: '',
  display: { sort: 'ascending', title: 'resource-title', number: true, image: true, description: true, view: 'list' },
  dependencies: [{ resourceId: 'declared_only_resource', versionRange: '^1.0.0' }],
});
export const baseRules = () => ({
  type: {
    code: 'CT001',
    name: '测试合集',
    status: 1,
    isTerminate: true,
    subjectType: 4,
    attrs: [
      { key: 'raw key', name: '原始字段' },
      { key: 'artist', name: '作者' },
    ],
    resourceConfig: { supportOptionalConfig: 2 },
  },
  metadata: [
    { key: 'raw key', name: '原始字段', insertMode: 1, valueDisplay: '只读' },
    { key: 'artist', name: '作者', insertMode: 2, valueDisplay: '不应继承的分析值' },
  ],
  definition: { key: 'artist', name: '作者', format: 6, contentRule: { maxLength: 500 } },
});
const rows = [];
const field = (form, kind) => (kind === 'property' ? form.properties[0] : form.options[kind === 'input' ? 0 : 1]);
const expectedNormalized = (form) => ({
  ...clone(form),
  options: form.options.map((option) => ({
    ...clone(option),
    key: option.key.startsWith('options_') ? option.key : `options_${option.key}`,
  })),
});
function edit(id, name, change = () => {}, errorCode, ruleChange = () => {}, extra = {}) {
  const form = baseForm(),
    rules = baseRules();
  change(form);
  ruleChange(rules);
  rows.push({
    id,
    name,
    operation: 'edit',
    form,
    rules,
    expected: errorCode
      ? { status: 1, code: errorCode, formWrite: false }
      : { status: 0, formWrite: true, form: expectedNormalized(form) },
    ...extra,
  });
}
let n = 0;
const legal = (name, change) => edit(`F.V${String(++n).padStart(2, '0')}`, name, change);
for (const count of [29, 30])
  legal(`counts-${count}`, (f) => {
    f.properties = Array.from({ length: count }, (_, i) => ({
      key: `property_${i}`,
      name: `属性${i}`,
      value: '',
      description: '',
    }));
    f.options = Array.from({ length: count }, (_, i) => ({
      key: `option_${i}`,
      name: `配置${i}`,
      kind: 'input',
      value: '',
      description: '',
    }));
  });
for (const length of [49, 50])
  legal(`field-text-${length}`, (f) => {
    for (const kind of ['property', 'input', 'select'])
      Object.assign(field(f, kind), { name: `${kind[0]}${'名'.repeat(length - 1)}`, description: '说'.repeat(length) });
  });
for (const length of [0, 139, 140])
  legal(`custom-value-${length}`, (f) => {
    f.properties[0].value = '值'.repeat(length);
    f.options[0].value = '值'.repeat(length);
  });
for (const count of [1, 29, 30])
  legal(`select-${count}`, (f) => {
    f.options[1].values = Array.from({ length: count }, (_, i) => `${i}`.padEnd(140, '值'));
  });
for (const key of ['a', 'ab', 'a'.repeat(29), 'a'.repeat(30)])
  legal(`property-key-${key.length}`, (f) => {
    f.properties[0].key = key;
  });
for (const [name, description] of [
  ['empty', ''],
  ['plain-201', '说'.repeat(201)],
  ['html', `  <p data-kind="description">${'内容 &amp; 原样'.repeat(40)}</p>\n  `],
])
  legal(`description-${name}`, (f) => {
    f.description = description;
  });

n = 0;
const invalid = (name, change, code) => edit(`F.X${String(++n).padStart(2, '0')}`, name, change, code);
for (const kind of ['property', 'input', 'select']) {
  for (const length of [0, 51])
    invalid(
      `${kind}-name-${length}`,
      (f) => {
        field(f, kind).name = '名'.repeat(length);
      },
      'COLLECTION_FORM_FIELD_INVALID',
    );
  invalid(
    `${kind}-remark-51`,
    (f) => {
      field(f, kind).description = '说'.repeat(51);
    },
    'COLLECTION_FORM_FIELD_INVALID',
  );
}
for (const kind of ['property', 'input'])
  invalid(
    `${kind}-value-141`,
    (f) => {
      field(f, kind).value = '值'.repeat(141);
    },
    'COLLECTION_FORM_VALUE_LONG',
  );
for (const kind of ['property', 'input'])
  invalid(
    `${kind}-count-31`,
    (f) => {
      const entries = Array.from({ length: 31 }, (_, i) => ({
        key: `field_${i}`,
        name: `字段${i}`,
        value: '',
        description: '',
        ...(kind === 'input' ? { kind: 'input' } : {}),
      }));
      f[kind === 'property' ? 'properties' : 'options'] = entries;
    },
    'COLLECTION_FORM_TOO_MANY',
  );
for (const [label, key] of [
  ['empty', ''],
  ['leading-underscore', '_ab'],
  ['hyphen', 'ab-c'],
  ['31', 'a'.repeat(31)],
])
  invalid(
    `property-key-${label}`,
    (f) => {
      f.properties[0].key = key;
    },
    'COLLECTION_FORM_KEY_INVALID',
  );
invalid(
  'duplicate-input-key',
  (f) => {
    f.inputs.push({ key: 'artist', value: '' });
  },
  'COLLECTION_FORM_KEY_DUPLICATE',
);
invalid(
  'property-input-key',
  (f) => {
    f.properties[0].key = 'artist';
  },
  'COLLECTION_FORM_FIELD_INVALID',
);
invalid(
  'normalized-key-collision',
  (f) => {
    f.properties[0].key = 'options_copyright';
    f.options[0].key = 'copyright';
  },
  'COLLECTION_FORM_FIELD_INVALID',
);
invalid(
  'property-option-name',
  (f) => {
    f.options[0].name = '版权';
  },
  'COLLECTION_FORM_FIELD_INVALID',
);
for (const [label, values] of [
  ['zero', []],
  ['31', Array.from({ length: 31 }, (_, i) => `项${i}`)],
  ['duplicate', ['同', '同']],
  ['empty', ['']],
  ['141', ['值'.repeat(141)]],
])
  invalid(
    `select-values-${label}`,
    (f) => {
      f.options[1].values = values;
    },
    'COLLECTION_FORM_OPTION_INVALID',
  );
invalid(
  'input-with-values',
  (f) => {
    f.options[0].values = ['ignored'];
  },
  'COLLECTION_FORM_OPTION_INVALID',
);
invalid(
  'select-with-value',
  (f) => {
    f.options[1].value = 'zh';
  },
  'COLLECTION_FORM_OPTION_INVALID',
);
invalid(
  'unknown-top-field',
  (f) => {
    f.resourceTitle = '不属于表单';
  },
  'COLLECTION_FORM_INVALID',
);
invalid(
  'unknown-property-field',
  (f) => {
    f.properties[0].extra = 'unknown';
  },
  'COLLECTION_FORM_INVALID',
);

n = 0;
for (const [key, finalKey] of [
  ['theme', 'options_theme'],
  ['options_theme', 'options_theme'],
  ['aoptions_b', 'options_aoptions_b'],
  ['7', 'options_7'],
  ['_theme', 'options__theme'],
  ['a'.repeat(22), `options_${'a'.repeat(22)}`],
  [`options_${'b'.repeat(22)}`, `options_${'b'.repeat(22)}`],
]) {
  edit(`F.K${String(++n).padStart(2, '0')}`, `option-normalize-${n}`, (f) => {
    f.options = [{ key, name: '主题', kind: 'input', value: 'light', description: '' }];
  });
  rows.at(-1).expected.form.options[0].key = finalKey;
}
for (const [label, key] of [
  ['empty', ''],
  ['prefix-only', 'options_'],
  ['hyphen', 'bad-key'],
  ['suffix-23', 'a'.repeat(23)],
  ['prefixed-31', `options_${'a'.repeat(23)}`],
])
  edit(
    `F.K${String(++n).padStart(2, '0')}`,
    `option-reject-${label}`,
    (f) => {
      f.options[0].key = key;
    },
    'COLLECTION_FORM_KEY_INVALID',
  );
for (const conflict of ['property', 'option', 'system'])
  edit(
    `F.K${String(++n).padStart(2, '0')}`,
    `normalized-conflict-${conflict}`,
    (f) => {
      f.options[0].key = 'theme';
      if (conflict === 'property') f.properties[0].key = 'options_theme';
      if (conflict === 'option') f.options[1].key = 'options_theme';
    },
    conflict === 'system' ? 'COLLECTION_SYSTEM_CONFLICT' : 'COLLECTION_FORM_FIELD_INVALID',
    (rules) => {
      if (conflict === 'system') rules.type.attrs.push({ key: 'options_theme', name: '保留配置键' });
    },
  );
for (const capability of [0, 1, 3, '2', null])
  edit(
    `F.K${String(++n).padStart(2, '0')}`,
    `capability-${String(capability)}`,
    () => {},
    'COLLECTION_FORM_OPTIONS_UNSUPPORTED',
    (rules) => {
      if (capability === null) delete rules.type.resourceConfig.supportOptionalConfig;
      else rules.type.resourceConfig.supportOptionalConfig = capability;
    },
  );

export const formatRules = [
  {
    format: 4,
    contentRule: { startDate: '2024-02-28', limitDate: '2024-03-01' },
    valid: '2024-02-29',
    invalid: '2024-02-30',
  },
  { format: 5, contentRule: {}, valid: '2024-02-29 12:30:00', invalid: '2024-02-29 24:00:00' },
  { format: 6, contentRule: { minLength: 10, maxLength: 500 }, valid: '值'.repeat(500), invalid: '值'.repeat(501) },
  { format: 7, contentRule: { minLength: 2, maxLength: 500 }, valid: 'a\nb', invalid: 'a'.repeat(501) },
  { format: 8, contentRule: { min: 0, max: 10 }, valid: '0', invalid: '1suffix' },
  { format: 9, contentRule: { minDecimal: 0, maxDecimal: 2, precision: 2 }, valid: '0.01', invalid: '0.001' },
  { format: 10, contentRule: { allowedElements: ['one', 'two'] }, valid: 'one', invalid: 'other' },
];
n = 0;
for (const config of formatRules)
  for (const mode of ['valid', 'invalid', 'clear'])
    edit(
      `F.S${String(++n).padStart(2, '0')}`,
      `system-${config.format}-${mode}`,
      (f) => {
        f.inputs[0].value = mode === 'clear' ? '' : config[mode];
      },
      mode === 'invalid' ? 'COLLECTION_SYSTEM_VALUE_INVALID' : undefined,
      (rules) => {
        rules.definition = {
          key: 'artist',
          name: '作者',
          format: config.format,
          contentRule: clone(config.contentRule),
        };
      },
    );

for (const [index, [name, inputs, code]] of [
  ['missing', [], 'COLLECTION_SYSTEM_INPUT_INVALID'],
  ['unknown', [{ key: 'other', value: '' }], 'COLLECTION_SYSTEM_INPUT_INVALID'],
  ['raw-readonly', [{ key: 'raw key', value: '' }], 'COLLECTION_SYSTEM_INPUT_INVALID'],
  [
    'duplicate',
    [
      { key: 'artist', value: '' },
      { key: 'artist', value: '' },
    ],
    'COLLECTION_FORM_KEY_DUPLICATE',
  ],
  ['extra-key', [{ key: 'artist', value: '', extra: 1 }], 'COLLECTION_FORM_INVALID'],
  ['non-string', [{ key: 'artist', value: 7 }], 'COLLECTION_FORM_INVALID'],
].entries())
  edit(
    `F.I${String(index + 1).padStart(2, '0')}`,
    `inputs-${name}`,
    (f) => {
      f.inputs = inputs;
    },
    code,
  );

for (const [index, [name, errorCode, metadataFault]] of [
  ['failed-envelope', 'COLLECTION_SYSTEM_RESPONSE_INVALID', 'failed-envelope'],
  ['missing-list', 'COLLECTION_SYSTEM_RESPONSE_INVALID', 'missing-list'],
  ['duplicate-key', 'COLLECTION_SYSTEM_RESPONSE_INVALID', 'duplicate-key'],
  ['bad-mode', 'COLLECTION_SYSTEM_RESPONSE_INVALID', 'bad-mode'],
  ['definition-key', 'COLLECTION_SYSTEM_RESPONSE_INVALID', 'definition-key'],
  ['format-99', 'COLLECTION_SYSTEM_FORMAT_UNSUPPORTED', 'format-99'],
].entries())
  edit(
    `F.M${String(index + 1).padStart(2, '0')}`,
    `metadata-${name}`,
    () => {},
    errorCode,
    () => {},
    { metadataFault },
  );

n = 0;
for (const key of ['sort', 'title', 'number', 'image', 'description', 'view']) {
  edit(
    `F.D${String(++n).padStart(2, '0')}`,
    `display-missing-${key}`,
    (f) => {
      delete f.display[key];
    },
    'COLLECTION_FORM_INVALID',
  );
  edit(
    `F.D${String(++n).padStart(2, '0')}`,
    `display-bad-${key}`,
    (f) => {
      f.display[key] = ['number', 'image', 'description'].includes(key) ? 'false' : 'unknown';
    },
    'COLLECTION_FORM_INVALID',
  );
}
edit(`F.D${String(++n).padStart(2, '0')}`, 'display-complete-nondefault', (f) => {
  f.display = { sort: 'descending', title: 'custom', number: false, image: false, description: false, view: 'card' };
});

// Lifecycle cases are complete command sequences, not multiple counters for one observation.
for (const [index, [name, fixture]] of [
  ['first-pull-show-export', 'unpublished'],
  ['published-pull-show-export', 'published-full'],
  ['new-system-field-only-in-working-form', 'published-new-field'],
  ['retired-system-field-preserved-in-baseline', 'published-retired-field'],
].entries()) {
  rows.push({
    id: `F.P${String(index + 1).padStart(2, '0')}`,
    name,
    operation: 'pull-show',
    fixture,
    expected: {
      status: 0,
      formWrite: true,
      exportWrite: true,
      baselinePreserved: true,
      authMappingPreserved: true,
      noVersionQuery: fixture === 'unpublished',
    },
  });
}

export const formManifest = Object.freeze(rows.map((row) => Object.freeze(row)));
export const formGroups = Object.freeze(
  Object.fromEntries(
    ['V', 'X', 'K', 'S', 'I', 'M', 'D', 'P'].map((group) => [
      group,
      rows.filter((row) => row.id.startsWith(`F.${group}`)).length,
    ]),
  ),
);
export const formCount = formManifest.length;
export function fixedFormCase(id) {
  const row = formManifest.find((item) => item.id === id);
  if (!row) throw new Error('Unknown fixed F design case.');
  return clone(row);
}

/** Exact SDK paths. Tree/detail are concurrent; require that pair, not a guessed arrival order. */
export const wire = Object.freeze({
  target: '/v2/resources/local_collection?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1',
  tree: '/v2/resources/types/listSimpleByGroup?category=1&status=1&subjectType=4',
  type: '/v2/resources/types/getInfoByCode?code=CT001',
  metadata: '/v2/storages/files/info?resourceTypeCode=CT001',
  definition: '/v2/resources/attrs/getInfoByKey?key=artist',
  published: '/v2/resources/local_collection/versions/snapshot_0',
});
export function formCommand(row) {
  return [
    'collection',
    'form',
    row.operation === 'edit' ? 'edit' : 'pull',
    row.operation === 'edit' ? '--from' : '--out',
    row.operation === 'edit' ? 'input.form.json' : 'export.form.json',
    '--resource',
    'file:1.json',
    '--env',
    'dev',
    '--yes',
    '--json',
  ];
}
export function plannedWireStages(row) {
  const stages = [[wire.target], [wire.tree, wire.type]];
  const schemaRejected = row.expected.code === 'COLLECTION_FORM_INVALID';
  const normalizedRejected = row.expected.code === 'COLLECTION_FORM_KEY_INVALID';
  const beforeRules = new Set([
    'COLLECTION_FORM_TOO_MANY',
    'COLLECTION_FORM_OPTIONS_UNSUPPORTED',
    'COLLECTION_FORM_FIELD_INVALID',
    'COLLECTION_FORM_VALUE_LONG',
    'COLLECTION_FORM_OPTION_INVALID',
    'COLLECTION_FORM_KEY_DUPLICATE',
  ]);
  if (row.operation === 'edit' && (schemaRejected || normalizedRejected || beforeRules.has(row.expected.code)))
    return stages;
  stages.push([wire.metadata]);
  if (['failed-envelope', 'missing-list', 'duplicate-key', 'bad-mode'].includes(row.metadataFault)) return stages;
  stages.push([wire.definition]);
  if (row.operation === 'pull-show' && row.fixture !== 'unpublished') stages.push([wire.published]);
  if (row.operation === 'pull-show') stages.push([wire.target]); // independent subsequent form show
  return stages;
}

/** Pure oracle for materialized edit outcomes; never calls product validators or trusts supplied success booleans. */
export function expectedEditOutcome(id) {
  const row = fixedFormCase(id);
  if (row.operation !== 'edit') throw new Error('Lifecycle expectation needs fixed published DTO fixture.');
  return {
    argv: formCommand(row),
    wireStages: plannedWireStages(row),
    ...row.expected,
    remoteWrites: [],
    preserve: [
      'identity-1',
      'identity-2',
      'baseline',
      'baseline-fingerprint',
      'auth-excluded-map',
      'intent',
      'input-json-original-bytes',
      'home',
      'remote-entire-state',
    ],
    variableFields: row.expected.status === 0 ? ['draft.updatedAt within actual process window'] : [],
  };
}
