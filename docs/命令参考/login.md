# login — 账号与登录

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [login](#login)

## login

登录。

### 语法

```text
freelog-cli login [--global] [--login-name <name>] [--password-stdin] [--open-captcha] [--method <method>]
```

### 用途与行为

默认method=password；code在取图前检查格式及注册状态，保留真实数字用户名，查询失败不当作未注册。通过后进行图形码及手机/邮箱验证码。默认输出白底PNG路径，Agent在对话中展示；仅code可用--open-captcha打开浏览器。code登录必须由本人在交互终端（TTY）完成，不与yes/json/password-stdin合用。通过标准输入（stdin）提供密码时，须同时给login-name和yes。global选择机器默认账号，否则写当前工作目录选择器。微信登录未提供。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--global` | 布尔开关；可省略 | `false`，当前工作目录账号 | 设置这台电脑的默认账号。登录秘密由系统凭据库保存。 |
| `--login-name <name>` | 字符串；是否必填见本节说明 | 交互终端（TTY）询问；自动化须提供 | 登录名；平台账号、手机号或邮箱；不传密码。 仅传一次。 |
| `--password-stdin` | 布尔开关；是否必填见本节说明 | false；交互输入密码 | 从标准输入读密码。 仅传一次。 |
| `--open-captcha` | 布尔开关；是否必填见本节说明 | false；只输出PNG路径 | 验证码登录时自动打开浏览器展示图片；默认仅输出PNG路径。 仅传一次。 |
| `--method <method>` | 字符串；可省略 | `password` | `password` 使用密码，`code` 使用手机或邮箱验证码。 |

### 输出与错误

成功时，标准输出返回一行文本“登录成功：<账号>”。验证码 PNG 路径通过标准错误输出。密码登录接受 `--json` 输出结构化错误。交互式调用中仍可能出现登录名和密码提示。自动化使用 `--login-name`、`--password-stdin`、`--yes` 和 `--json`，并通过受保护的标准输入传密码。

`LOGIN_YES_FLAGS` 表示 `--yes` 缺少配套的登录名或标准输入密码选项。`LOGIN_CODE_INTERACTIVE_REQUIRED` 表示需要由本人用交互终端完成验证码登录，省略 `--json`、`--yes` 和 `--password-stdin`。验证码重输与登录目标继承见[账号与凭据](../参考与排障/账号与凭据.md)。

退出码说明见[公共约定](./README.md#退出码)。提示凭据已保存、账号选择器却未确认时，按[账号恢复说明](../参考与排障/账号与凭据.md#失败恢复)核对报错路径和登录目标。

### 示例与关联入口

```sh
freelog-cli login
```

如需在浏览器打开图形码：

```sh
freelog-cli login --method code --open-captcha
```

[首次发行任务](../常见任务示例/首次发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)
