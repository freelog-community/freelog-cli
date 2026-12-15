/** Synthetic lifecycle DTOs for independent checker controls only; never imported by dev producers. */

export function fixture(kind = 'theme') {
  const resourceId = 'synthetic-new-resource';
  const dependency = { resourceId: 'synthetic-readonly-dependency', versionRange: '^1.0.0' };
  const directory = ['theme', 'plugin'].includes(kind);
  const typeCode = kind === 'theme' ? 'RT001' : kind === 'plugin' ? 'RT002' : 'RT005001';
  const mime = { theme: 'application/zip', plugin: 'application/zip', image: 'image/png', jpeg: 'image/jpeg' }[kind];
  const form = (updated) => [
    {
      key: `qa${kind}Author`,
      name: '验收作者',
      type: 'readonlyText',
      defaultValue: `${kind}-${updated ? 'second' : 'first'}`,
      remark: '作者说明',
      candidateItems: [],
    },
    {
      key: `options_qa${kind}Text`,
      name: '测试文本',
      type: 'editableText',
      defaultValue: updated ? '更新文本' : '',
      remark: '文本说明',
      candidateItems: [],
    },
    {
      key: `options_qa${kind}Select`,
      name: '测试下拉',
      type: 'select',
      defaultValue: updated ? '更新' : '稳定',
      remark: '下拉说明',
      candidateItems: updated ? ['更新', '稳定'] : ['稳定', '更新'],
    },
  ];
  const system = directory ? { bundleTool: 'vite', noderuntime_target_version: '0.5' } : {};
  const versions = [false, true].map((updated) => ({
    resourceId,
    resourceTypeCode: typeCode,
    version: updated ? '1.1.0' : '1.0.0',
    fileSha1: (updated ? 'b' : 'a').repeat(40),
    filename: directory
      ? `freelog-zip-${updated ? '2' : '1'}-synthetic.zip`
      : `photo-v${updated ? '2' : '1'}.${kind === 'image' ? 'png' : 'jpg'}`,
    description: updated ? `${kind} 更新版描述` : '',
    customPropertyDescriptors: form(updated),
    dependencies: [],
    systemPropertyDescriptors: [
      { key: 'mime', insertMode: 1, valueDisplay: mime },
      ...Object.entries(system).map(([key, value]) => ({
        key,
        insertMode: 2,
        defaultValue: value,
        valueDisplay: value,
      })),
    ],
    versionProperty: {
      mime,
      ...Object.fromEntries(form(updated).map((item) => [item.key, item.defaultValue])),
      ...system,
    },
  }));
  const paths = directory ? ['dist', 'dist'] : versions.map((item) => item.filename);
  const local = paths.map((filePath) => ({
    draft: 'absent',
    pending: 'absent',
    identity: { resourceId, typeCode, filePath },
  }));
  return {
    kind,
    resourceId,
    typeCode,
    dependency,
    versions,
    local,
    artifacts: paths.map((sourcePath, index) => ({
      sourcePath,
      kind: directory ? 'directory' : 'file',
      ...(directory ? {} : { sha1: versions[index].fileSha1 }),
    })),
    pulledDraft: {
      draftKind: 'update',
      fromVersion: '1.0.0',
      resourceId,
      resourceTypeCode: typeCode,
      fileSha1: versions[0].fileSha1,
      filename: versions[0].filename,
      description: '',
      customPropertyDescriptors: form(false),
      dependencies: [],
      inputAttrs: Object.entries(system).map(([key, value]) => ({ key, value })),
      orphanedInputAttrs: [],
      baseUpcastResources: [],
      authExcludedItems: [],
    },
    actions: [
      directory
        ? [
            `init ${kind === 'theme' ? 'theme' : 'widget'} --template vite-react-ts`,
            [
              'init',
              kind === 'theme' ? 'theme' : 'widget',
              '.',
              '--template',
              'vite-react-ts',
              '--yes',
              '--env',
              'dev',
            ],
          ]
        : [
            kind === 'image'
              ? 'init --type RT005001 --artifact photo-v1.png'
              : 'init JPEG --type RT005001 --artifact photo-v1.jpg',
            ['init', '.', '--type', typeCode, '--artifact', paths[0], '--yes', '--env', 'dev'],
          ],
      [
        'create',
        [
          'create',
          '--title',
          `qa-synthetic-${kind}`,
          '--type',
          typeCode,
          '--name',
          `qa-synthetic-${kind}`,
          '--artifact',
          paths[0],
          '--yes',
          '--env',
          'dev',
        ],
      ],
      ['create-version --prepare', ['create-version', '--prepare', '--yes', '--env', 'dev']],
      ['create-version 1.0.0', ['create-version', '--yes', '--env', 'dev']],
      [
        'version show 1.0.0',
        ['version', 'show', '--json', '--version', '1.0.0', '--env', 'dev'],
        JSON.stringify(versions[0]),
      ],
      ['draft pull', ['version', 'draft', 'pull', '--yes', '--env', 'dev']],
      [
        'update-version 1.1.0',
        ['update-version', '--version', '1.1.0', '--artifact', paths[1], '--yes', '--env', 'dev'],
      ],
      [
        'version show 1.1.0',
        ['version', 'show', '--json', '--version', '1.1.0', '--env', 'dev'],
        JSON.stringify(versions[1]),
      ],
    ].flatMap(([label, argv, stdout = '']) => {
      const action = {
        label,
        argv,
        expectedExit: 0,
        process: { exitCode: 0, signal: null, error: null, timedOut: false },
        stdout,
        stderr: '',
      };
      return [action];
    }),
  };
}

