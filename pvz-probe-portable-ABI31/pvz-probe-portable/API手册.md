# PvZ 探针 API

给智能体用的 PvZ-Portable 接口。目标：**只靠 API 就能知道
「我在哪个界面、有哪些选项、按下去会怎样」以及战场真值**。

**API 优先，但它不是唯一渠道。** 看画面完全允许，只是要知道**图有滞后性**：

| | 延迟 | 一次能拿到 | 适合 |
|---|---|---|---|
| **API** | **~0**，当场读内存 | 全部结构化字段（战场/界面/可选项一次拿全） | **决策** —— 默认走这条 |
| 截图 | 一次往返 + 你解读的时间；期间世界可能已经变了 | 一张瞬时画面 | **确认** —— 关键节点扫一眼，或发现 API 没说的东西 |

**两边对不上时以画面为准**，那说明 API 有缺口。

> 本项目开发期刻意压着"不看画面"，是为了**逼出 API 的缺口** ——
> 一看截图就容易放过"原来这里读不到"。那是**开发手段**，不是使用规范。

探针 ABI **30** · 44 个 C++ 导出 · 全程**没有任何合成鼠标事件，也没有任何屏幕坐标**。

---

## 一、30 秒上手

```js
// 1) 注入（index.html 里已有；手动开页面时这样加载）
new Function(await (await fetch('pvz-api.js')).text())();
await PVZ.waitReady();                       // wasm 就绪

// 2) 看一次全景
PVZ.snapshot();
// { abi, ready, screen, screenName, scene, sceneName, mode, level, worldState, frozen,
//   board, cursor, plants, zombies, mowers, seedbank, seedchooser, dialogs,
//   threats, cutscene, advice, profile, zen, store, awardScreen,
//   autoCollectSun, autoCollectCoins, autoCollectAwards, actions }

// 3) 循环：看 actions → 做一件事 → 再看
const s = PVZ.snapshot();
console.log(s.screenName, s.worldState, s.actions);
```

**`actions` 是最重要的东西** —— 它直接列出"现在能干什么"，调用方不用自己推断界面。
**永远先读 `actions` 再决定。**

### 完整可跑的例子：打一局

```js
await PVZ.waitReady();
while (true) {
  const s = PVZ.snapshot();

  // 弹窗 / 结算界面：**API 不会替你按**，必须自己决定
  if (s.screenName === 'DIALOG')       { /* 读 s.dialogs[0].buttons，再 PVZ.pressDialog */ break; }
  if (s.screenName === 'AWARD')        { PVZ.awardStart(); continue; }   // 按「NEXT LEVEL!」

  // 非战场：推进
  if (s.screenName === 'TITLE' || s.screenName === 'CUTSCENE') { PVZ.advance(); await sleep(2000); continue; }
  if (s.screenName === 'MENU')         { PVZ.menuPress(100); await sleep(3000); continue; }  // 100 = 冒险
  if (s.screenName === 'SEED_CHOOSER') {
    if (!s.seedchooser.ready) { PVZ.pickSeed(1); await sleep(400); continue; }   // 1 = 向日葵
    PVZ.startLevel(); await sleep(2000); continue;
  }

  // 战场
  if (s.worldState === 'FROZEN') {
    const b = s.board;
    const cards = s.actions.filter(a => a.type === 'plant' && a.affordable);
    if (cards.length && b.sun >= 100) {
      // 挑一个空格子种下去
      const seed = cards[0].seed;
      outer: for (let r = 0; r < 5; r++) for (let c = 0; c < 9; c++) {
        if (!s.plants.some(p => p.row === r && p.col === c) && PVZ.canPlant(r, c, seed).ok) {
          PVZ.plant(r, c, seed); break outer;
        }
      }
    } else {
      await PVZ.run(3);              // 时间流逝只走这个口
    }
  }
}
```

---

## 二、我在这个界面，该做什么

| `screenName` | 是什么 | 该调什么 |
|---|---|---|
| `TITLE` | 标题页 | `advance()` |
| `MENU` | 主菜单 | `menuPress(id)`，见 `PVZ.MENU_ITEMS` |
| `CUTSCENE` | 开场过场 | `advance()` 跳过（教学过场跳不动，等它播完） |
| `SEED_CHOOSER` | 选卡 | `pickSeed(seedType)` → `startLevel()` |
| `PLAYING` | **战场** | `plant()` / `run()` / `threats()` |
| `ZEN_GARDEN` / `TREE_OF_WISDOM` | **花园**（不是战场！） | `zenFulfill()` / `zenTools()` |
| `DIALOG` | 弹窗 | **读 `dialogs[0].buttons`，自己决定后 `pressDialog(id, buttonId)`** |
| `AWARD` | 关卡结算 | `awardStart()` 按「NEXT LEVEL!」 |
| `ZOMBIES_WON` / `CREDITS` / `CHALLENGE` | 罕见 | 读 `actions` |

**优先级：弹窗 > 结算界面 > 其它。** 弹窗盖在任何界面之上。

### 主菜单按钮（`PVZ.MENU_ITEMS`）

```
100 ADVENTURE   101 MINIGAME   102 PUZZLE    103 OPTIONS   105 QUIT
106 CHANGE_USER 107 STORE      108 ALMANAC   109 ZEN_GARDEN
110 SURVIVAL    113 ACHIEVEMENTS             114 QUICK_PLAY
```

> **冒险模式是线性的**，`menuPress(100)` 直接进"下一关"，不存在选关地图。
> 迷你游戏/解谜/生存的关卡列表需要点坐标，探针没接管 —— 需要时人工操作。

