# Plants vs. Zombies AI Automation Challenge

[简体中文](README.md) | English

Play Plants vs. Zombies in a visible desktop browser while local scripts read the board, make moves, and log their decisions. You can edit the strategy during a fight. The launcher reloads valid edits and archives the version that cleared the level by its SHA-256 hash.

The repository includes a runnable ABI 31 game bundle and archived strategies for levels 3-4 through 5-10. The verified 5-10 strategy cleared the level with all five roof cleaners still available at victory.
## show video

https://github.com/user-attachments/assets/f13d562b-8217-4927-ae55-0a38defe6ff3

This demo is sped up for viewing. The game runs at its normal speed during play.
## Running on Windows

Install Node.js 22.9 or later and either Chrome or Edge. Open PowerShell in the repository root and run the launcher. The default mode uses local scripts and requires no npm packages or API key.

```powershell
.\start-visible.ps1
```

The launcher opens a visible browser window and plays from your current Adventure save. It creates a local game profile on the first run. To watch the logs in the terminal and stop the run with Ctrl+C, use the foreground command.

```powershell
node --env-file-if-exists=.env.local .\play.mjs --continue
```

| Option | What it does |
| --- | --- |
| `--restart-level` | Restart the current level from the beginning if it has an in-progress save |
| `--strategy-from .\scratch\5-10.mjs` | Copy and use the supplied strategy when its filename matches the current Adventure level |
| `--shop` | Open Crazy Dave's shop before resuming Adventure mode |
| `--serve` | Serve the local game page |
| `--smoke` | Use a temporary profile to start level 1-1 and check planting and the game clock |

Without `--continue`, the runner exits at the end of the current level. To change the port, copy `.env.example` to `.env.local` and edit it. Keep using the same port to resume an existing browser save. To use the optional DeepSeek mode, set `DEEPSEEK_API_KEY` locally and add `--deepseek`.

## Strategies and battle logs

1. Once a fight starts, find the working strategy path printed in the terminal at `logs/<run-id>/scripts/<level>.mjs`.
2. Edit and save the working copy. On the next board observation, the runner checks the edit and attempts to load it. If validation fails, it keeps running the last valid version.
3. After a win, the launcher saves the active strategy and proof of the clear in `logs/strategies/passed/<SHA-256>/`.

| Local file | What it records |
| --- | --- |
| `game.jsonl` | Board snapshots, cleaner availability, and level clears |
| `001-<level>.jsonl` and similar files | Actions other than waits, their rationale, and their results |
| `script-changes.jsonl` | Strategy copies, activations, rejections, and clears |
| `scripts/revisions/` | Source snapshots for each loaded version |
| `run-ended.json` | The final screen and run outcome |

The [strategy archive](strategies/README.md) has an index for looking up scripts by level. The 5-10 script times attacks for when Zomboss lowers his head, uses an Ice-shroom against fireballs and a Jalapeno in the same row against iceballs, and opens a planting spot at the back of the roof in emergencies.

## Project layout

| File or directory | Role |
| --- | --- |
| `play.mjs`, `start-visible.ps1` | Local game service and visible browser launcher |
| `browser.mjs`, `game-adapter.js` | Browser connection, board observations, and legal moves |
| `strategy.mjs`, `strategy-workspace.mjs` | Default strategy, hot reloading, and archiving |
| `boss-probe.js` | Reads Zomboss phases, projectiles, and attack locations for the bundled ABI 31 build |
| `strategies/` | Strategies and proof exported from successful runs |
| `pvz-probe-portable-ABI31/` | Runnable browser game and probe API documentation |
| `pvz-probe-src-ABI31/` | Matching native source, patches, and build instructions |

## Project design doc

https://my.feishu.cn/wiki/ViwvwNM6YiCGraklHarcEcxdnsh?from=from_copylink

See [Third-party components](THIRD_PARTY.md) for upstream versions, asset sources, and license information.
