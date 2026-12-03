(() => {
  'use strict';

  const ABI = 31;
  const DEFAULT_PLAYER = 'DeepSeek';
  const STARTUP_TIMEOUT_MS = 90_000;
  const ADVENTURE_TRANSITION_TIMEOUT_MS = 12_000;
  const EM_TIMING_SETTIMEOUT = 0;
  const FRAME_INTERVAL_MS = 1_000 / 60;
  const ADVENTURE = 100;
  const ADVENTURE_MODE = 0;
  const ADVENTURE_DIALOGUE_LEVELS = new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 25, 31, 35, 40, 41, 45, 50]);
  const BOSS_VULNERABLE_PHASES = new Set([87, 88, 89]);
  const DAVE_INTRO_DIALOGUE_TIME = 2750;
  const MAX_URGENT_SWINGS = 8;
  const POOL_ROWS = [2, 3];
  const REAR_COLUMNS = [0, 1, 2];
  const PEASHOOTER = 0;
  const SUNFLOWER = 1;
  const WALLNUT = 3;
  const LILYPAD = 16;
  const SQUASH = 17;
  const TANGLEKELP = 19;
  const FOOTBALL_HOUSE_EDGE_X = -175;
  const FOOTBALL_FUSE_TRAVEL = 55; // Conservative travel allowance during the 100-tick fuse.
  const DOOM_BLAST = { seed: 15, radius: 250, rowRange: 3, rowHeight: 100, hitboxLeft: 50, hitboxRight: 107, fuseTravel: FOOTBALL_FUSE_TRAVEL };
  const POOL_CHERRY_BLAST = { seed: 2, radius: 115, rowRange: 1, rowHeight: 85, hitboxLeft: 36, hitboxRight: 78, fuseTravel: 35 };
  const SNORKEL_CHERRY_BLAST = { ...POOL_CHERRY_BLAST, hitboxLeft: 12, hitboxRight: 74, fuseTravel: 40, snorkel: true };
  const LOST_BOARD = 2;
  const CREATE_USER = 30;
  const CONTINUE_GAME = 37;
  const RESTART_CONFIRM = 39;
  const OK_BUTTON = 1000;
  const SHOVEL_TUTORIAL_STATES = new Set(['SHOVEL_PICKUP', 'SHOVEL_DIG', 'SHOVEL_KEEP_DIGGING']);
  const DAYTIME_BACKGROUNDS = new Set(['1_DAY', '3_POOL', '5_ROOF']);
  const NIGHT_PLANTS = new Set([
    'PUFFSHROOM', 'SEASHROOM', 'SUNSHROOM', 'FUMESHROOM', 'HYPNOSHROOM', 'DOOMSHROOM',
    'ICESHROOM', 'MAGNETSHROOM', 'SCAREDYSHROOM', 'GLOOMSHROOM',
  ]);
  const FORWARD_PEA_SHOOTERS = new Set(['PEASHOOTER', 'SNOWPEA', 'REPEATER', 'GATLINGPEA']);
  const BLOCKERS = new Set(['WALLNUT', 'TALLNUT']);
  const STANDARD_ZOMBIE_HITBOX = new Set(['NORMAL', 'FLAG', 'TRAFFIC_CONE', 'PAIL', 'POLEVAULTER']);
  const POLEVAULTER_PRE_VAULT = 11;
  const POLEVAULTER_IN_VAULT = 12;
  const DEAD_ZOMBIE_PHASES = new Set([1, 2, 3]); // Dying, burned, mowered.
  const DIALOG_BUTTONS = new Map([
    [19, [1000, 'Resume the paused level.']],
    [28, [1001, 'Cancel the seed warning and return to seed selection.']],
    [CONTINUE_GAME, [0, 'Continue the saved adventure level.']],
  ]);
  const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const waitCommand = { action: 'wait', args: [1], description: 'Wait for the current animation.' };
  const battleWait = { action: 'wait', args: [0.5], description: 'Check again in half a second. The battle keeps running.' };
  const hammerWait = { action: 'wait', args: [0.15], description: 'Check again for newly emerged zombies.' };
  const USABLE_SEED_PACKET = 16;
  const VASE_FINAL_AWARD_TYPES = new Set([7, 18]); // New seed on the first run, money bag on a replay.
  const POT_SEED_CURSOR = 'PLANT_FROM_USABLE_COIN';
  const VASE_DAVE_COUNTER = 100;

  let executing = false;
  let missingProfileName;
  let pendingPot;
  let pausedVaseAwards = false;
  let vaseFinalAward = false;

  function nativeBusy() {
    return globalThis.Asyncify?.currData != null;
  }

  async function settleNative() {
    const deadline = Date.now() + ADVENTURE_TRANSITION_TIMEOUT_MS;
    while (nativeBusy()) {
      if (Date.now() >= deadline) throw new Error('等待游戏原生操作完成超时。');
      await wait(40);
    }
  }

  function getGame() {
    const game = globalThis.PVZ;
    if (!game?.isReady() || game.screen() === 0) return null;
    if (game.abi() !== ABI) throw new Error(`需要 PvZ 探针 ABI ${ABI}，实际为 ${game.abi()}。`);
    return game;
  }

  function useTimerForGameUpdates() {
    const loop = globalThis.MainLoop;
    if (!loop?.func || !loop.scheduler) return false;
    const setTiming = globalThis._emscripten_set_main_loop_timing;
    if (typeof setTiming !== 'function') throw new Error('游戏运行时缺少主循环计时接口。');

    // Invalidate the pending display frame before scheduling the loop independently of it.
    loop.pause();
    setTiming(EM_TIMING_SETTIMEOUT, FRAME_INTERVAL_MS);
    loop.resume();
    return true;
  }

  async function ready() {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const game = nativeBusy() ? null : getGame();
      if (game && useTimerForGameUpdates()) {
        game.autoFreeze(false);
        game.autoCollectSun(true);
        return ABI;
      }
      const status = globalThis.document?.getElementById('loading-drop-zone');
      if (status?.classList.contains('has-error')) throw new Error(status.textContent);
      await wait(200);
    }
    throw new Error('游戏启动超时，未进入 PvZ 标题或菜单界面。');
  }

  function validatePlayerName(playerName) {
    if (typeof playerName !== 'string' || !/^(?=.{1,12}$)[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/.test(playerName)) {
      throw new TypeError('游戏档案名称需为 1–12 个字母、数字或单个分隔空格。');
    }
  }

  function plantCommands(game, snapshot, add, laneLimits, poolLanes) {
    const seedbank = snapshot.seedbank ?? [];
    const sleepWithoutCoffee = DAYTIME_BACKGROUNDS.has(snapshot.board.backgroundName) &&
      !snapshot.board.conveyorBelt && !seedbank.some(card => !card.empty && card.seedName === 'INSTANT_COFFEE');
    const affordableCards = seedbank.filter(card =>
      card.ready && card.imitater === null &&
      !(sleepWithoutCoffee && NIGHT_PLANTS.has(card.seedName)) &&
      (snapshot.board.conveyorBelt || (card.cost !== null && card.cost <= snapshot.board.sun)));
    const poolSupport = new Map();
    if (poolLanes && seedbank.some(card => FORWARD_PEA_SHOOTERS.has(card.seedName))) {
      for (const { row, openPadCols, peaCols } of poolLanes) {
        if (peaCols.length) continue;
        // Leave a shooting site and prioritize the first shooter in each water lane.
        const needsPad = openPadCols.length === 0;
        poolSupport.set(row, {
          needsPad,
          hasRearPadSite: needsPad && REAR_COLUMNS.some(col => game.canPlant(row, col, LILYPAD).ok),
          reservedCol: openPadCols.length === 1 ? openPadCols[0] : undefined,
        });
      }
    }

    // The probe's AddPlant path does not remove the old shell when First Aid permits replacing it.
    const protectedCells = snapshot.board.modeName === 'ADVENTURE' &&
      [40, 45].includes(snapshot.board.level) && snapshot.board.conveyorBelt
      ? new Set((snapshot.plants ?? []).filter(plant => plant.seedName === 'PUMPKINSHELL')
        .map(plant => `${plant.row},${plant.col}`)) : undefined;
    const offered = new Set();
    for (const card of affordableCards) {
      if (offered.has(card.seed)) continue;
      offered.add(card.seed);
      const cost = snapshot.board.conveyorBelt ? 0 : card.cost;
      for (let row = 0; row < 6; row++) {
        const limit = laneLimits?.get(row);
        const support = poolSupport.get(row);
        for (let col = 0; col < 9; col++) {
          if (card.seedName === 'PUMPKINSHELL' && protectedCells?.has(`${row},${col}`)) continue;
          if (card.seed === LILYPAD && poolSupport.size &&
              (!support?.needsPad || (support.hasRearPadSite && !REAR_COLUMNS.includes(col)))) continue;
          if (card.seedName === 'SUNFLOWER' && col === support?.reservedCol) continue;
          if (limit && ((card.seedName === 'SUNFLOWER' && col === limit.reservedCol) ||
              (FORWARD_PEA_SHOOTERS.has(card.seedName) && col > limit.peaMaxCol) ||
              (BLOCKERS.has(card.seedName) && col > limit.blockerMaxCol))) continue;
          if (game.canPlant(row, col, card.seed).ok) {
            add('plant', [row, col, card.seed], `${card.seedName} at row ${row}, col ${col}, ${cost} sun`);
          }
        }
      }
    }
  }

  function seedChoices(snapshot, chooser) {
    const level = snapshot.profile?.level ?? 0;
    // ABI 31 reports locked cards as available. Derive normal adventure unlocks from the level.
    const sublevel = (level - 1) % 10 + 1;
    const unlocked = Math.min(40, Math.floor((level - 1) / 10) * 8 + sublevel -
      (sublevel === 10 ? 2 : sublevel >= 5 ? 1 : 0));
    const available = chooser.available.filter(card => card.seed >= 0 && card.seed < unlocked);
    if (!DAYTIME_BACKGROUNDS.has(snapshot.board?.backgroundName)) return { available, ready: chooser.ready };

    const allCards = chooser.selected.concat(available);
    if (allCards.some(card => card.seedName === 'INSTANT_COFFEE')) return { available, ready: chooser.ready };
    const useful = card => !NIGHT_PLANTS.has(card.seedName) &&
      (snapshot.board.backgroundName !== '3_POOL' || card.seedName !== 'GRAVEBUSTER');
    if (allCards.filter(useful).length < chooser.need) return { available, ready: chooser.ready };
    return { available: available.filter(useful), ready: chooser.ready && chooser.selected.every(useful) };
  }

  function isLiveZombie(zombie) {
    return !zombie.dying && !zombie.mindControlled && !DEAD_ZOMBIE_PHASES.has(zombie.phase);
  }

  function whackTargets(snapshot) {
    const targets = new Map();
    for (const zombie of snapshot.zombies ?? []) {
      if (!isLiveZombie(zombie)) continue;
      const closest = targets.get(zombie.row);
      if (!closest || zombie.x < closest.x) targets.set(zombie.row, zombie);
    }
    return targets;
  }

  function zombieHealth(zombies) {
    return (zombies ?? []).reduce((total, zombie) => total + Math.max(0, zombie.totalHp), 0);
  }

  function urgentWhackTarget(zombies) {
    let closest;
    for (const zombie of zombies ?? []) {
      if (zombie.danger === 'CRITICAL' && isLiveZombie(zombie) && (!closest || zombie.x < closest.x)) closest = zombie;
    }
    return closest;
  }

  function whack(game, snapshot, row) {
    let zombies = snapshot.zombies;
    let target = urgentWhackTarget(zombies) ?? whackTargets(snapshot).get(row);
    const strikes = [];
    while (target && strikes.length < MAX_URGENT_SWINGS) {
      const { row, x, y, typeName } = target;
      // Aim inside the standard hitbox. The native circle is centered 20px above the given y.
      const aim = STANDARD_ZOMBIE_HITBOX.has(typeName) ? { x: x + 36, y: y + 70 } : { x, y };
      const outcome = game.whack(aim.x, aim.y);
      const after = outcome.ok && !nativeBusy() ? game.zombies() : null;
      const damage = after ? Math.max(0, zombieHealth(zombies) - zombieHealth(after)) : 0;
      strikes.push({ ...outcome, target: { row, x, y }, aim, damage });
      if (!damage) break;
      zombies = after;
      target = urgentWhackTarget(zombies);
    }
    return { ...strikes[0], damage: strikes.reduce((total, strike) => total + strike.damage, 0), strikes };
  }

  function vaseState(game, snapshot) {
    const playingVases = snapshot.screenName === 'PLAYING' && snapshot.board?.scaryPotter;
    if (!playingVases) {
      if (pausedVaseAwards) game.autoCollectAwards(true);
      pausedVaseAwards = false;
      vaseFinalAward = false;
      pendingPot = undefined;
      return;
    }
    const pots = snapshot.pots ?? [];
    if (pendingPot && (pendingPot.level !== snapshot.level ||
        !pots.some(pot => pot.row === pendingPot.row && pot.col === pendingPot.col))) pendingPot = undefined;
    // ABI 31's snapshot omits coin records and the stage-transition counter.
    const memory = new Int32Array(wasmMemory.buffer);
    const start = Module._pvzp_buf() >> 2;
    Module._pvzp_board(null, 32);
    const nextSurvivalStageCounter = memory[start + 10];
    const coinRecords = Module._pvzp_coins(null, 2048);
    const potSeeds = [];
    for (let offset = start; offset < start + coinRecords; offset += 5) {
      const [type, x, y, collecting, disappearCounter] = memory.subarray(offset, offset + 5);
      if (type === USABLE_SEED_PACKET && !collecting) potSeeds.push({ x, y, disappearCounter });
      if (VASE_FINAL_AWARD_TYPES.has(type)) vaseFinalAward = true;
    }
    const { board } = snapshot;
    // After a round's last zombie, native WON persists into the next round even without an award.
    if (board.modeName === 'ADVENTURE' && board.boardResult === 1 && !vaseFinalAward && !board.levelComplete) {
      board.boardResult = 0;
    }
    // The native award collector includes loose usable packets. Leave those for the cursor.
    if (board.boardResult === 0 && snapshot.autoCollectAwards) {
      game.autoCollectAwards(false);
      pausedVaseAwards = true;
    } else if (board.boardResult !== 0 && pausedVaseAwards) {
      game.autoCollectAwards(true);
      pausedVaseAwards = false;
    }
    return { pots, potSeeds, nextSurvivalStageCounter };
  }

  function vaseCommands(game, snapshot, vase, add) {
    const { cursor, board } = snapshot;
    if (board.modeName === 'ADVENTURE' && vase.nextSurvivalStageCounter === VASE_DAVE_COUNTER) {
      add('advance', [], 'Continue Crazy Dave’s dialogue between vase rounds.');
      return;
    }
    if (pendingPot || vase.nextSurvivalStageCounter > 0) return;
    if (cursor?.cursorName === POT_SEED_CURSOR) {
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 9; col++) {
          if (game.canPlant(row, col, cursor.seed).ok) {
            add('plantPotSeed', [row, col], `Plant the held ${cursor.seedName} in row ${row}, col ${col}.`);
          }
        }
      }
      return;
    }
    if (cursor?.cursorName !== 'NORMAL') return;
    for (const { x, y, disappearCounter } of vase.potSeeds) {
      // The countdown starts once the packet lands; its coordinates then stop moving.
      if (disappearCounter > 0) add('pickPotSeed', [x, y], `Pick up the seed packet at pixel ${x}, ${y}.`);
    }
    for (const { row, col } of vase.pots) {
      add('breakPot', [row, col], `Break the vase in row ${row}, col ${col}.`);
    }
  }

  function clickGameCanvas(x, y) {
    const canvas = document.getElementById('canvas');
    const rect = canvas?.getBoundingClientRect();
    if (!rect?.width || !rect.height) throw new Error('游戏画布当前不可用。');
    const event = {
      bubbles: true, cancelable: true, button: 0,
      clientX: rect.left + x * rect.width / canvas.width,
      clientY: rect.top + y * rect.height / canvas.height,
    };
    canvas.dispatchEvent(new MouseEvent('mousemove', { ...event, buttons: 0 }));
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...event, buttons: 1 }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { ...event, buttons: 0 }));
  }

  function commandsFor(game, snapshot, playerName, laneLimits, poolLanes, vase) {
    const commands = [];
    const add = (action, args, description) => commands.push({ action, args, description });
    const actions = snapshot.actions || [];

    switch (snapshot.screenName) {
      case 'MENU':
        if (!snapshot.profile) {
          commands.push(waitCommand);
          break;
        }
        if (snapshot.profile.name.toLowerCase() !== playerName.toLowerCase()) {
          if (missingProfileName === playerName) {
            add('newUser', [playerName], 'Create the requested adventure profile.');
          } else {
            add('useUser', [playerName], 'Switch to the requested existing adventure profile.');
          }
        } else if (actions.some(action => action.type === 'menu' && action.items.some(item => item.id === ADVENTURE))) {
          add('menuPress', [ADVENTURE], 'Start or resume Adventure mode.');
        }
        break;
      case 'DIALOG': {
        // The native dialog list is in insertion order, with the focused dialog at the end.
        const dialog = snapshot.dialogs?.at(-1);
        if (dialog?.dialogId === CREATE_USER && !snapshot.profile && dialog.buttons.some(button => button.id === OK_BUTTON)) {
          add('newUser', [playerName], 'Fill and confirm the first-run profile dialog.');
        } else if (DIALOG_BUTTONS.has(dialog?.dialogId)) {
          const [buttonId, description] = DIALOG_BUTTONS.get(dialog.dialogId);
          if (dialog.buttons.some(button => button.id === buttonId)) {
            add('pressDialog', [dialog.dialogId, buttonId], description);
          }
        }
        break;
      }
      case 'CUTSCENE': {
        const cutscene = snapshot.cutscene;
        const canAdvance = actions.some(action => action.type === 'advance');
        // ABI 31 reads the upsell's last dialogue index. Adventure dialogue stops at this native cue.
        // The native skip also bypasses the optional seed-slot purchase prompt.
        if (canAdvance && snapshot.board?.modeName === 'ADVENTURE' && ADVENTURE_DIALOGUE_LEVELS.has(snapshot.board.level) &&
            cutscene?.daveTime > 0 && cutscene.time === DAVE_INTRO_DIALOGUE_TIME) {
          add('advance', [], 'Continue past the adventure introduction.');
          break;
        }
        add('wait', [3], 'Wait for the current cutscene.');
        if (cutscene?.daveTalkIndex >= 0 && canAdvance) {
          add('advance', [], 'Advance the current Crazy Dave dialogue.');
        }
        break;
      }
      case 'SEED_CHOOSER': {
        const chooser = snapshot.seedchooser;
        if (!chooser || chooser.inFlight > 0) {
          commands.push(waitCommand);
          break;
        }
        const { available, ready } = seedChoices(snapshot, chooser);
        if (ready) add('startLevel', [], 'Start the level with these seeds.');
        for (const card of chooser.selected) add('unpickSeed', [card.seed], `Remove ${card.seedName}.`);
        if (!chooser.ready) {
          for (const card of available) add('pickSeed', [card.seed], `Select ${card.seedName}.`);
        }
        break;
      }
      case 'PLAYING': {
        if (!snapshot.board || !actions.some(action => action.type === 'play')) break;
        if (!vase && actions.some(action => action.type === 'collectAward' && !action.auto)) {
          add('collectAwards', [], 'Collect the level reward.');
        }
        if (snapshot.board.boardResult !== 0) {
          commands.push(battleWait);
          break;
        }
        if (snapshot.board.whackAZombie) {
          for (const { row, x, typeName } of whackTargets(snapshot).values()) {
            add('whack', [row], `Whack the closest ${typeName} in row ${row}, currently at x=${x}.`);
          }
          if (commands.length === 0) commands.push(hammerWait);
          break;
        }
        if (vase) {
          vaseCommands(game, snapshot, vase, add);
          commands.push(hammerWait);
          break;
        }
        plantCommands(game, snapshot, add, laneLimits, poolLanes);
        if (snapshot.board.showShovel && snapshot.board.modeName === 'ADVENTURE' && snapshot.board.level === 50) {
          const plants = snapshot.plants ?? [];
          const pots = new Set(plants.filter(plant => plant.seed === 33 && plant.hp > 0)
            .map(plant => `${plant.row},${plant.col}`));
          for (const { row, col, seed, hp } of plants) {
            if (hp > 0 && [32, 34, 39].includes(seed) && col <= 2 && pots.has(`${row},${col}`)) {
              add('shovel', [row, col], 'Remove the lobber to open this emergency flowerpot.');
            }
          }
        }
        if (snapshot.board.showShovel && SHOVEL_TUTORIAL_STATES.has(snapshot.board.tutorialName)) {
          const occupied = new Set((snapshot.plants || []).map(plant => `${plant.row},${plant.col}`));
          for (const cell of occupied) {
            const [row, col] = cell.split(',').map(Number);
            add('shovel', [row, col], `Complete the shovel tutorial at row ${row}, col ${col}.`);
          }
        }
        if (actions.some(action => action.type === 'collectSun' && !action.auto)) add('collectSun', [], 'Collect the available sun.');
        commands.push(battleWait);
        break;
      }
      case 'AWARD':
        if (snapshot.awardScreen) add('awardStart', [], 'Continue to the next adventure level.');
        break;
    }
    return commands;
  }

  function summary(snapshot) {
    return {
      screenName: snapshot.screenName,
      level: snapshot.level,
      worldState: snapshot.worldState,
      boardResult: snapshot.board?.boardResult ?? null,
      ticks: snapshot.board?.ticks ?? null,
      sun: snapshot.board?.sun ?? null,
    };
  }

  async function status() {
    await settleNative();
    const game = getGame();
    if (!game) return null;
    const board = game.board();
    const screenName = game.screenName();
    if (screenName === 'PLAYING' && board?.scaryPotter) {
      const snapshot = game.snapshot();
      vaseState(game, snapshot);
      return summary(snapshot);
    }
    const state = summary({ screenName, level: game.level(), worldState: game.worldState(), board });
    if (screenName === 'PLAYING' && board?.whackAZombie && board.boardResult === 0) {
      state.urgentWhack = Boolean(urgentWhackTarget(game.zombies()));
    }
    return state;
  }

  function maxPeaColumn(hitboxRight) {
    return Math.max(-1, Math.min(8, Math.floor((hitboxRight - 60 - 40) / 80)));
  }

  function describeThreat(zombie, plants, mowerRows) {
    const { row, typeName, x, col, totalHp, eating, danger } = zombie;
    const threat = { row, type: typeName, x, col, totalHp, eating, danger, mowerReady: mowerRows.includes(row) };
    if (STANDARD_ZOMBIE_HITBOX.has(typeName)) {
      // Native zombie hitbox ends at x+36+42. The pea targeting rectangle starts 60px past the plant,
      // whose origin on the adventure board is 40+80*col.
      const hitboxRight = x + 36 + 42;
      threat.peaMaxCol = maxPeaColumn(hitboxRight);
      threat.peaColsInReach = zombie.phase === POLEVAULTER_IN_VAULT ? [] :
        plants.filter(plant => plant.row === row && !plant.asleep &&
          FORWARD_PEA_SHOOTERS.has(plant.seedName) && plant.x + 60 <= hitboxRight).map(plant => plant.col);
    }
    return threat;
  }

  function defensivePlantingLimits(game, board, seedbank, threats, zombies, plants) {
    if (board?.modeName !== 'ADVENTURE' || !['1_DAY', '3_POOL'].includes(board.backgroundName) || board.level <= 2 ||
        board.conveyorBelt || !seedbank?.some(card => FORWARD_PEA_SHOOTERS.has(card.seedName))) return;

    const limits = new Map();
    for (const threat of threats) {
      if (threat.mowerReady || threat.peaMaxCol === undefined) continue;
      const { row, peaMaxCol } = threat;
      const rearSlots = REAR_COLUMNS.filter(col => col <= peaMaxCol && game.canPlant(row, col, PEASHOOTER).ok);
      const [lastRearSlot] = rearSlots;
      // A shooter in front of the last rear slot cannot fire if the enemy gets past it.
      const reserveRearSlot = rearSlots.length === 1 && !plants.some(plant => plant.row === row &&
        plant.col < lastRearSlot && !plant.asleep && FORWARD_PEA_SHOOTERS.has(plant.seedName));
      const close = threat.danger === 'CLOSE' || threat.danger === 'CRITICAL';
      // A sturdy lead zombie can break the lane while a new shooter fires only at the followers.
      const mustHitLead = board.backgroundName === '3_POOL' && close && threat.totalHp >= 270;
      limits.set(row, {
        reservedCol: reserveRearSlot ? lastRearSlot : undefined,
        peaMaxCol: mustHitLead ||
          (!threat.peaColsInReach.length && zombies.filter(zombie => zombie.row === row).length === 1)
          ? peaMaxCol : Infinity,
        // Stop spending on walls the leading zombie has passed while there is no mower to catch it.
        blockerMaxCol: close ? threat.col : Infinity,
      });
    }
    return limits;
  }

  function describePool(game, plants, mowerRows) {
    return POOL_ROWS.map(row => {
      const lane = plants.filter(plant => plant.row === row);
      const padCols = lane.filter(plant => plant.seed === LILYPAD).map(plant => plant.col).sort((a, b) => a - b);
      return {
        row, padCols, openPadCols: padCols.filter(col => game.canPlant(row, col, PEASHOOTER).ok),
        peaCols: lane.filter(plant => FORWARD_PEA_SHOOTERS.has(plant.seedName) && !plant.asleep).map(plant => plant.col),
        mowerReady: mowerRows.includes(row),
      };
    });
  }

  function blastDistance(row, col, target, { rowHeight, hitboxLeft, hitboxRight, fuseTravel, snorkel }) {
    const centerX = 80 + 80 * col;
    const centerY = 120 + rowHeight * row;
    const dx = Math.max(0, target.x + hitboxLeft - centerX, centerX - (target.x + hitboxRight - fuseTravel));
    // Native swimming snorkels shift the hitbox down and clip its bottom at the waterline.
    const top = snorkel ? target.y - target.altitude : target.y;
    const bottom = target.y + (snorkel ? 110 : 115);
    const dy = Math.max(0, top - centerY, centerY - bottom);
    return Math.hypot(dx, dy);
  }

  function emergencyBlast(target, plants, commands, blast, reason) {
    if (!target || plants.some(plant => plant.seed === blast.seed && !plant.asleep &&
        Math.abs(plant.row - target.row) <= blast.rowRange &&
        blastDistance(plant.row, plant.col, target, blast) <= blast.radius)) return;
    let closest;
    let minDistance = Infinity;
    for (const command of commands) {
      if (command.action !== 'plant' || command.args[2] !== blast.seed) continue;
      const [row, col] = command.args;
      if (Math.abs(row - target.row) > blast.rowRange) continue;
      const distance = blastDistance(row, col, target, blast);
      if (distance <= blast.radius && distance < minDistance) {
        closest = command;
        minDistance = distance;
      }
    }
    return closest && { ...closest, reason };
  }

  function emergencyDoom(board, zombies, mowerRows, plants, commands) {
    if (board?.modeName !== 'ADVENTURE' || board.backgroundName !== '2_NIGHT' || !board.conveyorBelt ||
        board.boardResult !== 0) return;
    const football = zombies.filter(zombie => zombie.typeName === 'FOOTBALL' &&
      zombie.x <= 200 && zombie.x - FOOTBALL_FUSE_TRAVEL > FOOTBALL_HOUSE_EDGE_X && !mowerRows.includes(zombie.row))
      .sort((a, b) => a.x - b.x)[0];
    return emergencyBlast(football, plants, commands, DOOM_BLAST, '无小推车的橄榄球僵尸逼近，使用只需传送带卡片的末日菇。');
  }

  function emergencyPoolCherry(zombies, threats, plants, commands) {
    const threat = threats.find(lane => {
      if (!POOL_ROWS.includes(lane.row) || lane.mowerReady) return false;
      if (lane.type !== 'SNORKEL') return lane.x <= 165 && lane.x > -65 && lane.peaColsInReach?.length === 0;
      if (lane.x <= 65 || lane.x > 240) return false;
      if (!lane.eating) return true;
      // Surfacing allows peas to hit, provided a shooter still covers this part of the lane.
      return !plants.some(plant => !plant.asleep && plant.x + 60 <= lane.x + 74 &&
        ((plant.row === lane.row && FORWARD_PEA_SHOOTERS.has(plant.seedName)) ||
         (Math.abs(plant.row - lane.row) <= 1 && plant.seedName === 'THREEPEATER')));
    });
    const target = threat && zombies.find(zombie => zombie.row === threat.row && zombie.x === threat.x &&
      zombie.typeName === threat.type);
    if (target?.typeName === 'SNORKEL') {
      const reason = target.eating ? '潜水僵尸已浮出啃食，水路无小推车和有效火力，用樱桃炸弹救场。'
        : '无小推车的水路有潜水僵尸逼近，用可覆盖其潜水位置的樱桃炸弹救场。';
      return emergencyBlast(target, plants, commands, SNORKEL_CHERRY_BLAST, reason);
    }
    return emergencyBlast(target, plants, commands, POOL_CHERRY_BLAST, '水路已无小推车和有效射手，用可覆盖该水路的樱桃炸弹救急。');
  }

  function emergencyPoolKelp(zombies, threats, plants, commands) {
    const threat = threats.find(lane => POOL_ROWS.includes(lane.row) && !lane.mowerReady);
    if (!threat || threat.x <= 40 || threat.x > 250) return;
    const target = zombies.find(zombie => zombie.row === threat.row && zombie.x === threat.x &&
      zombie.typeName === threat.type && zombie.inPool && zombie.hasHead);
    if (!target) return;

    // A buckethead can eat through rear shooters while they still register as being in range.
    const bucketBreakingThrough = threat.type === 'PAIL' && threat.totalHp >= 600 && threat.eating &&
      plants.some(plant => plant.row === threat.row && plant.beingEaten && plant.hp <= 150 &&
        FORWARD_PEA_SHOOTERS.has(plant.seedName));
    if (threat.type !== 'SNORKEL' && threat.peaColsInReach?.length !== 0 && !bucketBreakingThrough) return;

    // Kelp targets the nearest same-row enemy whose native hitbox overlaps its water tile.
    const left = target.x + (target.typeName === 'SNORKEL' ? 12 : 36);
    const right = target.x + (target.typeName === 'SNORKEL' ? 74 : 78);
    const overlap = plantX => Math.min(plantX + 80, right) - Math.max(plantX, left);
    if (plants.some(plant => plant.row === threat.row && plant.seed === TANGLEKELP && overlap(plant.x) > 0)) return;

    let best;
    let bestOverlap = 8; // Leave room for movement between observation and execution.
    for (const command of commands) {
      const [row, col, seed] = command.args;
      if (command.action !== 'plant' || row !== threat.row || seed !== TANGLEKELP) continue;
      const range = overlap(40 + 80 * col);
      if (range > bestOverlap) {
        best = command;
        bestOverlap = range;
      }
    }
    if (!best) return;
    const reason = bucketBreakingThrough ? '铁桶僵尸正在啃食水路残血射手，趁它还在水草射程内直接拖走。'
      : '水路无小推车，直接用缠绕水草抓住近处漏怪。';
    return { ...best, reason };
  }

  function squashTargetDistance(plantX, threat) {
    // Native Squash attack rectangle is [mX+20, mX+65]. A Buckethead uses the standard zombie rectangle.
    const attackLeft = plantX + 20;
    const attackRight = plantX + 65;
    const zombieLeft = threat.x + 36;
    const zombieRight = threat.x + 78;
    if (zombieRight < attackLeft || zombieLeft - attackRight > (threat.eating ? 110 : 70)) return Infinity;
    return Math.abs((zombieLeft + zombieRight) / 2 - (attackLeft + attackRight) / 2);
  }

  function emergencyPoolSquash(threats, plants, commands) {
    const threat = threats.find(lane => !lane.mowerReady);
    if (!threat || threat.type !== 'PAIL' || threat.totalHp < 300 || threat.x < 40 || threat.x > 260) return;
    if (plants.some(plant => plant.row === threat.row &&
        ((plant.seed === SQUASH && Number.isFinite(squashTargetDistance(plant.x, threat))) ||
         (threat.eating && plant.beingEaten && plant.seedName === 'WALLNUT' && plant.hp >= 1000)))) return;

    let best;
    let closest = Infinity;
    for (const command of commands) {
      const [row, col, seed] = command.args;
      if (command.action !== 'plant' || row !== threat.row || seed !== SQUASH) continue;
      const distance = squashTargetDistance(40 + 80 * col, threat);
      if (distance < closest) {
        best = command;
        closest = distance;
      }
    }
    return best && { ...best, reason: '最靠近房子的无小推车行有铁桶僵尸，用射程内的窝瓜救场。' };
  }

  function emergencyPoolWallnut(threats, plants, commands) {
    const threat = threats.find(lane => !lane.mowerReady && lane.type === 'PAIL' && !POOL_ROWS.includes(lane.row) &&
      lane.totalHp >= 270 && lane.x <= 300 && lane.peaColsInReach?.length);
    if (!threat) return;

    const { row, x, peaMaxCol, peaColsInReach } = threat;
    const intercepts = (col, plantX) => x >= plantX - 30 && peaColsInReach.some(shooterCol => shooterCol < col);
    if (plants.some(plant => plant.row === row && BLOCKERS.has(plant.seedName) && plant.hp >= 1000 &&
        intercepts(plant.col, plant.x))) return;

    const hasRoomForFire = commands.some(({ action, args: [r, col, seed] }) =>
      action === 'plant' && r === row && seed === PEASHOOTER && col < peaMaxCol);
    if (hasRoomForFire) return;

    // The bite rect starts at x+50. Keep 10px of margin before it passes the last biting position.
    const wall = commands.findLast(({ action, args: [r, col, seed] }) =>
      action === 'plant' && r === row && seed === WALLNUT && intercepts(col, 40 + 80 * col));
    return wall && { ...wall, reason: '无小推车的铁桶已逼近，先用坚果拖住，让后排射手继续输出。' };
  }

  function protectPadFromSnorkel(threats, plants, seedbank, commands) {
    if (!seedbank?.some(card => card.seed === TANGLEKELP)) return;
    const threat = threats.find(lane => POOL_ROWS.includes(lane.row) && !lane.mowerReady &&
      lane.type === 'SNORKEL' && lane.x <= 220);
    if (!threat) return;

    // A snorkel attacks the plant on top of the pad. Place it before the zombie swims past.
    const wall = commands.findLast(({ action, args: [row, col, seed] }) => action === 'plant' &&
      row === threat.row && seed === WALLNUT && plants.some(plant => plant.row === row &&
        plant.col === col && plant.seed === LILYPAD && plant.x <= threat.x));
    return wall && { ...wall, reason: '潜水僵尸逼近且水路无小推车，在睡莲上放坚果拖到水草可用。' };
  }

  function reinforcePoolLane(zombies, threats, mowerRows, plants, commands) {
    if (threats.some(threat => !threat.mowerReady && threat.x <= 165 && !threat.peaColsInReach?.length)) return;

    // A pole vaulter can bypass a front plant even while another zombie is still approaching it.
    const poleVaulters = zombies.filter(zombie => zombie.typeName === 'POLEVAULTER' && zombie.x <= 700 &&
      zombie.phase !== POLEVAULTER_IN_VAULT && !mowerRows.includes(zombie.row)).sort((a, b) => a.x - b.x);
    for (const { row, x, phase, hasHead } of poleVaulters) {
      const maxCol = maxPeaColumn(x + 78);
      const shooters = plants.filter(plant => !plant.asleep && (
        (plant.row === row && FORWARD_PEA_SHOOTERS.has(plant.seedName)) ||
        (plant.seedName === 'THREEPEATER' && Math.abs(plant.row - row) <= 1)));
      // Keep a column of runway so the new pea can shoot before the target passes its muzzle.
      const shooter = commands.find(({ action, args: [r, col, seed] }) => action === 'plant' && r === row &&
        seed === PEASHOOTER && REAR_COLUMNS.includes(col) && col < maxCol &&
        !shooters.some(plant => plant.col <= col));
      if (shooter) return { ...shooter, reason: '撑杆僵尸进入无小推车的行，提前在现有火力后方补豌豆射手。' };

      const threat = threats.find(candidate => candidate.row === row);
      if (phase !== POLEVAULTER_PRE_VAULT || !hasHead || threat?.type !== 'POLEVAULTER' || threat.x !== x ||
          shooters.length !== 1 || shooters[0].row !== row) continue;

      // Two columns put the landing point in front of the shooter. Let the vaulter approach the bait.
      const minBaitCol = shooters[0].col + 2;
      if (plants.some(plant => plant.row === row && plant.col >= minBaitCol && plant.x <= x + 10)) continue;
      for (const baitSeed of [WALLNUT, SUNFLOWER]) {
        const bait = commands.findLast(({ action, args: [r, col, seed] }) => action === 'plant' && r === row &&
          seed === baitSeed && col >= minBaitCol && 40 + 80 * col + 50 <= x);
        if (bait) return { ...bait, reason: '用前方植物引撑杆僵尸提前起跳，保护这行唯一的后排射手。' };
      }
    }

    const covered = new Set(mowerRows);
    for (const plant of plants) {
      if (plant.asleep) continue;
      if (FORWARD_PEA_SHOOTERS.has(plant.seedName)) covered.add(plant.row);
      if (plant.seedName === 'THREEPEATER') {
        for (const row of [plant.row - 1, plant.row, plant.row + 1]) covered.add(row);
      }
    }
    const threatenedRows = threats.map(threat => threat.row);
    const rows = [...new Set(threatenedRows.concat([0, 1, 2, 3, 4, 5]))];
    for (const row of rows) {
      if (covered.has(row)) continue;
      const threat = threats.find(candidate => candidate.row === row);
      const command = commands.find(({ action, args: [r, col, seed] }) => action === 'plant' && r === row &&
        seed === PEASHOOTER && REAR_COLUMNS.includes(col) && (!threat || col < threat.peaMaxCol));
      if (command) return { ...command, reason: '无小推车且缺少常驻射手，趁僵尸接近前补后排豌豆射手。' };
    }
  }

  async function observe(playerName = DEFAULT_PLAYER) {
    validatePlayerName(playerName);
    await settleNative();
    const game = getGame();
    if (!game) throw new Error('请先等待游戏启动。');
    let snapshot = game.snapshot();
    // A battle saved by the old launcher may have been saved when paused.
    if (snapshot.screenName === 'PLAYING' && snapshot.board?.paused && snapshot.board.boardResult !== LOST_BOARD) {
      game.freeze(false);
      snapshot = game.snapshot();
    }
    const board = snapshot.board;
    const vase = vaseState(game, snapshot);
    const mowerRows = vase
      ? (snapshot.mowers ?? []).filter(mower => mower.usable).map(mower => mower.row)
      : snapshot.actions?.find(action => action.type === 'safeRows')?.rows ?? [];
    const plants = snapshot.plants ?? [];
    const zombies = (snapshot.zombies ?? []).filter(isLiveZombie);
    const boss = zombies.find(zombie => zombie.typeName === 'BOSS');
    const nearestByRow = new Map();
    for (const zombie of zombies) {
      if (zombie === boss) continue;
      const nearest = nearestByRow.get(zombie.row);
      if (!nearest || zombie.x < nearest.x) nearestByRow.set(zombie.row, zombie);
    }
    const threatsByRow = [...nearestByRow.values()].sort((a, b) => a.x - b.x)
      .map(zombie => describeThreat(zombie, plants, mowerRows));
    const poolLanes = snapshot.screenName === 'PLAYING' && board?.modeName === 'ADVENTURE' &&
      board.backgroundName === '3_POOL' && !board.conveyorBelt ? describePool(game, plants, mowerRows) : undefined;
    const laneLimits = defensivePlantingLimits(game, board, snapshot.seedbank, threatsByRow, zombies, plants);
    const commands = executing ? [] : commandsFor(game, snapshot, playerName, laneLimits, poolLanes, vase);
    return {
      abi: snapshot.abi,
      ...summary(snapshot),
      profile: snapshot.profile,
      ...(snapshot.screenName === 'AWARD' && snapshot.mode === ADVENTURE_MODE &&
          { nextAdventureLevel: snapshot.profile?.level ?? null }),
      board: board && {
        modeName: board.modeName, background: board.backgroundName, level: board.level,
        ticks: board.ticks, sun: board.sun, wave: board.wave, wavesTotal: board.wavesTotal,
        tutorialName: board.tutorialName, levelComplete: board.levelComplete,
        nextZombieInSec: board.nextZombieInSec, hugeWaveInSec: board.hugeWaveInSec,
        conveyorBelt: board.conveyorBelt, special: board.special, scaryPotter: board.scaryPotter,
        ...(vase && { nextSurvivalStageCounter: vase.nextSurvivalStageCounter }),
      },
      ...(vase && { pots: vase.pots, potSeeds: vase.potSeeds, cursor: snapshot.cursor, potHammerPending: Boolean(pendingPot) }),
      plants: plants.map(({ row, col, seed, seedName, hp, beingEaten, asleep, state, stateCountdown }) =>
        ({ row, col, seed, seedName, hp, beingEaten, asleep,
          ...(seedName === 'CHOMPER' && { state, stateCountdown }) })),
      ...(boss && { boss: {
        hp: boss.hp, maxHp: boss.maxHp, phase: boss.phase, frozenTicks: boss.iceTrapped,
        vulnerable: BOSS_VULNERABLE_PHASES.has(boss.phase),
        ...globalThis.PvzBossProbe?.context(boss),
        projectile: globalThis.PvzBossProbe?.projectile(boss) ?? null,
      } }),
      zombies: zombies.map(({ row, x, col, typeName, hp, maxHp, helmHp, shieldHp, eating, phase, altitude,
        flyingHp, blowingAway, velX, chilled, buttered, iceTrapped, hasObject }) =>
        ({ row, x, col, typeName, hp, helmHp, shieldHp, eating,
          ...(boss && typeName !== 'BOSS' && { maxHp, phase, altitude, velX, chilled, buttered, iceTrapped, hasObject }),
          ...(typeName === 'DIGGER' && { phase }),
          ...(typeName === 'BUNGEE' && { phase, altitude }),
          ...(typeName === 'BALLOON' && { flyingHp, flying: flyingHp > 0 && !blowingAway }) })),
      seedbank: (snapshot.seedbank || []).filter(card => !card.empty).map(({ seed, seedName, cost, ready, cooldownPct }) =>
        ({ seed, seedName, cost: board?.conveyorBelt ? 0 : cost, ready, cooldownPct })),
      seedchooser: snapshot.seedchooser && {
        have: snapshot.seedchooser.have, need: snapshot.seedchooser.need, selected: snapshot.seedchooser.selected,
        availableSeeds: seedChoices(snapshot, snapshot.seedchooser).available.map(card => card.seed),
      },
      cutscene: snapshot.cutscene,
      mowerRows,
      threatsByRow,
      poolLanes,
      dialogs: snapshot.dialogs || [],
      commands,
      emergencyPlant: poolLanes
        ? emergencyPoolKelp(zombies, threatsByRow, plants, commands) ??
          emergencyPoolCherry(zombies, threatsByRow, plants, commands) ??
          protectPadFromSnorkel(threatsByRow, plants, snapshot.seedbank, commands) ??
          emergencyPoolSquash(threatsByRow, plants, commands) ??
          emergencyPoolWallnut(threatsByRow, plants, commands) ??
          reinforcePoolLane(zombies, threatsByRow, mowerRows, plants, commands)
        : emergencyDoom(board, zombies, mowerRows, plants, commands),
    };
  }

  async function execute(action, args, playerName = DEFAULT_PLAYER, expected) {
    validatePlayerName(playerName);
    await settleNative();
    if (executing) return { ok: false, why: '当前游戏动作尚未结束。' };
    const game = getGame();
    if (!game) throw new Error('请先等待游戏启动。');
    const snapshot = game.snapshot();
    if (snapshot.board?.boardResult === LOST_BOARD || (expected &&
        (snapshot.level !== expected.level || snapshot.screenName !== expected.screenName))) {
      return { ok: false, why: '读取后关卡或界面已变化。', ...summary(snapshot) };
    }
    const vase = vaseState(game, snapshot);
    const available = commandsFor(game, snapshot, playerName, undefined, undefined, vase).some(command =>
      command.action === action && Array.isArray(args) && command.args.length === args.length &&
      command.args.every((arg, index) => arg === args[index]));
    if (!available) return { ok: false, why: '该指令当前不可用，请重新读取局面。', ...summary(snapshot) };

    executing = true;
    try {
      let result;
      if (action === 'wait') {
        await wait(args[0] * 1_000);
        result = { ok: true };
      } else if (action === 'advance' && vase) {
        clickGameCanvas(400, 30);
        await wait(200);
        result = { ok: true };
      } else if (action === 'advance') {
        result = { ok: game.advance() !== null };
      } else if (action === 'breakPot') {
        const [row, col] = args;
        result = game.breakPot(row, col);
        if (result.ok) pendingPot = { row, col, level: snapshot.level };
      } else if (action === 'pickPotSeed') {
        const [x, y] = args;
        clickGameCanvas(x + 20, y + 25);
        await wait(100);
        const cursor = game.cursor();
        result = cursor?.cursorName === POT_SEED_CURSOR
          ? { ok: true, seed: cursor.seed, seedName: cursor.seedName }
          : { ok: false, why: '种子包未进入光标，请重新读取局面。' };
      } else if (action === 'plantPotSeed') {
        const [row, col] = args;
        const seed = snapshot.cursor.seed;
        // Vasebreaker uses the night lawn's 80 × 100 tiles, starting at (40, 80).
        clickGameCanvas(80 + 80 * col, 130 + 100 * row);
        await wait(100);
        result = game.plants()?.some(plant => plant.row === row && plant.col === col && plant.seed === seed)
          ? { ok: true, seed }
          : { ok: false, why: '未在目标格检测到植物，请重新读取局面。' };
      } else if (action === 'whack') {
        result = whack(game, snapshot, args[0]);
        await wait(80);
      } else if (action === 'newUser' && snapshot.screenName === 'DIALOG') {
        const entered = game.setName(args[0]);
        if (entered !== 1) return { ok: false, why: '游戏档案命名对话框已变化。' };
        const code = game.pressDialog(CREATE_USER, OK_BUTTON);
        result = { ok: code === 0, code };
      } else if (action === 'menuPress') {
        const code = game.menuPress(args[0]);
        const shopWaitMs = expected?.shopWaitMs ?? 0;
        const deadline = Date.now() + ADVENTURE_TRANSITION_TIMEOUT_MS + shopWaitMs;
        // The selector stays in MENU for 450 game updates after Adventure is pressed.
        while ((nativeBusy() || (code >= 0 && game.screenName() === 'MENU')) && Date.now() < deadline) await wait(200);
        await settleNative();
        result = game.screenName() === 'MENU'
          ? { ok: false, code, why: '冒险模式仍停留在菜单，请重新读取局面。' }
          : { ok: code >= 0, code };
      } else {
        // `commandsFor` controls the exact method and arguments for every permitted state.
        const value = game[action](...args);
        result = typeof value === 'number' ? { ok: value >= 0, code: value } : value;
      }
      if (action === 'useUser') missingProfileName = result.code === -2 ? playerName : undefined;
      if (action === 'newUser' && result.ok) missingProfileName = undefined;
      // The Emscripten runtime can suspend calls during native resource loading.
      await settleNative();
      const after = game.snapshot();
      if (vase) vaseState(game, after);
      return { ...result, ...summary(after) };
    } finally {
      executing = false;
    }
  }

  async function discardLostBoard() {
    await settleNative();
    const game = getGame();
    if (game?.board()?.boardResult !== LOST_BOARD) return false;

    // The native exit goes through KillBoard, which removes only the lost battle save.
    const result = game.backToMain();
    await settleNative();
    if (!result.ok || game.board()) throw new Error('游戏未能完成失败战场的清理。');
    return true;
  }

  async function restartSavedLevel(playerName) {
    validatePlayerName(playerName);
    await settleNative();
    const game = getGame();
    const snapshot = game?.snapshot();
    const profile = snapshot?.profile;
    if (snapshot?.mode !== ADVENTURE_MODE || profile?.name.toLowerCase() !== playerName.toLowerCase()) {
      throw new Error('当前档案没有可重开的冒险进度。');
    }

    for (const [dialogId, buttonId] of [[CONTINUE_GAME, 1], [RESTART_CONFIRM, OK_BUTTON]]) {
      const dialog = game.dialogs()?.at(-1);
      if (dialog?.dialogId !== dialogId || !dialog.buttons.some(button => button.id === buttonId)) {
        throw new Error('游戏未显示预期的重开关卡按钮。');
      }
      if (game.pressDialog(dialogId, buttonId) !== 0) throw new Error('游戏未接受重开关卡操作。');
      await settleNative();
    }

    const fresh = game.snapshot();
    if (fresh.board?.level !== profile.level || fresh.board?.boardResult !== 0) {
      throw new Error('未确认关卡已经从头开始。');
    }
    return summary(fresh);
  }

  async function waterGardenAndReturn() {
    await settleNative();
    const game = getGame();
    if (game?.screenName() !== 'ZEN_GARDEN' || game.profile()?.level !== 45) {
      throw new Error('当前未处于 5-5 前的花园。');
    }
    const pots = game.zen()?.pots ?? [];
    if (!pots.length) throw new Error('戴夫还未赠送教学盆栽。');
    let watered = 0;
    for (const pot of pots.filter(plant => plant.needName === 'WATER')) {
      const samePot = plant => plant.row === pot.row && plant.col === pot.col && plant.seed === pot.seed;
      const plant = game.plants()?.find(samePot);
      if (!plant) throw new Error('找不到需要浇水的盆栽。');
      // Tool clicks are disabled until Crazy Dave finishes leaving.
      const toolDeadline = Date.now() + 6_000;
      while (game.cursor()?.cursorName !== 'WATERING_CAN' && Date.now() < toolDeadline) {
        clickGameCanvas(55, 25);
        await wait(300);
      }
      if (game.cursor()?.cursorName !== 'WATERING_CAN') throw new Error('未能拿起水壶。');
      clickGameCanvas(plant.x + 40, plant.y + 40);
      const deadline = Date.now() + 4_000;
      while (game.zen()?.pots.find(samePot)?.timesFed === pot.timesFed && Date.now() < deadline) await wait(200);
      if (!(game.zen()?.pots.find(samePot)?.timesFed > pot.timesFed)) throw new Error('盆栽未确认收到浇水。');
      watered += 1;
    }
    if (!game.backToMain().ok) throw new Error('花园未能返回主菜单。');
    await settleNative();
    return { watered, pots: pots.length };
  }

  globalThis.PvzDeepSeekGame = Object.freeze({
    ready, status, observe, execute, discardLostBoard, restartSavedLevel, waterGardenAndReturn,
  });
})();