export function boundFixture(kind = 'theme', source = fixture(kind)) {
  const directory = ['theme', 'plugin'].includes(kind),
    artifact = directory ? 'build' : kind === 'image' ? 'bound.png' : 'bound.jpg';
  const version = structuredClone(source.versions[0]);
  version.version = '1.2.0';
  version.fileSha1 = 'c'.repeat(40);
  version.filename = directory ? 'freelog-zip-bound-synthetic.zip' : artifact;
  version.description = `${kind} 绑定更新版描述`;
  const attr = version.customPropertyDescriptors.find((item) => item.key === `qa${kind}Author`);
  attr.defaultValue = `${kind}-bound`;
  const text = version.customPropertyDescriptors.find((item) => item.key === `options_qa${kind}Text`);
  text.defaultValue = '绑定更新文本';
  const select = version.customPropertyDescriptors.find((item) => item.key === `options_qa${kind}Select`);
  select.defaultValue = '绑定';
  select.candidateItems = ['绑定', '稳定'];
  Object.assign(version.versionProperty, {
    [attr.key]: attr.defaultValue,
    [text.key]: text.defaultValue,
    [select.key]: select.defaultValue,
  });
  const env = ['--env', 'dev'],
    resourceName = source.resourceName ?? `synthetic/qa-synthetic-${kind}`;
  const pairs = [
    ['bind existing resource', ['bind', source.resourceId, '--artifact', artifact, '--yes', ...env]],
    ...source.versions.map((item) => [
      `bound source version show ${item.version}`,
      ['version', 'show', '--json', '--version', item.version, ...env],
      JSON.stringify(item),
    ]),
    ['bound pull old 1.0.0', ['version', 'draft', 'pull', '--version', '1.0.0', '--yes', ...env]],
    [
      'bound update-version 1.2.0',
      ['update-version', '--version', '1.2.0', '--reuse-version', '1.0.0', '--artifact', artifact, '--yes', ...env],
    ],
    ['bound version show 1.2.0', ['version', 'show', '--json', '--version', '1.2.0', ...env], JSON.stringify(version)],
    ...source.versions.map((item) => [
      `bound previous version show ${item.version}`,
      ['version', 'show', '--json', '--version', item.version, ...env],
      JSON.stringify(item),
    ]),
  ];
  return {
    kind: `${kind}-bind`,
    resourceId: source.resourceId,
    resourceName,
    dependency: source.dependency,
    sourceVersionsBefore: source.versions,
    previousVersionsAfter: structuredClone(source.versions),
    version,
    pulledDraft: source.pulledDraft,
    boundIdentity: {
      resourceId: source.resourceId,
      resourceName,
      typeCode: source.typeCode,
      subject: 'resource',
      env: 'dev',
      filePath: artifact,
    },
    afterBind: { draft: 'absent', unexpectedRootFiles: [], unexpectedStateFiles: [] },
    artifact: {
      sourcePath: artifact,
      kind: directory ? 'directory' : 'file',
      ...(directory ? {} : { sha1: version.fileSha1 }),
    },
    local: {
      draft: 'absent',
      pending: 'absent',
      identity: { resourceId: source.resourceId, typeCode: source.typeCode, filePath: artifact },
    },
    actions: pairs.map(([label, argv, stdout = '']) => ({
      label,
      argv,
      stdout,
      stderr: '',
      expectedExit: 0,
      process: { exitCode: 0, signal: null, error: null, timedOut: false },
    })),
  };
}
