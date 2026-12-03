const PEA = 0;
const SUNFLOWER = 1;
const CHERRY = 2;
const WALL = 3;
const MINE = 4;
const SNOW_PEA = 5;
const REPEATER = 7;
const PUFF = 8;
const SUN_SHROOM = 9;
const FUME = 10;
const SCAREDY = 13;
const DOOM = 15;
const LILY = 16;
const SQUASH = 17;
const THREEPEATER = 18;
const KELP = 19;
const TALL = 23;
const SEA_SHROOM = 24;
const CACTUS = 26;
const SPLIT = 28;
const STAR = 29;
const CABBAGE = 32;
const POT = 33;
const KERNEL = 34;
const MELON = 39;
const BOWLING_LEVEL = 5;
const LAND_ROWS = [0, 1, 4, 5];
const WATER_ROWS = [2, 3];
const NIGHT = new Set(['2_NIGHT', '4_FOG']);
const ECONOMY = new Set([SUNFLOWER, SUN_SHROOM]);
const SHORT_RANGE = new Set([PUFF, FUME, SEA_SHROOM]);
const WEIGHTS = new Map([
  [PEA, 1], [SNOW_PEA, 1.15], [REPEATER, 2], [PUFF, 1], [FUME, 1.4], [SCAREDY, 1],
  [THREEPEATER, 1], [SEA_SHROOM, 1], [CACTUS, 1], [SPLIT, 1], [STAR, 1.4],
  [CABBAGE, 1], [KERNEL, 0.9], [MELON, 2.2],
]);

// Edit these starting priorities in a working copy while the launcher is running.
export const scriptPolicy = {
  sunflowerTarget: { day: 8, night: 9, pool: 10, roof: 8 },
  openingEconomy: 3,
  engageAtX: 650,
  // 3-4 wave 3 had eight sunflowers and no water defenses. Prepare before the first pool wave.
  poolPrepWave: 3,
  threatenedReserve: 100,
  replanMs: 12_000,
};

function terrain(board) {
  if (['3_POOL', '4_FOG'].includes(board?.background)) return 'pool';
  if (board?.background === '5_ROOF') return 'roof';
  return NIGHT.has(board?.background) ? 'night' : 'day';
}

function preferredSeeds(state) {
  const { board } = state;
  if (board?.background === '4_FOG') {
    return [SUNFLOWER, PUFF, SEA_SHROOM, LILY, PEA, KELP, FUME, WALL, CHERRY, REPEATER, TALL, SNOW_PEA];
  }
  switch (terrain(board)) {
    case 'pool': return [SUNFLOWER, PEA, LILY, WALL, KELP, REPEATER, CHERRY, SNOW_PEA, SQUASH, THREEPEATER];
    case 'night': return [SUNFLOWER, SUN_SHROOM, PUFF, FUME, SCAREDY, PEA, WALL, CHERRY, REPEATER, DOOM, MINE];
    case 'roof': return [SUNFLOWER, POT, CABBAGE, KERNEL, MELON, WALL, CHERRY, SQUASH, TALL];
    default: return [SUNFLOWER, PEA, REPEATER, WALL, CHERRY, MINE, SNOW_PEA, SQUASH, TALL];
  }
}

function reaches(plant, threat, allowance = 0) {
  if (!threat) return true;
  const offset = plant.seed === THREEPEATER ? 1 : 0;
  if (Math.abs(plant.row - threat.row) > offset) return false;
  const max = threat.peaMaxCol ?? Math.floor((threat.x - 22) / 80);
  return plant.col <= max - allowance;
}

function firepower(state, row, threat) {
  return (state.plants ?? []).reduce((total, plant) => {
    if (plant.asleep || Math.abs(plant.row - row) > Number(plant.seed === THREEPEATER) ||
        !reaches(plant, threat) || (SHORT_RANGE.has(plant.seed) && threat?.x > 320 + 80 * plant.col)) return total;
    return total + (WEIGHTS.get(plant.seed) ?? 0);
  }, 0);
}

