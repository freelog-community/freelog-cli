import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRepository, documentProblems, scriptProblems, sourceProblems } from '../../scripts/quality/check.mjs';
import { acceptanceCatalog } from '../acceptance/catalog.mjs';
import { commandCompletenessCases } from '../acceptance/command-parameter-completeness.mjs';

const handoffFile = 'packages/cli/engineering/工作记录/交接文档.md';
const historyHref = './历史/README.md';
const readRepositoryFile = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

function handoffProblems(content) {
  const headings = [...content.matchAll(/^## ([^\r\n]+)/gmu)];
  const expectedHeadings = [
    '新会话执行协议（必读）',
    '当前目标与范围',
    '当前状态与未决操作',
    '工程缺口与证据范围',
    '下一步',
    '历史记录',
  ];
  const errors = [];
  if (JSON.stringify(headings.map((item) => item[1])) !== JSON.stringify(expectedHeadings))
    errors.push('活动章节缺失、重复或混入历史活动区');
  const protocol = content.slice(headings[0]?.index ?? 0, headings[1]?.index ?? content.length);
  const listed = [...protocol.matchAll(/`([A-Z_]+\.[A-Z_.]+)`/gu)].map((item) => item[1]);
  const gaps = acceptanceCatalog.filter((item) => item.required && item.gap && !item.retired).map((item) => item.id);
  if (JSON.stringify(listed.sort()) !== JSON.stringify(gaps.sort())) errors.push('必需gap集合不一致');
  const historyLinks = [...content.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/gu)].filter((item) => item[1] === historyHref);
  if (historyLinks.length !== 1) errors.push('独立历史入口缺失或重复');
  return errors;
}

test('错误 workspace、缺失脚本和非严格 filter 不得成为绿色检查', () => {
  const packages = { '@freelog/cli': { verify: 'x' } };
  assert.ok(scriptProblems('pnpm --filter @freelog-cli/cli verify:offline', packages).length);
  assert.ok(scriptProblems('pnpm --filter @freelog/cli missing', packages).length);
  assert.ok(scriptProblems('pnpm --filter @freelog/cli verify', packages).length);
  assert.deepEqual(scriptProblems('pnpm --fail-if-no-match --filter @freelog/cli verify', packages), []);
  assert.deepEqual(scriptProblems('cache: pnpm\ncache-dependency-path: pnpm-lock.yaml', packages, {}), []);
});

test('all workflows including quick CI participate in strict script checks', () => {
  const result = checkRepository({
    readWorkflow: (file) => {
      const content = readRepositoryFile(`.github/workflows/${file}`);
      return file === 'ci-quick.yml' ? `${content}\nrun: pnpm --filter @freelog/cli nonexistent-script\n` : content;
    },
  });
  assert.ok(result.errors.some((error) => error.startsWith('ci-quick.yml:') && error.includes('--fail-if-no-match')));
  assert.ok(result.errors.some((error) => error.startsWith('ci-quick.yml:') && error.includes('nonexistent-script')));
});

test('失效文档目标、失配围栏和仓外路径被拒绝', () => {
  const exists = (file) => file.endsWith('exists.md');
  assert.ok(documentProblems('[缺失](missing.md)', 'docs/a.md', '/repo', exists).length);
  assert.ok(documentProblems('```js\nconst x = 1;', 'docs/a.md', '/repo', exists).length);
  assert.ok(documentProblems('[越界](../../secrets.md)', 'docs/a.md', '/repo', exists).length);
  assert.deepEqual(
    documentProblems('[有效](exists.md) [外部](https://example.com/a)', 'docs/a.md', '/repo', exists),
    [],
  );
  assert.deepEqual(
    documentProblems(
      'key正则 `^[a-zA-Z]([a-zA-Z0-9_]{1,29})?$`，双反引号 ``[字面](missing.md)``',
      'docs/a.md',
      '/repo',
      exists,
    ),
    [],
  );
  assert.ok(documentProblems('`[字面](ignored.md)` [真实坏链接](missing.md)', 'docs/a.md', '/repo', exists).length);
  assert.ok(documentProblems('[`代码标签`](missing.md)', 'docs/a.md', '/repo', exists).length);
});

test('认证文件与明显密钥不可进入源码，只报告位置不报告秘密', () => {
  assert.ok(sourceProblems('.npmrc', 'registry=https://example.com').length);
  assert.ok(sourceProblems('test/.freelog-test-credentials.local.json', '{}').length);
  const secret = 'npm_' + 'a'.repeat(36);
  const errors = sourceProblems('src/a.ts', `const token = '${secret}';`);
  assert.ok(errors.length);
  assert.ok(errors.every((error) => !error.includes(secret)));
});

test('交接文档必须纳入活动文档静态检查，不能只检查它的入口链接', () => {
  // 只在内存中注入坏链接，不改用户文档；必须由实际文档遍历和校验报出。
  const result = checkRepository({
    readDocument: (file) => {
      const content = readRepositoryFile(file);
      return file === handoffFile ? `${content}\n[断链探针](./__missing_handoff_contract_probe__.md)\n` : content;
    },
  });
  assert.ok(result.errors.includes(`${handoffFile}: 失效链接 ./__missing_handoff_contract_probe__.md`));
});

test('迁移后活动设计正文必须实际参与链接检查', () => {
  const file = 'packages/cli/engineering/产品设计/PHASE/单资源/版本表单/02-可选配置.md';
  const result = checkRepository({
    readDocument: (name) => {
      const content = readRepositoryFile(name);
      return name === file ? `${content}\n[断链探针](./__missing_migrated_design__.md)\n` : content;
    },
  });
  assert.ok(result.errors.includes(`${file}: 失效链接 ./__missing_migrated_design__.md`));
});

test('手册、工程规范和授权模块正文都实际参与链接检查', () => {
  const files = [
    'docs/README.md',
    'packages/cli/engineering/研发规范/README.md',
    'packages/cli/AGENTS.md',
    'packages/auth-cli/AGENTS.md',
    'packages/auth-cli/docs/交接文档.md',
    'packages/auth-cli/docs/产品设计/授权服务.md',
    'packages/auth-cli/docs/协作参考/README.md',
  ];
  const result = checkRepository({
    readDocument: (file) => {
      const content = readRepositoryFile(file);
      return files.includes(file) ? `${content}\n[断链探针](./__missing_module_document__.md)\n` : content;
    },
  });
  for (const file of files)
    assert.ok(result.errors.includes(`${file}: 失效链接 ./__missing_module_document__.md`), file);
});

test('活动docs根不再保留已退役的迁移说明和映射', () => {
  for (const file of ['docs/迁移说明.md', 'docs/迁移对照表.json']) {
    assert.equal(existsSync(new URL(`../../${file}`, import.meta.url)), false, `${file}: 不再属于活动文档`);
  }
});

test('讨论中的方案只在讨论目录且仍参与真实链接检查', () => {
  const proposals = [
    [
      'packages/cli/engineering/讨论提案/单资源批量发行/01-数据协议与执行.md',
      'packages/cli/engineering/产品设计/PHASE/单资源/批量发行/01-数据协议与执行.md',
    ],
    [
      'packages/cli/engineering/讨论提案/策略语言接入/README.md',
      'packages/cli/engineering/产品设计/ARCHITECTURE/10-策略语言接入.md',
    ],
  ];
  for (const [file, previous] of proposals) {
    assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), `${file}: 当前提案必须可读`);
    assert.equal(existsSync(new URL(`../../${previous}`, import.meta.url)), false, `${previous}: 草稿不能留作正式规则`);
    const result = checkRepository({
      readDocument: (name) => {
        const content = readRepositoryFile(name);
        return name === file ? `${content}\n[断链探针](./__missing_proposal_contract__.md)\n` : content;
      },
    });
    assert.ok(result.errors.includes(`${file}: 失效链接 ./__missing_proposal_contract__.md`));
  }
});