---

## 三、核心概念

### 世界状态（`worldState`）

```
'NOT_READY'      探针还没就绪
'NOT_IN_BATTLE'  没有战场（标题页/菜单/结算…）
'FROZEN'         战场里，**时间不走**
'RUNNING'        时间正在流逝
```

**`actions[0]` 永远是 `WORLD_FROZEN` 或 `WORLD_RUNNING`** —— 智能体任何时候都不该
搞不清"世界在不在动"。

### 三条硬规矩

**① 执行完就冻结（`autoFreeze`，默认开）。**
每个改状态的动作（`plant` / `pickSeed` / `pressDialog` / `menuPress` / `advance` / …）
执行完都会**自动重新冻结**，你可以慢慢想。
**要让时间流逝，只有 `await PVZ.run(秒)` 这一个口**，它跑完会再冻上。

> 冻结只给**真正的战场**用。花园/选卡/过场/菜单都不冻 —— 冻住的话动画不走、
> 画面一帧不动，那本身就是故障。

**② 弹窗和结算界面一律不代按。**
`advance()` 碰到弹窗直接返回 `null`。`actions` 给出 `chooseButton` 与全部真实按钮。
连单按钮的告知框也不代按。

> 实测代价：早先 `advance()` 会替调用方按一个按钮，结果选卡时
> `Warning: You haven't chosen any sun producing plants...`（按钮 `YES` / `Re-pick`）
> 被按了 YES、**硬开局** —— 而正确反应是回去重新选卡。
> **替调用方做决策会把真问题盖掉。**

**③ 会改状态且不可逆的动作，绝不替调用方决定。**
花钱（`storeBuy`）、跳过状态机、挑商品 —— 都必须调用方明确指定。

### 收集（三个状态位，全默认开）

```js
PVZ.autoCollectSun()      // 阳光 SUN/SMALLSUN/LARGESUN
PVZ.autoCollectCoins()    // 金钱 银1/金2/钻石3
PVZ.autoCollectAwards()   // 奖励/奖品 7..23  ← 见下面警告
PVZ.collectSun() / collectCoins() / collectAwards() / collectAll()
```

> ⚠️ **`autoCollectAwards` 不能关。** 通关时游戏会掉一枚奖励
> （`AWARD_MONEY_BAG` / `FINAL_SEED_PACKET` / `TROPHY` …）并**等它被捡走**才进结算。
> 不捡就永远停在 `PLAYING`：`boardResult` 已经是 `WON`、僵尸清零、但关卡永不结束。
> `actions` 在场上有奖励时会给 `{type:'collectAward'}` 并明说这件事。

---

## 四、读取

### `board()` —— 战场总览

```js
{ scene, sceneName, mode, modeName, background, backgroundName,
  level, sun, wave, wavesTotal, paused, levelComplete,
  plantCount, zombieCount, mowersLeft, plantsEaten, plantsShoveled, coinsCollected, ticks,
  boardResult, levelAwardSpawned,            // 这局赢没赢
  tutorialState, tutorialName,               // 新手教学（教学关用）
  zombieCountDown, zombieCountDownStart, zombieHealthToNextWave, hugeWaveCountDown,
  nextZombieInSec, hugeWaveInSec }           // 波次节奏
```

`boardResult`：`0 NONE · 1 WON · 2 LOST · 3 RESTART · 4 QUIT · 5 QUIT_APP · 6 CHEAT`

**波次节奏**（判"现在能不能安全让时间流逝"靠它）：游戏是这么判下一波的
（`Board.cpp:5455`）——`mZombieCountDown` 倒计时到 0，**或者**当前波剩余总血量
≤ `mZombieHealthToNextWave`（杀够了就提前来）。

### `plants()` —— 每株植物

```js
{ row, col, x, y, seed, seedName, hp, maxHp, hpPct, shooter, asleep,
  beingEaten, eatenCountdown, state, stateCountdown,
  launchCounter, launchRate, subclass, targetX, targetY, disappearCountdown, imitater }
```

### `zombies()` —— 每只僵尸（32 字段）

```js
{ row, col, x, y, type, typeName, fromWave,
  hp, maxHp, hpPct,                                    // 身体
  helmType, helmName, helmHp, helmMax, helmPct,        // 头盔
  shieldType, shieldName, shieldHp, shieldMax, shieldPct,  // 护盾（门板/报纸/梯子）
  flyingHp, flyingMax,                                 // 气球
  armorLeft, totalHp, totalMax,
  hasHead, hasArm, hasObject, eating, chilled, buttered, iceTrapped,
  mindControlled, onHighGround, inPool, altitude, blowingAway, hitUmbrella,
  droppedLoot, velX, phase, age, dying, danger }
```

**身体 / 头盔 / 护盾 / 飞行是四条互不相干的条，都带当前值与上限** ——
不知道上限，"还剩 100 血"没有意义。

**`dying: true`** = 血打光但 `mDead` 还没置位的**尸体**，不计入 `threats`。
（不知道这个，智能体会为一具尸体白种一株植物。）

`danger`：`FAR`(x≥300) / `CLOSE`(120–300) / `CRITICAL`(<120)

### `threats()` —— 按行聚合，最省事的威胁视图

```js
{ nearest: {…某只僵尸…},
  byRow: [{ row, type, x, col, hp, maxHp, hpPct, armor:[{kind,name,hp,max}],
            armorLeft, totalHp, totalMax, eating, chilled, danger }] }
```

