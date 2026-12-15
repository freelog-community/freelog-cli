# 许可范围与版本边界

本项目选择“源码公开、仅限非商业用途”的发布方式。主 CLI 及授权模块采用 **PolyForm Noncommercial License 1.0.0**，SPDX 标识为 `PolyForm-Noncommercial-1.0.0`。完整条款见 [LICENSE](./LICENSE)，版权声明保留飞致网络（深圳）有限公司。

该许可允许条款规定的非商业使用、修改和分发，不授予商业使用权。营利业务中的使用、对外提供商业服务或用于预期商业应用的开发，不能仅因“未直接出售 CLI”就认定为非商业用途；具体许可范围以英文正文为准。未取得适用授权时不得用于商业用途。

限制商业用途不符合 [OSI 的开源定义](https://opensource.org/osd)。因此本项目对外使用“源码公开／source available”表述，不宣称采用 OSI 批准的开源许可。

## 各部分适用的许可

| 范围 | 许可与说明 |
|---|---|
| 仓库中未另行声明许可的项目代码与文档 | 根 [LICENSE](./LICENSE) 中的 PolyForm Noncommercial 1.0.0 |
| `@freelog/cli` | [包内 LICENSE](./packages/cli/LICENSE) 与根正文一致；npm 元数据使用同一 SPDX 标识 |
| `@freelog-cli/auth-cli` | [包内 LICENSE](./packages/auth-cli/LICENSE) 与根正文一致；仍为内联的私有工作区包 |
| `packages/templates/` 下的独立模板包 | 保留各包现有 ISC 声明；不随本次修改改写模板及生成项目的许可字段 |
| 第三方依赖、复制或内联的第三方代码 | 保留对应的原始许可和版权声明；不因仓库主许可变化而改为非商业许可 |

随 CLI 分发的第三方代码及其许可见包内 [LICENSE.thirdparty](./packages/cli/LICENSE.thirdparty)。使用 CLI 处理的用户文件不会仅因被 CLI 读取、上传或发行就自动变更许可。

## 已发布版本

本次调整适用于包含新许可证的源码与后续分发，不修改已有 tag，也不覆盖已发布的 npm 版本。此前已按 MIT 提供的版本及代码仍按当时取得的许可处理，不能用本次文件替换追溯撤销既有授权。

核对某一版本时，检查该版本的 `package.json`、随包 `LICENSE` 和第三方声明；不要用当前分支推断旧包许可。仅改变源码中的元数据不代表 npm 上的旧包已经改变。

发布前由维护者核对拟分发代码的权利来源，确认项目有权采用相应许可，并保留既有署名及第三方代码的许可声明。本次许可文件不替代这项权属核对。

## 源码维护与许可

Freelog 团队按[内部协作说明](./CONTRIBUTING.md)维护源码。引入代码前，核对采用目标目录许可所需的授权。涉及已有第三方许可或来源不明的代码，先说明来源和适用条件，不删除原声明，也不自行将第三方代码改为本项目主许可。

## 官方参考

- [PolyForm Noncommercial 1.0.0 正文](https://polyformproject.org/licenses/noncommercial/1.0.0)
- [SPDX 许可证标识](https://spdx.org/licenses/PolyForm-Noncommercial-1.0.0.html)
- [npm 的 license 字段规则](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#license)