function rankThreats(state) {
  return (state.threatsByRow ?? []).map(threat => {
    const laneHealth = (state.zombies ?? []).filter(zombie => zombie.row === threat.row)
      .reduce((total, zombie) => total + (zombie.hp ?? 0) + (zombie.helmHp ?? 0) + (zombie.shieldHp ?? 0), 0);
    const drowning = threat.type === 'SNORKEL' && !threat.eating;
    const power = drowning ? 0 : firepower(state, threat.row, threat);
    const distance = Math.max(130, threat.x + 120);
    const health = Math.max(180, threat.totalHp ?? 0, laneHealth);
    return { ...threat, health, power, risk: health / distance * (threat.mowerReady ? 1 : 2.5) / (0.7 + power) };
  }).sort((a, b) => b.risk - a.risk);
}

function isLittleTrouble(state) {
  const { board } = state;
  return board?.conveyorBelt && board.modeName === 'ADVENTURE' &&
    board.background === '3_POOL' && (board.level ?? state.level) === 25;
}

function chooseLittleTroubleAction(state, threats, placements, shooter) {
  const { plants = [], zombies = [], mowerRows = [], seedbank = [] } = state;
  const lanes = [...LAND_ROWS, ...WATER_ROWS].map(row => {
    const threat = threats.find(target => target.row === row);
    const fire = firepower(state, row, threat);
    const front = plants.some(plant => plant.row === row && plant.seed === WALL && plant.col >= 4 &&
      (plant.hp ?? 4000) > 500 && 40 + 80 * plant.col <= (threat?.x ?? 900) + 25);
    const openPad = plants.filter(plant => plant.row === row && plant.seed === LILY &&
      !plants.some(other => other.row === row && other.col === plant.col && other.seed !== LILY));
    return { row, threat, fire, front, openPad, shot: shooter(row, PEA, threat), water: WATER_ROWS.includes(row) };
  });
  const decorate = (command, reason) => command && { ...command, reason };
  const backlogged = seedbank.length >= 7;
  let bomb;
  let bombScore = 0;
  let bombIsUrgent = false;
  for (const next of placements.filter(({ args: [, , seed] }) => seed === CHERRY)) {
    const [row, col] = next.args;
    const centerX = 80 + 80 * col;
    let urgent = false;
    const score = zombies.reduce((sum, zombie) => {
      const football = zombie.typeName === 'FOOTBALL';
      const snorkel = zombie.typeName === 'SNORKEL' && !zombie.eating;
      const hitCenter = zombie.x + (football ? 78 : snorkel ? 43 : 57) -
        (zombie.eating ? 0 : football ? 40 : 25);
      const rowGap = Math.abs(row - zombie.row);
      if (rowGap > 1 || Math.hypot(centerX - hitCenter, rowGap * 85) > 108) return sum;
      const emergency = zombie.x < 250 && !mowerRows.includes(zombie.row);
      urgent ||= emergency;
      return sum + 1 + (football || snorkel ? 1 : 0) + (emergency ? 3 : 0);
    }, 0);
    if ((urgent && !bombIsUrgent) || (urgent === bombIsUrgent && score > bombScore)) {
      bomb = next;
      bombScore = score;
      bombIsUrgent = urgent;
    }
  }
  const canBomb = bombScore >= (backlogged ? 2 : 3);
  const waterCovered = lanes.every(lane => !lane.water || lane.fire >= 1);
  const bombReason = '用樱桃炸弹拦截密集或逼近的僵尸。';
  if (canBomb && (bombIsUrgent || waterCovered)) return decorate(bomb, bombReason);

  const ordered = lanes.sort((a, b) =>
    Number(b.fire === 0) - Number(a.fire === 0) ||
    (b.threat?.risk ?? 0) - (a.threat?.risk ?? 0) ||
    a.fire - b.fire || Number(b.water) - Number(a.water));
  const scores = placements.map(next => {
    const [row, col, seed] = next.args;
    const lane = ordered.find(candidate => candidate.row === row);
    if (!lane) return { next, score: 0 };
    const { threat, fire, front, water, openPad, shot } = lane;
    const x = threat?.x ?? 900;
    const snorkel = threat?.type === 'SNORKEL' && !threat.eating;
    const priority = ordered.length - ordered.indexOf(lane);
    if (seed === PEA && shot === next && fire < (backlogged ? 4 : 3)) {
      return { next, score: (fire === 0 ? (water ? 84 : 72) : fire < 2 ? 48 : 27) + priority,
        reason: '把传送带豌豆射手分配给火力较弱的行。' };
    }
    if (seed === WALL && !front && col >= 3 && 40 + 80 * col <= x + 25 &&
        (fire >= 1 || (threat && col >= 4))) {
      return { next, score: (snorkel ? 88 : threat ? 53 : 31) + priority - Math.abs(col - 5),
        reason: snorkel ? '在水路射手前放坚果，引潜水僵尸浮出水面。' : '在射手前排放坚果，为火力争取时间。' };
    }
    if (seed === LILY && water && 40 + 80 * col <= x - 35) {
      const rear = col <= 3 && fire < 2 && !openPad.some(plant => plant.col <= 3) &&
        reaches({ row, col, seed }, threat, 1);
      const forward = col >= 4 && fire >= 1 && !front && !openPad.some(plant => plant.col >= 4);
      if (rear || forward) {
        return { next, score: (rear ? (fire === 0 ? 57 : 32) : snorkel ? 80 : 37) + priority -
          Math.abs(col - (rear ? 2 : 5)),
        reason: rear ? '在空缺水路放后排睡莲，准备部署豌豆射手。' : '先铺前方睡莲，给水路坚果准备拦截点。' };
      }
    }
    return { next, score: 0 };
  });
  const best = scores.reduce((winner, candidate) => candidate.score > winner.score ? candidate : winner, { score: 0 });
  if (best.score) return decorate(best.next, best.reason);
  if (canBomb) return decorate(bomb, bombReason);
  if (backlogged) {
    const spare = bomb ?? placements.find(({ args: [, col, seed] }) => col >= 6 && [WALL, LILY, CHERRY].includes(seed));
    return decorate(spare, '传送带积压，先用一张卡腾出后续补给位置。');
  }
}