**每行只给离房子最近的那只**，不用自己扫列表算距离。

### `mowers()` —— 小推车

```js
[{ row, state, stateName, dead, usable }]
```

**`usable` 只有 `READY` 为真。** `TRIGGERED`（正在草坪上碾）/ `SQUISHED` 那一行
**已经没有保护了** —— 拿 `!dead` 判断会把报废的行当成安全行。

### `seedbank()` —— 卡槽

```js
[{ slot, seed, seedName, imitater, refreshCounter, refreshTime,
   active, refreshing, empty, ready, cooldownPct, cost, stuck }]
```

- `cost` 是**权威价格**（`Board::GetCurrentPlantCost`），别自己维护价格表
- `ready = active && !refreshing` —— **这才是"现在能种"**
- `stuck: true` = `active && refreshing`，**游戏自身不可能出现的组合**（历史 bug 遗留），
  冷却永远不走完。正常游戏不会出现，看到就是存档坏了

### `coins()` —— 场上的币

```js
[{ type, typeName, x, y, collecting, disappearCounter, isSun, isMoney, isAward }]
```

`collecting: true` 表示**已经在飞向计数器的路上** —— 此时 `Collect()` 会返回 0，
不是没收，是收过了。

### `advice()` —— 屏幕中央那行大字

```js
{ style, styleName, nextStyle, helpIndex, hasWidget, hugeWave }
```

**文字读不到**（`MessageWidget` 只存 reanim ID），但样式够用：

> **`HUGE_WAVE`（15）就是 "A HUGE WAVE OF ZOMBIES IS APPROACHING!"** ——
> `actions` 会把它变成显式的 `WARNING_HUGE_WAVE`。
> 读不到它，智能体会以为现在是平静期、不去补防。

样式表 `PVZ.MESSAGE_STYLE`（0..18）。

### 其它

```js
PVZ.cutscene()   // { time, seedChoosing, daveTalkIndex, daveTime }
PVZ.cursor()     // { cursorType, cursorName, seed, seedName, imitater, seedBankIndex }
PVZ.profile()    // { name, level, money, moneyRaw }
```

---

## 五、动作

```js
PVZ.advance()                          // 推进界面，返回推进后的界面名；碰弹窗返回 null
PVZ.pressDialog(dialogId, buttonId)    // 按弹窗按钮
PVZ.menuPress(id)                      // 主菜单按钮
PVZ.pickSeed(seedType) / unpickSeed()  // 选卡（返回放进后的已选数量）
PVZ.startLevel()                       // LET'S ROCK。卡没选够 → {ok:false, code:-2}
PVZ.crazyDave()                        // 让电脑帮选
PVZ.plant(row, col, seed, imitater?)   // 种植；传送带关不花阳光
PVZ.shovel(row, col)                   // 铲掉那格的植物
PVZ.canPlant(row, col, seed)           // { ok, reason, reasonName }
PVZ.freeze(on)                         // 手动冻结/解冻
await PVZ.run(seconds)                 // **唯一让时间流逝的入口**，返回新快照
PVZ.setName('名字')                    // 填「新建用户/重命名」弹窗
PVZ.backToMain()                       // 干净退出关卡
PVZ.awardStart()                       // 按结算界面的「NEXT LEVEL!」
```

### `plant()` 的错误码

```
 0   成功
-1   没有 board
-3   阳光不够
-4   AddPlant 返回空
-5   这张卡正在冷却 —— **游戏里也点不动，探针也不让种**
-100-reason   格子不可种，reasonName 见 PVZ.REASON
```

**`plant()` 与真人操作等价**，按顺序做完了这些：
`CanPlantAt` → 扣阳光 → `AddPlant` → `SeedPacket::WasPlanted()`（卡槽冷却）
→ 补 `mActive = false`（真人流程里"拿起卡"那步做的）
→ 补教学状态迁移（真人流程里在鼠标处理函数里做的）

> 少任何一步都会**静默出错**：漏 `mActive` → 卡永远停在 `refreshing`、冷却不走完；
> 漏教学迁移 → 教学关的僵尸永远不来。详见「常见坑」。

### 传送带关卡（`board().conveyorBelt`）

**卡是传送带送的，种下去不花阳光。** 游戏自己的判断在 `Board.cpp:3887`：

```cpp
if (!mEasyPlantingCheat && cursorType == CURSOR_TYPE_PLANT_FROM_BANK && !HasConveyorBeltSeedBank())
    if (!TakeSunMoney(cost)) return;        // ← 只有非传送带才判钱、扣钱
```

`plant()` 按同样条件跳过扣款（用 `TakeSunMoney` 而不是自己减 `mSunMoney`，
它把"够不够"和扣款做成一件事）。`actions` 在传送带关按 0 价报，
**不会发假的 `noAffordableCard`**，并给出 `{type:'conveyorBelt'}` 说明。

> 实测（冒险 1-5，阳光 0）：种坚果 → **阳光仍是 0**，传送带卡 9→8 ✓
> 同一套代码在普通关（1-2）种向日葵 → **正常扣 50** ✓

`GetCurrentPlantCost()` **本身不管传送带**（只算 `Plant::GetCost` + 涨价），光看它会在传送带关误判。

### 铲植物（`PVZ.shovel(row, col)`）

```js
PVZ.shovel(1, 0)   // {ok:true} 成功；{ok:false, code:-2} 那格没有植物
```