test('活动文档检查不读取已退役迁移材料或归档映射', () => {
  const visited = [];
  checkRepository({
    readDocument: (file) => {
      visited.push(file);
      assert.ok(!file.startsWith('archive/'), '不能恢复归档正文校验');
      assert.ok(!['docs/迁移说明.md', 'docs/迁移对照表.json'].includes(file), '不能读取退役迁移材料');
      return readRepositoryFile(file);
    },
  });
  for (const file of [
    'packages/cli/engineering/README.md',
    handoffFile,
    'packages/cli/engineering/工作记录/历史/README.md',
  ])
    assert.ok(visited.includes(file));
});

test('根AGENTS按模块指引至各自交接顶部协议，不能混用活动入口', () => {
  const rootAgents = readRepositoryFile('AGENTS.md');
  for (const [module, handoff] of [
    ['cli', handoffFile],
    ['auth-cli', 'packages/auth-cli/docs/交接文档.md'],
  ]) {
    const agentsFile = `packages/${module}/AGENTS.md`;
    assert.ok(rootAgents.includes(`./${agentsFile}`), `${module}: 根入口必须指向本模块AGENTS`);
    const expected = new URL(`../../${handoff}#新会话执行协议必读`, import.meta.url);
    const links = [...readRepositoryFile(agentsFile).matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/gu)];
    assert.ok(
      links.some(([, href]) => new URL(href, new URL(`../../${agentsFile}`, import.meta.url)).href === expected.href),
      `${module}: 本模块AGENTS必须直达自己的交接顶部协议`,
    );
    const headings = [...readRepositoryFile(handoff).matchAll(/^## ([^\r\n]+)/gmu)];
    assert.equal(headings[0]?.[1], '新会话执行协议（必读）');
  }
});

test('活动交接只有一套当前结构，七项gap和独立历史入口完整', () => {
  assert.deepEqual(handoffProblems(readRepositoryFile(handoffFile)), []);
});

test('活动交接限制为当前摘要，不重新积累逐批历史流水', () => {
  const text = readRepositoryFile(handoffFile);
  // A readability budget is only a size guard, not proof that prose is semantically current.
  assert.ok(Buffer.byteLength(text, 'utf8') <= 12_000, '活动交接超过12KB；逐批记录应归档，不能不断追加。');
});

test('有限覆盖差集固定34包并列出现有叶子，但不把清单当业务验收', () => {
  const file = 'test/验收覆盖差集-2026-10-19.md',
    text = readRepositoryFile(file);
  const ids = [...text.matchAll(/^\| ([SCX]\d{2}) /gmu)].map((match) => match[1]);
  assert.deepEqual(ids, [
    ...Array.from({ length: 18 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 12 }, (_, i) => `C${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 4 }, (_, i) => `X${String(i + 1).padStart(2, '0')}`),
  ]);
  // Only the fixed parser manifest may replace a prose copy of hundreds of IDs.
  assert.ok(text.includes('[567项解析输入清单](./acceptance/command-parameter-completeness.mjs)'));
  assert.equal(commandCompletenessCases.length, 567);
  const visibilityIds = new Set([
    'COMMAND.PARAMETER.PARSER_REQUIRED_ONLINE__VISIBILITY',
    'COMMAND.PARAMETER.PARSER_REQUIRED_COLLECTION__ONLINE__VISIBILITY',
  ]);
  assert.deepEqual(
    commandCompletenessCases
      .filter((item) => visibilityIds.has(item.id))
      .map((item) => item.command)
      .sort(),
    ['collection online', 'online'],
  );
  const previousCases = commandCompletenessCases.filter(
    (item) => !item.command.startsWith('exhibit collection ') && !visibilityIds.has(item.id),
  );
  assert.equal(previousCases.length, 495);
  const exhibitEditCommands = new Set(['exhibit update', 'exhibit properties show', 'exhibit properties set']);
  assert.equal(previousCases.filter((item) => !exhibitEditCommands.has(item.command)).length, 478);
  const indexedParserIds = new Set(commandCompletenessCases.map((item) => item.id));
  for (const leaf of acceptanceCatalog.filter((item) => item.kind === 'product-case' && !item.gap)) {
    const indexed = indexedParserIds.has(leaf.id) && leaf.script === 'verify-command-parameters.mjs';
    assert.ok(indexed || text.includes(`\`${leaf.id}\``), `${leaf.id}: 未列出已有叶子的边界`);
  }
  assert.deepEqual(documentProblems(text, file, fileURLToPath(new URL('../../', import.meta.url))), []);
  assert.ok(text.includes('本表不产出测试PASS、不替代catalog'));
});

test('结构回归拒绝重复活动区、历史下一步混入、缺口遗漏和历史入口删除', () => {
  const handoff = readRepositoryFile(handoffFile);
  assert.ok(handoffProblems(`${handoff}\n## 当前目标与范围\n旧任务\n`).includes('活动章节缺失、重复或混入历史活动区'));
  assert.ok(
    handoffProblems(`${handoff}\n## 当前下一步顺序\n历史操作\n`).includes('活动章节缺失、重复或混入历史活动区'),
  );
  const gap = acceptanceCatalog.find((item) => item.required && item.gap);
  assert.ok(gap, '回归必须实际覆盖一个未实现必需项');
  const missingGap = handoff
    .split(/\r?\n/u)
    .filter((line) => !line.includes(`\`${gap.id}\``))
    .join('\n');
  assert.ok(handoffProblems(missingGap).includes('必需gap集合不一致'));
  assert.ok(
    handoffProblems(handoff.replaceAll(historyHref, './deleted-history.md')).includes('独立历史入口缺失或重复'),
  );
  assert.ok(handoffProblems(`${handoff}\n[重复历史](${historyHref})\n`).includes('独立历史入口缺失或重复'));
});

test('历史相对链接存在且明确非操作依据，入口锚点仍指向首协议', () => {
  const historyUrl = new URL(historyHref, new URL(`../../${handoffFile}`, import.meta.url));
  assert.ok(existsSync(historyUrl), '活动交接引用的历史页必须真实存在');
  const history = readFileSync(historyUrl, 'utf8');
  assert.match(history, /原始交接、验收记录与恢复现场由原仓库内部留存/u);
  for (const name of [
    '独立交接历史.md',
    '交接证据归档-2026-10-18.md',
    '交接证据归档-2026-10-19.md',
    '交接证据归档-2026-10-21.md',
    '交接证据归档-2026-11-02.md',
  ]) {
    assert.equal(existsSync(new URL(name, historyUrl)), false, name);
  }
  const handoff = readRepositoryFile(handoffFile);
  for (const file of ['packages/cli/AGENTS.md', 'DESIGN.md']) {
    const expected = new URL(`../../${handoffFile}#新会话执行协议必读`, import.meta.url);
    const links = [...readRepositoryFile(file).matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/gu)];
    assert.ok(
      links.some(([, href]) => new URL(href, new URL(`../../${file}`, import.meta.url)).href === expected.href),
      `${file}: 缺少活动协议锚点入口`,
    );
  }
  assert.equal([...handoff.matchAll(/^## ([^\r\n]+)/gmu)][0]?.[1], '新会话执行协议（必读）');
});

test('本次修改的交接入口和历史相对目标有效，交接锚点真实存在', () => {
  const files = [
    'AGENTS.md',
    'packages/cli/AGENTS.md',
    'DESIGN.md',
    handoffFile,
    'packages/cli/engineering/研发规范/README.md',
    'packages/cli/engineering/README.md',
    'packages/cli/engineering/研发规范/01-开发规范.md',
  ];
  const headings = [...readRepositoryFile(handoffFile).matchAll(/^#{1,6} (.+)$/gmu)].map((item) =>
    item[1]
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, '')
      .replaceAll(' ', '-'),
  );
  let checkedAnchors = 0;
  for (const file of files) {
    const content = readRepositoryFile(file);
    for (const [, href] of content.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/gu)) {
      if (!href.includes('交接文档.md') && !href.includes('历史/README.md')) continue;
      const target = new URL(href, new URL(`../../${file}`, import.meta.url));
      const targetFile = new URL(target);
      targetFile.hash = '';
      assert.ok(existsSync(targetFile), `${file}: 交接相对目标不存在`);
      if (target.hash && href.includes('交接文档.md')) {
        assert.ok(
          headings.includes(decodeURIComponent(target.hash.slice(1))),
          `${file}: 交接锚点不存在 ${target.hash}`,
        );
        checkedAnchors += 1;
      }
    }
  }
  assert.ok(checkedAnchors >= 4, '必须真实检查AGENTS、DESIGN与开发入口的交接锚点');
});
