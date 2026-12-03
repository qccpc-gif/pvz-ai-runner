# 这个目录是什么

**植物大战僵尸（PvZ）的探针接口包** —— 一个可以**纯静态**跑起来的游戏 + 一套让智能体
不用鼠标、不用看图就能理解和操作它的 API。

不是原版游戏的官方分发，也不是模拟器。里面是一份从 `PvZ-Portable`（LGPL-3.0）源码编译出来的
wasm，**外加一个独立文件形式的探针**（没有改动任何游戏逻辑）。

- 探针 ABI：**31**
- 上游基准：`PvZ-Portable` tag **`0.1.25`**（commit `2b33642`）
- 全程**没有任何合成鼠标事件，也没有任何屏幕坐标** —— 动作直接调游戏自己的函数

---

# 一、开箱三步

**这个目录是完整的，拖到任何装了 python 的机器上就能跑。没有后端、没有依赖安装。**

**第 1 步：起服务器**（必须从**本目录**起，它是静态根）

```bash
cd <这个目录>
python -m http.server 8797 --bind 127.0.0.1
```

**第 2 步：浏览器打开** `http://127.0.0.1:8797/index.html`

**第 3 步：建一个用户**（⚠️ **首次运行必须做这一步**，见下），然后开始

```js
await PVZ.waitReady(60000);      // wasm 加载要几秒
PVZ.newUser('player');           // 建新档
PVZ.setName('player');           // 把名字填进弹窗
// 按弹窗的 OK（按钮 id 一般是 1000，读 dialogs() 确认，别猜）
const d = (PVZ.dialogs() || [])[0];
if (d) {
  const ok = (d.buttons || []).find(b => b.name === 'OK') || (d.buttons || [])[0];
  if (ok) PVZ.pressDialog(d.dialogId, ok.id);
}
```

**关于存档**：本目录里的 `savedata.zip` **不会自动加载** —— 那只是个导出的默认文件名，
游戏不会去读它。所以**每次换一个新的 origin（新端口 / 新机器 / 清过缓存）都是空档**，
必须走上面第 3 步。这是实测结论，不是推测。

**其余要点**：

- **必须用 HTTP 供，不能 `file://`** —— wasm 和 `fetch()` 在文件协议下都过不去。
- 不需要 COOP/COEP 之类任何特殊响应头（这个构建没用 pthreads）。
- 端口随便换，只要不是 0-1023 的保留端口。
- **换端口 = 换 origin = 丢存档**，要接着上次玩就别换。

---

# 二、入口

接口会**自动挂到 `window.PVZ`**，不需要你注入任何东西：

```js
await PVZ.waitReady();     // wasm 加载要几秒
PVZ.abi();                 // 31
PVZ.snapshot();            // 一次拿到：界面 + 战场 + 现在能做什么
```

**`snapshot()` 是主入口。** 它返回的 `actions` 直接列出"现在能干什么"——
**永远先读 `actions` 再决定，不要自己推断界面状态。**

---

# 三、主循环

**读 snapshot → 看 `actions` → 做一件事 → 再看。**

按 `screenName` 分派：

| `screenName` | 该做什么 |
|---|---|
| `TITLE` | `PVZ.advance()` |
| `MENU` | `PVZ.menuPress(100)` —— 100 = 冒险 |
| `CUTSCENE` | `PVZ.advance()`（教学过场跳不动，等它播完） |
| `SEED_CHOOSER` | 选卡，见下 |
| `PLAYING` | 战场，见下 |
| `ZEN_GARDEN` | 花园，**不是战场**：`PVZ.zenFulfill()` |
| `DIALOG` | **停下来自己决定**，见铁律 ② |
| `AWARD` | `PVZ.awardStart()` |

**选卡**：

```js
const c = PVZ.seedchooser();
while (!c.ready) { PVZ.pickSeed(1); }   // 1=向日葵 0=豌豆射手 3=坚果 …
PVZ.startLevel();
```

**战场**：世界默认是**冻结的**（时间不走），这是好事，你可以慢慢想。

```js
const s = PVZ.snapshot();
PVZ.plant(row, col, seed);   // 0 成功；-3 阳光不够；-5 这张卡在冷却
await PVZ.run(6);            // **唯一让时间流逝的入口**，跑完自动再冻上
```

---

# 四、铁律

**① 时间只走 `await PVZ.run(秒)`。** 所有改状态的动作执行完都会自动重新冻结。
先判断"现在安全"，再决定 run 多久。

**② 弹窗和结算界面 API 绝不替你按。** 读到 `DIALOG` 时，看清楚
`s.dialogs[0].text`（有时是警告）和 `.buttons`，再 `PVZ.pressDialog(id, buttonId)`。
**不要猜按钮。**

