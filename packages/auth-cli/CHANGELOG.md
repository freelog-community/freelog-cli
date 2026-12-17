# @freelog-cli/auth-cli

## 0.11.0

### Minor Changes

- 24b1142: 修复生产环境的展品签入拦截。可用 `freelog-cli exhibit add` 将普通资源或资源合集签入本人节点。需要在网页办理上游授权时，CLI 会提供当前环境的 Console 地址。

## 0.10.2

### Patch Changes

- 2149878: 将后续分发的主 CLI 和授权模块从 MIT 改为 PolyForm Noncommercial 1.0.0，仅授予非商业用途许可；保留独立 SDK、模板及第三方依赖的原许可，CLI 包内附带 SDK 的 MIT 声明。旧版本和既有授权不追溯修改。

  补齐源码许可范围、仓库维护流程和安全问题报告说明。

- 2149878: 依赖声明及支付归 auth-cli。移除主 CLI 的依赖命令、支付命令、旧展品资源授权命令和存储依赖导入，清理说明与测试。宿主协议升级为 v5，移除依赖专用缓存、通知及发行提供者接口；保留版本和合集数据及已有展品创建能力。

- 文档整理

## 0.10.1

### Patch Changes

- 将 auth-cli、cli 和 tools-lib 三个核心包统一到 0.10.1，并使用同一版本组保持后续版本一致。auth-cli 和 tools-lib 继续作为私有内部包随 CLI 构建交付，模板保持独立版本。
