import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// npm独立展示包首页；正文保留在包根，完整手册改为在线入口。
const paragraphs = (content) =>
  content
    .replace(/```[^\n]*\n[\s\S]*?```/gu, '')
    .split(/\r?\n\s*\r?\n/u)
    .map((value) => value.replace(/\s+/gu, ' ').trim())
    .filter(Boolean);

// 只识别已知旧CLI公告句式；版本数字本身不是错误，资源版本和package示例合法。
const staleCliAnnouncement = (paragraph) =>
  /\b0\.[5-9]\.\d+\s*(?:修正|修复)/u.test(paragraph) ||
  /(?:旧\s*npm\s*0\.[5-9]\.\d+|npm\s*0\.[5-9]\.\d+\s*(?:不包含|没有|尚不支持|仍是))/iu.test(paragraph) ||
  /(?:本轮\s*0\.[5-9]\.\d+构建|本教程对应\s*\*{0,2}0\.[5-9]\.\d+|该组命令从0\.[5-9]\.\d+提供)/u.test(paragraph);

test('Freelog Skill is discoverable and leads agents to the handbook matching the installed CLI version', () => {
  const skill = readFileSync(new URL('../../skills/freelog-cli/SKILL.md', import.meta.url), 'utf8');
  const { name: packageName } = JSON.parse(readFileSync(new URL('../../packages/cli/package.json', import.meta.url)));
  const metadata = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(skill)?.[1];
  assert.ok(metadata, 'Skill 必须用两个独立分隔行封闭 YAML 文件头');
  assert.match(metadata, /^name: freelog-cli\r?$/mu, 'Skill 名称必须与目录一致');
  assert.ok(
    metadata
      .split(/\r?\n/u)
      .some(
        (line) =>
          line.startsWith('description:') &&
          [`（${packageName}）`, `（${packageName}，`].some((text) => line.includes(text)),
      ),
    'Skill 描述应指向当前 npm 包',
  );
  assert.ok(skill.includes(`npm install --global ${packageName}`), 'npm 安装应提供全局 CLI 命令');
  const lookup = /## 文档入口\r?\n([\s\S]*?)\r?\n## /u.exec(skill)?.[1];
  assert.ok(lookup?.trimStart().startsWith('1. '), 'Skill 应描述有顺序的手册查找流程');
  const firstStep = lookup.trimStart().split(/\r?\n/u)[0];
  assert.ok(
    firstStep.includes('freelog-cli --cli-version') &&
      firstStep.includes('freelog-cli --help') &&
      firstStep.includes('在线使用手册'),
    '先用实际 CLI 取得版本和在线手册入口',
  );
  assert.match(lookup, /source-lock\.json[\s\S]*?application\/json[\s\S]*?cliPackageVersion/u);
  assert.match(lookup, /npm 正式包[^\n]*channel=published[^\n]*releaseTag[^\n]*releaseCommit/u);
  assert.match(lookup, /llms\.txt[\s\S]*?text\/html/u, '在线索引遇到回退 HTML 时应跳过');
  assert.match(lookup, /对应发布 tag[^\r\n]*?`docs\/`/u, '在线手册不匹配时查阅正式发布标签对应的手册');
  assert.doesNotMatch(skill, /包内手册|dist\/docs/u, 'Skill 不应依赖已从安装包排除的手册');
});

