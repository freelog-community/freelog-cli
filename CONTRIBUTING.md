# Freelog 团队开发协作

本页供 Freelog 团队成员使用。公开仓库用于搜索和查阅源码，项目的代码提交和合并由 Freelog 团队内部负责。使用 CLI 请查阅[使用手册](./docs/README.md)，源码许可见[许可说明](./LICENSING.md)。

## 选择入口

| 事项 | 入口 |
|---|---|
| 可复现的普通缺陷 | [问题反馈模板](https://github.com/freelog-community/freelog-cli/issues/new?template=bug_report.yml) |
| 新功能、交互调整或较大重构 | [功能建议模板](https://github.com/freelog-community/freelog-cli/issues/new?template=feature_request.yml)，先讨论范围 |
| 文档纠错或小范围修复 | 可直接提交 PR，说明问题与修改依据 |
| 疑似安全漏洞或敏感信息泄露 | 按 [SECURITY.md](./SECURITY.md) 私密报告，不使用公开缺陷模板 |

请勿把账号凭据、验证码、私有资源内容或完整认证请求附到 Issue、PR 或日志中。

## 准备开发环境

使用 Node.js 22.14+（受支持的 Node 22 或 24）和仓库 `packageManager` 指定的 pnpm 10.15.0。在 GitHub 主仓库中以 `dev` 为开发基线，`master` 对应正式发布。

```sh
pnpm install --frozen-lockfile
```

按 [AGENTS.md](./AGENTS.md) 进入对应模块。主 CLI 与 auth-cli 分别维护业务和开发资料，跨模块改动以授权包公开接口为准。构建与完整检查见 [RELEASE.md](./RELEASE.md#安装与离线质量检查)。

## 修改与验证

1. 一份 PR 聚焦一个问题。说明触发条件、预期行为及影响范围，保留无关本地改动。
2. 修改公共命令、参数或输出时，同步对应命令参考；新增或修改测试应证明实际行为，不只重复实现。
3. 先跑受影响的已有测试，再执行适用的类型、格式和静态检查。主 CLI 可用定向入口，例如：

   ```sh
   pnpm test:focus tests/architecture/command-contracts.test.ts
   ```

   这只是命令契约测试示例，不替代所改业务的回归。auth-cli 按包内说明执行相关测试；文档调整先执行 `pnpm quality:check` 和受影响的文档检查。

4. PR 写明实际执行的命令、结果和未验证项。完整检查用 `pnpm verify`；环境阻塞要如实记录。
5. 用户可见改动按 [Changesets 流程](./RELEASE.md#版本与变更日志)记录；不要自行改已发布版本、移动 tag 或发布 npm。

普通开发和 PR 不授权向真实平台写入。涉及签约、付款、资源发行、节点创建或删除的验证，须先由维护者确认具体环境、账号、目标和测试范围。尽量使用隔离测试和合成数据。

## 提交 PR

使用 PR 模板说明问题、最终行为、关联 Issue、验证及必要的使用说明变化。新增依赖须说明用途、来源及许可。Freelog 团队审查合并，发布按本仓库的版本流程执行。

提交内容应为原创或已取得采用目标目录许可所需的授权。保留第三方署名和许可，说明引入或生成内容的来源，并人工核对准确性和安全性。