function makePlan(state) {
  const { board } = state;
  const ground = terrain(board);
  const threats = rankThreats(state);
  const sunflowers = (state.plants ?? []).filter(plant => ECONOMY.has(plant.seed)).length;
  const danger = threats.some(threat => !threat.mowerReady && threat.x <= 340 && threat.risk >= 1.4);
  const weakLane = threats.some(threat => threat.x < scriptPolicy.engageAtX && !threat.power);
  const littleTrouble = isLittleTrouble(state);
  const developing = sunflowers < scriptPolicy.openingEconomy && !danger && !weakLane;
  const phase = danger ? 'defend' : littleTrouble ? 'conveyor' : developing ? 'economy' : 'balanced';
  const objective = phase === 'defend' ? '保住推车已用掉的危险行' :
    phase === 'conveyor' ? '用传送带卡补齐六行火力和水路拦截' :
      phase === 'economy' ? '先建立阳光收入' : '按来敌和现有火力补齐各行防线';
  const priorityRows = threats.slice(0, 3).map(threat => threat.row);
  const reserveSun = littleTrouble ? 0 : phase === 'defend' ? scriptPolicy.threatenedReserve : weakLane ? 75 : 0;
  return {
    phase, objective, priorityRows, reserveSun,
    sunflowerTarget: littleTrouble ? 0 :
      state.level === 2 ? Math.min(6, scriptPolicy.sunflowerTarget[ground]) : scriptPolicy.sunflowerTarget[ground],
    preferredSeeds: state.screenName === 'SEED_CHOOSER' ? preferredSeeds(state) : [],
  };
}

