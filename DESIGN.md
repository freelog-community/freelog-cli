# Freelog Runtime CLI 设计契约入口

本页只定位产品真源与工作入口，不维护实现进度或发布状态。

## 产品真源

| 要核对什么 | 去哪里 |
|---|---|
| 当前采用的规则、字段和业务流程 | [产品设计](./packages/cli/engineering/产品设计/README.md)、[字段级校验对照表](./packages/cli/engineering/产品设计/字段级校验对照表.md) |
| 命令、主体和使用场景 | [命令速查](./packages/cli/engineering/产品设计/COMMANDS.md)、[场景](./packages/cli/engineering/产品设计/场景/README.md)；具体规则仍看对应正文 |
| 人或AI如何安装与操作 | [使用手册源码](./docs/README.md)及[在线使用手册](https://widget-docs.freelog.cn/cli/) |
| 平台对象和业务背景 | [平台业务全景](./packages/cli/engineering/平台业务/平台业务全景.md) |
| 未定稿、延期及未来方案 | [讨论提案](./packages/cli/engineering/讨论提案/README.md)，不自动成为产品承诺 |

## 当前边界

普通资源使用单个文件；主题/插件也属于单资源，可使用构建目录或适用预制文件，仅目录临时压缩。作者合集组织本人线上单资源；节点与展品属于另一主体，不能混用作者发行流程。

`.freelog/N.json`是长期身份和来源锚点，`N.version.json`是待提交工作稿，不是版本历史。标题可变且可重复，不能作为身份。具体选择、状态、来源和恢复规则依产品正文，不在入口复制第二份。

API通过tools-lib，跨端核对遵循[源码索引](./packages/cli/engineering/研发规范/06-跨仓库源码索引.md)。节点签约使用随主CLI内联的auth-cli包；依赖签约与支付本期到浏览器办理，既有合同校验及历史恢复保留，见[授权服务](./packages/auth-cli/docs/产品设计/授权服务.md)。发布版本及验收缺口见[活动交接](./packages/cli/engineering/工作记录/交接文档.md)，不能凭代码目录或设计文件存在推断已发布、已验收或已授权。

## 主 CLI 的设计与交付

新会话先按根 AGENTS 分流。主 CLI 任务从[主 CLI AGENTS](./packages/cli/AGENTS.md)、[研发规范导航](./packages/cli/engineering/研发规范/README.md)和[主 CLI 交接](./packages/cli/engineering/工作记录/交接文档.md#新会话执行协议必读)进入。auth-cli 任务由[本包 AGENTS](./packages/auth-cli/AGENTS.md)引导，跨模块对接查[协作参考](./packages/auth-cli/docs/协作参考/README.md)。用户导航见根[使用手册](./docs/README.md)。

修改产品实现前完成[架构分析与开工条件](./packages/cli/engineering/研发规范/05-迭代计划与跨端验收.md#架构分析与开工条件)，按风险做前置方案与后续实现复核；不靠修改设计或断言迁就缺陷。开发与交付要求分别见[01开发](./packages/cli/engineering/研发规范/01-开发规范.md)、[02交付测试](./packages/cli/engineering/研发规范/02-交付流程与测试规范.md)。

需求、影响、版本及部署后浏览器验收按[05迭代规范](./packages/cli/engineering/研发规范/05-迭代计划与跨端验收.md)记录；发布按[03发布规范](./packages/cli/engineering/研发规范/03-版本管理与发布规范.md)，未完成义务不得写PASS，单版本例外不得推广。

主 CLI 编写和接续交接依[08交接规范](./packages/cli/engineering/研发规范/08-交接与新会话接续规范.md)。auth-cli 自行维护[本包交接](./packages/auth-cli/docs/交接文档.md)。历史只作追溯，不自动恢复成新任务或批准。

## 2026-11-25 模块职责调整

依据用户本轮要求，依赖声明及支付归 auth-cli；主 CLI 移除 version dep、collection dep、payment、旧 exhibit authorization 及存储元数据的 dependencies 导入。删除对应文档、业务实现和测试；保留通用版本/合集数据字段、发行及历史未决记录的读取，不重放或清理用户现场。auth-cli 保留 exhibit add，宿主协议升级为 v5 并去掉依赖专用接口。验收检查命令树、版本与合集发行、元数据保留、展品管理及授权包现有流程；本轮不发布，不新增 auth-cli 依赖或支付流程。
