# 操作系统适配

CLI、仓库脚本和测试装置共用的唯一OS适配目录。规则见[开发规范](../../../engineering/研发规范/01-开发规范.md#操作系统差异集中维护)。直接导入所需模块，不建聚合入口，防止CLI把测试专用终端补丁打进包。

| 模块 | 职责与消费者 | 维护边界 |
|---|---|---|
| filesystem.mjs | atomicWrite的目录同步；发布源码执行位观察 | 沿用既有fsync错误规则；Git比较及发布裁决留在调用方。原子写候选库仍待验证，不代表手写实现必须永久保留 |
| paths.mjs | 发布入口命名；跨宿主安装报告的路径及URL解释 | 使用Node path与pathToFileURL，不补造npm入口，不手拼URL |
| process.mjs | 发布命令和验收脚本的pnpm构建 | execa承担工具定位和参数转义；无shell；保留显式env且不补入宿主变量；不完整执行不能返回成功status |
| terminal.mjs | tty-driver的Windows ConPTY DLL选项 | 仅现有node-pty运行选项，不裁决测试成功或隔离范围 |
| interactive-terminal.mjs | CLI入口恢复Windows双TTY、TERM=dumb下的Node默认行编辑 | 仅移除进程TERM，子进程继承；不改持久环境、非TTY、其它系统或TERM值，不手写按键；Node/Inquirer无需适配且两种退格回归通过后删除 |
| macos-pty.mjs | 手动macOS装置的node-pty1.1.0 helper权限准备 | 只在原有CI/物理路径/版本/摘要限制下操作。升级到经过真实平台验证、helper权限已正确的上游版本后删除补丁及对应入口；beta尚未采用 |

原子替换、锁、事务和未决写入仍由原状态层持有。平台名称、证据矩阵与固定Windows取消隔离属于验收契约，不移入底层适配。目录里的.mjs供Node直接加载；CLI用到的API配套.d.mts，由tsup打包实际引用。

新增适配先核对标准API及库；必要的自维护代码说明适用系统、依据、失败语义和删除条件。边界测试会扫描CLI、脚本和实际测试装置的常见分支写法，但不是完整静态语义分析；独立复核仍需检查别名、动态调用及未覆盖写法。
