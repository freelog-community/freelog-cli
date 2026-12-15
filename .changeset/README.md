# 版本计划

Changesets只管理版本、CHANGELOG及内部依赖，不直接发布npm。完整发布入口见[发布指南](../RELEASE.md#由-ai-协助发布用户只提供版本号)。

Changesets 的差异比较基准为配置中的 `master`。主 CLI 在 `dev-main-cli` 开发，发布前合入并切到 `dev`。把版本和全部拟交付文件固定到 `dev` 的干净提交，再生成候选验证。具体步骤见[发布流程](../RELEASE.md#后续版本的标准发布流程)。

```powershell
pnpm changeset
# 只读检查，不修改版本
pnpm changeset:status
# 用户确认版本计划后执行一次，会修改版本、CHANGELOG和锁文件
pnpm version-packages
```

`changeset:status`需要本地比较基准引用；其结果只说明待升版计划，不是测试通过或npm发布。`version-packages`后核对目标版本、更新说明和锁文件，完成提交并确认工作树clean，再按 RELEASE.md 冻结候选。发布只能使用已验收的同一tarball；用户本人完成npm登录和发布验证，发布后核对npm下载包并完成当前分支提交、版本tag及推送。普通开发或添加changeset不授权发布。

每份changeset选择实际受影响的包，各包按自己的变更独立升版；面向CLI用户的变化仍应明确选择`@freelog/cli`以生成对应更新说明。auth-cli或tools-lib的改动会进入CLI成品并影响用户时，同时给内部包和CLI声明各自的版本变化，不能依赖devDependency自动带动CLI升版。运行时依赖超出声明范围时仍需更新消费者版本及依赖范围。纯工程或文档改动使用`pnpm changeset --empty`记录无需产品升版，避免为了通过status强行发版。确认计划后运行version-packages，不要对已消费的同一份计划重复升版。

`packages/`下各包允许版本不一致，版本相同不是发包前提；`fixed`和`linked`均为空，不强制任何包同步版本。两个内部包auth-cli、tools-lib保持private，参与版本和CHANGELOG更新，但不单独打tag或发布；7个模板显式排除，保持独立版本和发行方式。未来新增包按需添加changeset；接入npm发行前还需对应候选包及安装验证，当前固定包发布器只发布CLI。不运行`changeset publish`，以免绕过固定产物和审批流程。

Git tag采用`<package.json中的name>@<该包version>`，CLI示例为`@freelog/cli@0.10.1`。tag在npm核验成功后指向该包已验产物对应的源码提交，命令见[发布指南](../RELEASE.md#发布后创建-github-版本-tag)。历史tag保留，不移动或覆盖；此前三包对齐到0.10.1的记录不代表后续必须同号。

已发布0.5.9不回填或改写，后续CHANGELOG由首次实际升版生成，旧发行记录以Git tag为准。CLI运行及开发/发布统一最低Node22.14，版本工具固定Changesets3.0.3；Node22/24及平台验证按现行规范记录，未执行不记PASS。停止旧Node支持已按用户确认记录为minor changeset，不能遗漏为纯工程空changeset。
