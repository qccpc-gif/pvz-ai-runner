# 植物大战僵尸 AI 自动化挑战

简体中文 | [English](README.en.md)

在桌面浏览器里实况运行《植物大战僵尸》。本地脚本读取游戏盘面、执行操作，并记录每一步的判断。战斗中可以热更新当前关的策略，通关时会按 SHA-256 归档实际使用的版本。

项目包含可运行的 ABI 31 游戏包，以及第 3-4 至 5-10 关的策略归档。5-10 有经实战验证的零失车版本，胜利判定时五辆屋顶清洁车都在。
## 5-10无丢车演示视频


https://github.com/user-attachments/assets/f13d562b-8217-4927-ae55-0a38defe6ff3

演示视频开启了倍速播放，游戏实际速度以正常运行时为准。
## Windows 启动

安装 Node.js 22.9 或更新版本，以及 Chrome 或 Edge。在项目根目录打开 PowerShell 后运行以下命令。默认使用本地策略，无需安装 npm 依赖或配置 API Key。

```powershell
.\start-visible.ps1
```

启动器会打开可见的浏览器窗口，在当前冒险存档上自动操作。首次运行时会创建本地游戏档案。使用前台终端可以直接看日志，并用 Ctrl+C 停止。

```powershell
node --env-file-if-exists=.env.local .\play.mjs --continue
```

| 选项 | 用法 |
| --- | --- |
| `--restart-level` | 有进行中的战场存档时，从该关开头重打 |
| `--strategy-from .\scratch\5-10.mjs` | 当前冒险关对应文件名时，加载指定策略的副本 |
| `--shop` | 先打开戴夫商店，退出商店后继续冒险 |
| `--serve` | 仅提供本地游戏网页 |
| `--smoke` | 用独立临时档案启动 1-1，验证种植及战场时钟 |

省略 `--continue` 时，脚本会在本关结算后退出。若需要改端口，可复制 `.env.example` 为 `.env.local`。存档与浏览器端口绑定，继续原进度时请使用同一端口。可选的 DeepSeek 模式通过 `--deepseek` 和本地 `DEEPSEEK_API_KEY` 配置。

## 策略与战斗记录

1. 开战后，在终端找到当前关卡的工作副本 `logs/<运行编号>/scripts/<关卡>.mjs`。
2. 编辑并保存副本。下一次游戏观测时会校验并尝试载入。校验失败时继续运行上一有效版本。
3. 通关时，启动器在 `logs/strategies/passed/<SHA-256>/` 保存通关脚本和关卡证明。

| 本地文件 | 用途 |
| --- | --- |
| `game.jsonl` | 盘面采样、清洁车状态和过关事件 |
| `001-<关卡>.jsonl` 等 | 非等待动作、决策原因和操作结果 |
| `script-changes.jsonl` | 脚本复制、加载、拒绝与通关记录 |
| `scripts/revisions/` | 每次加载的源代码快照 |
| `run-ended.json` | 结束画面与运行结果 |

仓库中的 [通关策略库](strategies/README.md) 提供按关卡查找的索引。5-10 专用脚本用低头计时安排输出，用寒冰菇反制火球、同排火爆辣椒反制冰球，并在紧急时从后排腾出落点。

## 项目结构

| 文件或目录 | 职责 |
| --- | --- |
| `play.mjs`、`start-visible.ps1` | 本地服务与可见窗口启动 |
| `browser.mjs`、`game-adapter.js` | 浏览器连接、盘面观察和合法操作 |
| `strategy.mjs`、`strategy-workspace.mjs` | 默认策略、热更新及归档 |
| `boss-probe.js` | 当前 ABI 31 构建的僵王阶段、吐球和攻击落点探针 |
| `strategies/` | 根据实际通关记录导出的策略与证明 |
| `pvz-probe-portable-ABI31/` | 可运行的浏览器游戏与探针接口手册 |
| `pvz-probe-src-ABI31/` | 对应的原生源代码、补丁与构建说明 |
## 项目设计文档

https://my.feishu.cn/wiki/ViwvwNM6YiCGraklHarcEcxdnsh?from=from_copylink

上游版本、资源来源与许可文件见 [第三方组件](THIRD_PARTY.md)。
