const ICE = 14;
const PEPPER = 20;
const CABBAGE = 32;
const POT = 33;
const KERNEL = 34;
const MELON = 39;

const ROWS = [0, 1, 2, 3, 4];
const FIREPOWER = new Map([[CABBAGE, 1], [KERNEL, 0.85], [MELON, 2]]);
const ROOF_COLUMNS = 5;
const CONVEYOR_BACKLOG = 7;
const MIN_SPARE_POTS = 7;
const FUSE_TICKS = 100;
const HEAD_RETRACTING = 90;
const BUNGEES_DOWN = 83;
const FAST_THREATS = new Map([
  ['POGO', 390], ['IMP', 280], ['FOOTBALL', 370], ['JACK_IN_THE_BOX', 360],
  ['ZAMBONI', 385], ['LADDER', 330], ['POLEVAULTER', 310],
]);

function canFreeze(zombie) {
  return zombie.typeName !== 'ZAMBONI' &&
    ![12, 16, 71, 72].includes(zombie.phase) &&
    !(zombie.typeName === 'POGO' && (zombie.phase == null || zombie.phase >= 20 && zombie.phase <= 28)) &&
    Math.max(zombie.iceTrapped ?? 0, zombie.buttered ?? 0) < FUSE_TICKS;
}

function approachingX(zombie, ticks) {
  const stopped = Math.max(zombie.iceTrapped ?? 0, zombie.buttered ?? 0);
  const velocity = zombie.eating ? 0 : Math.max(0.07, zombie.velX ??
    (zombie.typeName === 'ZAMBONI' ? 0.13 : FAST_THREATS.has(zombie.typeName) ? 0.4 : 0.16));
  return zombie.x - Math.max(0, ticks - stopped) * velocity;
}

function dangerScore(lane) {
  const fast = lane.targets.reduce((risk, zombie) => {
    const mark = FAST_THREATS.get(zombie.typeName);
    if (Math.max(zombie.iceTrapped ?? 0, zombie.buttered ?? 0) > 200) return risk;
    if (!mark || zombie.x >= mark) return risk;
    const bypassesGuns = ['POGO', 'IMP', 'JACK_IN_THE_BOX', 'ZAMBONI'].includes(zombie.typeName);
    if (!bypassesGuns && lane.rearPower >= 2.5 && zombie.x > 200) return risk;
    return Math.max(risk, 70 + (mark - zombie.x) / 4);
  }, 0);
  const crowd = lane.lead < 385 && lane.hp >= 1050 && lane.rearPower < 2.5;
  const exposed = lane.lead < (lane.mowerReady ? 245 : 290) && lane.rearPower < 1.5;
  if (!fast && !crowd && !exposed) return 0;
  return Math.max(fast, 62 + (390 - lane.lead) / 5) + (lane.mowerReady ? 0 : 24) +
    Math.min(22, lane.hp / 110);
}

function rankLanes(state) {
  return ROWS.map(row => {
    const plants = (state.plants ?? []).filter(plant => plant.row === row && (plant.hp ?? 300) > 0);
    const targets = (state.zombies ?? []).filter(zombie =>
      zombie.row === row && zombie.typeName !== 'BOSS' && zombie.typeName !== 'BUNGEE' && zombie.x > -175);
    const lead = targets.reduce((nearest, zombie) => Math.min(nearest, zombie.x), 920);
    const hp = targets.reduce((sum, zombie) => sum + zombie.hp + (zombie.helmHp ?? 0) + (zombie.shieldHp ?? 0), 0);
    const nearInTwoSeconds = targets.reduce((nearest, zombie) => Math.min(nearest, approachingX(zombie, 220)), 920);
    const guns = plants.filter(plant => FIREPOWER.has(plant.seed));
    const power = guns.reduce((sum, plant) => sum + FIREPOWER.get(plant.seed), 0);
    const rearPower = guns.filter(plant => 80 * plant.col + 32 < lead + 40)
      .reduce((sum, plant) => sum + FIREPOWER.get(plant.seed), 0);
    const openPots = plants.filter(plant => plant.seed === POT && !plant.beingEaten && plant.col < ROOF_COLUMNS &&
      !plants.some(other => other.col === plant.col && other.seed !== POT));
    return { row, lead, nearInTwoSeconds, hp, targets, guns, power, rearPower, openPots, mowerReady: (state.mowerRows ?? []).includes(row) };
  });
}

