// PvZ 探针的 JS 接口层。薄包装：把 wasm 侧的定宽数组翻成语义对象，不做业务判断。
// 依赖探针导出 _pvzp_* 与全局 wasmMemory。

(function () {
  'use strict';

  const SEED = ['PEASHOOTER','SUNFLOWER','CHERRYBOMB','WALLNUT','POTATOMINE','SNOWPEA','CHOMPER','REPEATER',
    'PUFFSHROOM','SUNSHROOM','FUMESHROOM','GRAVEBUSTER','HYPNOSHROOM','SCAREDYSHROOM','ICESHROOM','DOOMSHROOM',
    'LILYPAD','SQUASH','THREEPEATER','TANGLEKELP','JALAPENO','SPIKEWEED','TORCHWOOD','TALLNUT','SEASHROOM',
    'PLANTERN','CACTUS','BLOVER','SPLITPEA','STARFRUIT','PUMPKINSHELL','MAGNETSHROOM','CABBAGEPULT','FLOWERPOT',
    'KERNELPULT','INSTANT_COFFEE','GARLIC','UMBRELLA','MARIGOLD','MELONPULT','GATLINGPEA','TWINSUNFLOWER',
    'GLOOMSHROOM','CATTAIL','WINTERMELON','GOLD_MAGNET','SPIKEROCK','COBCANNON','IMITATER'];

  const ZOMBIE = ['NORMAL','FLAG','TRAFFIC_CONE','POLEVAULTER','PAIL','NEWSPAPER','DOOR','FOOTBALL','DANCER',
    'BACKUP_DANCER','DUCKY_TUBE','SNORKEL','ZAMBONI','BOBSLED','DOLPHIN_RIDER','JACK_IN_THE_BOX','BALLOON',
    'DIGGER','POGO','YETI','BUNGEE','LADDER','CATAPULT','GARGANTUAR','IMP','BOSS','PEA_HEAD','WALLNUT_HEAD',
    'JALAPENO_HEAD','GATLING_HEAD','SQUASH_HEAD','TALLNUT_HEAD','REDEYE_GARGANTUAR'];

  const SCENE = ['LOADING','MENU','LEVEL_INTRO','PLAYING','ZOMBIES_WON','AWARD','CREDIT','CHALLENGE'];
  const SCREEN = ['UNKNOWN','TITLE','DIALOG','SEED_CHOOSER','PLAYING','ZOMBIES_WON','AWARD','CREDIT','CHALLENGE','MENU','CUTSCENE'];

  // 僵尸的四条血条是独立的：身体 / 头盔 / 护盾(门板、报纸、梯子) / 飞行(气球)
  const HELM = ['NONE','TRAFFIC_CONE','PAIL','FOOTBALL','DIGGER','REDEYES','HEADBAND','BOBSLED','WALLNUT','TALLNUT'];
  const SHIELD = ['NONE','DOOR','NEWSPAPER','LADDER'];
  const MOWER_STATE = ['ROLLING_IN','READY','TRIGGERED','SQUISHED'];
  // MessageStyle 0..18。屏幕上那行大字。文字读不到（只活在 reanim 里），样式够用。
  const MESSAGE_STYLE = ['OFF','TUTORIAL_LEVEL1','TUTORIAL_LEVEL1_STAY','TUTORIAL_LEVEL2','TUTORIAL_LATER',
    'TUTORIAL_LATER_STAY','HINT_LONG','HINT_FAST','HINT_STAY','HINT_TALL_FAST','HINT_TALL_UNLOCKMESSAGE',
    'HINT_TALL_LONG','BIG_MIDDLE','BIG_MIDDLE_FAST','HOUSE_NAME','HUGE_WAVE','SLOT_MACHINE',
    'ZEN_GARDEN_LONG','ACHIEVEMENT'];
  const CHOSEN_STATE = ['FLYING_TO_BANK','IN_BANK','FLYING_TO_CHOOSER','IN_CHOOSER','PACKET_HIDDEN'];
  // Dialogs 枚举 0..50，名字与含义取自 ConstEnums.h 里作者写的中文注释
  const DIALOG = ['NEW_GAME','OPTIONS','NEWOPTIONS','ALMANAC','STORE','PREGAME_NAG','LOAD_GAME',
    'CONFIRM_UPDATE_CHECK','CHECKING_UPDATES','REGISTER_ERROR','COLORDEPTH_EXP','OPENURL_WAIT','OPENURL_FAIL',
    'QUIT','HIGH_SCORES','NAG','INFO','GAME_OVER','LEVEL_COMPLETE','PAUSED','NO_MORE_MONEY','BONUS',
    'CONFIRM_BACK_TO_MAIN','CONFIRM_RESTART','THANKS_FOR_REGISTERING','NOT_ENOUGH_MONEY','UPGRADED','NO_UPGRADE',
    'CHOOSER_WARNING','USERDIALOG','CREATEUSER','CONFIRMDELETEUSER','RENAMEUSER','CREATEUSERERROR','RENAMEUSERERROR',
    'CHEAT','CHEATERROR','CONTINUE','GETREADY','RESTARTCONFIRM','CONFIRMPURCHASE','CONFIRMSELL','TIMESUP',
    'VIRTUALHELP','JUMPAHEAD','CRAZY_DAVE','STORE_PURCHASE','ZEN_SELL','MESSAGE','IMITATER','PURCHASE_PACKET_SLOT'];
  const DIALOG_MEANING = {
    13: '退出游戏（主菜单点击退出）', 16: '信息（3D 加速不支持/不推荐）', 17: '游戏结束（关卡失败）',
    18: '关卡完成', 19: '暂停游戏', 22: '返回主菜单', 23: '重新开始关卡',
    25: '资金不足', 26: '卡槽升级', 28: '选卡提醒（未带产阳光植物 / 未带紫卡原植物）',
    29: '用户对话', 30: '创建新用户', 31: '删除用户', 32: '重命名用户',
    33: '请输入名字（创建用户时没填）', 34: '请输入名字（重命名时没填）',
    35: '跳关对话（仅内测版）', 36: '跳关指令有误',
    37: '继续游戏（读档进入关卡时）', 39: '重新开始游戏（继续游戏里选开始新游戏时）',
    46: '购买商品（戴夫商店）', 47: '出售盆栽植物（禅境花园）',
    48: '通用消息（切换用户加载中 / 模式未解锁等）', 49: '模仿者对话', 50: '升级卡槽格子数量',
  };
  const COIN = ['NONE','SILVER','GOLD','DIAMOND','SUN','SMALLSUN','LARGESUN','FINAL_SEED_PACKET','TROPHY',
    'SHOVEL','ALMANAC','CARKEYS','VASE','WATERING_CAN','TACO','NOTE','USABLE_SEED_PACKET','PRESENT_PLANT',
    'AWARD_MONEY_BAG','AWARD_PRESENT','AWARD_BAG_DIAMOND','AWARD_SILVER_SUNFLOWER','AWARD_GOLD_SUNFLOWER','CHOCOLATE'];
  // GameSelector 的按钮 id，取自它的匿名枚举
  const MENU_ITEMS = [
    { id: 100, name: 'ADVENTURE' }, { id: 101, name: 'MINI_GAMES' }, { id: 102, name: 'PUZZLE' },
    { id: 103, name: 'OPTIONS' }, { id: 104, name: 'HELP' }, { id: 105, name: 'QUIT' },
    { id: 106, name: 'CHANGE_USER' }, { id: 107, name: 'STORE' }, { id: 108, name: 'ALMANAC' },
    { id: 109, name: 'ZEN_GARDEN' }, { id: 110, name: 'SURVIVAL' }, { id: 111, name: 'ZOMBATAR' },
    { id: 113, name: 'ACHIEVEMENTS' }, { id: 114, name: 'QUICK_PLAY' },
  ];
  const REASON = ['OK','NOT_HERE','ONLY_ON_GRAVES','ONLY_IN_POOL','ONLY_ON_GROUND','NEEDS_POT','NOT_ON_ART',
    'NOT_PASSED_LINE','NEEDS_UPGRADE','NOT_ON_GRAVE','NOT_ON_CRATER','NOT_ON_WATER','NEEDS_GROUND','NEEDS_SLEEPING'];
  const CURSOR = ['NORMAL','PLANT_FROM_BANK','PLANT_FROM_USABLE_COIN','PLANT_FROM_GLOVE','PLANT_FROM_DUPLICATOR',
    'PLANT_FROM_WHEEL_BARROW','SHOVEL','HAMMER','COBCANNON_TARGET','WATERING_CAN','FERTILIZER','BUG_SPRAY',
    'PHONOGRAPH','CHOCOLATE','GLOVE','MONEY_SIGN','WHEEELBARROW','TREE_FOOD'];
  // GameMode 0..72，从 ConstEnums.h 的 GameMode 枚举按声明序推出（第 379 行 = 0）
  const MODE = ['ADVENTURE','SURVIVAL_NORMAL_1','SURVIVAL_NORMAL_2','SURVIVAL_NORMAL_3','SURVIVAL_NORMAL_4',
    'SURVIVAL_NORMAL_5','SURVIVAL_HARD_1','SURVIVAL_HARD_2','SURVIVAL_HARD_3','SURVIVAL_HARD_4','SURVIVAL_HARD_5',
    'SURVIVAL_ENDLESS_1','SURVIVAL_ENDLESS_2','SURVIVAL_ENDLESS_3','SURVIVAL_ENDLESS_4','SURVIVAL_ENDLESS_5',
    'WAR_AND_PEAS','WALLNUT_BOWLING','SLOT_MACHINE','RAINING_SEEDS','BEGHOULED','INVISIGHOUL','SEEING_STARS',
    'ZOMBIQUARIUM','BEGHOULED_TWIST','LITTLE_TROUBLE','PORTAL_COMBAT','COLUMN','BOBSLED_BONANZA','SPEED',
    'WHACK_A_ZOMBIE','LAST_STAND','WAR_AND_PEAS_2','WALLNUT_BOWLING_2','POGO_PARTY','FINAL_BOSS',
    'ART_CHALLENGE_WALLNUT','SUNNY_DAY','RESODDED','BIG_TIME','ART_CHALLENGE_SUNFLOWER','AIR_RAID','ICE',
    'ZEN_GARDEN','HIGH_GRAVITY','GRAVE_DANGER','SHOVEL','STORMY_NIGHT','BUNGEE_BLITZ','SQUIRREL','TREE_OF_WISDOM',
    'SCARY_POTTER_1','SCARY_POTTER_2','SCARY_POTTER_3','SCARY_POTTER_4','SCARY_POTTER_5','SCARY_POTTER_6',
    'SCARY_POTTER_7','SCARY_POTTER_8','SCARY_POTTER_9','SCARY_POTTER_ENDLESS',
    'I_ZOMBIE_1','I_ZOMBIE_2','I_ZOMBIE_3','I_ZOMBIE_4','I_ZOMBIE_5','I_ZOMBIE_6','I_ZOMBIE_7','I_ZOMBIE_8',
    'I_ZOMBIE_9','I_ZOMBIE_ENDLESS','UPSELL','INTRO'];
  const BACKGROUND = ['1_DAY','2_NIGHT','3_POOL','4_FOG','5_ROOF','6_BOSS','MUSHROOM_GARDEN','GREENHOUSE',
    'ZOMBIQUARIUM','TREEOFWISDOM'];
  // 这两个不是"打仗"，是花园。screen() 原来会把它们报成 PLAYING。
  const MODE_ZEN_GARDEN = 43, MODE_TREE_OF_WISDOM = 50;

  // 禅境花园：盆栽的需求与成熟度。花园不只是浇水 —— 四种需求。
  const PLANT_NEED = ['NONE','WATER','FERTILIZER','BUGSPRAY','PHONOGRAPH'];
  const PLANT_AGE = ['SPROUT','SMALL','MEDIUM','FULL'];
  const GARDEN_TYPE = ['MAIN','MUSHROOM','WHEELBARROW','AQUARIUM'];

  // StoreItem 0..30，取自 ConstEnums.h 的声明序。
  // 21 PACKET_UPGRADE 在画面上显示成 "N slots"，N = 已购次数 + 7（StoreScreen.cpp:319）。
  const STORE_ITEM = ['GATLINGPEA','TWINSUNFLOWER','GLOOMSHROOM','CATTAIL','WINTERMELON',
    'GOLD_MAGNET','SPIKEROCK','COBCANNON','IMITATER','BONUS_LAWN_MOWER',
    'POTTED_MARIGOLD_1','POTTED_MARIGOLD_2','POTTED_MARIGOLD_3','GOLD_WATERINGCAN',
    'FERTILIZER','BUG_SPRAY','PHONOGRAPH','GARDENING_GLOVE',
    'MUSHROOM_GARDEN','WHEEL_BARROW','STINKY_THE_SNAIL','PACKET_UPGRADE',
    'POOL_CLEANER','ROOF_CLEANER','RAKE','AQUARIUM_GARDEN',
    'CHOCOLATE','TREE_OF_WISDOM','TREE_FOOD','FIRSTAID','PVZ'];
  const STORE_ITEM_NOTE = { 21: '卡槽升级，画面上显示为 N slots（N = 已购次数 + 7）' };

  // TutorialState 0..30。教学关（1-1 等）的僵尸刷新被它把着，
  // 读不到这个数就只会觉得"僵尸怎么还不来"。
  const TUTOR_STATE = ['OFF','L1_PICK_UP_PEASHOOTER','L1_PLANT_PEASHOOTER','L1_REFRESH_PEASHOOTER',
    'L1_COMPLETED','L2_PICK_UP_SUNFLOWER','L2_PLANT_SUNFLOWER','L2_REFRESH_SUNFLOWER','L2_COMPLETED',
    'MORESUN_PICK_UP_SUNFLOWER','MORESUN_PLANT_SUNFLOWER','MORESUN_REFRESH_SUNFLOWER','MORESUN_COMPLETED',
    'SLOT_MACHINE_PULL','SLOT_MACHINE_COMPLETED','SHOVEL_PICKUP','SHOVEL_DIG','SHOVEL_KEEP_DIGGING',
    'SHOVEL_COMPLETED','ZOMBIQUARIUM_BUY_SNORKEL','ZOMBIQUARIUM_BOUGHT_SNORKEL','ZOMBIQUARIUM_CLICK_TROPHY',
    'ZEN_GARDEN_PICKUP_WATER','ZEN_GARDEN_WATER_PLANT','ZEN_GARDEN_KEEP_WATERING','ZEN_GARDEN_VISIT_STORE',
    'ZEN_GARDEN_FERTILIZE_PLANTS','ZEN_GARDEN_COMPLETED','WHACK_A_ZOMBIE_BEFORE_PICK_SEED',
    'WHACK_A_ZOMBIE_PICK_SEED','WHACK_A_ZOMBIE_COMPLETED'];

  const ID_OK = 1000, ID_CANCEL = 1001;
  let bufCache = null, bufCacheBuffer = null;

  // 三个独立的收集状态位，都默认开：
  //   autoSun    收阳光（SUN/SMALLSUN/LARGESUN）
  //   autoCoins  收金钱与钻石（银 1 / 金 2 / 钻石 3）—— 漏了它草坪上会一直躺着银币
  //   autoAwards 收奖励/奖品（FINAL_SEED_PACKET 7 及以上：奖杯、种子包、钱袋、巧克力…）
  //              **这一项不能漏**：通关时游戏掉一枚奖励并**等它被捡走**才进结算，
  //              收不到就永远停在 PLAYING。实测被这个卡过一次。
  let autoSun = true;
  let autoCoins = true;
  let autoAwards = true;
  let autoSunTimer = null;
  const AUTO_SUN_PERIOD = 250;

  function autoSunStep() {
    if (!isReady())
      return 0;
    const M = mod();
    if (M._pvzp_screen() !== 4)
      return 0;
    let n = 0;
    if (autoSun) n += M._pvzp_collect(1);
    if (autoCoins) n += M._pvzp_collect(2);
    if (autoAwards) n += M._pvzp_collect(3);
    return n;
  }

  function ensureAutoSunTimer() {
    if (autoSunTimer || typeof setInterval !== 'function')
      return;
    autoSunTimer = setInterval(autoSunStep, AUTO_SUN_PERIOD);
    if (autoSunTimer && typeof autoSunTimer.unref === 'function')
      autoSunTimer.unref();
  }

  // 执行完就冻结：世界只在智能体要求时才往前走。
  // 默认开。每个会改状态的动作调完都会重新冻结，智能体可以慢慢想。
  // 要让时间真的流逝，用 PVZ.run(秒)。
  let autoFreeze = true;

  function inBattlefield() {
    if (!isReady())
      return false;
    const M = mod();
    if (M._pvzp_ready() !== 2 || M._pvzp_screen() !== 4)
      return false;
    // 花园也是 SCENE_PLAYING + 一个 Board，但它不是战场（冻它没意义）。
    const md = M._pvzp_mode();
    return md !== MODE_ZEN_GARDEN && md !== MODE_TREE_OF_WISDOM;
  }

  // 世界状态。智能体绝不能搞不清"世界在不在动"。
  // NOT_IN_BATTLE 无战场；FROZEN 冻着时间不走；RUNNING 时间在流逝。
  function worldState() {
    if (!isReady())
      return 'NOT_READY';
    const b = board();
    if (!b)
      return 'NOT_IN_BATTLE';
    return b.paused ? 'FROZEN' : 'RUNNING';
  }

  function afterAction() {
    if (!autoFreeze || !isReady())
      return;
    const M = mod();
    if (M._pvzp_ready() !== 2)      // 没有 board 就没有可冻的东西
      return;
    // 冻结只给**真正的战场**用（判据见 inBattlefield：花园不算）。
    // 不在战场就解冻 —— 选卡/过场/菜单/花园冻住的话动画不走、画面一帧不动，那本身就是故障。
    M._pvzp_freeze(inBattlefield() ? 1 : 0);
  }

  function mod() {
    return (typeof Module !== 'undefined') ? Module : null;
  }

  function i32() {
    const b = wasmMemory.buffer;
    if (bufCacheBuffer !== b) { bufCache = new Int32Array(b); bufCacheBuffer = b; }
    return bufCache;
  }

  function u8view(ptr, len) {
    return new Uint8Array(wasmMemory.buffer, ptr, len);
  }

  function text(fn, arg) {
    const M = mod();
    const n = fn(arg);
    if (n <= 0) return '';
    return new TextDecoder().decode(u8view(M._pvzp_text(), n));
  }

  function isReady() {
    const M = mod();
    return !!(M && typeof M._pvzp_abi === 'function');
  }

  function abi() {
    return isReady() ? mod()._pvzp_abi() : -1;
  }

  // 读取函数返回的是**写入的 int 总数**，不是记录条数 —— 调用方按各记录的固定宽度切。
  // （早先的写法是返回条数、由 JS 乘 stride，结果 stride 写错时 API 会安静地返回空列表。）
  function call(fn, cap) {
    const M = mod();
    const n = M[fn](null, cap);
    if (n < 0) return null;
    const b = M._pvzp_buf() >> 2;
    return i32().subarray(b, b + n);
  }

  function board() {
    const r = call('_pvzp_board', 4096);
    if (!r || r.length < 20) return null;
    return {
      scene: r[0], sceneName: SCENE[r[0]] || ('SCENE_' + r[0]),
      mode: r[1], modeName: MODE[r[1]] || ('MODE_' + r[1]),
      backgroundName: BACKGROUND[r[11]] || ('BG_' + r[11]),
      level: r[2], sun: r[3], wave: r[4], wavesTotal: r[5],
      paused: !!r[6], levelComplete: !!r[7],
      ticks: r[8], mowersLeft: r[12],
      plantsEaten: r[13], plantsShoveled: r[14], coinsCollected: r[15],
      plantCount: r[16], zombieCount: r[17], background: r[11],
      // 波次节奏：下一只僵尸还有多少 tick、还差多少血提前进下一波、大波还有多久。
      // 判断"现在能不能安全地让时间流逝"就靠这几个数。
      boardResult: r[24], levelAwardSpawned: !!r[25],
      tutorialState: r[26], tutorialName: TUTOR_STATE[r[26]] || ('TUT_' + r[26]),
      showShovel: !!r[27],
      // **传送带关卡**（坚果保龄球、传送带挑战等）：卡是传送带送的，种下去不花阳光。
      // 读到它才不会被"阳光不够"误导。
      conveyorBelt: !!r[28],
      // 特殊关类型。这些关的玩法**不是种植**，识别不出来就会照 plant 建议白忙。
      whackAZombie: !!r[29],      // 锤僵尸（冒险 2-5）
      scaryPotter: !!r[30],       // 砸罐子
      wallnutBowling: !!r[31],    // 坚果保龄球（含冒险 1-5）
      special: r[29] ? 'WHACK_A_ZOMBIE' : (r[30] ? 'SCARY_POTTER' : (r[31] ? 'WALLNUT_BOWLING' : null)),
      zombieCountDown: r[20], zombieCountDownStart: r[21],
      zombieHealthToNextWave: r[22], hugeWaveCountDown: r[23],
      // 下一只僵尸还有几秒（100 tick = 1 秒）。-1 表示不适用。
      nextZombieInSec: r[20] > 0 ? Math.round(r[20] / 100 * 10) / 10 : null,
      hugeWaveInSec: r[23] > 0 ? Math.round(r[23] / 100 * 10) / 10 : null,
    };
  }

  function cursor() {
    const r = call('_pvzp_cursor', 64);
    if (!r || r.length < 9) return null;
    return {
      cursorType: r[0], cursorName: CURSOR[r[0]] || ('CURSOR_' + r[0]),
      seed: r[1], seedName: SEED[r[1]] || null,
      imitater: r[2] < 0 ? null : (SEED[r[2]] || null),
      seedBankIndex: r[3],
      // 锤子状态。> 0 表示正在落下/冷却中。
      hammerDownCounter: r[4],
      isHammer: r[0] === 7,
      // **落点**：像素坐标 + 所在格子。
      // 砸僵尸用像素（直接对上 zombies() 里的 x/y）；砸罐子、铲植物用格子。
      x: r[5], y: r[6], col: r[7], row: r[8],
    };
  }

  function plants() {
    const r = call('_pvzp_plants', 4096);
    if (!r) return null;
    const out = [];
    for (let i = 0; i + 20 <= r.length; i += 20) {
      out.push({
        row: r[i], col: r[i + 1],
        seed: r[i + 2], seedName: SEED[r[i + 2]] || ('SEED_' + r[i + 2]),
        imitater: r[i + 3] < 0 ? null : r[i + 3],
        hp: r[i + 4], maxHp: r[i + 5],
        hpPct: r[i + 5] > 0 ? Math.round(100 * r[i + 4] / r[i + 5]) : 0,
        state: r[i + 6], subclass: r[i + 7], asleep: !!r[i + 8],
        x: r[i + 9], y: r[i + 10],
        stateCountdown: r[i + 11],
        launchCounter: r[i + 12], launchRate: r[i + 13],
        shooter: r[i + 13] > 0,
        beingEaten: r[i + 14] > 0, eatenCountdown: r[i + 14],
        disappearCountdown: r[i + 16], wakeUpCounter: r[i + 17],
        targetX: r[i + 18], targetY: r[i + 19],
      });
    }
    return out;
  }

  function zombies() {
    const r = call('_pvzp_zombies', 4096);
    if (!r) return null;
    const out = [];
    for (let i = 0; i + 32 <= r.length; i += 32) {
      const e = i;
      const x = r[e + 2];
      const bodyHp = r[e + 5], bodyMax = r[e + 6];
      const helmHp = r[e + 8], helmMax = r[e + 9];
      const shHp = r[e + 11], shMax = r[e + 12];
      const flyHp = r[e + 13], flyMax = r[e + 14];
      out.push({
        row: r[e],
        type: r[e + 1], typeName: ZOMBIE[r[e + 1]] || ('ZOMBIE_' + r[e + 1]),
        x: x, y: r[e + 3], altitude: r[e + 4] / 100,
        col: x >= 0 ? Math.floor(x / 80) : -1,
        hp: bodyHp, maxHp: bodyMax,
        hpPct: bodyMax > 0 ? Math.round(100 * bodyHp / bodyMax) : 0,
        helmType: r[e + 7], helmName: HELM[r[e + 7]] || null,
        helmHp: helmHp, helmMax: helmMax, helmPct: helmMax > 0 ? Math.round(100 * helmHp / helmMax) : 0,
        shieldType: r[e + 10], shieldName: SHIELD[r[e + 10]] || null,
        shieldHp: shHp, shieldMax: shMax, shieldPct: shMax > 0 ? Math.round(100 * shHp / shMax) : 0,
        flyingHp: flyHp, flyingMax: flyMax,
        phase: r[e + 15], velX: r[e + 16] / 100,
        eating: !!r[e + 17], fromWave: r[e + 18],
        hasHead: !!r[e + 19], hasArm: !!r[e + 20], hasObject: !!r[e + 21],
        inPool: !!r[e + 22], onHighGround: !!r[e + 23],
        chilled: r[e + 24], buttered: r[e + 25], iceTrapped: r[e + 26],
        mindControlled: !!r[e + 27], blowingAway: !!r[e + 28],
        hitUmbrella: !!r[e + 29], age: r[e + 30], droppedLoot: !!r[e + 31],
        armorLeft: helmHp + shHp + flyHp,
        totalHp: bodyHp + helmHp + shHp + flyHp,
        totalMax: bodyMax + helmMax + shMax + flyMax,
        // 血打光但 mDead 还没置位的僵尸仍会被列出来 —— 那是尸体，不是威胁。
        dying: (bodyHp + helmHp + shHp + flyHp) <= 0,
        danger: x < 120 ? 'CRITICAL' : (x < 300 ? 'CLOSE' : 'FAR'),
      });
    }
    return out;
  }

  // 每行离房子最近的那只僵尸（活着、最靠左）。决策真正要看的就是它。
  function threats() {
    const zs = zombies();
    if (!zs) return null;
    const byRow = new Map();
    for (const z of zs) {
      if (z.dying) continue;              // 血打光的算尸体，不当威胁
      const cur = byRow.get(z.row);
      if (!cur || z.x < cur.x) byRow.set(z.row, z);
    }
    const rows = [...byRow.keys()].sort((a, b) => a - b);
    const list = rows.map(r => byRow.get(r));
    list.sort((a, b) => a.x - b.x);
    return {
      nearest: list[0] || null,
      byRow: rows.map(r => {
        const z = byRow.get(r);
        return {
          row: r, type: z.typeName, x: z.x, col: z.col,
          hp: z.hp, maxHp: z.maxHp, hpPct: z.hpPct,
          armor: [
            z.helmType ? { kind: 'HELM', name: z.helmName, hp: z.helmHp, max: z.helmMax } : null,
            z.shieldType ? { kind: 'SHIELD', name: z.shieldName, hp: z.shieldHp, max: z.shieldMax } : null,
            z.flyingMax > 0 ? { kind: 'FLYING', name: 'BALLOON', hp: z.flyingHp, max: z.flyingMax } : null,
          ].filter(Boolean),
          armorLeft: z.armorLeft, totalHp: z.totalHp, totalMax: z.totalMax,
          eating: z.eating, chilled: z.chilled, danger: z.danger,
        };
      }),
    };
  }

  function cutscene() {
    const r = call('_pvzp_cutscene', 32);
    if (!r || r.length < 4) return null;
    return { time: r[0], seedChoosing: !!r[1], daveTalkIndex: r[2], daveTime: r[3] };
  }

  // 屏幕上正在播的公告（那行大字）。文字读不到，样式能读 —— HUGE_WAVE 就是大波预警。
  // 禅境花园。头 4 个 int：[盆数, 需要照顾的盆数, 水图标, 当前花园类型]，
  // 之后每盆 8 个 int。need 有四种（浇水/施肥/杀虫/放音乐），不是只有浇水。
  function zen() {
    const r = call('_pvzp_zen', 4096);
    if (!r || r.length < 4) return null;
    const pots = [];
    for (let i = 4; i + 8 <= r.length; i += 8) {
      pots.push({
        row: r[i], col: r[i + 1],
        seed: r[i + 2], seedName: SEED[r[i + 2]] || ('SEED_' + r[i + 2]),
        garden: r[i + 3], gardenName: GARDEN_TYPE[r[i + 3]] || null,
        age: r[i + 4], ageName: PLANT_AGE[r[i + 4]] || null,
        need: r[i + 5], needName: PLANT_NEED[r[i + 5]] || null,
        timesFed: r[i + 6], feedingsPerGrow: r[i + 7],
        feedingsLeft: Math.max(0, r[i + 7] - r[i + 6]),
      });
    }
    return {
      potCount: r[0], needCount: r[1], waterIcon: !!r[2],
      gardenType: r[3], gardenName: GARDEN_TYPE[r[3]] || null,
      needs: pots.filter(p => p.need !== 0),
      pots,
      tools: zenTools(),
    };
  }

  // 商店货架。**只读** —— 探针不会替调用方挑商品买。
  // 货位顺序与画面上一致（StoreScreen.cpp 的 gStoreItemSpots，4 页 × 8 格）。
  //
  // ⚠️ 单位：`mCoins` 内部是"角"，画面显示的是它的 10 倍
  //（LawnApp::GetMoneyString 里写着 `int aValue = theAmount * 10`）。
  // 所以这里 money/cost 一律给**画面上的美元值**，另外用 *Raw 保留内部值。
  const MONEY_SCALE = 10;
  function store() {
    const r = call('_pvzp_store', 512);
    if (!r || r.length < 4) return null;
    const spots = [];
    for (let i = 4; i + 6 <= r.length; i += 6) {
      const item = r[i];
      spots.push({
        item, itemName: item < 0 ? null : (STORE_ITEM[item] || ('ITEM_' + item)),
        note: STORE_ITEM_NOTE[item] || null,
        cost: r[i + 1] * MONEY_SCALE, costRaw: r[i + 1],
        soldOut: !!r[i + 2], unavailable: !!r[i + 3],
        comingSoon: !!r[i + 4], canAfford: !!r[i + 5],
        buyable: item >= 0 && !r[i + 2] && !r[i + 3] && !r[i + 4] && !!r[i + 5],
      });
    }
    return { page: r[0], pageCount: r[1],
             money: r[2] * MONEY_SCALE, moneyRaw: r[2],
             spots, forSale: spots.filter(s => s.item >= 0) };
  }

  // 花园工具栏的道具数量。画面上的 "xN" 就是这些 ——
  // 来源 PlayerInfo::mPurchases[item] - 1000（见 Board.cpp:6910 与 PlayerInfo.h:26）。
  function zenTools() {
    const r = call('_pvzp_zen_tools', 32);
    if (!r || r.length < 5) return null;
    return {
      fertilizer: r[0], bugSpray: r[1], chocolate: r[2], treeFood: r[3],
      goldWateringCan: !!r[4],
      // 需要施肥/杀虫时，先看有没有道具 —— 数量为 0 是做不了的（画面上那格会变灰）。
      canFertilize: r[0] > 0, canBugSpray: r[1] > 0,
    };
  }

  // 当前用户档案。名字写进 text 缓冲。
  function profile() {
    const M = mod();
    const ret = M._pvzp_profile(null, 64);
    if (ret < 3) return null;
    const b = M._pvzp_buf() >> 2;
    const r = i32().subarray(b, b + ret);
    return { name: readText(), level: r[1], money: r[2] * 10, moneyRaw: r[2] };
  }

  // 场上的罐子（砸罐子关）。zombies()/plants() 都看不到罐子，要靠这个。
  function pots() {
    const M = mod();
    const ret = M._pvzp_pots(null, 4096);
    if (ret < 1) return null;
    const b = M._pvzp_buf() >> 2;
    const r = i32().subarray(b, b + ret);
    const out = [];
    for (let i = 1; i + 4 <= r.length; i += 4) {
      out.push({ row: r[i], col: r[i + 1], x: r[i + 2], y: r[i + 3] });
    }
    return out;
  }

  function advice() {
    const r = call('_pvzp_advice', 16);
    if (!r || r.length < 4) return null;
    return {
      style: r[0], styleName: MESSAGE_STYLE[r[0]] || ('STYLE_' + r[0]),
      nextStyle: r[1], helpIndex: r[2], hasWidget: !!r[3],
      hugeWave: r[0] === 15,
    };
  }

  function coins() {
    const r = call('_pvzp_coins', 2048);
    if (!r) return null;
    const out = [];
    for (let i = 0; i + 5 <= r.length; i += 5) {
      out.push({
        type: r[i], typeName: COIN[r[i]] || ('COIN_' + r[i]),
        x: r[i + 1], y: r[i + 2],
        collecting: !!r[i + 3], disappearCounter: r[i + 4],
        isSun: r[i] >= 4 && r[i] <= 6,
        isMoney: r[i] >= 1 && r[i] <= 3,
        // 7 及以上都是奖励/奖品/道具（种子包、奖杯、铲子、图鉴、车钥匙、钱袋、巧克力…）。
        // 通关奖励属于这一类，而且**不捡走关卡不结算**。
        isAward: r[i] >= 7,
      });
    }
    return out;
  }

  // 小推车用掉后会从 DataArray 里整个消失，光看当前列表推不出"哪一行没保护了"。
  // 所以记住这一关见过哪些行；换关（ticks 归零或关卡号变了）就清空重记。
  let mowerRowsSeen = new Set();
  let lastLevelKey = null;

  function noteMowerRows(rows, boardInfo) {
    const key = boardInfo ? (boardInfo.level + ':' + boardInfo.mode) : null;
    const restarted = boardInfo && boardInfo.ticks < (noteMowerRows.lastTicks || 0);
    if (key !== lastLevelKey || restarted) { mowerRowsSeen = new Set(); lastLevelKey = key; }
    noteMowerRows.lastTicks = boardInfo ? boardInfo.ticks : 0;
    for (const r of rows) mowerRowsSeen.add(r);
  }

  function mowers() {
    const r = call('_pvzp_mowers', 256);
    if (!r) return null;
    const out = [];
    for (let i = 0; i + 3 <= r.length; i += 3) {
      const state = r[i + 1], dead = !!r[i + 2];
      out.push({
        row: r[i], state, stateName: MOWER_STATE[state] || ('STATE_' + state), dead,
        // 只有 READY 才是"还没用掉的保护"。TRIGGERED 是已经碾出去、
        // SQUISHED 是已经压扁 —— 这两种这一行已经没有保护了。
        usable: !dead && state === 1,
      });
    }
    noteMowerRows(out.map(m => m.row), board());
    return out;
  }

  function seedbank() {
    const r = call('_pvzp_seedbank', 256);
    if (!r) return null;
    const out = [];
    for (let i = 0; i + 8 <= r.length; i += 8) {
      const refreshing = !!r[i + 6];
      const active = !!r[i + 5];
      out.push({
        slot: r[i],
        seed: r[i + 1], seedName: SEED[r[i + 1]] || ('SEED_' + r[i + 1]),
        imitater: r[i + 2] < 0 ? null : r[i + 2],
        refreshCounter: r[i + 3], refreshTime: r[i + 4],
        active,
        // mRefreshing 是权威的"冷却中"标志；refreshCounter 只说明计时器走到哪了。
        refreshing,
        empty: r[i + 1] < 0,
        cost: r[i + 7] < 0 ? null : r[i + 7],   // 种下去要多少阳光（权威来源）
        ready: active && !refreshing && r[i + 1] >= 0,
        cooldownPct: r[i + 4] > 0 ? Math.min(100, Math.round(100 * r[i + 3] / r[i + 4])) : 0,
        // active && refreshing 是**不可能的**组合：SeedPacket::Update 里
        // `if (!mActive && mRefreshing)` 不成立，计数永远不走，卡就死在那儿了。
        // 游戏自身不会产生这个状态；探针早先的版本漏设 mActive 留下过这种卡。
        stuck: active && refreshing,
      });
    }
    return out;
  }

  function seedchooser() {
    const M = mod();
    const ret = M._pvzp_seedchooser(null, 4096);
    if (ret < 5) return null;
    const b = M._pvzp_buf() >> 2;
    const r = i32().subarray(b, b + ret);
    const numToChoose = r[0];
    const picks = [];
    for (let i = 5; i + 5 <= r.length; i += 5) {
      picks.push({
        index: r[i],
        seed: r[i + 1], seedName: SEED[r[i + 1]] || ('SEED_' + r[i + 1]),
        state: r[i + 2], stateName: CHOSEN_STATE[r[i + 2]] || ('STATE_' + r[i + 2]),
        inBank: r[i + 3],
        // 只认 SEED_IN_BANK(1) 才是"真的在卡槽里"。state 0 是正在飞过去的中间态，
        // 早期版本把它也算进去，结果 have=8 时 selected 报出 12 个。
        selected: r[i + 2] === 1,
        flying: r[i + 2] === 0,
        available: r[i + 2] === 2 || r[i + 2] === 3,
      });
    }
    const need = r[3] > 0 ? r[3] : numToChoose;
    return {
      need, have: r[1], inFlight: r[2], age: r[4],
      ready: need > 0 && r[1] === need,
      selected: picks.filter(p => p.selected).map(p => ({ seed: p.seed, seedName: p.seedName, slot: p.inBank })),
      available: picks.filter(p => p.available).map(p => ({ seed: p.seed, seedName: p.seedName })),
    };
  }

  // 读 pvzp_text() 里以 NUL 结尾的字符串
  function readText() {
    const M = mod();
    const ptr = M._pvzp_text();
    const u8 = new Uint8Array(wasmMemory.buffer);
    let end = ptr;
    while (u8[end] !== 0 && end - ptr < 8000) end++;
    return new TextDecoder().decode(u8.subarray(ptr, end));
  }

  // 已知的按钮 id。来自各自类的匿名枚举 —— 有名字就别让调用方看裸数字。
  // 商店的三个按钮全是导航，**没有一个是购买**：购买靠点击画出来的商品（坐标命中），
  // 探针不做坐标，所以结构上就没有购买通道。
  const DIALOG_BUTTON_NAMES = {
    4: { 100: 'BACK', 101: 'PREV', 102: 'NEXT' },   // StoreScreen_Back/Prev/Next
  };
  const GENERIC_BUTTON_NAMES = { 1000: 'OK_OR_YES', 1001: 'CANCEL_OR_NO' };

  function dialogButtons(id) {
    const M = mod();
    const n = M._pvzp_dialog_buttons(id, null, 64);
    if (n <= 0) return [];
    const b = M._pvzp_buf() >> 2;
    const raw = i32().subarray(b, b + n);
    const labels = readText().split('\n');
    const out = [];
    const named = DIALOG_BUTTON_NAMES[id] || {};
    for (let i = 0, k = 0; i + 2 <= raw.length; i += 2, k++) {
      const bid = raw[i];
      const label = labels[k] || '';
      out.push({
        id: bid,
        label,
        name: label || named[bid] || GENERIC_BUTTON_NAMES[bid] || null,
      });
    }
    return out;
  }

  function dialogs() {
    // Reading one dialog's buttons reuses the native buffer for later dialog IDs.
    const r = call('_pvzp_dialogs', 512)?.slice();
    if (!r) return null;
    const out = [];
    const M = mod();
    for (let i = 0; i + 2 <= r.length; i += 2) {
      const id = r[i];
      // 先取文字，再取按钮 —— 两者共用 pvzp_text()，顺序反了文字会被覆盖
      const t = text(M._pvzp_dialog_text, id);
      out.push({ dialogId: id, name: DIALOG[id] || ('DIALOG_' + id),
                 meaning: DIALOG_MEANING[id] || null,
                 widgets: r[i + 1], text: t, buttons: dialogButtons(id) });
    }
    return out;
  }

  // 当前可做的动作。把"现在能干什么"直接给出来，避免调用方自己去推断界面状态。
  function actions() {
    const M = mod();
    if (!isReady()) return [{ type: 'wait', why: 'wasm 未就绪' }];
    const s = M._pvzp_screen();
    const acts = [];
    const ws = worldState();
    // 世界状态放在最前面，任何时候都明确告诉调用方"时间在不在走"
    if (ws === 'FROZEN')
      acts.push({ type: 'WORLD_FROZEN', hint: '世界已冻结，时间不走。要让时间流逝用 await PVZ.run(秒)。' });
    else if (ws === 'RUNNING')
      acts.push({ type: 'WORLD_RUNNING', hint: '世界正在运行，时间在流逝。' });
    if (s === 2) {
      const dl = dialogs() || [];
      for (const d of dl) {
        const bs = d.buttons || [];
        acts.push({
          type: 'chooseButton', dialogId: d.dialogId, name: d.name, text: d.text, buttons: bs,
          hint: '弹窗由你决定：用 PVZ.pressDialog(' + d.dialogId + ', buttonId)，'
              + '可选 ' + (bs.length ? bs.map(b => `${b.name || b.id}=${b.id}`).join(' / ') : '(未取到按钮)')
              + '。advance() 不会替你按。',
        });
        // 4 = DIALOG_STORE。购买花的是玩家真实的钱，且不可逆。
        // 商店里商品是画出来靠坐标命中的，不是按钮 —— 探针在结构上就没有购买通道，
        // 这里再明确警示一次：不要自作主张买，把货架报给用户由用户决定。
        if (d.dialogId === 4) {
          const sh = store();
          acts.push({
            type: 'WARNING_SHOP',
            hint: '这是戴夫商店。购买会花掉玩家真实的钱且不可逆 —— '
                + '不要自作主张购买，应把货架内容报给用户、由用户决定。'
                + '要买必须用 PVZ.storeBuy(storeItem) 明确指定商品，探针绝不代挑。',
            page: sh ? `${sh.page + 1}/${sh.pageCount}` : null,
            money: sh ? sh.money : null,
            shelf: sh ? sh.forSale.map(s => `${s.itemName}=${s.item} $${s.cost}`
                + (s.soldOut ? '(售罄)' : (s.unavailable ? '(不可用)' : (s.canAfford ? '' : '(买不起)')))) : null,
          });
        }
      }
      // 30 = DIALOG_CREATEUSER，33 = DIALOG_CREATEUSERERROR（名字为空时弹的那个）
      if (dl.some(d => d.dialogId === 30 || d.dialogId === 33)) {
        acts.push({ type: 'setName', hint: '这是输入名字的弹窗：先 PVZ.setName("名字")，再 PVZ.pressDialog(该 id, 按钮id)' });
      }
      return acts;
    }
    if (s === 1) {
      acts.push({ type: 'advance', hint: '标题页，按 CLICK TO START' });
      return acts;
    }
    if (s === 9) {
      acts.push({ type: 'menu', hint: '主菜单，用 PVZ.menuPress(id) 选一项', items: MENU_ITEMS });
      acts.push({ type: 'advance', hint: '按「冒险模式」' });
      return acts;
    }
    if (s === 10) {
      acts.push({ type: 'advance', hint: '过场动画（戴夫讲话），按一下跳过', cutscene: cutscene() });
      return acts;
    }
    if (s === 3) {
      const ch = seedchooser();
      const need = ch ? ch.need - ch.have : 0;
      acts.push({
        type: 'chooseSeeds', chooser: ch,
        hint: ch && !ch.ready
          ? `还需要选 ${need} 张（已选 ${ch.have} / 共需 ${ch.need}）。用 PVZ.pickSeed(seedType) 选，`
            + `可用：${ch.available.slice(0, 12).map(a => a.seedName).join(' ')}`
          : "已选够，调 PVZ.startLevel() 开打",
      });
      if (ch && ch.ready) acts.push({ type: 'advance', hint: "按 LET'S ROCK" });
      return acts;
    }
    if (s === 4) {
      // 花园类模式不是打仗：不该报波次、僵尸、"补防哪一行"
      const md = M._pvzp_mode();
      if (md === MODE_ZEN_GARDEN || md === MODE_TREE_OF_WISDOM) {
        const b = board() || {};
        const z = zen();
        acts.push({
          type: 'garden',
          modeName: MODE[md], gardenName: z ? z.gardenName : null,
          potCount: z ? z.potCount : null, needCount: z ? z.needCount : null,
          hint: md === MODE_ZEN_GARDEN
            ? '这里是禅境花园，不是关卡 —— 没有僵尸也没有波次。'
            : '这里是智慧树，不是关卡。',
          sun: b.sun,
        });
        if (z && z.needCount > 0) {
          acts.push({
            type: 'zenFulfill',
            needs: z.needs.map(p => `${p.seedName}@r${p.row}c${p.col}:${p.needName}`),
            tools: z.tools,
            hint: `有 ${z.needCount} 盆需要照顾（浇水/施肥/杀虫/放音乐之一），调 PVZ.zenFulfill()。`
                + (z.tools ? ` 道具：肥料 x${z.tools.fertilizer}、杀虫剂 x${z.tools.bugSpray}。` : ''),
          });
        }
        return acts;
      }
      const b = board() || {};
      const th = threats();
      const cs = coins() || [];
      const suns = cs.filter(c => c.isSun && !c.collecting);
      acts.push({ type: 'play', sun: b.sun, wave: b.wave, wavesTotal: b.wavesTotal, frozen: !!b.paused });
      // 屏幕上的公告：大波预警必须显式说出来，否则智能体以为现在是平静期
      const adv = advice();
      if (adv && adv.hugeWave) {
        acts.push({ type: 'WARNING_HUGE_WAVE',
                    hint: '屏幕上正在播「A HUGE WAVE OF ZOMBIES IS APPROACHING!」——大波僵尸潮要来，优先补防。' });
      } else if (adv && adv.hasWidget && adv.style) {
        acts.push({ type: 'advice', styleName: adv.styleName, hint: `屏幕上有一行公告（样式 ${adv.styleName}）` });
      }
      const money = cs.filter(c => c.isMoney && !c.collecting);
      if (money.length) {
        acts.push({
          type: 'collectCoins', count: money.length, auto: autoCoins,
          hint: autoCoins ? `${money.length} 个金钱/钻石，自动收集已开` : `${money.length} 个金钱/钻石待收，调 PVZ.collectCoins()`,
        });
      }
      // 奖励掉在地上不捡走，关卡就永远不结算 —— 必须显式说出来。
      const awards = cs.filter(c => c.isAward && !c.collecting);
      if (awards.length) {
        acts.push({
          type: 'collectAward', count: awards.length, auto: autoAwards,
          names: awards.map(c => c.typeName),
          hint: `场上有奖励（${awards.map(c => c.typeName).join('、')}）。`
              + '**通关奖励不捡走关卡不会结算** —— 用 PVZ.collectAwards() 收掉。',
        });
      }
      if (suns.length) {
        acts.push({
          type: 'collectSun', count: suns.length, auto: autoSun,
          hint: autoSun ? `${suns.length} 个阳光，自动收集已开` : `${suns.length} 个阳光待收，调 PVZ.collectSun()`,
        });
      }
      // ── 锤僵尸关（冒险 2-5）：玩法是"僵尸冒头 → 砸"，**不是种植**。
      // 这一关给 plant 建议是**有害的**：阳光 0、没有卡槽 UI，智能体会照做出白工。
      // 见 API缺口-锤僵尸关无入口.md。
      if (b.whackAZombie) {
        const zs = zombies() || [];
        acts.push({
          type: 'whackMode',
          zombies: zs.filter(z => !z.dying).map(z => ({ row: z.row, x: z.x, y: z.y, typeName: z.typeName, hp: z.hp })),
          hint: '**锤僵尸关**：用 PVZ.whack(zombie.x, zombie.y) 砸，不是种植。'
              + '（坐标直接用 zombies() 里的 x/y，游戏内部按 (x, y-20) 半径 45 判定。）'
              + '⚠️ 世界冻结时僵尸**不会从墓碑里钻出来** —— 先用 await PVZ.run(秒) 让它们冒头再砸。',
        });
        return acts;
      }
      // ── 砸罐子关：敲罐子，也不是种植（但罐子会藏植物/僵尸）
      if (b.scaryPotter) {
        const ps = pots() || [];
        acts.push({
          type: 'scaryPotterMode',
          pots: ps,
          hint: '**砸罐子关**：用 PVZ.breakPot(row, col) 敲罐子（列表见 pots）。'
              + '罐子里可能是植物、僵尸或阳光。',
        });
        return acts;
      }
      if (th && th.nearest) acts.push({ type: 'nearestThreat', threat: th.nearest });
      // 只列**现在真能种**的卡（冷却中/卡死的卡不给，免得智能体白决策一次）；
      // 并且带上价格与买不买得起 —— 少了这两个数，智能体还得自己去猜。
      // **传送带关卡不花阳光**："买不起"在那时是假信号，必须按 0 价算。
      const conv = !!b.conveyorBelt;
      const plantable = [];
      for (const sb of (seedbank() || [])) {
        if (!sb.ready || sb.seed < 0) continue;
        const cost = (sb.cost === undefined || sb.cost < 0) ? null : sb.cost;
        const item = { type: 'plant', seed: sb.seed, seedName: sb.seedName, slot: sb.slot,
                       cost: conv ? 0 : cost,
                       affordable: conv ? true : (cost === null ? null : b.sun >= cost),
                       free: conv };
        plantable.push(item);
        acts.push(item);
      }
      if (conv) {
        acts.push({ type: 'conveyorBelt',
                    hint: '这是传送带关卡：卡是传送带送的，**种下去不花阳光**，不用管阳光够不够。' });
      } else if (plantable.length && !plantable.some(p => p.affordable)) {
        acts.push({ type: 'noAffordableCard', sun: b.sun,
                    hint: `阳光 ${b.sun}，当前可用的卡一张都买不起，先等阳光。` });
      }
      const mow = mowers() || [];
      // 只把"还没用掉的保护"算作安全行。已经触发/压扁的不算。
      // unprotectedRows：用"这一关见过的行 ∪ 正在使用的行（有植物或僵尸）"减去安全行。
      // 为什么不能只看小推车列表：用掉的小推车会从 DataArray 里整个消失，
      // 而且如果它在我开始记录之前就没了，光靠记忆也救不回来。所以并上正在使用的行。
      const safe = mow.filter(m => m.usable).map(m => m.row);
      const rowsInPlay = new Set(mowerRowsSeen);
      for (const p of (plants() || [])) rowsInPlay.add(p.row);
      for (const z of (zombies() || [])) rowsInPlay.add(z.row);
      acts.push({
        type: 'safeRows', rows: safe,
        unprotectedRows: [...rowsInPlay].filter(r => safe.indexOf(r) < 0).sort((a, b) => a - b),
      });
      return acts;
    }
    acts.push({ type: 'screen', screenName: SCREEN[s] || s });
    return acts;
  }

  window.PVZ = {
    SEED, ZOMBIE, SCENE, SCREEN, REASON, CURSOR, ID_OK, ID_CANCEL,
    isReady, abi,
    waitReady(timeoutMs) {
      const limit = timeoutMs || 120000;
      const t0 = Date.now();
      return new Promise((resolve, reject) => {
        const tick = () => {
          if (isReady()) return resolve(true);
          if (Date.now() - t0 > limit) return reject(new Error('wasm 探针未在超时内就绪'));
          setTimeout(tick, 200);
        };
        tick();
      });
    },
    scene() { return isReady() ? mod()._pvzp_scene() : -1; },
    sceneName() { const s = this.scene(); return SCENE[s] || ('SCENE_' + s); },
    screen() { return isReady() ? mod()._pvzp_screen() : 0; },
    // 花园类模式虽然也是 Board + SCENE_PLAYING，但它不是"打仗"。
    // 不区分的话智能体会以为自己在关卡里、去找僵尸和波次。
    screenName() {
      const s = this.screen();
      if (s === 4) {
        const m = this.mode();
        if (m === MODE_ZEN_GARDEN) return 'ZEN_GARDEN';
        if (m === MODE_TREE_OF_WISDOM) return 'TREE_OF_WISDOM';
      }
      return SCREEN[s] || ('SCREEN_' + s);
    },
    // 推进当前界面（标题页/过场/选卡/主菜单）。
    // **弹窗一律不动**：那是要做决策的地方，必须由调用方显式调 pressDialog。
    // （教训：之前这里会替调用方按一个按钮，结果选卡时"你没选产阳光的植物"的警告被按下确定、
    //   于是硬开局 —— 替人做决策会把真问题盖掉。）
    advance() {
      if (!isReady()) return null;
      if (mod()._pvzp_screen() === 2) return null;
      const r = mod()._pvzp_advance();
      afterAction();
      return r >= 0 ? (SCREEN[r] || ('SCREEN_' + r)) : null;
    },
    mode() { return isReady() ? mod()._pvzp_mode() : -1; },
    level() { return isReady() ? mod()._pvzp_level() : -1; },
    board, cursor, plants, zombies, mowers, seedbank, seedchooser, dialogs, actions, worldState,
    threats, cutscene, advice, profile, pots, MESSAGE_STYLE, TUTOR_STATE, zen, zenTools, store, PLANT_NEED, PLANT_AGE, GARDEN_TYPE, STORE_ITEM,
    HELM, SHIELD, MOWER_STATE,
    dialogText(id) { return text(mod()._pvzp_dialog_text, id); },
    canPlant(row, col, seed) {
      const r = mod()._pvzp_can_plant(row, col, seed);
      return { ok: r === 0, reason: r, reasonName: REASON[r] || ('REASON_' + r) };
    },
    // 铲掉某格的植物。0 成功；-2 那格没有植物。
    // 走游戏自己的路径：mPlantsShoveled++ → Plant::Die() → 香蒲补睡莲 → 教学迁移。
    shovel(row, col) {
      const r = mod()._pvzp_shovel(row, col);
      afterAction();
      if (r === 0) return { ok: true };
      if (r === -2) return { ok: false, code: -2, why: '那格没有植物' };
      return { ok: false, code: r };
    },
    // 挥锤子砸僵尸（冒险 2-5「锤僵尸」关）。
    // **x/y 是游戏像素坐标，直接喂 zombies() 里的 x/y** —— 不用猜屏幕像素。
    // 游戏内部按 (x, y-20) 为心、半径 45 的圆找最上层僵尸：
    // 有头盔的敲头盔（900 伤害），没头盔的直接 DieWithLoot。
    whack(x, y) {
      const r = mod()._pvzp_whack(Math.round(x), Math.round(y));
      afterAction();
      if (r === 0) return { ok: true };
      if (r === -2) return { ok: false, code: -2, why: '这一关不是锤僵尸关' };
      return { ok: false, code: r };
    },
    // 按格子砸罐子（砸罐子关）。-2 那格没有罐子。
    breakPot(row, col) {
      const r = mod()._pvzp_break_pot(row, col);
      afterAction();
      if (r === 0) return { ok: true };
      if (r === -2) return { ok: false, code: -2, why: '那格没有罐子' };
      return { ok: false, code: r };
    },
    // 场上的罐子列表
    pots,
    plant(row, col, seed, imitater) {
      const r = mod()._pvzp_plant(row, col, seed, imitater || -1);
      afterAction();
      if (r === 0) return { ok: true };
      if (r === -3) return { ok: false, code: -3, why: '阳光不够' };   // 传送带关不会走到这里
      if (r === -5) return { ok: false, code: -5, why: '这张卡正在冷却，游戏里也点不动' };
      if (r === -4) return { ok: false, code: -4, why: 'AddPlant 返回空' };
      const reason = r <= -100 ? -100 - r : null;
      return { ok: false, code: r, reason, reasonName: reason !== null ? (REASON[reason] || reason) : null };
    },
    startLevel() {
      const r = mod()._pvzp_start_level();
      const why = r === -2 ? '卡没选够，游戏不允许开打'
        : (r === -1 ? '当前不在选卡界面' : null);
      return { ok: r === 0, code: r, why };
    },
    // 买一件。**必须明确给出 storeItem 编号** —— 探针绝不代挑。售罄/钱不够会被拒。
    storeBuy(item) { const r = mod()._pvzp_store_buy(item); afterAction(); return { ok: r === 0, code: r }; },
    zenFulfill() { const r = mod()._pvzp_zen_fulfill(); afterAction(); return { ok: r >= 0, count: r }; },
    menuPress(id) { const r = mod()._pvzp_menu_press(id); afterAction(); return r; },
    MENU_ITEMS, COIN, CHOSEN_STATE, DIALOG, DIALOG_MEANING, MODE, BACKGROUND, MODE_ZEN_GARDEN, MODE_TREE_OF_WISDOM,
    // 冻结世界让智能体思考。不弹暂停框。
    freeze(on) { const r = mod()._pvzp_freeze(on ? 1 : 0); return { ok: r >= 0, frozen: r === 1 }; },
    // 「执行完就冻结」状态位。不传参=读；默认 true。
    // 开着的时候，每个改状态的动作结束后都会重新冻结，智能体可以慢慢想。
    autoFreeze(on) {
      if (on === undefined) return autoFreeze;
      autoFreeze = !!on;
      if (autoFreeze) afterAction();
      return autoFreeze;
    },
    // 让世界真的走一段时间，然后停下并返回快照。这是唯一该让时间流逝的入口。
    async run(seconds) {
      const wasAuto = autoFreeze;
      autoFreeze = false;
      if (inBattlefield()) mod()._pvzp_freeze(0);
      await new Promise(r => setTimeout(r, Math.max(0, seconds) * 1000));
      autoFreeze = wasAuto;
      if (autoFreeze && inBattlefield()) mod()._pvzp_freeze(1);
      return this.snapshot();
    },
    // 收阳光 / 收金钱钻石 / 收奖励奖品 / 收走一切可收的。返回收掉的个数。
    collectSun() { return mod()._pvzp_collect(1); },
    collectCoins() { return mod()._pvzp_collect(2); },
    collectAwards() { return mod()._pvzp_collect(3); },
    collectAll() { return mod()._pvzp_collect(0); },
    // 自动收奖励/奖品的状态位。**默认开** —— 通关奖励不捡走，关卡不会结算。
    autoCollectAwards(on) {
      if (on === undefined) return autoAwards;
      autoAwards = !!on;
      if (autoAwards) ensureAutoSunTimer();
      return autoAwards;
    },
    // 自动收金钱与钻石的状态位。默认开。
    autoCollectCoins(on) {
      if (on === undefined) return autoCoins;
      autoCoins = !!on;
      if (autoCoins) ensureAutoSunTimer();
      return autoCoins;
    },
    // 自动收阳光状态位。不传参=读当前值；传 true/false=设置。默认 true。
    autoCollectSun(on) {
      if (on === undefined)
        return autoSun;
      autoSun = !!on;
      if (autoSun)
        ensureAutoSunTimer();
      return autoSun;
    },
    coins,
    crazyDave() { return mod()._pvzp_crazydave(); },
    // 回主菜单，走游戏自己的干净退出路径（DoBackToMain）。
    // 重开关卡的完整路径是：backToMain() → menuPress(100) → 弹窗选 Restart Level。
    // 不要直接调确认对话框的回调去重开 —— 会留下不一致状态。
    backToMain() {
      const r = mod()._pvzp_back_to_main();
      afterAction();
      return { ok: r === 0, code: r };
    },
    // 新建用户档案（开新档）。走游戏自己的 DoCreateUserDialog → SetName → FinishCreateUserDialog。
    // 成功会建档、写盘、并把当前档切过去。名字冲突返回 {ok:false, code:-3}。
    newUser(name) {
      const M = mod();
      // const char* 参数要先在 wasm 内存里落字节（和 setName 一样走探针缓冲区）。
      const ptr = M._pvzp_buf();
      const bytes = new TextEncoder().encode(String(name) + '\0');
      new Uint8Array(wasmMemory.buffer, ptr, bytes.length).set(bytes);
      const r = M._pvzp_new_user(ptr);
      afterAction();
      return { ok: r === 0, code: r };
    },
    profile() { return profile(); },
    // 关卡结算界面。**不自动按** —— 和弹窗一样由调用方决定（继续下一关 / 回主菜单）。
    award() { return mod()._pvzp_award() === 1; },
    awardStart() { const r = mod()._pvzp_award_start(); afterAction(); return { ok: r === 0, code: r }; },
    // 切换到已存在的用户档案。不存在返回 {ok:false, code:-2}。会写注册表，重载后仍生效。
    useUser(name) {
      const M = mod();
      const ptr = M._pvzp_buf();
      const bytes = new TextEncoder().encode(String(name) + '\0');
      new Uint8Array(wasmMemory.buffer, ptr, bytes.length).set(bytes);
      const r = M._pvzp_use_user(ptr);
      afterAction();
      return { ok: r === 0, code: r };
    },
    // 选卡：把某个种子从待选区放进卡槽 / 拿掉。返回放进后的已选数量。
    pickSeed(seedType) { const r = mod()._pvzp_pick_seed(seedType); afterAction(); return r; },
    unpickSeed(seedType) { const r = mod()._pvzp_unpick_seed(seedType); afterAction(); return r; },
    // 给「新建用户 / 重命名」弹窗填名字。返回 1 新建 2 重命名 0 当前没有这种弹窗。
    setName(name) {
      const M = mod();
      const ptr = M._pvzp_buf();
      const bytes = new TextEncoder().encode(String(name) + '\0');
      new Uint8Array(wasmMemory.buffer, ptr, bytes.length).set(bytes);
      return M._pvzp_set_name(ptr);
    },
    pressDialog(dialogId, buttonId) { const r = mod()._pvzp_dialog_depress(dialogId, buttonId); afterAction(); return r; },
    snapshot() {
      return {
        abi: abi(), ready: isReady() ? mod()._pvzp_ready() : 0,
        worldState: worldState(), frozen: (function () { const b = board(); return b ? !!b.paused : null; })(),
        screen: this.screen(), screenName: this.screenName(),
        scene: this.scene(), sceneName: this.sceneName(), mode: this.mode(), level: this.level(),
        board: board(), cursor: cursor(), plants: plants(), zombies: zombies(),
        mowers: mowers(), seedbank: seedbank(), seedchooser: seedchooser(), dialogs: dialogs(),
        threats: threats(), cutscene: cutscene(), advice: advice(), profile: profile(), pots: pots(), zen: zen(), store: store(),
        awardScreen: isReady() ? mod()._pvzp_award() === 1 : false,
        autoCollectSun: autoSun, autoCollectCoins: autoCoins, autoCollectAwards: autoAwards, worldState: worldState(),
        actions: actions(),
      };
    },
  };

  // 默认开启：接口一加载就开始自动收阳光
  ensureAutoSunTimer();
})();