走游戏自己的路径（`Board.cpp:4124-4138`）：`mPlantsShoveled++` → `Plant::Die()`
→ 香蒲要补回睡莲 → 教学状态迁移。命中口径用 `TOPPLANT_DIGGING_ORDER`（游戏铲子用的就是它）。

> ⚠️ **坚果保龄球关（含冒险 1-5）铲不动，这是对的。**
> `Board::GetTopPlantAt` 里写着（`Board.cpp:2289`）：
> ```cpp
> if (mApp->IsWallnutBowlingLevel() && !mCutScene->IsInShovelTutorial())
>     return nullptr;      // 那一关的坚果是要滚出去的，不种在草坪上
> ```
> 而 `LawnApp::IsWallnutBowlingLevel()` 对**冒险第 5 关**也返回 true（`LawnApp.cpp:2202`）。

### 战斗相关

```js
PVZ.threats()      // 见上
PVZ.mowers()
PVZ.seedbank()
```

---

## 六、各场景

### 选卡（`SEED_CHOOSER`）

```js
PVZ.seedchooser()
// { need, have, inFlight, age, ready,
//   selected:  [{seed, seedName, slot}],   // 只列真的在卡槽里的
//   available: [{seed, seedName}] }
```

```js
while (!PVZ.seedchooser().ready) { PVZ.pickSeed(1); await sleep(400); }
PVZ.startLevel();
```

- `ready` 看的是 `have === need`
- `selected` 只认 `SEED_IN_BANK`，**不含正在飞向卡槽的中间态**（早期把它也算进去，
  `have=8` 时会报出 12 个）
- `startLevel()` 自己补了游戏漏掉的那道闸：游戏靠把 LET'S ROCK 变灰来拦"卡没选够"，
  而 `OnStartButton()` 内部不复查

> 选卡时若按 LET'S ROCK 缺产阳光植物，会弹
> `CHOOSER_WARNING`(28)：`YES` / `Re-pick` —— **由你决定**。

### 战场（`PLAYING`）

推荐循环：**读 `actions` → 做一件事 → 世界保持冻结 → 再读**。

```js
const s = PVZ.snapshot();
const b = s.board;

// 危险行优先补防
const urgent = s.threats.byRow.filter(t => t.danger !== 'FAR');
// 没有小推车、又没火力的行最危险
const weak = s.actions.find(a => a.type === 'safeRows').unprotectedRows;

// 能种什么（只列现在真能种的卡，带价格）
const canUse = s.actions.filter(a => a.type === 'plant' && a.affordable);

// 什么时候可以让时间走（先确认安全，再用 run）
await PVZ.run(6);
```

`board.nextZombieInSec` / `hugeWaveInSec` 告诉你**下一只/大波还有几秒** ——
决定"现在能不能安全地等"就靠它。

### 禅境花园（`ZEN_GARDEN`）

```js
PVZ.zen()
// { gardenName, potCount, needCount, waterIcon,
//   needs: [{ row, col, seedName, gardenName, ageName, needName,
//             timesFed, feedingsPerGrow, feedingsLeft }],   // 只列需要照顾的
//   pots:  [...全部...],
//   tools: { fertilizer, bugSpray, chocolate, treeFood,
//            goldWateringCan, canFertilize, canBugSpray } }
PVZ.zenTools()     // 只要道具数量
PVZ.zenFulfill()   // 满足所有需要照顾的盆，返回盆数
```

**花园不只是浇水。** `PLANT_NEED` 有四种：
`WATER` / `FERTILIZER` / `BUGSPRAY` / `PHONOGRAPH` ——
所以动作走 `ZenGarden::PlantFulfillNeed`（按当前需求分派）。

- `ageName`：`SPROUT → SMALL → MEDIUM → FULL`
- `feedingsLeft`：**还要喂几次才长大**
- 道具数量（画面上的 "x4"）= `mPurchases[item] - 1000`；为 0 时画面上那格变灰

> **花园里没有僵尸也没有波次。** `screenName()` 靠 `GameMode` 把花园和关卡分开
> （`43 ZEN_GARDEN`、`50 TREE_OF_WISDOM`），`actions` 给 `{type:'garden'}`。
> 不区分的话，智能体会在温室里找僵尸。

### 商店（`DIALOG` + `dialogId === 4`）

```js
PVZ.store()
// { page, pageCount, money, moneyRaw,
//   forSale: [{ item, itemName, cost, costRaw, soldOut, unavailable,
//               comingSoon, canAfford, buyable }] }
PVZ.storeBuy(item)   // **必须明确给出编号**，探针绝不代挑
```

**商店在结构上就没有"按一下最像的按钮就买了"这种通道**：它的三个按钮
`BACK=100 / PREV=101 / NEXT=102` **全是导航**，商品是画在车上、靠鼠标坐标命中的。

> ⚠️ **金额单位**：`mCoins` 内部是"角"，画面显示 **×10**
> （`LawnApp::GetMoneyString` 里 `int aValue = theAmount * 10`）。
> `money`/`cost` 给**画面口径**，`moneyRaw`/`costRaw` 给内部值。

> **`PACKET_UPGRADE` 就是画面上的 "N slots"**（N = 已购次数 + 7）；
> **"Twin Sunflowers" = `TWINSUNFLOWER`**。

`actions` 在商店里会给 `WARNING_SHOP` 并附完整货架 + "不要自作主张购买，报给用户"。

### 用户档案

```js
PVZ.profile()          // { name, level, money }
PVZ.newUser(name)      // 开新档；名字冲突 → {ok:false, code:-3}
PVZ.useUser(name)      // 切档；不存在 → {ok:false, code:-2}
```

