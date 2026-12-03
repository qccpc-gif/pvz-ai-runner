# 通关策略归档

本目录收录从 3-4 到 5-10 的 27 个关卡，共 12 份脚本和 30 条通关记录。归档目录名是脚本原始字节的 SHA-256。

[索引](index.json)的 `levels` 给出各关的推荐哈希，`archives` 列出脚本相对路径、通关时间和当局载入过的版本。5-10 的 `roofCleanersAtVictory` 记录首次胜利判定时仍可用的清洁车所在行，行号从 1 开始。

5-10 推荐版从开局跑到胜利，全程载入同一个脚本版本。胜利发生在第 37,218 游戏刻，当时五辆屋顶清洁车都还在。

## 试跑归档策略

在项目根目录打开 PowerShell，先把冒险进度推进到目标关卡。以下示例把 5-10 推荐版复制为关卡同名的工作脚本，再从该关开头开始。

```powershell
$index = Get-Content .\strategies\index.json -Raw | ConvertFrom-Json
$sha = $index.levels.'5-10'
New-Item -ItemType Directory -Path .\logs\replay -Force | Out-Null
Copy-Item ".\strategies\passed\$sha\strategy.mjs" .\logs\replay\5-10.mjs
node --env-file-if-exists=.env.local .\play.mjs --restart-level --strategy-from .\logs\replay\5-10.mjs
```

想比较其他版本时，从索引里的 `archives` 选对应哈希，复制为同样的关卡文件名。启动器进入该关后会创建本次运行的副本，后续调整写入本次运行目录。