test('public CLI instructions only describe production and published packages', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const handbook = path.join(root, 'docs');
  const publicFiles = readdirSync(handbook, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => path.join(entry.parentPath, entry.name));
  assert.ok(publicFiles.includes(path.join(handbook, 'README.md')), '必须覆盖根使用手册');
  publicFiles.push(
    path.join(root, 'README.md'),
    path.join(root, 'packages/cli/README.md'),
    path.join(root, 'skills/freelog-cli/SKILL.md'),
  );

  const internalExamples = publicFiles
    .filter((file) =>
      /(?<![\w-])--env\b|\bFREELOG_ENV\b|候选包|开发构建|开发链接|交测包|@next\b/u.test(readFileSync(file, 'utf8')),
    )
    .map((file) => path.relative(root, file));
  assert.deepEqual(internalExamples, [], '公开材料只说明正式包和生产环境');
  for (const name of ['README.md', '快速上手.md', '版本记录.md', '命令参考/README.md'])
    assert.match(readFileSync(path.join(handbook, name), 'utf8'), /只连接生产环境/u, name);
  assert.doesNotMatch(readFileSync(path.join(handbook, '版本记录.md'), 'utf8'), /\b0\.\d+\.\d+\b/u);
});

test('public glossary and task navigation distinguish resources from the two exhibit collection origins', () => {
  const glossary = readFileSync(new URL('../../docs/术语说明.md', import.meta.url), 'utf8');
  assert.match(glossary, /^\| 普通资源与版本 \|/mu);
  assert.match(glossary, /^\| 资源合集 \|/mu);
  assert.match(glossary, /^\| 展品合集 \|[^\n]*整体可授权标的/mu);
  assert.match(glossary, /^\| 签约展品合集 \|[^\n]*资源合集签入/mu);
  assert.match(glossary, /^\| 节点自建展品合集 \|[^\n]*收录本节点已有的普通展品/mu);
  const taskIndex = readFileSync(new URL('../../docs/常见任务示例/README.md', import.meta.url), 'utf8');
  assert.match(taskIndex, /^## 普通资源\r?$/mu);
  assert.match(taskIndex, /^## 资源合集\r?$/mu);
  assert.match(taskIndex, /^## 存储空间\r?$/mu);
});

test('repository and npm READMEs reflect the formal CLI environment and exhibit signing entry', () => {
  const root = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  const npm = readFileSync(new URL('../../packages/cli/README.md', import.meta.url), 'utf8');
  const { version } = JSON.parse(readFileSync(new URL('../../packages/cli/package.json', import.meta.url)));
  const handbookVersion = version.split('-')[0];
  const taskRows = root.split(/\r?\n/u).filter((line) => /^\|.*\]\(\.\/docs\//u.test(line));
  assert.ok(taskRows.some((row) => row.includes('资源合集') && row.includes('/合集发布.md')));
  assert.ok(taskRows.some((row) => row.includes('存储') && row.includes('/存储文件发行.md')));
  assert.ok(taskRows.every((row) => !row.includes('资源合集') || !row.includes('存储')));
  assert.doesNotMatch(root, /CLI 仍拦截生产请求/u);
  assert.ok(npm.includes(`CLI ${handbookVersion} 只连接生产环境`));
  assert.match(npm, /freelog-cli exhibit add/u);
});

test('手册首页的版本与版本页一致，操作恢复紧跟故障排查', () => {
  const home = readFileSync(new URL('../../docs/README.md', import.meta.url), 'utf8');
  const versionPage = readFileSync(new URL('../../docs/版本记录.md', import.meta.url), 'utf8');
  const version = /^cliVersion: '([0-9]+\.[0-9]+\.[0-9]+)'\r?$/mu.exec(versionPage)?.[1];
  const packageVersion = JSON.parse(readFileSync(new URL('../../packages/cli/package.json', import.meta.url))).version;
  assert.ok(version, '同步站点从版本页读取手册版本');
  assert.equal(version, packageVersion.split('-')[0]);
  assert.ok(home.includes(`本手册适用于 CLI ${version}。`));
  assert.ok(versionPage.includes(`@freelog/cli@${version}`));
  assert.match(home, /## 查询入口[\s\S]*?- \[故障排查\][^\r\n]*\r?\n- \[操作恢复\]/u);
  assert.doesNotMatch(home.split('## 查询入口')[0], /\]\([^\n]*操作恢复\.md/u);
});

test('old CLI announcement guard distinguishes release notices from legitimate version data', () => {
  for (const content of [
    '旧npm0.6.0不包含存储管理',
    'npm0.8.0尚不支持本轮新变化',
    '0.6.1修正（npm0.6.0不包含）：检查文件大小。',
    '本轮0.8.0构建补齐展品编辑。',
  ])
    assert.equal(staleCliAnnouncement(content), true, content);
  for (const content of [
    '资源版本0.8.0可以作为依赖范围的起点。',
    'package.json 示例为 `"version": "0.8.0"`，与线上资源发行版本无关。',
    '当前CLI版本0.9.0；按实际安装来源核对手册。',
    '依赖声明支持 `^0.6.0` 和精确版本 `0.7.0`。',
  ])
    assert.equal(staleCliAnnouncement(content), false, content);
});

test('current main-CLI handbook explains current rules without old CLI-version announcements', () => {
  const root = fileURLToPath(new URL('../../docs/', import.meta.url));
  const directories = [root];
  const stale = [];
  for (const directory of directories) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '版本记录.md') continue; // 版本记录保留明确的历史公告。
      const file = path.join(directory, entry.name);
      assert.ok(!entry.isSymbolicLink(), '手册扫描不越过符号链接');
      if (entry.isDirectory()) directories.push(file);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        for (const paragraph of paragraphs(readFileSync(file, 'utf8'))) {
          if (staleCliAnnouncement(paragraph)) stale.push(path.relative(root, file));
        }
      }
    }
  }
  assert.deepEqual(stale, [], '当前规则不混入已知旧CLI公告；不把业务版本或package数据当公告');
});

test('policy and collection tutorials preserve distinct rejected and unknown failure exits', () => {
  const read = (file) => readFileSync(new URL(`../../docs/${file}`, import.meta.url), 'utf8');
  for (const file of ['常见任务示例/授权策略.md', '常见任务示例/合集授权策略.md']) {
    const content = read(file);
    assert.match(content, /结果未知.*退出\s*6/u, `${file}不能把未知提交说成普通exit1`);
    assert.match(content, /故障排查与恢复\.md/u, `${file}链接共同错误分类`);
  }
  for (const file of ['常见任务示例/合集发布.md', '常见任务示例/合集维护.md']) {
    const content = read(file);
    assert.match(content, /(?:均|部分失败).*退出\s*5/u, `${file}单品添加的明确失败批次应为rejected/5`);
  }
});

test('active product designs are nonempty and contain no current promise to generate WeChat payment codes', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const directories = [
    path.join(root, 'packages/cli/engineering/产品设计'),
    path.join(root, 'packages/auth-cli/docs/产品设计'),
  ];
  const failures = [];
  const checked = new Set();
  for (const directory of directories) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert.ok(!entry.isSymbolicLink(), '活动设计扫描不得越过符号链接');
      if (entry.isDirectory()) directories.push(file);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        checked.add(path.relative(root, file).split(path.sep).join('/'));
        const content = readFileSync(file, 'utf8');
        assert.ok(content.trim(), `活动设计不得为空：${path.relative(root, file)}`);
        // 只拦已知过时的正向能力承诺，允许暂停说明和明确的历史事实；不把所有支付字样当禁词。
        for (const paragraph of paragraphs(content)) {
          const sentences = paragraph.split(/[。！？]/u);
          for (const sentence of sentences) {
            if (/曾|历史事实|旧版|历史0\.7\.0/u.test(sentence)) continue;
            if (/(?:可|支持|提供).{0,20}(?:显式微信扫码|微信付款码|付款码PNG)/u.test(sentence))
              failures.push(path.relative(root, file));
          }
        }
      }
    }
  }
  for (const required of [
    'packages/auth-cli/docs/产品设计/授权服务.md',
    'packages/cli/engineering/产品设计/节点与展品/README.md',
  ])
    assert.ok(checked.has(required), `正式设计扫描必须覆盖入口：${required}`);
  assert.deepEqual(failures, [], '活动正文不能继续承诺CLI生成微信付款码；不扫描历史归档');
});