> ⚠️ **"当前是哪个用户"不持久化。** 它存在注册表键 `CurUser`，`WriteToRegistry()`
> 写了但重载后仍会回到上一个用户。**每次重新加载页面后调一次 `PVZ.useUser(名字)`**。
> 档案本身（关卡进度、金钱）正常持久化。

### 关卡结算（`AWARD`）

```js
PVZ.award()        // 是否在结算界面
PVZ.awardStart()   // 按「NEXT LEVEL!」
```

它**不在 `mDialogList` 里**，是独立 Widget，`screen()` 报 `AWARD`。
和弹窗一样是决策点（还有"回主菜单"），所以 **`advance()` 不代按**。

### 新手教学

`board().tutorialState` / `tutorialName`（表 `PVZ.TUTOR_STATE`，0..30）。

**教学关（1-1、1-2）的僵尸刷新被教学状态把着** —— `Board.cpp:5695` 只在
`TUTORIAL_LEVEL_1_COMPLETED` 时才设 `mZombieCountDown`。
表现是"**僵尸怎么还不来**"。

1-1 要：拿起豌豆卡 → 种 → 卡冷却 → 种到 **2 株** → `L1_COMPLETED`
1-2 要：同流程，种到 **3 株向日葵** → `L2_COMPLETED`

`PVZ.plant()` 已经把这些迁移一并做掉了，正常调 `plant()` 即可。

---

## 七、`actions` 全表

`actions` 是一个数组，**第一项永远是世界状态**，其余按当前界面给出。

| type | 附带字段 | 含义 |
|---|---|---|
| `WORLD_FROZEN` | `hint` | 时间不走，用 `run()` 推进 |
| `WORLD_RUNNING` | `hint` | 时间在流逝 |
| `wait` | `why` | 探针还没就绪（wasm 没加载完） |
| `advance` | `hint` | 可以推进界面 |
| `menu` | `items` | 在主菜单，用 `menuPress(id)` 选一项 |
| `chooseButton` | `dialogId, name, text, buttons[]` | **有弹窗要你决定** |
| `chooseSeeds` | `chooser` | 在选卡页，还差几张 |
| `play` | `sun, wave, wavesTotal, frozen` | 战场概况 |
| `nearestThreat` | `threat` | 最近的威胁（完整僵尸对象） |
| `plant` | `seed, seedName, slot, cost, affordable` | **只列现在真能种的卡** |
| `noAffordableCard` | `sun` | 一张都买不起，先等阳光 |
| `collectSun` / `collectCoins` | `count, auto` | 场上有东西没收 |
| `collectAward` | `count, names, auto` | **通关奖励掉地上了，不捡关卡不结算** |
| `WARNING_HUGE_WAVE` | `hint` | 大波僵尸潮要来 |
| `WARNING_SHOP` | `money, page, shelf[]` | 在商店（附完整货架） |
| `safeRows` | `rows[], unprotectedRows[]` | 哪几行还有小推车 |
| `garden` | `gardenName, potCount, needCount` | 在花园 |
| `zenFulfill` | `needs[], tools` | 有盆要照顾 |
| `advice` | `styleName` | 屏幕上有一行公告 |
| `setName` | `hint` | 是输入名字的弹窗 |
| `screen` | `screenName` | 罕见的界面（兜底） |

**`safeRows`**：`rows` 是**还有保护的行**（只算 `READY` 的小推车），
`unprotectedRows` 是**已经没保护的行** —— 那才是要优先补防的地方。

> `unprotectedRows` 是**推导值不是游戏字段**：小推车用掉后会从 DataArray 整个消失。
> 它由「这一关见过的行 ∪ 正在使用的行（有植物或僵尸）」减去安全行得来。
> 若某行既没小推车、又没植物没僵尸，它不会被列出。**`safeRows.rows` 才是权威。**

---

## 八、枚举表

全部可从 JS 直接读：

```
PVZ.SEED(49)   PVZ.ZOMBIE      PVZ.HELM       PVZ.SHIELD     PVZ.CURSOR
PVZ.SCENE      PVZ.SCREEN      PVZ.REASON     PVZ.COIN(24)   PVZ.CHOSEN_STATE
PVZ.DIALOG(51) PVZ.DIALOG_MEANING             PVZ.MESSAGE_STYLE(19)  PVZ.TUTOR_STATE(31)
PVZ.MOWER_STATE PVZ.MODE(73)   PVZ.BACKGROUND(10)      PVZ.MENU_ITEMS
PVZ.STORE_ITEM(31)  PVZ.PLANT_NEED  PVZ.PLANT_AGE  PVZ.GARDEN_TYPE
PVZ.ID_OK = 1000    PVZ.ID_CANCEL = 1001
```

几个常用的：