function chooseBattleAction(state, strategy, previous) {
  const { board, commands, plants = [], seedbank = [] } = state;
  const command = name => commands.find(candidate => candidate.action === name);
  const forced = state.emergencyPlant ?? command('collectAwards') ?? command('shovel') ?? command('collectSun');
  if (forced) return forced;
  const hammer = (state.threatsByRow ?? []).find(threat =>
    commands.some(candidate => candidate.action === 'whack' && candidate.args[0] === threat.row));
  if (hammer) return { ...commands.find(next => next.action === 'whack' && next.args[0] === hammer.row), reason: '锤最近的僵尸。' };

  const pool = terrain(board) === 'pool';
  const roof = terrain(board) === 'roof';
  const isNight = NIGHT.has(board?.background);
  const water = row => pool && WATER_ROWS.includes(row);
  const health = plant => (plant.hp ?? 300) > 0;
  const policy = { ...makePlan(state), ...strategy };
  const threats = rankThreats(state).map(threat => ({
    ...threat, risk: threat.risk * (policy.priorityRows.includes(threat.row) ? 1.12 : 1),
  })).sort((a, b) => b.risk - a.risk);
  const threatIn = row => threats.find(threat => threat.row === row);
  const placements = commands.filter(next => next.action === 'plant' &&
    !(previous?.result?.ok === false && previous.action === 'plant' &&
      next.args.every((part, index) => part === previous.args[index])));
  const options = (row, seed) => placements.filter(next => next.args[0] === row && next.args[2] === seed);
  const card = seed => seedbank.find(candidate => candidate.seed === seed);
  const sun = board?.sun ?? state.sun ?? 0;
  const take = (next, reason) => next && { ...next, reason };
  const closest = (candidates, target) => candidates.reduce((best, next) =>
    !best || Math.abs(next.args[1] - target) < Math.abs(best.args[1] - target) ? next : best, undefined);
  const shooter = (row, seed, threat) => {
    const candidates = options(row, seed).filter(({ args: [, col] }) =>
      (!threat || reaches({ row, col, seed }, threat, threat.x < 300 ? 0 : 1)) &&
      (!SHORT_RANGE.has(seed) || !threat || threat.x <= 570 + col * 60));
    const preferredCol = SHORT_RANGE.has(seed) ? Math.max(2, Math.min(5, (threat?.col ?? 8) - 2)) :
      water(row) || (threat?.x ?? 900) < 420 ? 2 : 3;
    return closest(candidates, preferredCol);
  };

  if (board?.conveyorBelt) {
    if (isLittleTrouble(state)) return chooseLittleTroubleAction(state, threats, placements, shooter) ?? command('wait');
    const bowling = state.level === BOWLING_LEVEL;
    for (const threat of threats.filter(target => target.x <= (bowling ? 610 : 700))) {
      const usable = placements.filter(({ args: [row, col, seed] }) =>
        row === threat.row && reaches({ row, col, seed }, threat));
      if (bowling) {
        const targetsNearby = threats.filter(target => Math.abs(target.row - threat.row) <= 1 && target.x < 575);
        const shots = targetsNearby.length < 2 ? usable.filter(next => next.args[2] === WALL) : usable;
        const roll = closest(shots.length ? shots : usable, 3);
        if (roll) return take(roll, '沿有来敌的草坪行滚出坚果。');
      } else {
        const attack = usable.find(next => WEIGHTS.has(next.args[2]));
        const blast = closest(usable.filter(next => [CHERRY, SQUASH, DOOM].includes(next.args[2])),
          Math.floor((threat.x + 20) / 80));
        if (attack) return take(attack, '用传送带卡片补有来敌的行。');
        if (blast && threat.x <= 420) return take(blast, '用传送带爆发牌清理逼近的僵尸。');
      }
    }
    const spare = placements.find(({ args: [row, , seed] }) => !bowling && WEIGHTS.has(seed) && firepower(state, row) < 2);
    return spare ? take(spare, '用传送带卡片提前补齐防线。') : command('wait');
  }

  if (state.level === 1 && plants.length < 2) {
    return take(closest(placements.filter(next => next.args[2] === PEA), 2), '种两株豌豆射手推进教程。') ?? command('wait');
  }

  // An emergency action from the adapter takes precedence over these tactical options.
  for (const threat of threats) {
    const { row, x, type, mowerReady, health: laneHealth, power } = threat;
    if (water(row) && x <= 560 && x >= 25 &&
        (type === 'SNORKEL' || (!mowerReady && power < 1 && x <= 280))) {
      const tileOverlap = col => Math.min(120 + col * 80, x + 74) - Math.max(40 + col * 80, x + 16);
      const kelp = options(row, KELP).filter(next => tileOverlap(next.args[1]) > 10)
        .sort((a, b) => tileOverlap(b.args[1]) - tileOverlap(a.args[1]))[0];
      const coverage = plants.some(plant => plant.row === row && plant.seed === KELP && tileOverlap(plant.col) > 0);
      if (kelp && !coverage) return take(kelp, '用缠绕海草拦截水路近敌。');
    }
    if (x < (mowerReady ? 205 : 360) && x > -125 && (power < 1 || laneHealth >= 650)) {
      const catchX = Math.max(0, x + 18);
      const squash = closest(options(row, SQUASH).filter(({ args: [, col] }) =>
        Math.abs(80 + 80 * col - catchX) < 100), Math.floor(catchX / 80));
      if (squash) return take(squash, '用窝瓜消灭突破防线的僵尸。');
      const bombs = placements.filter(({ args: [r, col, seed] }) => seed === CHERRY &&
        Math.abs(r - row) <= 1 && Math.hypot((r - row) * (pool ? 85 : 100), 80 + 80 * col - catchX) <= 105);
      const cherry = bombs.sort((a, b) => Math.abs(a.args[0] - row) - Math.abs(b.args[0] - row))[0];
      if (cherry && (!mowerReady || laneHealth >= 900)) return take(cherry, '用樱桃炸弹清除已突破或成群的僵尸。');
    }
  }

  const landEconomy = placements.filter(({ args: [row, col, seed] }) =>
    ECONOMY.has(seed) && !water(row) && col <= 2 && (threatIn(row)?.x ?? 900) > 410);
  const economyCount = plants.filter(plant => ECONOMY.has(plant.seed)).length;
  const economy = landEconomy.sort((a, b) => {
    const [ar, ac, as] = a.args;
    const [br, bc, bs] = b.args;
    const value = (row, col, seed) => (threatIn(row)?.x ?? 1000) / 180 +
      (col === 0 ? 3 : col === 1 ? 2 : 0) + (isNight && seed === SUN_SHROOM ? 1 : 0) +
      (!plants.some(plant => plant.row === row && ECONOMY.has(plant.seed)) ? 0.3 : 0);
    return value(br, bc, bs) - value(ar, ac, as);
  })[0];
  if (state.level === 2 && economyCount < 3) {
    return take(economy, '先种三株向日葵完成教程。') ?? command('wait');
  }
  if (economy && economyCount < scriptPolicy.openingEconomy &&
      !threats.some(t => t.x < scriptPolicy.engageAtX && !t.power) &&
      (policy.phase === 'economy' || state.level > 2 && !threats.some(t => t.x < 760 && !t.power))) {
    return take(economy, '空闲行先种向日葵，建立前期阳光收入。');
  }

  for (const threat of threats) {
    const { row, x, type, health: laneHealth, mowerReady } = threat;
    const power = firepower(state, row, threat);
    const needed = laneHealth >= 950 ? 3 : laneHealth >= 460 || type === 'SNORKEL' ? 2 : 1;
    const wantsCover = power < needed && x <= scriptPolicy.engageAtX || (!mowerReady && power < needed + 1);
    const underPressure = x < 410 || !mowerReady;
    const front = plants.find(plant => plant.row === row && [WALL, TALL].includes(plant.seed) && health(plant) &&
      40 + 80 * plant.col < x + 55 && plant.col >= 3);

    if (!front && x > 165 && x < 710 && (power >= 1 || type === 'SNORKEL') &&
        (type === 'SNORKEL' || laneHealth >= 520 || underPressure && laneHealth >= 320)) {
      const targetCol = Math.min(6, Math.floor((x - 25) / 80));
      const wall = [TALL, WALL].map(seed => closest(options(row, seed).filter(({ args: [, col] }) =>
        col >= 3 && 40 + 80 * col <= x + 10), targetCol)).find(Boolean);
      if (wall) return take(wall, type === 'SNORKEL' ? '在水路火力前放坚果，让潜水僵尸啃咬时浮出水面。' : '用前排坚果为后排火力争取输出时间。');
      if (type === 'SNORKEL' && x >= 325 && sun >= (card(LILY)?.cost ?? 25) + (card(WALL)?.cost ?? 50)) {
        const pad = closest(options(row, LILY).filter(({ args: [, col] }) =>
          col >= 3 && 40 + 80 * col <= x - 45), targetCol);
        if (pad) return take(pad, '在潜水僵尸前方搭睡莲，为坚果留下拦截位置。');
      }
    }
    if (!wantsCover) continue;

    const guns = roof ? [MELON, CABBAGE, KERNEL] : isNight ?
      [PUFF, SEA_SHROOM, FUME, REPEATER, PEA, SCAREDY, SNOW_PEA] :
      (power === 0 && sun < 300 ? [PEA, SNOW_PEA, REPEATER] : [REPEATER, SNOW_PEA, PEA]);
    const mine = power === 0 && x >= 370 && !pool && !isNight && !roof && economyCount < 4 &&
      closest(options(row, MINE).filter(({ args: [, col] }) => 40 + col * 80 < x - 270), 2);
    if (mine && !plants.some(plant => plant.row === row && plant.seed === MINE)) {
      return take(mine, '用能及时启动的土豆雷守住开局，节省阳光。');
    }
    const shot = guns.map(seed => shooter(row, seed, threat)).find(Boolean);
    if (shot) return take(shot, '按来敌距离，把火力补在当前僵尸前进方向上的空格。');
    if (water(row) || roof) {
      const supportSeed = water(row) ? LILY : POT;
      const shelter = state.poolLanes?.find(lane => lane.row === row);
      if (shelter?.openPadCols.length) continue;
      const pad = closest(options(row, supportSeed).filter(({ args: [, col] }) =>
        reaches({ row, col, seed: supportSeed }, threat, 1)), 2);
      if (pad) return take(pad, '先布置支撑格，为该行下一株射手留出位置。');
    }
  }

  const preparePool = pool && board?.wave >= scriptPolicy.poolPrepWave;
  const uncoveredWater = preparePool && WATER_ROWS.some(row => firepower(state, row) < 1);
  const economyReserve = uncoveredWater ? Math.max(125, policy.reserveSun) : policy.reserveSun;
  const canExpandEconomy = economy && economyCount < policy.sunflowerTarget &&
    sun - (card(economy.args[2])?.cost ?? 50) >= economyReserve;
  if (canExpandEconomy && (!preparePool || economyCount < 5)) {
    return take(economy, '防线有余裕，补阳光产量。');
  }

  // Pool zombies usually arrive after several land waves. Have ranged fire and a front target ready.
  if (preparePool) {
    const rows = [...WATER_ROWS].sort((a, b) => firepower(state, a) - firepower(state, b));
    for (const row of rows) {
      const power = firepower(state, row);
      const layer = state.poolLanes?.find(lane => lane.row === row);
      const hasFront = plants.some(plant => plant.row === row && [WALL, TALL].includes(plant.seed) &&
        plant.col >= 4 && (plant.hp ?? 300) >= 500);
      const threat = threatIn(row);
      const safe = !threat || threat.x >= 465;
      if (safe && power >= 1 && !hasFront) {
        const wall = [TALL, WALL].map(seed => closest(options(row, seed).filter(next => next.args[1] >= 4), 5)).find(Boolean);
        if (wall) return take(wall, '水路已有后排火力，在前方放坚果拦住潜水僵尸。');
      }
      const wantsFire = power < (board.wave >= 10 ? 3 : 2);
      const gun = [REPEATER, SNOW_PEA, PEA, SEA_SHROOM].map(seed => shooter(row, seed, threat))
        .find(next => next && (hasFront || next.args[1] <= 3));
      if (safe && gun && wantsFire) return take(gun, '提前给水路叠加后排火力。');
      const needsFrontPad = safe && power >= 1 && !hasFront && !layer?.openPadCols.some(col => col >= 4);
      const needsRearPad = wantsFire && !layer?.openPadCols.some(col => col <= 3);
      const pad = needsFrontPad && sun >= 125 && closest(options(row, LILY).filter(next => next.args[1] >= 4), 5);
      if (pad) return take(pad, '在水路射手前方准备睡莲拦截点。');
      const rearPad = needsRearPad && sun >= 100 && closest(options(row, LILY).filter(next => next.args[1] <= 3), 2);
      if (rearPad) return take(rearPad, '放置后排睡莲，准备给水路补火力。');
    }
  }

  if (canExpandEconomy) return take(economy, '水路有余裕，继续扩大阳光收入。');

  const unguarded = (pool ? [...LAND_ROWS] : [0, 1, 2, 3, 4, 5]).sort((a, b) =>
    Number((state.mowerRows ?? []).includes(a)) - Number((state.mowerRows ?? []).includes(b)) ||
    firepower(state, a) - firepower(state, b));
  for (const row of unguarded) {
    const existing = firepower(state, row);
    if (existing >= (sun >= 325 ? 3 : 1) || (threatIn(row)?.x ?? 900) < 400 || sun < policy.reserveSun) continue;
    const seeds = roof ? [CABBAGE, KERNEL, MELON] : isNight ? [PUFF, FUME, PEA, SCAREDY] :
      sun >= 350 ? [REPEATER, SNOW_PEA, PEA] : [PEA, SNOW_PEA, REPEATER];
    const ordered = seeds.map(seed => shooter(row, seed, threatIn(row))).find(Boolean);
    if (ordered) return take(ordered, '在有余力时补尚未布防的可用行。');
  }
  const free = placements.find(({ args: [row, col, seed] }) => isNight && [PUFF, SEA_SHROOM].includes(seed) &&
    col >= 3 && col <= 6 && (threatIn(row)?.col ?? 9) >= col);
  return take(free, '把免费的夜间火力补到可用格。') ?? command('wait');
}