function choosePlacement(placements, score) {
  let best;
  let bestScore = 0;
  for (const action of placements) {
    const value = score(...action.args);
    if (value > bestScore) {
      best = action;
      bestScore = value;
    }
  }
  return best;
}

function chooseBattleAction(state, previous, lastIceTick) {
  const { boss, commands, plants = [], seedbank = [] } = state;
  const command = name => commands.find(candidate => candidate.action === name);
  const collection = command('collectAwards') ?? command('collectSun');
  if (collection) return collection;
  const wait = command('wait');
  const placements = commands.filter(action =>
    action.action === 'plant' && action.args[0] < ROWS.length &&
    !(previous?.result?.ok === false && previous.action === action.action &&
      action.args.every((arg, index) => arg === previous.args[index])));
  const shovelSites = commands.filter(action => action.action === 'shovel' &&
    !(previous?.result?.ok === false && previous.action === action.action &&
      action.args.every((arg, index) => arg === previous.args[index])));
  if (!placements.length && !shovelSites.length) return wait;

  const lanes = rankLanes(state).map(lane => ({
    ...lane, danger: dangerScore(lane),
    rearPots: lane.openPots.filter(pot => pot.col <= 2).length,
  }));
  const emptyPots = lanes.reduce((sum, lane) => sum + lane.openPots.length, 0);
  const shooters = lanes.reduce((sum, lane) => sum + lane.guns.length, 0);
  const ready = seed => seedbank.filter(card => card.seed === seed && card.ready).length;
  const count = seed => seedbank.filter(card => card.seed === seed).length;
  const onBoard = seed => plants.some(plant => plant.seed === seed && !plant.asleep);
  const activeBall = boss?.projectile;
  const approachingSpit = [86, 87, 89].includes(boss?.phase);
  const quietInterval = !activeBall && !approachingSpit && (boss?.nextHeadTicks ?? 0) >= 1050;
  const reservePepper = boss?.hp < 24000 && seedbank.length < CONVEYOR_BACKLOG && shooters >= 6 ? 2 : 1;
  const bungeeTiles = (state.zombies ?? []).filter(zombie =>
    zombie.typeName === 'BUNGEE' && zombie.phase >= 4 && zombie.phase <= 7);
  const isBungeeTile = (row, col) => bungeeTiles.some(zombie => zombie.row === row && zombie.col === col);
  const headWindow = boss?.vulnerable && ((boss.headTicks ?? 200) + boss.frozenTicks > 110);
  const lethalPepper = headWindow && boss.hp <= 1800;
  const take = (action, reason) => action && { ...action, reason };
  const inDanger = (row, col) => {
    const hazard = boss?.hazard;
    return hazard && row >= hazard.row && row < hazard.row + hazard.height &&
      col >= hazard.col && col < hazard.col + hazard.width;
  };
  const counterSite = (row, col) => {
    const lane = lanes[row];
    const plantX = 40 + col * 80;
    if (inDanger(row, col) || isBungeeTile(row, col)) return 0;
    const imminent = lane.targets.filter(zombie =>
      zombie.x > plantX - 120 && approachingX(zombie, FUSE_TICKS + 30) < plantX + 75);
    const pot = plants.find(plant => plant.row === row && plant.col === col && plant.seed === POT);
    if (!pot && imminent.some(zombie => ['ZAMBONI', 'GARGANTUAR', 'JACK_IN_THE_BOX'].includes(zombie.typeName))) return 0;
    if (pot?.beingEaten && pot.hp < 145) return 0;
    const ballX = activeBall?.x ?? 520;
    if (row === activeBall?.row && (activeBall.type === 'fire' || activeBall.type === 'ice') &&
        plantX + 100 >= ballX && plantX - 60 <= ballX) return 0;
    return 42 - Math.abs(col - 1) * 2 + Math.min(8, (lane.lead - plantX) / 100) - Math.min(24, imminent.length * 8);
  };
  const emergencyShovel = score => choosePlacement(shovelSites, (row, col) => {
    const site = score(row, col);
    if (!site) return 0;
    const gun = lanes[row].guns.find(plant => plant.col === col);
    return 30 + site - (gun?.seed === MELON ? 20 : 0) - (gun?.hp ?? 300) / 30;
  });

  if (activeBall?.type === 'fire' && !onBoard(ICE)) {
    const ice = choosePlacement(placements, (row, col, seed) =>
      seed === ICE && row !== activeBall.row ? counterSite(row, col) : 0);
    if (ice) return take(ice, '火球已经生成，用其他行的寒冰菇熄灭火球。');
    const pot = ready(ICE) && choosePlacement(placements, (row, col, seed) =>
      seed === POT && col < ROOF_COLUMNS && row !== activeBall.row ? counterSite(row, col) : 0);
    if (pot) return take(pot, '先在火球路线之外放花盆，为寒冰菇准备落点。');
  }
  if (activeBall?.type === 'ice' && !plants.some(plant => plant.seed === PEPPER && plant.row === activeBall.row)) {
    const site = (row, col) => row === activeBall.row && counterSite(row, col) > 0
      ? counterSite(row, col) + Number(col <= 2) * 5 : 0;
    const pepper = choosePlacement(placements, (row, col, seed) => seed === PEPPER ? site(row, col) : 0);
    if (pepper) return take(pepper, '冰球已经生成，用同一行的火爆辣椒融掉冰球。');
    const pot = ready(PEPPER) && choosePlacement(placements, (row, col, seed) =>
      seed === POT && col < ROOF_COLUMNS ? site(row, col) : 0);
    if (pot) return take(pot, '为拦截冰球，在它所在的行补一个花盆。');
    const shovel = ready(PEPPER) && emergencyShovel(site);
    if (shovel) return take(shovel, '冰球所在行已无空盆，铲掉一株投手腾出同排辣椒落点。');
  }
  if (!activeBall && boss?.windup?.type === 'ice' && ready(PEPPER)) {
    const targetRow = boss.windup.row;
    if (!lanes[targetRow].openPots.some(pot => counterSite(targetRow, pot.col) > 0)) {
      const site = (row, col) => row === targetRow && col <= 2 ? counterSite(row, col) : 0;
      const pot = choosePlacement(placements, (row, col, seed) => seed === POT ? site(row, col) : 0);
      if (pot) return take(pot, '已读到冰球蓄力，提前为目标行预备辣椒落点。');
      const shovel = emergencyShovel(site);
      if (shovel) return take(shovel, '冰球即将吐出且该行无空盆，提前铲出辣椒落点。');
    }
  }

  const lanesInDanger = lanes.filter(lane => lane.danger > 0);
  const approachingZamboni = lane => lane.targets.some(zombie =>
    zombie.typeName === 'ZAMBONI' && zombie.x < 510 && (zombie.hp > 320 || zombie.x < 210));
  const runningPogo = lane => lane.targets.some(zombie =>
    zombie.typeName === 'POGO' && zombie.x < 350 && approachingX(zombie, 220) < 260 && !canFreeze(zombie));
  const rescuePepper = (row, col, seed) => {
    const lane = lanes[row];
    if (seed !== PEPPER || !(lane.danger || approachingZamboni(lane)) || !counterSite(row, col) ||
        plants.some(plant => plant.row === row && plant.seed === PEPPER)) return 0;
    const imminent = lane.nearInTwoSeconds < (lane.mowerReady ? 105 : 165) &&
      (lane.rearPower < 2 || lane.hp >= 420 || runningPogo(lane));
    const urgentWithoutIce = imminent && (!ready(ICE) ||
      lane.targets.some(zombie => zombie.x < 190 && !canFreeze(zombie)));
    const tankNear = lane.targets.some(zombie => zombie.typeName === 'ZAMBONI' &&
      approachingX(zombie, 220) < (count(PEPPER) > 1 ? 190 : 105));
    const stopZamboni = approachingZamboni(lane) && !activeBall && (tankNear ||
      quietInterval && lane.targets.some(zombie => zombie.typeName === 'ZAMBONI' && zombie.x < 370));
    const stopPogo = runningPogo(lane) && (quietInterval || lane.nearInTwoSeconds < 135);
    const canSpendReserve = !activeBall && (urgentWithoutIce || stopZamboni || stopPogo) ||
      imminent && !lane.mowerReady;
    if (count(PEPPER) <= reservePepper && !canSpendReserve) return 0;
    if (!imminent && !stopZamboni && !stopPogo && lane.rearPower >= 1.5 &&
        lane.targets.every(zombie => zombie.x > 135 && canFreeze(zombie))) return 0;
    return lane.danger + Number(imminent) * 48 + Number(stopZamboni || stopPogo) * 33 + counterSite(row, col) / 5;
  };
  const rescue = choosePlacement(placements, rescuePepper);
  if (rescue) return take(rescue, '在地面僵尸触发清洁车前，用辣椒清理危险行。');

  const iceRested = (state.ticks ?? 0) - lastIceTick >= 320;
  const canFreezeLane = lane => lane.targets.some(zombie =>
    zombie.x < 350 && zombie.x > -45 && canFreeze(zombie) &&
    (lane.lead + 65 >= zombie.x || lane.targets.length >= 3));
  const farFromSpit = (boss?.nextHeadTicks ?? 0) >= 2700;
  const urgentWithLastIce = !activeBall && !approachingSpit && lanesInDanger.some(lane => {
    if (!canFreezeLane(lane) || lane.danger < 112) return false;
    const closeHp = lane.targets.filter(zombie => zombie.x < 230)
      .reduce((sum, zombie) => sum + zombie.hp + (zombie.helmHp ?? 0) + (zombie.shieldHp ?? 0), 0);
    const salvo = lane.guns.filter(gun => 40 + 80 * gun.col < lane.lead + 50)
      .reduce((sum, gun) => sum + (gun.seed === MELON ? 80 : gun.seed === CABBAGE ? 40 : 20), 0);
    return lane.nearInTwoSeconds < (farFromSpit ? 120 : 45) &&
      (closeHp > salvo * 1.5 || lane.lead < 75);
  });
  const rescueIce = !onBoard(ICE) && iceRested && activeBall?.type !== 'fire' && (
    urgentWithLastIce ||
    count(ICE) > 1 && lanesInDanger.some(lane => canFreezeLane(lane) && (lane.lead < 335 || lane.danger >= 108)) ||
    lanesInDanger.filter(lane => !lane.mowerReady && lane.lead < 170 && canFreezeLane(lane)).length >= 2);
  if (rescueIce) {
    const ice = choosePlacement(placements, (row, col, seed) =>
      seed === ICE && row !== activeBall?.row ? counterSite(row, col) : 0);
    if (ice) return take(ice, '危险行来不及放辣椒时，从安全行用寒冰菇为清洁车争取时间。');
  }

  const rescuePot = choosePlacement(placements, (row, col, seed) => {
    const lane = lanes[row];
    if (seed !== POT || col > 2 || !(lane.danger || approachingZamboni(lane)) ||
        lane.openPots.some(pot => counterSite(row, pot.col) > 0) ||
        row === activeBall?.row || !counterSite(row, col)) return 0;
    if (!ready(PEPPER) && (lane.lead < -35 || lane.lead > 390)) return 0;
    return Math.max(lane.danger, approachingZamboni(lane) ? 150 : 0) + 10 - col * 2;
  });
  if (rescuePot) return take(rescuePot, '优先为来敌接近且无空盆的行补后排辣椒落点。');
  const shovel = ready(PEPPER) && !activeBall && emergencyShovel((row, col) => {
    const lane = lanes[row];
    if (lane.nearInTwoSeconds >= 145 && !approachingZamboni(lane) && !runningPogo(lane)) return 0;
    return rescuePepper(row, col, PEPPER);
  });
  if (shovel) return take(shovel, '来敌即将突破且没有空盆，牺牲一株投手腾出同排辣椒落点。');

  const pepper = !onBoard(PEPPER) && choosePlacement(placements, (row, col, seed) => {
    if (seed !== PEPPER || !counterSite(row, col) || row === activeBall?.row) return 0;
    const lane = lanes[row];
    const critical = lane.lead < 235 && !lane.mowerReady && (lane.rearPower < 1.5 || lane.hp >= 850);
    const crushesHeavyWave = lane.hp >= 1200 && lane.lead < 385 &&
      (!lane.mowerReady || lane.rearPower < 1.5);
    if (critical) return 130 + lane.hp / 60 - lane.lead / 10;
    if (lethalPepper) return 125 + counterSite(row, col);
    if (count(PEPPER) <= reservePepper || activeBall?.type === 'ice' ||
        lanesInDanger.some(target => target.nearInTwoSeconds < 155)) return 0;
    if (headWindow && boss.frozenTicks < 75) {
      return 80 + Math.min(lane.hp / 30, 25) + counterSite(row, col) / 10;
    }
    return crushesHeavyWave ? 70 + lane.hp / 100 : 0;
  });
  if (pepper) return take(pepper, lethalPepper ? 'Boss 头部暴露，用火爆辣椒争取完成最后一击。' :
    '用备用火爆辣椒削减暴露的 Boss 血量，或清理逼近的重兵行。');

  const dangerousLanes = lanes.filter(lane =>
    !lane.mowerReady && lane.lead < 295 && lane.rearPower < 1.5 && canFreezeLane(lane));
  const bungeeThreat = boss?.phase === BUNGEES_DOWN && bungeeTiles.filter(zombie =>
    zombie.phase === 6 && plants.some(plant => FIREPOWER.has(plant.seed) &&
      plant.row === zombie.row && plant.col === zombie.col && plant.hp > 0)).length >= 2;
  const freeze = !onBoard(ICE) && !onBoard(PEPPER) && iceRested && activeBall?.type !== 'fire' &&
    (dangerousLanes.length >= 2 || count(ICE) > 1 &&
      ((boss?.vulnerable && boss.frozenTicks <= 120 && shooters >= 4 &&
        ((boss.headTicks ?? 230) + boss.frozenTicks > FUSE_TICKS + 12)) || bungeeThreat));
  if (freeze) {
    const ice = choosePlacement(placements, (row, col, seed) =>
      seed === ICE && row !== activeBall?.row ? counterSite(row, col) : 0);
    if (ice) return take(ice, '用富余的寒冰菇延长 Boss 低头时间或冻结逼近的僵尸。');
  }

  const deployment = choosePlacement(placements, (row, col, seed) => {
    const lane = lanes[row];
    if (col >= ROOF_COLUMNS || row === activeBall?.row || inDanger(row, col) ||
        isBungeeTile(row, col) || !FIREPOWER.has(seed)) return 0;
    const tileX = 40 + col * 80;
    if (lane.lead < tileX + 25) return 0;
    const exposed = lane.lead < tileX + 100;
    if (exposed && seed === MELON && lane.rearPower > 0) return 0;
    const uncovered = lane.power < 0.8;
    const lastPot = lane.openPots.length <= 1;
    const isLastRearPot = col <= 2 && lane.rearPots <= 1;
    if (isLastRearPot && (!uncovered || lane.nearInTwoSeconds < 450 || ready(POT))) return 0;
    if (lastPot && !uncovered && emptyPots <= MIN_SPARE_POTS && !ready(POT) &&
        lane.lead > 500 && seedbank.length < CONVEYOR_BACKLOG) return 0;
    const value = seed === MELON ? 30 : seed === CABBAGE ? 9 : 5;
    const nearby = lanes.filter(other => Math.abs(other.row - row) <= 1 && other.lead < 650).length;
    const nearbyMelons = lanes.filter(other => Math.abs(other.row - row) <= 1)
      .reduce((sum, other) => sum + other.guns.filter(gun => gun.seed === MELON).length, 0);
    return 88 + value + (uncovered ? 36 : 0) + (lane.lead < 650 ? 16 : 0) -
      11 * lane.power - (lastPot ? 22 : 0) - (exposed ? 25 : 0) +
      (seed === MELON ? nearby * 4 - nearbyMelons * 4 : 0) - Math.abs(col - 4) * 3;
  });

  const pot = choosePlacement(placements, (row, col, seed) => {
    if (seed !== POT || row === activeBall?.row || inDanger(row, col) || isBungeeTile(row, col)) return 0;
    const lane = lanes[row];
    if (col > 7 || lane.lead < 40 + 80 * col + 45) return 0;
    if (col >= ROOF_COLUMNS) return seedbank.length >= CONVEYOR_BACKLOG && count(POT) >= 3 ? 8 - col : 0;
    const urgent = !lane.power && lane.lead < 540;
    const missing = !lane.openPots.length;
    if (col <= 2 && !lane.rearPots) return 91 + Number(urgent) * 28 - col * 2;
    if (missing || emptyPots < MIN_SPARE_POTS || seedbank.length >= CONVEYOR_BACKLOG || count(POT) >= 4) {
      return 34 + (missing ? 38 : 0) + (urgent ? 38 : 0) + (emptyPots < MIN_SPARE_POTS ? 19 : 0) -
        lane.openPots.length * 5 - Math.abs(col - 3) * 3;
    }
    return 0;
  });
  const readyRearPot = pot && pot.args[1] <= 2 && !lanes[pot.args[0]].rearPots;
  const shotLane = deployment && lanes[deployment.args[0]];
  if (pot && pot.args[1] < ROOF_COLUMNS && emptyPots < MIN_SPARE_POTS &&
      (!shotLane || shotLane.lead >= 440 || shotLane.power > 0)) {
    return take(pot, '空花盆不足，先补盆恢复传送带抽取投手的机会。');
  }
  if (readyRearPot && shotLane?.power > 0) {
    return take(pot, '先补一个缺失的后排空花盆，为该行保留紧急清场位置。');
  }
  if (deployment) return take(deployment, '按逐行火力和来敌距离布置投手，优先在屋顶坡面建立分散火力。');
  if (pot) return take(pot, '补充坡面空花盆，保留各行的反制落点并腾出传送带空间。');

  if (seedbank.length >= CONVEYOR_BACKLOG && count(PEPPER) >= 4 && !onBoard(PEPPER) &&
      (quietInterval || boss?.phase === HEAD_RETRACTING)) {
    const surplus = choosePlacement(placements, (row, col, seed) =>
      seed === PEPPER && lanes[row].targets.length ? counterSite(row, col) : 0);
    if (surplus) return take(surplus, '传送带辣椒积压，用富余的一张清理当前有敌人的行。');
  }
  return wait;
}