```
SCREEN    0 未知 1 标题页 2 弹窗 3 选卡 4 关卡/花园 5 僵尸胜 6 结算
          7 制作名单 8 挑战 9 主菜单 10 过场
SCENE     0 加载 1 菜单 2 关卡开场 3 关卡内 4 僵尸胜 5 结算 6 制作名单 7 挑战
MOWER     0 ROLLING_IN 1 READY 2 TRIGGERED 3 SQUISHED
CHOSEN    0 FLYING_TO_BANK 1 IN_BANK 2 FLYING_TO_CHOOSER 3 IN_CHOOSER 4 PACKET_HIDDEN
PLANT_NEED  NONE / WATER / FERTILIZER / BUGSPRAY / PHONOGRAPH
PLANT_AGE   SPROUT / SMALL / MEDIUM / FULL
COIN      1 SILVER 2 GOLD 3 DIAMOND 4 SUN 5 SMALLSUN 6 LARGESUN
          7 FINAL_SEED_PACKET 8 TROPHY 9 SHOVEL 10 ALMANAC 11 CARKEYS 12 VASE
          13 WATERING_CAN 14 TACO 15 NOTE 16 USABLE_SEED_PACKET 17 PRESENT_PLANT
          18 AWARD_MONEY_BAG 19 AWARD_PRESENT 20 AWARD_BAG_DIAMOND
          21 AWARD_SILVER_SUNFLOWER 22 AWARD_GOLD_SUNFLOWER 23 CHOCOLATE
DIALOG    4 STORE 17 GAME_OVER 18 LEVEL_COMPLETE 19 PAUSED 22 CONFIRM_BACK_TO_MAIN
          23 CONFIRM_RESTART 28 CHOOSER_WARNING 30 CREATEUSER 33 CREATEUSERERROR
          37 CONTINUE 39 RESTARTCONFIRM 47 ZEN_SELL …
```

---

## 九、常见坑

每一条都是实测踩过的，**现象 → 原因 → 怎么办**。

**① 僵尸怎么还不来（教学关）**
现象：1-1/1-2 里 `nextZombieInSec` 不动、僵尸不出。
原因：教学状态没走完，而僵尸刷新被它把着。
→ 正常调 `PVZ.plant()` 即可（探针已补迁移）。读 `board().tutorialName` 看卡在哪一步。

**② 卡永远在冷却 / `stuck: true`**
原因：`active && refreshing` 是游戏自身不可能出现的组合；历史版本漏设 `mActive` 留下的。
→ 已修。存档里若还有这种卡，**重开关卡会让卡槽重建**。

**③ 关卡清了但永不结算**
现象：`zombies: 0`、`wave` 已到 `wavesTotal`，但 `levelComplete` 一直 false。
原因：**通关奖励掉在地上没被捡走**，游戏在等它。
→ `PVZ.autoCollectAwards()` 保持开启（默认开）。读 `boardResult` 会看到已经是 `WON`。

**④ 画面一帧不动**
原因：世界被冻着（这是**正常的**，见三条硬规矩①）。
→ 看 `worldState`。要动就 `await PVZ.run(秒)`。

**⑤ `have: 8` 但 `selected` 报了 12 个**
原因：把 `SEED_FLYING_TO_BANK` 的中间态也算成"已选"了。
→ 已修，`selected` 只认 `SEED_IN_BANK`。

**⑥ 手动 `collectCoins()` 返回 0，币还在场上**
原因：**已经在收集动画里了**（`collecting: true`），`Collect()` 会跳过。
→ 不是没收，是收过了。看 `coins()` 的 `collecting`。

**⑦ 金额和画面对不上（差 10 倍）**
原因：`mCoins` 内部单位是"角"。
→ 用 `money`/`cost`（画面口径），别用 `*Raw`。

**⑧ 智能体在温室里找僵尸**
原因：花园也是 `SCENE_PLAYING` + 一个 Board。
→ 看 `screenName()`（返回 `ZEN_GARDEN`）和 `actions` 的 `{type:'garden'}`。

**⑨ 自己按弹窗按钮把真问题盖掉了**
→ 别猜按钮。读 `dialogs[0].buttons`（有 `id` / `label` / `name`），看清 `text` 再按。

**⑩ 直接调对话框的回调会留下不一致状态**
实测：`FinishRestartConfirmDialog()` 是「重新开始游戏」确认框**自己的回调**，
从外部直接调会在游戏里留下画面与状态对不上的状态。
→ 走完整 UI 路径：`backToMain()` → `menuPress(100)` → 弹窗 37 选 Restart Level。

---

## 十、工程信息

### 移植：把项目搬走

**`run/` 本身就是可移植产物。** 它是纯静态、无后端、自包含的一坨：

```
run/
  index.html          23 KB   页壳（含 <script src="pvz-api.js"> 那一行）
  style.css            9 KB
  pvz-api.js          47 KB   ← 接口层，全部交付物就在这一个文件里
  pvz.zip             40 MB   ← 游戏资源（原件那份，未改动）
  savedata.zip       1.4 KB   ← 可选，自带存档
  static/
    jszip.min.js        98 KB
    pvz-portable.js    254 KB  ← 探针版 Emscripten glue
    pvz-portable.wasm  5.76 MB ← **探针版 wasm**
```

**搬走只要两步**：

```bash
# 1) 整个 run/ 拷到目标机器（约 46 MB）
# 2) 用任意静态服务器供起来
python -m http.server 8793 --bind 127.0.0.1      # 在 run/ 目录里跑
```

打开 `http://127.0.0.1:8793/index.html`，`PVZ` 就能用。

**不需要带的东西**（都能在目标机器上没有）：

| 目录/文件 | 为什么不用带 |
|---|---|
| `src/` | 源码 + 探针 C++。**运行时完全用不到** —— wasm 是自包含的，只在你要重新编译探针时才需要 |
| `re/` | 构建与逆向工具、参照产物 |
| `参考/` | 上一个项目的文档 |
| `serve.cjs` | 任意静态服务器都行，它不是必需的 |
| `static/pvz-portable.{js,wasm}`（项目根那份） | **原件**，是"探针没动过原件"的保真凭证；运行时用的是 `run/static/` 里的探针版 |