**③ 花钱、跳过状态机这类不可逆的事，API 不会替你决定。**

**④ 先读 `actions`，不要自己发明界面逻辑。**

---

# 五、几个会让你白忙的坑

- **教学关僵尸不来**：1-1 / 1-2 的僵尸刷新被教学状态把着。正常调 `PVZ.plant()` 就行
  （探针已补迁移）。`board().tutorialName` 能看到卡在哪一步。
- **关卡清了但永不结算**：通关奖励掉在地上没被捡走。`autoCollectAwards` 默认开着，别关。
- **传送带关（`board().conveyorBelt === true`，如冒险 1-5、坚果保龄球）**：
  卡是传送带送的，**种下去不花阳光**。别看到 `sun: 0` 就以为不能种。
- **坚果保龄球关铲不动植物是正常的** —— 那关的坚果要滚出去，不种在草坪上。
- **金额和画面差 10 倍**：用 `money` / `cost`（画面口径），别用 `*Raw`。
- **重载页面会丢当前局**（退回上次存档点）。
- **"当前是哪个用户"不持久化**：每次重载页面后调一次 `PVZ.useUser('用户名')`。
- **锤僵尸关（2-5）**：世界冻结时僵尸**不会从墓碑里钻出来** —— 先用 `await PVZ.run(秒)`
  让它们冒头，再用 `PVZ.whack(zombie.x, zombie.y)` 砸（坐标直接用 `zombies()` 里的）。

---

# 六、看不看画面

**API 优先，但看画面完全允许。** 理由是**图有滞后性**：

| | 延迟 | 一次拿到 | 用来 |
|---|---|---|---|
| **API** | ~0，当场读内存 | 全部结构化字段 | **决策** |
| 截图 | 一次往返 + 你解读的时间，期间世界可能已经变了 | 一张瞬时画面 | **确认** |

关键节点（选卡、大波、数据反常）扫一眼截图是值得的。**两边对不上时以画面为准**，
那说明 API 有缺口。

---

# 七、如果你要改探针 / 重新编译

**这个目录里只有运行件，没有源码。** 运行时完全不需要源码 —— wasm 是编译好的。

要重建的话：

- **补丁单元**：`pvz-probe.bundle`（约 32 KB，一个 git bundle）
- **硬约束**：必须基于上游 tag **`0.1.25`**（commit `2b33642`）。
  探针用到了 `DataArray::IterateNext`、`TakeSunMoney`、`NUM_SEED_TYPES` 这些带版本色彩的接口，
  **上游一改就编不过**。
- **步骤**：

  ```bash
  git clone https://github.com/wszqkzqk/PvZ-Portable.git
  cd PvZ-Portable && git checkout 0.1.25
  git fetch /path/to/pvz-probe.bundle pvz-probe:pvz-probe
  git checkout pvz-probe
  emcmake cmake -G Ninja -B build-probe -DCMAKE_BUILD_TYPE=Release
  cmake --build build-probe -j$(nproc)
  ```

- **环境依赖**：WSL（或 Linux/macOS）+ emsdk + cmake + ninja。
- **产物**：`build-probe/pvz-portable.{js,wasm}`，覆盖到本目录的 `static/` 下即可。
- **改完要带缓存指纹**：静态服务器不禁缓存，重编译后浏览器会继续用旧 wasm。
  本目录的 `index.html` 已经给脚本和 wasm 带了 `?v=<哈希>`，重编后记得一起换。

---

# 八、这个目录里的其他文档

**本目录是自包含的，下面这些都跟着包一起走：**

| 文件 | 是什么 | 什么时候看 |
|---|---|---|
| `API手册.md` | **完整接口手册**（651 行）：`actions` 全表、枚举表、每个字段含义、常见坑、移植说明 | **语义不确定时查它**，比猜快 |
| `打法手册.md` | 打法要点（经济节奏、阵型、应急、1-1～1-5 逐步） | 想知道"怎么打"而不只是"怎么调" |
| `PROMPT-原始项目用.md` | 原始项目的开场提示词，引用了项目内的其他路径 | 一般不用看，本文件已覆盖 |

**建议顺序**：先用本文件开打；碰到看不懂的字段/行为 → 查 `API手册.md`；
需要战术判断 → 看 `打法手册.md`。

**游戏数值**（植物阳光/冷却、僵尸血量）不在这个包里 —— 那些在原始项目的
`资产库/知识库/植物大战僵尸/`。但本包的 `API手册.md` 里已有足够你开的接口信息；
真需要精确数值，`PVZ.snapshot()` / `PVZ.seedbank()` 打出来看也是准的（那读的是游戏内存）。
