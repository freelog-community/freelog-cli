import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// These tutorial examples describe independent actions, not rollback or reconciliation scripts.
// Keep their conflicting actions out of one copyable block; prose elsewhere cannot make that block safe.
function conflictingExamples(markdown) {
  const conflicts = [];
  for (const block of markdown.matchAll(/```(?:sh|bash|powershell)\r?\n([\s\S]*?)```/gu)) {
    const commands = block[1].split(/\r?\n/u).filter((line) => /^\s*freelog-cli\s/u.test(line));
    for (const [label, left, right] of [
      ['上架与下架', /\bexhibit online\b/u, /\bexhibit offline\b/u],
      ['删除与移动', /\bexhibit collection item remove\b/u, /\bexhibit collection sort move\b/u],
      ['保存规则与关闭', /\bexhibit collection auto set\b/u, /\bexhibit collection auto off\b/u],
      ['开启与关闭', /\bexhibit collection auto on\b/u, /\bexhibit collection auto off\b/u],
      ['版本自动更新开与关', /\bexhibit version auto\b[^\n]*--on\b/u, /\bexhibit version auto\b[^\n]*--off\b/u],
      ['拉取工作稿和发布', /\bversion draft pull\b/u, /\bfreelog-cli update-version\b/u],
    ]) {
      if (commands.some((command) => left.test(command)) && commands.some((command) => right.test(command)))
        conflicts.push(label);
    }
  }
  return conflicts;
}

test('independent-action guard distinguishes an unsafe command block from separate alternatives', () => {
  const online = 'freelog-cli exhibit online <ID> --yes';
  const offline = 'freelog-cli exhibit offline <ID> --yes';
  assert.deepEqual(conflictingExamples('```sh\n' + online + '\n' + offline + '\n```'), ['上架与下架']);
  assert.deepEqual(conflictingExamples('```sh\n' + online + '\n```\n按需下架：\n```sh\n' + offline + '\n```'), []);
  assert.deepEqual(conflictingExamples('```sh\n' + online + '\nfreelog-cli exhibit show <ID>\n```'), []);
  assert.deepEqual(conflictingExamples('```javascript\nconsole.log("exhibit online; exhibit offline")\n```'), []);
});

test('node management journey keeps automatic-update and contract alternatives in separate blocks', () => {
  const source = readFileSync(new URL('../../docs/常见任务示例/节点与展品.md', import.meta.url), 'utf8');
  assert.deepEqual(conflictingExamples(source), [], '相反动作不能整体复制后先改再撤销');
});

test('node collection journey separates opposite and mutually exclusive actions', () => {
  const source = readFileSync(new URL('../../docs/常见任务示例/节点展品合集.md', import.meta.url), 'utf8');
  assert.deepEqual(conflictingExamples(source), [], '每个代码块仅服务当前目标，独立操作另列');
});

test('theme publication does not instruct users to wait for read-only parsing', () => {
  const source = readFileSync(new URL('../../docs/常见任务示例/主题与插件.md', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /等待解析再提交/u);
});

test('the copyable Agent task stops after draft readback unless publication was authorized', () => {
  const source = readFileSync(new URL('../../docs/agent/agent-quickstart.md', import.meta.url), 'utf8');
  const template = /## 可复制给 Agent[\s\S]*?```text\r?\n([\s\S]*?)```/u.exec(source)?.[1] ?? '';
  assert.match(template, /仅在任务明确授权本次发行时[^\n]+正式提交/u);
  assert.match(template, /只授权备稿[^\n]+读回后结束/u);
});

test('automated version journey lets users check the actual draft before publishing', () => {
  const source = readFileSync(new URL('../../docs/常见任务示例/自动化发行.md', import.meta.url), 'utf8');
  assert.deepEqual(conflictingExamples(source), [], '拉取被取消可能退出 0，脚本不能仅据此自动进入发布');
  assert.match(source, /“已取消”，立即结束本次流程，?即使退出码为 `0`/u);
  assert.match(source, /version show --local --json/u);
  const [publishBlock] = [...source.matchAll(/```powershell\r?\n([\s\S]*?)```/gu)]
    .map((match) => match[1])
    .filter((block) => block.includes('freelog-cli update-version'));
  assert.ok(publishBlock, '有可核验的 PowerShell 提交示例');
  assert.match(publishBlock, /update-version [^\r\n]*--json/u);
  assert.match(
    publishBlock,
    /收到发行回执[^\r\n]*\$resourceId[^\r\n]*\$\(\$published\.version\)[\s\S]*?freelog-cli version show/u,
  );
  assert.match(publishBlock, /version show --version \$published\.version /u, '读回本次发布的版本，即使 latest 已变化');
  assert.match(publishBlock, /\$remote\.fileSha1 -ne \$expectedSha1/u);
});

function ordinaryFailureFields(source) {
  const match = /普通失败[^。\n]*?返回\s*`\{([^}]+)\}`/u.exec(source);
  return match?.[1].split(',').map((field) => field.trim());
}

test('ordinary failure guard rejects two fields even when the paragraph links to the error reference', () => {
  assert.deepEqual(ordinaryFailureFields('普通失败非零退出，返回`{code,message}`，见常见情况与报错.md。'), [
    'code',
    'message',
  ]);
  assert.notDeepEqual(ordinaryFailureFields('普通失败仅返回`{code,message}`，见常见情况与报错.md。'), [
    'code',
    'message',
    'category',
    'outcome',
  ]);
});

test('resource update documentation describes the actual four ordinary failure fields', () => {
  const source = readFileSync(new URL('../../docs/命令参考/README.md', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /失败为非零和两字段/u);
  assert.deepEqual(ordinaryFailureFields(source), ['code', 'message', 'category', 'outcome']);
});

test('command references describe their own success output', () => {
  const reference = new URL('../../docs/命令参考/', import.meta.url);
  const genericOutput = /^成功时显示文字，或不单独输出结果|^--json 输出该命令的结果对象或列表/mu;
  const uncalibrated = readdirSync(reference)
    .filter((name) => name.endsWith('.md'))
    .filter((name) => genericOutput.test(readFileSync(new URL(name, reference), 'utf8')));
  assert.deepEqual(uncalibrated, [], '替换占位说明时需按命令核对真实输出及关键分支');
});