**移植时的三个注意点**：

1. **`index.html` 里那行 `<script src="pvz-api.js"></script>` 不能少** ——
   少了它页面能跑但 `PVZ` 是 undefined。用 `node re/make-run.cjs` 重建就不会漏。
2. **必须用 HTTP 供，不能 `file://` 直接打开** —— 页面要 `fetch('pvz.zip')`、
   要 `WebAssembly`，浏览器在 `file://` 下会拦。
3. **不需要任何特殊响应头**（COOP/COEP/CORS 都不用）—— 这个构建没用 pthreads。
   `python -m http.server` 的默认行为就够了（`.wasm` 的 MIME 是对的）。

**要在新机器上重新编译探针**，才需要多带：

```
src/         源码（vendored git 仓库，分支 pvz-probe）
re/*.sh      构建脚本
CMakeLists.txt 级别的改动只有一行（src/src/probe_api.cpp）
```
外加 WSL + emsdk + cmake + ninja（见上「构建」）。

### 目录（开发视角）

```
static/pvz-portable.wasm   原件，**一个字节都没改**
                           SHA256 e8b57693730ec32ae1dc1d84cde066604b9d7a0513a93ec71f5d0aa42742ba27
                           （与 E:\pvz-wasm\static\ 下的真原件逐字节相同）
index.html / style.css / pvz.zip   原件的副本
src/                       0.1.25 源码（vendored git 仓库），分支 pvz-probe 加探针
src/src/probe_api.cpp      探针本体（C++，44 个导出）
pvz-api.js                 JS 接口层（挂 window.PVZ）
re/                        逆向与构建工具；probe-build/ 是产物
re/make-run.cjs            重建 run/
run/                       可运行目录（.gitignore 排除；即移植产物）
serve.cjs                  静态服务器（带遗留 REST 端点，可不用）
```

### 启动 & 运行

**这是一个纯静态站点，没有任何后端。** 用你手边任何一个静态文件服务器都行：

```bash
# 方式一：Python（自带，最省事）
cd run && python -m http.server 8793 --bind 127.0.0.1

# 方式二：Node
npx serve run -l 8793
```

然后打开：

```
http://127.0.0.1:8793/index.html
```

```js
await PVZ.waitReady();     // wasm 加载要几秒
PVZ.snapshot();            // 开始用
```

**`PVZ` 是自动挂上去的** —— `run/index.html` 里有一行 `<script src="pvz-api.js"></script>`，
不需要手动注入任何东西。

> 实测过 `python -m http.server`：`.wasm` 的 MIME 是 `application/wasm`（正确），
> 页面照常起来，`PVZ.abi() === 29`、`actions` 正常。
> **不需要 COOP/COEP 之类的特殊响应头**（这个构建没用 pthreads）。

> `serve.cjs` 也能用（它同时是个静态服务器），但它额外挂着一套 `/api/*` 的 REST 端点 ——
> **那是早期方案的遗留，没人给它喂数据，不要用**。接口就是页面里的 `PVZ.*`。

**改代码后要不要重载页面？**
- 改 `pvz-api.js` —— **不用重载**。它只是页面里的一个脚本，重新 fetch 一次即可：
  ```js
  new Function(await (await fetch('pvz-api.js?v=' + Date.now())).text())();
  ```
- 改 wasm（重编译探针）—— **必须重载**，而且**当前进行中的关卡会退回上次存档点**。

### 重建 run/

`run/` 被 `.gitignore` 排除（40 MB 的游戏资源不该进 git），所以它可能不在。
一条命令重建：

```bash
node re/make-run.cjs
```

它会把原件页壳 + 探针产物 + `pvz-api.js` 拼成可运行的 `run/`，
**并且自动注入那行 `<script src="pvz-api.js">`**（幂等，按字节做，不会碰到非 ASCII 内容）。
所以你不需要"记得手动补一行"。

> 脚本依赖 `re/probe-build/pvz-portable.{js,wasm}` —— 没有就先跑 `wsl bash re/build-probe.sh`。

### 构建

```bash
# 改探针后：先提交到分支，再编译（脚本会 git fetch + checkout + cmake + ninja + 回拷）
cd src && git add -A && git commit -m "..."
wsl bash re/build-probe.sh

node re/make-run.cjs        # 把新产物铺进 run/
```

产物 `re/probe-build/pvz-portable.{js,wasm}`，日志 `re/build-probe.log`。
`CMakeLists.txt` 只加了一行（`src/probe_api.cpp`）。emsdk 版本**没钉**（CI 用当次 latest）。

### 为什么是编译，不是给原件打补丁

原计划把导出注入**原件**，实测不可行：

```
orig  原件                    5644 定义函数
plain 0.1.25 + 仓库 CI 配方   5651 定义函数 / 334 导出 / 导入 265，与原件逐项相同
```

导出名 334/334 相同、导入 265/265 相同，但 **15% 的函数体长度不同**
（CI 当时用的 emcc 与本地版本不同，内联结果不同）。用导出锚点做序列对齐后，
**14 个目标函数签名全部对不上**。

**一个错的索引 = 调到错误的函数** —— 上一个项目就是因此把主循环跑崩过。
所以改为编译：源码锁 tag `0.1.25`，配方照抄仓库自己的 CI。

### 记录布局（改探针时看这节）

C++ 侧统一写进静态缓冲区，`pvzp_buf()` 取指针，JS 侧切片，不涉及 malloc。

