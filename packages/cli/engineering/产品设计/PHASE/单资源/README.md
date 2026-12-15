# 单资源流程

本目录只描述**独立单资源**（`subjectType=1`）。一个工程可有多份独立资源状态；合集是另一个 `subjectType=4` 主体，已有独立命令主链，其设计与剩余验收见 [合集](../合集/README.md)。单资源版本命令不能用于合集；archive 中的旧合集稿不再是设计依据。

### 所有 PHASE 的资源路由前置条件

本目录的每一份资源命令设计均继承 [08 的命令路由矩阵](../../ARCHITECTURE/08-多资源本地状态、选择与产物路径.md#31-命令路由矩阵)，不得在子文档另造默认选择规则。常规身份命令必须覆盖零/一/多状态、TTY 退出、非 TTY/`--yes` 与显式选择器；`create` / `bind` 必须使用新增/接续状态的专属路由；`resource sync` 是唯一省略选择器即批量操作的例外。子文档只补充命令本身的业务门禁，不能覆盖这条前置条件。

每份文档都写：用户怎么走、字段约束、`packages/tools-lib` 封装函数。函数名用 tools-lib 导出，不新造。

```
login → init? → create → create-version（发行版本，无上一版）→ policy? → update? → online
更新版本     version draft pull? → 改缓存 → update-version（定新号 + 提交）
版本信息     version show / version show --local / version description
已有资源     bind → 管理
```

三条不要混：

| 事 | 命令 | API | 文档 |
|----|------|-----|------|
| 首版（没有上一版） | `create-version` | `POST .../versions` 号 `1.0.0` | [发行版本](./创建/02-Step2-发行版本.md) |
| 更新版本（定新号 + 提交；拉缓存用 `version draft pull`） | `update-version` | `POST .../versions` 新号 | [更新版本](./更新版本/01-更新版本.md) · [05](../../ARCHITECTURE/05-版本工作稿与独立命令.md) |
| 只改某一已发号的描述 | `version description` | `PUT .../versions/{已发号}` **只带 description** | [版本信息](./管理/01-版本信息.md) |

`create-version` 和 `update-version` 不是同一条 CLI。已有版本跑 `create-version`：失败。还没有版本跑 `update-version`：失败。平台都是 `createVersion`，流程完全不同。

谁写什么：

| 层 | 文档 | 只写 |
|----|------|------|
| 创建 Step2 | [发行版本](./创建/02-Step2-发行版本.md) | 无上一版：门禁、文件、空表、提交 `1.0.0` |
| 更新版本 | [更新版本](./更新版本/01-更新版本.md) | 定新号 + 提交。无稿才顺带拉。盖缓存走 `version draft pull` |
| 版本信息 | [版本信息](./管理/01-版本信息.md) | 看已发号；只改描述 |
| 表单 | [版本表单](./版本表单/README.md) | 属性 / 可选配置 / 依赖的每一问（会话与独立命令共用） |

| | 文档 |
|--|------|
| 创建 | [00 总览](./创建/00-总览.md) · [Step1](./创建/01-Step1-创建授权条目.md) · [发行版本](./创建/02-Step2-发行版本.md) · [Step3](./创建/03-Step3-添加授权策略.md) · [Step4](./创建/04-Step4-完善资源信息.md) |
| 更新版本 | [01](./更新版本/01-更新版本.md) |
| 版本表单 | [README](./版本表单/README.md) · [属性](./版本表单/01-属性.md) · [可选配置](./版本表单/02-可选配置.md) |
| 管理 | [00 总览](./管理/00-总览.md) · [版本信息](./管理/01-版本信息.md) · [资源信息](./管理/02-资源信息.md) · [策略](./管理/03-授权策略.md) · [上下架](./管理/05-上下架.md) |

批量发行已移到[讨论提案](../../../讨论提案/单资源批量发行/README.md)，暂不实施，不作为当前单资源流程。

账号 / 本地身份 / init / bind 仍在 [ARCHITECTURE](../../ARCHITECTURE/README.md)。
