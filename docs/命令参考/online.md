# online — 资源上架

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [online](#online)

## online

上架。

### 语法

```text
freelog-cli online [--visibility <scope>]
```

### 用途与行为

上架前，资源须有已发行版本及启用的自身策略。`--visibility public` 为默认值，会进入市场及搜索。`--visibility unlisted` 从市场和搜索隐藏，知道链接的用户仍可按策略访问和签约。两种上架状态下都必须保留至少一条启用的自身策略。非公开资源的 CLI 签入限制见[版本记录](../版本记录.md#版本与能力支持范围)。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--visibility <scope>` | 字符串；是否必填见本节说明 | public | 公开范围：public 公开、unlisted 非公开；可选：public / unlisted 仅传一次。 |

### 输出与错误

`--json` 返回 `resourceId`、`status` 和 `changed`。公开状态为 `1`，非公开状态为 `8`。`changed:false` 表示已是目标状态。文本输出明确提示本次已上架或原本已是目标状态。

上架结果待核验时，CLI 保留本机记录。可用 `resource recover --shelf <资源ID>` 核对该资源。再次执行 `online` 时，CLI 先读线上状态，已有待办不会阻止上架。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli online --visibility public --resource "id:<资源ID>" --yes --json
```

[首次发行任务](../常见任务示例/首次发行.md) · [上下架操作恢复](../参考与排障/操作恢复.md#普通资源上下架)