**每个读取函数返回的是「写入的 int 总数」，不是记录条数** ——
早先返回条数、由 JS 乘 stride，stride 写错时 API 会**安静地返回空列表**；
现在这类错误结构上不可能发生。

```
board        27  固定
cursor        5  固定
cutscene      4  固定
advice        4  固定
profile       3  固定
zen_tools     5  固定
plants       20  每条
zombies      32  每条
mowers        3  每条
coins         5  每条
seedbank      8  每条
dialogs       2  每条   [dialogId, widgetCount]，文字走 pvzp_dialog_text(id)
dialog_buttons 2 每条   [buttonId, 文字长度]，文字按行拼在 pvzp_text()
seedchooser   5 + 5/条
store         4 + 6/条
zen           4 + 8/条
```

浮点字段（`velX`、`altitude`）在 C++ 侧乘 100 取整传出，JS 侧除回来。

**改记录宽度必须同时改 C++ 与 JS 两处**，没有自动校验。建议改完跑一次
「一致性自检」：

```powershell
Select-String README.md          -Pattern "探针 ABI \*\*(\d+)\*\*"
Select-String README.md          -Pattern "导出清单（ABI (\d+)）"
Select-String src/src/probe_api.cpp -Pattern "#define PVZP_ABI (\d+)"
node --check pvz-api.js
```

### C++ 导出清单（ABI 30）

```
存活/场景  pvzp_abi pvzp_ready pvzp_scene pvzp_mode pvzp_level pvzp_screen
缓冲区     pvzp_buf pvzp_buf_ints pvzp_text
读层       pvzp_board pvzp_cursor pvzp_plants pvzp_zombies pvzp_mowers pvzp_seedbank
           pvzp_seedchooser pvzp_dialogs pvzp_dialog_text pvzp_dialog_buttons pvzp_cutscene
           pvzp_coins pvzp_advice pvzp_zen pvzp_zen_tools pvzp_store pvzp_profile
动作       pvzp_advance pvzp_menu_press pvzp_freeze pvzp_collect pvzp_collect_sun
           pvzp_set_name pvzp_back_to_main pvzp_pick_seed pvzp_unpick_seed
           pvzp_zen_fulfill pvzp_store_buy pvzp_new_user pvzp_use_user
           pvzp_award pvzp_award_start
           pvzp_plant pvzp_can_plant pvzp_start_level pvzp_crazydave pvzp_dialog_depress
```

---

## 十一、已验证 / 已知缺口

### 相关：游戏知识库

打这个游戏前值得先看（含植物/僵尸数值、机制、战术、关卡要点）：

```
E:\pythonFile\dsh\workspace\资产库\知识库\植物大战僵尸\
  README.md          主题入口
  植物图鉴.md 僵尸图鉴.md 核心机制.md 战术与阵型.md 无尽模式.md
  原始数据\          原样抓取的网页存档 + 来源与可信度说明
    源码-植物定义.md   53 种：阳光/冷却/子类/发射间隔（抽自 Plant.cpp）
    源码-僵尸定义.md   33 种：四条血量 + 击杀价值/起始关卡/最早波次/权重（抽自 Zombie.cpp）
```

> 那两张源码表由 `re/extract-tables.py` 自动抽取，**是本 build 的真实数值**
> （游戏自己的图鉴界面读的就是它们）。本 build 是满血原版，
> 所以应当与维基/攻略数值一致 —— **对不上就是需要关注的信号**。

### 已实测（截图与 API 双向核对）

- 标题页 / 主菜单 / 弹窗 / 过场 / 选卡 / 战场 / 花园 / 商店 / 结算 —— **全部识别正确**
- 弹窗文字与按钮**逐字逐按钮**吻合
- 战场读取：植物 20 字段、僵尸 32 字段（四条血条带上限）、小推车、波次节奏
- 冻结：`ticks` 冻结期间 +0，解冻恢复，不弹暂停框
- 自动收阳光 / 金钱 / 奖励
- 种植：画面与 API 吻合（位置、扣阳光、卡槽冷却）
- 禅境花园：需求/成熟度/喂食进度/道具数量与画面一致
- 商店：货架 8 格与画面 1:1（价格、售罄位置、金钱）
- **端到端压力测试**：新档（`iblanc`）**全程不看画面**从标题页打通 **1-1 → 1-2 → 1-3**，
  两关都是**被啃 0、小推车一台没用**。
  （刻意不看画面是为了逼出缺口，**不是使用规范** —— 实战看画面更好，只是图有滞后。）

### 已知缺口（**留给人工操作，不必做成 API**）

- **迷你游戏 / 解谜 / 生存的关卡列表**需要点坐标，未接管
  （冒险模式是线性的，`menuPress(100)` 直接进下一关）
- **选卡不能拖拽排序**（只能选/取消）
- **花园里的拖拽类操作**（挪盆、手推车、卖盆栽）
- **`CurUser` 不持久化**（重载后调一次 `useUser` 即可）

### 已知边界

- 冻结期间 `Board::Pause(true)` 会顺带暂停音乐音效，且金币 > 0 时会弹存钱罐
- 自动收**不区分冻结状态**（冻结期间场上有币也会收）
- 僵尸 `col` 是由像素 x 除以 80 估的，左边缘口径可能与游戏内部格子判定略有偏差
- 刚种下的植物 `disappearCountdown` 读到 200，**该字段语义未核实**
- `plant()` 是"补做游戏该做的事"，不是走完整的 `Board::MouseDown` ——
  **每发现一处遗漏就要补一处**（已补：`mActive`、教学迁移）