export function createScriptPlayer() {
  let lastIceTick = -Infinity;
  return {
    plan(state, previous, triggers, signal) {
      signal?.throwIfAborted();
      const lanes = rankLanes(state).sort((left, right) => left.lead - right.lead);
      const projectile = state.boss?.projectile;
      return {
        phase: projectile ? 'counter' : state.boss?.vulnerable ? 'attack' : 'conveyor',
        objective: projectile ? `拦截第 ${projectile.row + 1} 行的${projectile.type === 'fire' ? '火球' : '冰球'}` :
          state.boss?.vulnerable ? '抓住低头窗口集中打击并延长输出时间' : '补投手和空花盆，保留两种反制牌',
        priorityRows: lanes.slice(0, 3).map(lane => lane.row),
        reserveSun: 0,
        sunflowerTarget: 0,
        preferredSeeds: [],
      };
    },
    decide(state, previous, signal) {
      signal?.throwIfAborted();
      if (state.screenName === 'PLAYING') {
        if (previous?.action === 'plant' && previous.args[2] === ICE && previous.result?.ok &&
            Number.isFinite(previous.result.ticks)) {
          lastIceTick = Math.max(lastIceTick, previous.result.ticks);
        }
        return chooseBattleAction(state, previous, lastIceTick);
      }
      return state.commands.find(action => action.action !== 'wait') ?? state.commands[0];
    },
  };
}