export function createScriptPlayer() {
  function plan(state, previous, triggers, signal) {
    signal?.throwIfAborted();
    return makePlan(state);
  }

  function decide(state, previous, signal, onAttempt, strategy) {
    signal?.throwIfAborted();
    const { screenName, commands } = state;
    if (screenName === 'PLAYING') return chooseBattleAction(state, strategy, previous);
    if (screenName === 'SEED_CHOOSER') {
      const preference = strategy?.preferredSeeds?.length ? strategy.preferredSeeds : preferredSeeds(state);
      const start = commands.find(command => command.action === 'startLevel');
      const seed = preference.map(id => commands.find(command => command.action === 'pickSeed' && command.args[0] === id)).find(Boolean);
      return start ?? (seed && { ...seed, reason: '按场地和当前可用卡选择植物。' }) ??
        commands.find(command => command.action === 'pickSeed' || command.action === 'wait') ?? commands[0];
    }
    return commands.find(command => command.action !== 'wait') ?? commands[0];
  }

  return { plan, decide, replanMs: scriptPolicy.replanMs };
}

export function createStrategyCoordinator({ plan, signal, record, report, replanMs = scriptPolicy.replanMs }) {
  let level;
  let current;
  let pending;
  let plannedSeedSelection = false;
  let lastBattleRequest;
  let sawSnorkel = false;

  function reset(nextLevel) {
    pending?.controller.abort();
    level = nextLevel;
    current = undefined;
    plannedSeedSelection = false;
    lastBattleRequest = undefined;
    sawSnorkel = false;
  }

  function request(state, triggers) {
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([signal, controller.signal]);
    const job = { controller };
    const startedAt = Date.now();
    pending = job;
    job.done = (async () => {
      let attempt;
      let strategy;
      let error;
      try {
        const next = await plan(state, current, triggers, requestSignal, value => { attempt = value; });
        if (!requestSignal.aborted) {
          strategy = { ...next, basedOnTick: state.ticks };
          current = strategy;
          report(state.level, triggers, strategy);
        }
      } catch (failure) {
        if (!requestSignal.aborted) {
          error = failure.message;
          report(state.level, triggers, undefined, error);
        }
      } finally {
        try {
          await record(state.level, {
            ...attempt, action: null, triggers, strategy, error,
            aborted: requestSignal.aborted,
            startedAt: new Date(startedAt).toISOString(), elapsedMs: Date.now() - startedAt,
          });
        } catch (failure) {
          report(state.level, triggers, undefined, `规划日志写入失败。${failure.message}`);
        } finally {
          if (pending === job) pending = undefined;
        }
      }
    })();
    return job.done;
  }

  async function update(state) {
    if (state.screenName === 'AWARD' || (state.screenName === 'PLAYING' && state.boardResult !== 0)) {
      reset();
      return;
    }
    if (state.level <= 0 || state.level == null || signal.aborted) return;
    if (state.level !== level) reset(state.level);

    if (state.screenName === 'SEED_CHOOSER' && !plannedSeedSelection &&
        state.commands.some(command => command.action === 'pickSeed' || command.action === 'startLevel')) {
      await pending?.done;
      if (signal.aborted) return;
      plannedSeedSelection = true;
      await request(state, ['seed_selection']);
    }

    if (state.screenName === 'PLAYING') {
      sawSnorkel ||= state.zombies?.some(zombie => zombie.typeName === 'SNORKEL') === true;
      const pressure = (state.threatsByRow ?? []).filter(threat => threat.x <= 400)
        .map(threat => `${threat.row}:${threat.x <= 200 ? 'critical' : 'close'}`).sort().join();
      const battle = { wave: state.board?.wave, mowerRows: state.mowerRows ?? [], sawSnorkel,
        pressure, observedAt: Date.now() };
      const triggers = [];
      if (!lastBattleRequest) triggers.push('battle_start');
      else {
        if (battle.wave !== lastBattleRequest.wave) triggers.push('wave_changed');
        if (lastBattleRequest.mowerRows.some(row => !battle.mowerRows.includes(row))) triggers.push('mower_lost');
        if (battle.sawSnorkel && !lastBattleRequest.sawSnorkel) triggers.push('snorkel_seen');
        if (battle.pressure !== lastBattleRequest.pressure) triggers.push('pressure_changed');
        if (battle.observedAt - lastBattleRequest.observedAt >= replanMs) triggers.push('scheduled_review');
      }
      if (!pending && triggers.length) {
        lastBattleRequest = battle;
        request(state, triggers);
      }
    }
    return current;
  }

  async function close() {
    reset();
    await pending?.done;
  }

  return { update, close };
}
