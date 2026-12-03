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
const UMBRELLA = 37;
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

function needsFogBalloonGuard(state) {
  const { board } = state;
  if (board?.background !== '4_FOG' || board.conveyorBelt || board.modeName !== 'ADVENTURE') return false;
  const level = board.level ?? state.level;
  return [33, 34, 39].includes(level) || (state.zombies ?? []).some(zombie => zombie.typeName === 'BALLOON') ||
    (state.threatsByRow ?? []).some(threat => threat.type === 'BALLOON');
}

function preferredSeeds(state) {
  const { board } = state;
  if (board?.background === '4_FOG') {
    const usual = [SUNFLOWER, PUFF, SEA_SHROOM, LILY, PEA, KELP, FUME, WALL, CHERRY, REPEATER, TALL, SNOW_PEA];
    return needsFogBalloonGuard(state) ?
      [CACTUS, SUN_SHROOM, PUFF, SEA_SHROOM, LILY, PEA, KELP, WALL, FUME, SUNFLOWER, CHERRY, REPEATER, TALL, SNOW_PEA] : usual;
  }
  switch (terrain(board)) {
    case 'pool': return [SUNFLOWER, PEA, LILY, WALL, KELP, REPEATER, CHERRY, SNOW_PEA, SQUASH, THREEPEATER];
    case 'night': return [SUNFLOWER, SUN_SHROOM, PUFF, FUME, SCAREDY, PEA, WALL, CHERRY, REPEATER, DOOM, MINE];
    case 'roof': return (board?.level ?? state.level) === 49
      ? [SUNFLOWER, POT, CABBAGE, MELON, UMBRELLA, WALL, CHERRY, SQUASH, KERNEL, TALL]
      : [SUNFLOWER, POT, CABBAGE, KERNEL, MELON, WALL, CHERRY, SQUASH, TALL];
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

function isPoolFinale(state) {
  const { board } = state;
  return board?.conveyorBelt && board.modeName === 'ADVENTURE' &&
    board.background === '3_POOL' && (board.level ?? state.level) === 30;
}

function choosePoolFinaleAction(state, threats, placements) {
  const JALAPENO = 20;
  const SPIKEWEED = 21;
  const TORCHWOOD = 22;
  const { plants = [], zombies = [], mowerRows = [], seedbank = [] } = state;
  const finalWave = state.board?.wavesTotal;
  const wave = state.board?.wave;
  const prepareAmbush = finalWave > 0 && wave >= finalWave - 4;
  const reservePepper = prepareAmbush && wave < finalWave &&
    seedbank.filter(card => card.seed === JALAPENO).length <= 1;
  const rows = [0, 1, 2, 3, 4, 5];
  const laneStatus = rows.map(row => {
    const threat = threats.find(target => target.row === row);
    const own = plants.filter(plant => plant.row === row);
    const enemies = zombies.filter(zombie => zombie.row === row && zombie.x <= 815);
    const x = threat?.x ?? 1000;
    const xHealth = threat?.totalHp ?? 0;
    const noMower = !mowerRows.includes(row);
    return {
      row, threat, own, enemies, x, xHealth, noMower, water: WATER_ROWS.includes(row),
      fire: firepower(state, row, threat),
      front: own.some(plant => plant.seed === TALL && plant.col >= 3 && (plant.hp ?? 8000) > 800 &&
        40 + 80 * plant.col <= x + 30),
      innerWall: own.some(plant => plant.seed === TALL && [3, 4].includes(plant.col) && (plant.hp ?? 8000) > 800),
      openPad: own.filter(plant => plant.seed === LILY &&
        !own.some(other => other.seed !== LILY && other.col === plant.col)),
    };
  });
  const backlogged = seedbank.length >= 7;
  let best;
  let bestScore = 0;

  for (const next of placements) {
    const [row, col, seed] = next.args;
    const lane = laneStatus[row];
    if (!lane) continue;
    const { threat, own, enemies, x, xHealth, noMower, water, front, fire, openPad, innerWall } = lane;
    const needsInnerWall = prepareAmbush && water && !innerWall;
    const tileX = 40 + 80 * col;
    let score = 0;
    let reason;

    if (seed === THREEPEATER) {
      const coverage = laneStatus.filter(target => Math.abs(target.row - row) <= 1 &&
        reaches({ row, col, seed }, target.threat, target.x > 260 ? 1 : 0));
      score = coverage.reduce((sum, target) => sum + Math.max(0, 3 - target.fire) * 7 +
        (target.x <= 630 ? (target.noMower ? 13 : 7) : 0), 0);
      if (coverage.length && (col <= 4 || backlogged)) score += 12 - Math.abs(col - 2) * 3;
      if (!coverage.some(target => target.fire < 3) && !backlogged) score = 0;
      reason = '把三线射手布在能覆盖较多缺火力草坪行的位置。';
    } else if (seed === LILY && water && tileX <= x - 40) {
      const rear = col <= 3 && !openPad.some(plant => plant.col <= 3);
      const forward = col >= 4 && !front && !openPad.some(plant => plant.col >= 4);
      if (rear && (fire < 3 || enemies.length)) score = 41 + (x < 680 ? 14 : 0) - Math.abs(col - 2) * 3;
      if (forward && (fire > 0 || enemies.length)) score = 35 + (threat?.type === 'DOLPHIN_RIDER' || threat?.type === 'SNORKEL' ? 30 : 0) -
        Math.abs(col - 5) * 3;
      if (prepareAmbush && rear) score = Math.max(score, 52 - Math.abs(col - 2) * 3);
      if (needsInnerWall && col === 4 && !openPad.some(plant => [3, 4].includes(plant.col))) {
        score = Math.max(score, 63);
        reason = '在末波泳池伏击位置后方铺睡莲，预备内侧高坚果。';
      }
      if (!score && backlogged) score = 11 - Math.min(8, Math.abs(col - 6));
      reason ??= rear ? '先放水路后排睡莲，为持续火力保留格子。' : '用睡莲为水路前排坚果或火炬准备格子。';
    } else if (seed === TALL && (!front || needsInnerWall) && col >= 3 && tileX <= x + 25) {
      const waterSpecial = threat?.type === 'DOLPHIN_RIDER' || threat?.type === 'SNORKEL';
      if (needsInnerWall && [3, 4].includes(col)) {
        score = 71 - Math.abs(col - 4) * 3;
        reason = '用内侧高坚果拦住末波直接从泳池冒出的僵尸。';
      } else if (!front && (fire || enemies.length || backlogged)) score = 35 + (x < 700 ? 22 : 0) +
        (waterSpecial ? 24 : 0) - Math.abs(col - 5) * 3;
      reason ??= '在火力前放高坚果，拦住跳跃或逼近的僵尸。';
    } else if (seed === TORCHWOOD && col >= 3 && tileX < x && fire &&
        !own.some(plant => plant.seed === TORCHWOOD)) {
      const hasLeftFire = plants.some(plant => plant.seed === THREEPEATER && Math.abs(plant.row - row) <= 1 &&
        plant.col < col);
      if (hasLeftFire) score = 29 + (x < 720 ? 18 : 0) + (front ? 8 : 0) - Math.abs(col - 4) * 3;
      reason = '把火炬放在三线射手和敌人之间，给这一行的豌豆加伤害。';
    } else if (seed === SPIKEWEED && !water && col >= 3 && tileX < x) {
      const wallAhead = own.some(plant => plant.seed === TALL && plant.col === col - 1);
      score = 28 + (x < 680 ? 16 : 0) + (wallAhead ? 16 : 0) - Math.abs(col - 6) * 2;
      reason = '在陆路前排铺地刺，让来敌经过时持续受伤。';
    } else if (seed === KELP && water && x >= 5 && x < 570) {
      const overlap = Math.min(tileX + 80, x + 74) - Math.max(tileX, x + 20);
      if (overlap > 8 && (x < 360 || xHealth >= 450 || threat?.type === 'SNORKEL')) {
        score = 92 + overlap / 10 + (noMower && x < 300 ? 60 : 0);
      }
      reason = '在水路敌人与格子重叠时用缠绕海草拖走它。';
    } else if (seed === SQUASH && x > -35 && x <= 440) {
      const overlap = Math.abs(tileX + 38 - (x + 53));
      if (overlap <= 70 && (!fire || xHealth >= 450 || x <= 190)) {
        score = 77 - overlap / 5 + (noMower && x < 300 ? 65 : 0);
      }
      reason = '把窝瓜放在近敌能触发的格子。';
    } else if (seed === JALAPENO) {
      const crowd = enemies.filter(zombie => zombie.x < 700).length;
      const emergency = noMower && x > -145 && x < 220;
      if (emergency || (!reservePepper && (crowd >= 4 || x < 265 && (xHealth >= 500 || noMower)))) {
        score = (emergency ? 165 : 72) + Math.min(crowd, 5) * 4 - Math.abs(col - 7);
        if (water) score -= 7; // Prefer an equally urgent land lane where the card needs no pad.
      } else if (!reservePepper && backlogged && enemies.length && x < 620) {
        score = 30 + Math.min(crowd, 5) * 7 - Math.abs(col - 7);
      }
      reason = '用火爆辣椒清理成群僵尸或即将失守的一行。';
    }

    if (!score && backlogged && col >= 4 && [TALL, TORCHWOOD, SPIKEWEED].includes(seed)) {
      score = 9;
      reason = '在前排消化传送带积压卡片，继续获取防守卡。';
    }
    if (score > bestScore) {
      best = { ...next, reason };
      bestScore = score;
    }
  }
  return best;
}

function isFogFinale(state) {
  const { board } = state;
  return board?.conveyorBelt && board.modeName === 'ADVENTURE' &&
    board.background === '4_FOG' && (board.level ?? state.level) === 40;
}

function chooseFogFinaleAction(state, threats, placements) {
  const BLOVER = 27;
  const PUMPKIN = 30;
  const MAGNET = 31;
  const DIGGER_TUNNELING = 32;
  const DIGGER_WALKING_BACK = 37;
  const { plants = [], zombies = [], seedbank = [], mowerRows = [] } = state;
  const air = zombies.filter(zombie => zombie.typeName === 'BALLOON' &&
    (zombie.flying ?? (zombie.flyingHp == null || zombie.flyingHp > 0)) && zombie.x <= 805);
  const diggers = zombies.filter(zombie => zombie.typeName === 'DIGGER' && zombie.x <= 805 &&
    (zombie.phase == null || zombie.phase >= DIGGER_TUNNELING && zombie.phase <= DIGGER_WALKING_BACK));
  const shoots = new Set([CACTUS, SEA_SHROOM, SPLIT, STAR]);
  const backedUp = seedbank.length >= 7;
  const lanes = Array.from({ length: 6 }, (_, row) => {
    const own = plants.filter(plant => plant.row === row);
    const threat = threats.find(target => target.row === row);
    const uncoveredAir = air.filter(zombie => zombie.row === row &&
      !own.some(plant => plant.seed === CACTUS && !plant.asleep && reaches(plant, zombie)));
    const ground = zombies.filter(zombie => zombie.row === row &&
      !air.includes(zombie) && !diggers.includes(zombie)).sort((a, b) => a.x - b.x)[0];
    const groundX = ground?.x ?? (threat?.type !== 'BALLOON' && threat?.type !== 'DIGGER' ? threat?.x : undefined) ?? 1000;
    return {
      row, own, threat, uncoveredAir, groundX, noMower: !mowerRows.includes(row),
      water: WATER_ROWS.includes(row),
      direct: own.filter(plant => [CACTUS, SEA_SHROOM, SPLIT].includes(plant.seed) && !plant.asleep),
      stars: own.filter(plant => plant.seed === STAR && !plant.asleep).length,
      openPad: own.filter(plant => plant.seed === LILY &&
        !own.some(other => other.col === plant.col && ![LILY, PUMPKIN].includes(other.seed))),
      diggers: diggers.filter(zombie => zombie.row === row),
    };
  });
  const uncoveredAir = lanes.flatMap(lane => lane.uncoveredAir);
  const nearAir = uncoveredAir.reduce((nearest, zombie) => Math.min(nearest, zombie.x), Infinity);
  let move;
  let topScore = 0;

  for (const next of placements) {
    const [row, col, seed] = next.args;
    const lane = lanes[row];
    if (!lane) continue;
    const { own, threat, water, direct, stars, openPad, groundX, noMower } = lane;
    const tileX = 40 + 80 * col;
    const airTarget = [...lane.uncoveredAir].sort((a, b) => a.x - b.x)[0];
    const groundThreat = groundX <= 680;
    const x = Math.min(groundX, airTarget?.x ?? Infinity);
    let score = 0;
    let reason;

    if (seed === BLOVER) {
      if (nearAir <= 350 || uncoveredAir.length >= 2) score = 177 + (nearAir <= 220 ? 20 : 0);
      else if (nearAir <= 590 && !placements.some(({ args: [r, c, card] }) =>
        card === CACTUS && lanes[r]?.uncoveredAir.some(zombie => reaches({ row: r, col: c, seed: card }, zombie)))) score = 126;
      else if (backedUp && (seedbank.length >= 9 || seedbank.filter(card => card.seed === BLOVER).length >= 2)) score = 19;
      score = score > 0 ? score + (water ? 0 : 4) - Math.abs(col - 7) : 0;
      reason = '用三叶草吹走逼近的气球僵尸。';
    } else if (seed === CACTUS && tileX <= x + 15) {
      const existing = own.filter(plant => plant.seed === CACTUS && !plant.asleep).length;
      if (airTarget && reaches({ row, col, seed }, airTarget)) score = 138 + (airTarget.x <= 390 ? 15 : 0);
      else if (!existing || direct.length < 2 || backedUp) score = 46 + (groundThreat ? 14 : 0) +
        (!existing ? 15 : 0) + (water && direct.length === 0 ? 10 : 0) - direct.length * 5;
      score -= Math.abs(col - (x <= 335 ? 1 : 2)) * 4;
      reason = airTarget ? '用同一行后方的仙人掌射破气球。' : '用仙人掌补向前火力及该行的防空。';
    } else if (seed === SPLIT && !water && tileX <= groundX + 25) {
      const surfaced = lane.diggers.find(zombie => zombie.phase === DIGGER_WALKING_BACK);
      const facesRear = plantCol => !surfaced || 40 + 80 * plantCol >= surfaced.x + 45;
      const hasRearCover = own.some(plant => plant.seed === SPLIT && plant.col >= 1 && facesRear(plant.col));
      const targetCol = surfaced ? Math.max(2, Math.min(8, Math.ceil((surfaced.x + 5) / 80))) : 2;
      if (lane.diggers.length && !hasRearCover && facesRear(col)) {
        score = 116 + (lane.diggers.some(zombie => zombie.x < 410) ? 16 : 0);
      } else if (!hasRearCover || backedUp) {
        score = 56 + (groundThreat ? 14 : 0) - direct.length * 4;
      }
      score -= Math.abs(col - targetCol) * 5;
      reason = '在陆路保留裂荚射手的向后射界，截击钻到后排的矿工。';
    } else if (seed === MAGNET && col >= 1 && col <= 6 && tileX <= groundX + 20) {
      const metal = zombies.filter(zombie => Math.abs(zombie.row - row) <= 2 &&
        Math.hypot((zombie.row - row) * 85, zombie.x + 45 - tileX) <= 275 &&
        (diggers.includes(zombie) || zombie.helmHp > 0 && ['PAIL', 'FOOTBALL'].includes(zombie.typeName) ||
          zombie.shieldHp > 0 && ['DOOR', 'LADDER'].includes(zombie.typeName) ||
          ['JACK_IN_THE_BOX', 'POGO'].includes(zombie.typeName)));
      const existing = plants.some(plant => plant.seed === MAGNET && Math.abs(plant.row - row) <= 2 &&
        Math.abs(plant.col - col) <= 3);
      if (metal.length || !existing || backedUp) score = 35 + Math.min(3, metal.length) * 27 +
        (metal.some(zombie => diggers.includes(zombie)) ? 31 : 0) - Math.abs(col - 3) * 4 - (existing ? 15 : 0);
      reason = '在能覆盖矿工或金属装备僵尸的区域放磁力菇。';
    } else if (seed === LILY && water && tileX <= x - 35) {
      const existingPads = openPad.filter(plant => plant.col <= 4);
      const canAddCactus = seedbank.some(card => card.seed === CACTUS);
      if (airTarget && canAddCactus && !existingPads.some(plant => reaches({ ...plant, seed: CACTUS }, airTarget))) {
        score = 131 - Math.abs(col - 2) * 4;
      } else if (existingPads.length < 1 || backedUp) {
        score = 68 - existingPads.length * 20 - Math.abs(col - 3) * 6 + (groundThreat ? 12 : 0);
      }
      reason = '铺设水路睡莲，给仙人掌、杨桃或南瓜留出合法格子。';
    } else if (seed === SEA_SHROOM && water && tileX < groundX + 15) {
      const count = direct.filter(plant => plant.seed === SEA_SHROOM).length;
      if (count < 3 || backedUp) score = 54 - count * 10 + (groundThreat ? 18 : 0) -
        Math.abs(col - (groundThreat ? Math.max(1, Math.min(6, Math.floor((groundX - 90) / 80))) : 4)) * 4;
      reason = '在水路海蘑菇射程内布免费点射，保留睡莲给其他植物。';
    } else if (seed === STAR && tileX <= groundX + 25) {
      const crossfire = lanes.filter(other => other.row !== row && Math.abs(other.row - row) <= 2 &&
        other.groundX < 780);
      if (stars < (water ? 3 : 2) || backedUp) {
        score = (water ? 75 : 45) + Math.min(2, crossfire.length) * 10 - stars * 14 -
          Math.abs(col - (groundX <= 375 ? 2 : 4)) * 4;
        if (water && openPad.length === 1 && airTarget) score -= 45;
      }
      reason = '用水路或邻行中段的杨桃建立斜向交叉火力。';
    } else if (seed === PUMPKIN) {
      const core = own.find(plant => plant.col === col && (shoots.has(plant.seed) || plant.seed === MAGNET));
      const shell = own.find(plant => plant.col === col && plant.seed === PUMPKIN);
      const groundClose = groundX < 700 && Math.abs(groundX + 30 - tileX) <= 200;
      const backAttack = lane.diggers.some(zombie => zombie.x <= 400 && Math.abs(zombie.x + 40 - tileX) <= 170);
      if (!shell && core) {
        score = 50 + (core.beingEaten ? 87 : groundClose || backAttack ? 49 : 0) +
          (noMower ? 13 : 0) + (water || core.seed === CACTUS ? 7 : 0);
        reason = '给可能被啃咬的火力植物套南瓜，保住现有防线。';
      } else if (!shell && (backedUp || (groundClose && noMower)) && col >= 3 && tileX <= groundX + 25) {
        score = 22 + (groundClose ? 25 : 0) - Math.abs(col - 5) * 3;
        reason = '用空南瓜临时挡住前进路线，给传送带留空。';
      }
    }
    if (score <= 0 && backedUp && ([LILY, STAR, SEA_SHROOM, MAGNET].includes(seed) || seed === SPLIT && !water)) {
      score = 11 - Math.min(8, Math.abs(col - 4));
      reason = '用低风险空格消化积压卡片，让传送带继续补货。';
    }
    if (score > topScore) {
      topScore = score;
      move = { ...next, reason };
    }
  }
  return move;
}

function isRoofBungee(state) {
  const { board } = state;
  return board?.conveyorBelt && board.modeName === 'ADVENTURE' &&
    board.background === '5_ROOF' && (board.level ?? state.level) === 45;
}

function chooseRoofBungeeAction(state, placements) {
  const CHOMPER = 6;
  const PUMPKIN = 30;
  const READY = 1;
  const BITING = 10;
  const { board, plants = [], zombies = [], seedbank = [], mowerRows = [] } = state;
  const ropes = zombies.filter(zombie => zombie.typeName === 'BUNGEE');
  const diving = ropes.filter(zombie => zombie.phase == null || zombie.phase === 4 || zombie.phase === 5);
  const delivered = zombies.filter(zombie => zombie.typeName !== 'BUNGEE' &&
    zombie.row >= 0 && zombie.row < 5 && zombie.x > -170 && zombie.x < 840)
    .map(zombie => ({ ...zombie, rope: diving.find(rope => rope.row === zombie.row &&
      Math.abs(rope.x - zombie.x - 15) <= 5) }));
  const usableSoon = delivered.filter(zombie => !zombie.rope ||
    Number.isFinite(zombie.rope.altitude) && zombie.rope.altitude <= 480);
  const backlogged = seedbank.length >= 7;
  const queuedChompers = seedbank.filter(card => card.seed === CHOMPER).length;
  const queuedBombs = seedbank.filter(card => card.seed === CHERRY).length;
  const saveLastBomb = queuedBombs === 1 && board?.wavesTotal > 0 && board.wave >= board.wavesTotal - 4;
  const lanes = Array.from({ length: 5 }, (_, row) => {
    const own = plants.filter(plant => plant.row === row);
    return {
      own, chompers: own.filter(plant => plant.seed === CHOMPER),
      pots: own.filter(plant => plant.seed === POT && !own.some(other => other.col === plant.col &&
        other.seed !== POT && other.seed !== PUMPKIN)),
      targets: delivered.filter(zombie => zombie.row === row).sort((a, b) => a.x - b.x),
      noMower: !mowerRows.includes(row),
    };
  });
  const canBite = (plantX, zombie) => zombie.x >= plantX - 8 && zombie.x <= plantX + 175;
  const nextTarget = (tileX, targets) => targets.find(zombie => canBite(tileX, zombie));
  const roofY = (row, col) => row * 85 + Math.max(0, 5 - col) * 20;
  const hasReadyBite = (lane, zombie) => lane.chompers.some(plant =>
    (plant.state == null || [READY, BITING].includes(plant.state)) && canBite(40 + 80 * plant.col, zombie));
  const blastReach = (row, col, zombie) => {
    if (Math.abs(zombie.row - row) > 1) return false;
    const projectedX = zombie.x + 56 - (zombie.rope || zombie.eating ? 0 : 22);
    const zombieCol = Math.max(0, Math.min(8, Math.floor(zombie.x / 80)));
    return Math.hypot(projectedX - (80 + 80 * col), (roofY(zombie.row, zombieCol) - roofY(row, col)) * 0.7) <= 105;
  };
  const threatened = lanes.flatMap(lane => {
    const lead = lane.targets.find(zombie => !zombie.rope);
    return lane.noMower && lead?.x < 320 && !hasReadyBite(lane, lead) ? [lead] : [];
  }).sort((a, b) => a.x - b.x);
  const urgent = threatened[0]?.x < 175 ? threatened[0] : undefined;
  const missingBlastSite = threatened.find(zombie =>
    !lanes.some((lane, row) => lane.pots.some(pot => blastReach(row, pot.col, zombie))));
  let best;
  let bestScore = 0;

  for (const action of placements) {
    const [row, col, seed] = action.args;
    const lane = lanes[row];
    if (!lane) continue;
    const { own, chompers, pots, targets, noMower } = lane;
    const tileX = 40 + 80 * col;
    const target = nextTarget(tileX, targets);
    const covered = target && hasReadyBite(lane, target);
    const hasRearChomper = chompers.some(plant => plant.col <= 2);
    const rearPot = pots.some(pot => pot.col <= 1);
    const thief = ropes.find(rope => rope.row === row && Math.abs(rope.x - tileX) < 15 &&
      [6, 7].includes(rope.phase));
    let score = 0;
    let reason;
    if (seed === CHERRY) {
      const centerX = tileX + 40;
      const hits = usableSoon.filter(zombie => blastReach(row, col, zombie));
      const critical = hits.some(zombie => !zombie.rope && lanes[zombie.row].noMower && zombie.x < 260 &&
        !hasReadyBite(lanes[zombie.row], zombie));
      const dense = hits.length >= 3 || hits.length >= 2 && hits.some(zombie =>
        zombie.x < 370 || (zombie.helmHp ?? 0) + (zombie.shieldHp ?? 0) >= 300);
      const importantThief = ropes.some(rope => Math.abs(rope.row - row) <= 1 && [6, 7].includes(rope.phase) &&
        Math.abs(rope.x + 40 - centerX) <= 100 && lanes[rope.row]?.chompers.some(plant =>
          Math.abs(40 + 80 * plant.col - rope.x) < 15));
      if (critical || (dense && !saveLastBomb)) score = (critical ? 167 : 122) + Math.min(5, hits.length) * 7;
      else if (!saveLastBomb && hits.length && (backlogged || queuedBombs >= 2) &&
          (hits.length >= 2 || hits.some(zombie => zombie.x < 510))) score = 52 + hits.length * 10;
      else if (!saveLastBomb && importantThief && (queuedBombs >= 2 || hits.length)) score = 76;
      reason = '等空投接近落地后，用樱桃炸弹覆盖扎堆或即将漏过防线的僵尸。';
    } else if (seed === CHOMPER) {
      if (target && !covered) {
        score = 94 + (noMower && target.x < 320 ? 33 : 0) + Math.min(12, (target.helmHp ?? 0) / 30) -
          Math.abs(target.x - tileX - 65) / 8;
      } else if (!thief && col >= 1 && col <= 5 && (chompers.length < 2 || backlogged)) {
        score = 49 - chompers.length * 11 - Math.abs(col - (chompers.length ? 2 : 3)) * 5;
        if (targets.length && tileX > targets[0].x + 10) score -= 25;
      }
      if (!thief && !hasRearChomper && col <= 2 && (col > 0 || rearPot || target)) {
        score = Math.max(score, 82 - Math.abs(col - 1) * 7);
      }
      if (queuedChompers === 1 && urgent && !canBite(tileX, urgent) && row === urgent.row) score = 0;
      if (queuedChompers === 1 && urgent && row !== urgent.row && (!target || target.x >= 250)) score = 0;
      reason = target && !covered ? '在同一行空投或走来的僵尸前方部署大嘴花。' :
        '保留分开的吞食位置，避免整行大嘴花同时消化。';
    } else if (seed === POT) {
      const intercept = target && !covered && queuedChompers > 0 &&
        !pots.some(pot => canBite(40 + 80 * pot.col, target));
      if (missingBlastSite && blastReach(row, col, missingBlastSite)) {
        score = 129 + (queuedBombs ? 26 : 0) - Math.abs(col - 1) * 4;
        reason = '给即将突破的僵尸预备一个樱桃炸弹落点。';
      } else if (intercept) {
        score = 100 + (noMower && target.x < 340 ? 32 : 0) - Math.abs(target.x - tileX - 65) / 7;
      } else if (noMower && !rearPot && col <= 1) {
        score = 65 + (hasRearChomper ? 10 : 0) - col * 5;
        reason = '留一个后排空盆给临时拦截或樱桃炸弹。';
      } else if (pots.length < 2 || backlogged) {
        const ideal = pots.some(pot => pot.col <= 3) ? 5 : 3;
        score = Math.max(backlogged ? 15 : 0, 45 - pots.length * 8 - Math.abs(col - ideal) * 5);
      }
      reason ??= intercept ? '在预计落点左侧先放花盆，下一步种大嘴花。' :
        '提前补屋顶花盆，让传送带的新卡有落点。';
    } else if (seed === PUMPKIN && !thief) {
      const core = chompers.find(plant => plant.col === col);
      const shell = own.find(plant => plant.col === col && plant.seed === PUMPKIN);
      const threatened = core && targets.some(zombie => !zombie.rope && zombie.x < tileX + 175 &&
        zombie.x > tileX - 50);
      if (!shell && noMower && target && !target.rope && target.x < 300 && !covered) {
        score = 115 - Math.abs(tileX + 40 - target.x) / 5;
        reason = '在后排漏网僵尸前加南瓜，争取救场时间。';
      } else if (!shell && core) {
        score = 54 + (core.beingEaten ? 83 : threatened ? 48 : 0) + (noMower ? 8 : 0);
        reason = '给正在守住这行的大嘴花套南瓜，保护它渡过消化时间。';
      } else if (!shell && (backlogged || noMower && target && target.x < 350)) {
        score = (target ? 55 : 22) - Math.abs(col - 4) * 3;
        reason = '用空南瓜拖住漏过的僵尸，给下一张卡争取时间。';
      }
    }
    if (score > bestScore) {
      best = { ...action, reason };
      bestScore = score;
    }
  }
  return best;
}

function fogAirDefense(state, placements = []) {
  const BLOVER = 27;
  const { board, plants = [], zombies = [], seedbank = [] } = state;
  if (board?.background !== '4_FOG' || board.conveyorBelt || board.modeName !== 'ADVENTURE') return {};
  const cactus = seedbank.find(card => card.seed === CACTUS);
  const blower = seedbank.find(card => card.seed === BLOVER);
  if (!cactus && !blower) return {};
  const isFlying = zombie => zombie.typeName === 'BALLOON' &&
    (zombie.flying ?? (zombie.flyingHp == null || zombie.flyingHp > 0));
  const uncovered = zombies.filter(zombie => isFlying(zombie) && zombie.x <= 790 &&
    !plants.some(plant => plant.seed === CACTUS && plant.row === zombie.row && !plant.asleep &&
      reaches(plant, zombie))).sort((a, b) => a.x - b.x);
  const threat = uncovered[0];
  const cactusCost = cactus?.cost ?? 125;
  const padCost = seedbank.find(card => card.seed === LILY)?.cost ?? 25;
  const sun = board.sun ?? state.sun ?? 0;
  const canPrepare = needsFogBalloonGuard(state) && board.wave >= 2 &&
    plants.filter(plant => ECONOMY.has(plant.seed)).length >= 4;
  if (!threat) return { reserveSun: canPrepare ? (cactus ? cactusCost : blower?.cost ?? 100) : 0 };

  const { row, x } = threat;
  const water = WATER_ROWS.includes(row);
  const safeCell = ({ args: [r, col, seed] }) =>
    r === row && reaches({ row, col, seed }, threat, x >= 275 ? 1 : 0);
  const behind = candidates => candidates.sort((a, b) =>
    Math.abs(a.args[1] - 2) - Math.abs(b.args[1] - 2))[0];
  const cactusAction = behind(placements.filter(next => next.args[2] === CACTUS && safeCell(next)));
  const wind = placements.find(({ args: [r, col, seed] }) =>
    seed === BLOVER && !WATER_ROWS.includes(r) && col >= 5) ??
    placements.find(next => next.args[2] === BLOVER);
  const airborneRows = [...new Set(uncovered.map(zombie => zombie.row))];
  if (wind && (x <= 300 || airborneRows.length >= 2 || (!cactusAction && x <= 625))) {
    return { priorityRows: airborneRows, action: { ...wind, reason: '用三叶草吹走已经逼近或分布多行的气球僵尸。' } };
  }
  if (cactusAction) {
    return { priorityRows: airborneRows, action: { ...cactusAction, reason: '在飞行气球僵尸同一行的后方种仙人掌。' } };
  }
  const openPad = water && plants.some(plant => plant.row === row && plant.seed === LILY &&
    safeCell({ args: [row, plant.col, LILY] }) &&
    !plants.some(other => other.row === row && other.col === plant.col && other.seed !== LILY));
  if (cactus && water && !openPad && x >= 280 && (x >= 470 || sun >= cactusCost + padCost)) {
    const pad = behind(placements.filter(next => next.args[2] === LILY && safeCell(next)));
    if (pad) return { priorityRows: airborneRows, action: { ...pad, reason: '在有气球的水路先放后排睡莲，给仙人掌留位置。' } };
  }
  return {
    priorityRows: airborneRows,
    reserveSun: cactus ? cactusCost + (water && !openPad ? padCost : 0) : blower?.cost ?? 100,
  };
}

function chooseVaseAction(state) {
  const HYPNO = 12;
  const { commands, pots = [], potSeeds = [], cursor, plants = [], zombies = [], mowerRows = [] } = state;
  const command = action => commands.find(next => next.action === action);
  const take = (next, reason) => next && { ...next, reason };
  const advance = command('advance');
  if (advance) return take(advance, '继续戴夫的砸罐子回合说明。');

  const threats = rankThreats(state);
  const lanes = Array.from({ length: 5 }, (_, row) => {
    const threat = threats.find(target => target.row === row);
    const fire = firepower(state, row, threat);
    const pending = pots.filter(pot => pot.row === row).length;
    const friendlyTrap = plants.some(plant => plant.row === row && [SQUASH, HYPNO].includes(plant.seed));
    return { row, threat, fire, pending, friendlyTrap, mower: mowerRows.includes(row) };
  });

  const held = cursor?.cursorName === 'PLANT_FROM_USABLE_COIN';
  if (held) {
    const seed = cursor.seed;
    let best;
    let bestScore = -Infinity;
    for (const next of commands.filter(candidate => candidate.action === 'plantPotSeed')) {
      const [row, col] = next.args;
      const lane = lanes[row];
      if (!lane) continue;
      const { threat, fire, pending, friendlyTrap, mower } = lane;
      const frontX = 80 + col * 80;
      if (WEIGHTS.has(seed)) {
        if (threat && !reaches({ row, col, seed }, threat)) continue;
        const score = pending * 5 + (threat ? 38 + Math.min(24, threat.risk * 3) : 0) +
          (mower ? 0 : 8) + (fire === 0 ? 24 : fire < 2 ? 12 : 0) - Math.abs(col - 1) * 5;
        if (score > bestScore) {
          best = take(next, '把罐子掉出的射手种在缺火力的行后方。');
          bestScore = score;
        }
      } else {
        const instant = seed === SQUASH || seed === HYPNO;
        const enemyX = threat ? threat.x + (seed === HYPNO ? 40 : 60) : Infinity;
        if (threat && frontX > enemyX + (seed === SQUASH ? 25 : 5)) continue;
        const patience = instant && threat ? Math.min(450, Math.abs(frontX - (enemyX - 35))) / 8 : Math.abs(col - 3) * 5;
        const score = pending * 4 + (threat ? 37 + Math.min(25, threat.health / 27) : 0) +
          (mower ? 0 : 9) + (friendlyTrap ? -17 : 8) - patience;
        if (score > bestScore) {
          best = take(next, instant ? '把一次性植物放在来敌前方，让它有机会拦下僵尸。' : '在仍有罐子的行用掉落种子。');
          bestScore = score;
        }
      }
    }
    return best ?? take(command('dropPotSeed'), '当前手牌没有合适的落点，先放回草坪。') ?? command('wait');
  }

  const pick = commands.filter(next => next.action === 'pickPotSeed').sort((a, b) => {
    const packetAt = next => potSeeds.find(packet => packet.x === next.args[0] && packet.y === next.args[1]);
    return (packetAt(b)?.disappearCounter ?? 0) - (packetAt(a)?.disappearCounter ?? 0);
  })[0];
  if (pick) return take(pick, '捡起罐子掉出的免费植物卡。');
  if (state.potHammerPending || potSeeds.some(packet => packet.disappearCounter === 0)) return command('wait');

  if (potSeeds.length) return command('wait');

  let vase;
  let score = -Infinity;
  for (const next of commands.filter(candidate => candidate.action === 'breakPot')) {
    const [row, col] = next.args;
    const lane = lanes[row];
    if (!lane) continue;
    const pot = pots.find(candidate => candidate.row === row && candidate.col === col);
    const green = pot?.stateName?.includes('LEAF') || pot?.color === 'green';
    const cover = lane.fire >= 2 || lane.friendlyTrap;
    const busy = lane.threat != null;
    if (!green && busy && !cover && lane.threat.x <= 440) continue;
    if (!green && busy && zombies.length >= 3) continue;
    const value = col * 8 + (green ? 100 : 0) + (cover ? 17 : 0) +
      (busy ? -29 : 12) + (lane.mower ? 5 : 0) - (lane.threat?.risk ?? 0) * 3;
    if (value > score) {
      vase = take(next, '按已有防线逐个敲罐，优先敲靠右且压力较低的罐。');
      score = value;
    }
  }
  return vase ?? command('wait');
}

function makePlan(state) {
  const { board } = state;
  const ground = terrain(board);
  const threats = rankThreats(state);
  const sunflowers = (state.plants ?? []).filter(plant => ECONOMY.has(plant.seed)).length;
  const danger = threats.some(threat => !threat.mowerReady && threat.x <= 340 && threat.risk >= 1.4);
  const weakLane = threats.some(threat => threat.x < scriptPolicy.engageAtX && !threat.power);
  const poolFinale = isPoolFinale(state);
  const fogFinale = isFogFinale(state);
  const roofBungee = isRoofBungee(state);
  const conveyor = isLittleTrouble(state) || poolFinale || fogFinale || roofBungee;
  const developing = sunflowers < scriptPolicy.openingEconomy && !danger && !weakLane;
  const phase = danger ? 'defend' : conveyor ? 'conveyor' : developing ? 'economy' : 'balanced';
  const air = fogAirDefense(state);
  const objective = board?.scaryPotter ? '分次开罐，用掉落卡布防并清理当前僵尸' :
    roofBungee ? '按蹦极落点布花盆和大嘴花，保留炸弹清理密集空投' :
    fogFinale ? '用传送带保住水陆火力，兼顾矿工、气球和南瓜护盾' :
    air.priorityRows?.length ? '为有飞行气球的行配置仙人掌' : phase === 'defend' ? '保住推车已用掉的危险行' :
    phase === 'conveyor' ? (poolFinale && board.wave >= board.wavesTotal - 4
      ? '补内侧水路防线，保留一张辣椒应对末波伏击' : '用传送带卡补齐六行火力和水路拦截') :
      phase === 'economy' ? '先建立阳光收入' : '按来敌和现有火力补齐各行防线';
  const priorityRows = [...new Set([...(air.priorityRows ?? []), ...threats.map(threat => threat.row)])].slice(0, 3);
  const reserveSun = conveyor ? 0 :
    Math.max(air.reserveSun ?? 0, phase === 'defend' ? scriptPolicy.threatenedReserve : weakLane ? 75 : 0);
  return {
    phase, objective, priorityRows, reserveSun,
    sunflowerTarget: conveyor ? 0 :
      state.level === 2 ? Math.min(6, scriptPolicy.sunflowerTarget[ground]) : scriptPolicy.sunflowerTarget[ground],
    preferredSeeds: state.screenName === 'SEED_CHOOSER' ? preferredSeeds(state) : [],
  };
}

function roofEmergencyAction(state, placements, threats) {
  const { board, plants = [], zombies = [], seedbank = [] } = state;
  const late = board.wavesTotal > 0 && board.wave >= board.wavesTotal - 9;
  const ground = zombies.filter(zombie => zombie.typeName !== 'BUNGEE' && zombie.x > -160);
  const breaches = threats.filter(threat => !threat.mowerReady && threat.x < (late ? 340 : 280) &&
    (threat.power < 1 || threat.health >= 650));
  const cherry = seedbank.find(card => card.seed === CHERRY);
  const squash = seedbank.find(card => card.seed === SQUASH);
  const potCost = seedbank.find(card => card.seed === POT)?.cost ?? 25;
  const cherryCost = cherry?.cost ?? 150;
  const squashCost = squash?.cost ?? 50;
  const finalWaves = late && board.wave >= board.wavesTotal - 2;
  const giantNeedsTwoHits = finalWaves && ground.some(zombie => zombie.typeName === 'GARGANTUAR' &&
    zombie.hp > 1800 && zombie.x < 580);
  const reserve = late && cherry ? cherryCost + (giantNeedsTwoHits && squash ? squashCost + potCost : 0) : 0;
  const result = (action, reason) => ({ action: { ...action, reason }, reserve });
  const roofY = (row, col) => row * 85 + Math.max(0, 5 - col) * 20;
  const inBlast = (row, col, zombie) => {
    if (Math.abs(row - zombie.row) > 1) return false;
    const zombieCol = Math.max(0, Math.min(8, Math.floor(zombie.x / 80)));
    const targetX = zombie.x + (zombie.typeName === 'GARGANTUAR' ? 34 : 56) - (zombie.eating ? 0 : 22);
    return Math.hypot(80 + 80 * col - targetX, (roofY(row, col) - roofY(zombie.row, zombieCol)) * 0.7) <= 108;
  };
  const squashReaches = (row, col, zombie) => {
    const left = 60 + col * 80;
    const giant = zombie.typeName === 'GARGANTUAR';
    return row === zombie.row && zombie.x + (giant ? 108 : 78) >= left &&
      zombie.x + (giant ? 0 : 36) <= left + 45 + (zombie.eating ? 100 : 65);
  };
  const blastScore = (row, col) => breaches.reduce((score, threat) =>
    score + (inBlast(row, col, threat) ? 40 + Math.max(0, 300 - threat.x) / 12 : 0), 0);
  const squashScore = (row, col) => breaches.reduce((score, threat) =>
    score + (squashReaches(row, col, threat) ? 30 + Math.max(0, 275 - threat.x) / 10 : 0), 0);
  const best = (seed, score) => placements.filter(next => next.args[2] === seed)
    .map(next => ({ next, score: score(next.args[0], next.args[1]) }))
    .sort((a, b) => b.score - a.score)[0];
  const blast = best(CHERRY, (row, col) => {
    const danger = blastScore(row, col);
    if (!danger) return 0;
    return danger + ground.filter(zombie => inBlast(row, col, zombie)).reduce((score, zombie) =>
      score + (zombie.typeName === 'GARGANTUAR' ? 8 : 4), 0);
  });
  const giantFollowUp = best(SQUASH, (row, col) => {
    const giant = ground.find(zombie => zombie.typeName === 'GARGANTUAR' && zombie.x < 245 &&
      zombie.hp <= 1800 && !state.mowerRows?.includes(row) && squashReaches(row, col, zombie));
    return giant ? 200 - giant.x / 4 : 0;
  });
  if (giantFollowUp?.score > 0) return result(giantFollowUp.next, '用窝瓜优先消灭已经能一击解决的巨人。');
  const crush = best(SQUASH, squashScore);
  if (blast?.score > 0 && (breaches.length > 1 || !crush?.score ||
      ground.some(zombie => zombie.row === crush.next.args[0] &&
        zombie.typeName === 'GARGANTUAR' && zombie.hp > 1800 && squashReaches(crush.next.args[0], crush.next.args[1], zombie)))) {
    return result(blast.next, '在屋顶后排用樱桃炸弹截断缺少推车保护的突破。');
  }
  if (crush?.score > 0) return result(crush.next, '在还够得着的花盆上用窝瓜拦住突破。');

  const openRear = (row, col) => plants.some(plant =>
    plant.row === row && plant.col === col && plant.seed === POT) && !plants.some(plant =>
    plant.row === row && plant.col === col && plant.seed !== POT);
  const sun = board.sun ?? state.sun ?? 0;
  const roofSite = best(POT, (row, col) => {
    const bombSite = cherry && sun >= potCost + cherryCost ? blastScore(row, col) : 0;
    const squashSite = squash && sun >= potCost + squashCost ? squashScore(row, col) : 0;
    const rescue = Math.max(bombSite, squashSite);
    if (rescue > 0) return rescue;
    if (!late || col > 3 || sun < reserve + potCost || [0, 1, 2, 3].some(c => openRear(row, c))) return 0;
    const lead = threats.find(threat => threat.row === row);
    if (lead?.x < 80 + col * 80) return 0;
    return 10 + (lead ? 1 : 0) - col;
  });
  if (roofSite?.score > 0) {
    return result(roofSite.next, '给屋顶后排留一个空花盆，备好窝瓜和樱桃炸弹的落点。');
  }
  return { reserve };
}

function chooseBattleAction(state, strategy, previous) {
  const { board, commands, plants = [], seedbank = [] } = state;
  const command = name => commands.find(candidate => candidate.action === name);
  const forced = state.emergencyPlant ?? command('collectAwards') ?? command('shovel') ?? command('collectSun');
  if (forced) return forced;
  if (board?.scaryPotter) return chooseVaseAction(state);
  const hammer = (state.threatsByRow ?? []).find(threat =>
    commands.some(candidate => candidate.action === 'whack' && candidate.args[0] === threat.row));
  if (hammer) return { ...commands.find(next => next.action === 'whack' && next.args[0] === hammer.row), reason: '锤最近的僵尸。' };

  const pool = terrain(board) === 'pool';
  const roof = terrain(board) === 'roof';
  const melonRoof = roof && board?.modeName === 'ADVENTURE' && board.level === 49 && !board.conveyorBelt;
  const isNight = NIGHT.has(board?.background);
  const water = row => pool && WATER_ROWS.includes(row);
  const health = plant => (plant.hp ?? 300) > 0;
  const policy = { ...makePlan(state), ...strategy };
  const ground = melonRoof ? (state.zombies ?? []).filter(zombie => zombie.typeName !== 'BUNGEE' && zombie.x > -160) : [];
  const roofThreats = melonRoof ? [0, 1, 2, 3, 4].flatMap(row => {
    const lead = ground.filter(zombie => zombie.row === row).sort((a, b) => a.x - b.x)[0];
    return lead ? [{ ...lead, type: lead.typeName, mowerReady: (state.mowerRows ?? []).includes(row) }] : [];
  }) : [];
  const threats = rankThreats(melonRoof ? { ...state, zombies: ground, threatsByRow: roofThreats } : state).map(threat => ({
    ...threat, risk: threat.risk * (policy.priorityRows.includes(threat.row) ? 1.12 : 1),
  })).sort((a, b) => b.risk - a.risk);
  const threatIn = row => threats.find(threat => threat.row === row);
  const available = commands.filter(next => next.action === 'plant' &&
    !(previous?.result?.ok === false && previous.action === 'plant' &&
      next.args.every((part, index) => part === previous.args[index])));
  const card = seed => seedbank.find(candidate => candidate.seed === seed);
  const sun = board?.sun ?? state.sun ?? 0;
  const air = fogAirDefense(state, available);
  if (air.action) return air.action;
  const roofRescue = melonRoof ? roofEmergencyAction(state, available, threats) : {};
  if (roofRescue.action) return roofRescue.action;
  const funded = roofRescue.reserve ? available.filter(({ args: [, , seed] }) =>
    sun - (card(seed)?.cost ?? 0) >= roofRescue.reserve) : available;
  const placements = air.reserveSun ? funded.filter(({ args: [row, , seed] }) => {
    const cost = card(seed)?.cost ?? 0;
    if (cost === 0 || sun - cost >= air.reserveSun) return true;
    return [CHERRY, SQUASH, KELP].includes(seed) && threats.some(threat => threat.type !== 'BALLOON' &&
      !threat.mowerReady && threat.x < 260 && Math.abs(threat.row - row) <= Number(seed === CHERRY));
  }) : funded;
  const options = (row, seed) => placements.filter(next => next.args[0] === row && next.args[2] === seed);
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
    if (isRoofBungee(state)) return chooseRoofBungeeAction(state, placements) ?? command('wait');
    if (isFogFinale(state)) return chooseFogFinaleAction(state, threats, placements) ?? command('wait');
    if (isPoolFinale(state)) return choosePoolFinaleAction(state, threats, placements) ?? command('wait');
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
    if (!melonRoof && x < (mowerReady ? 205 : 360) && x > -125 && (power < 1 || laneHealth >= 650)) {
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
    ECONOMY.has(seed) && !water(row) && col <= 2 && (threatIn(row)?.x ?? 900) > 410 &&
    (!melonRoof || board.wave < board.wavesTotal - 2));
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

  const coveredRows = melonRoof ? new Set(plants.filter(plant => [CABBAGE, KERNEL, MELON].includes(plant.seed)).map(plant => plant.row)) : null;
  if (melonRoof && economyCount >= 6 && coveredRows.size >= 4 &&
      !threats.some(threat => threat.x < 300 && threat.power < 1)) {
    const select = (seed, score) => placements.filter(next => next.args[2] === seed)
      .map(next => ({ next, score: score(next.args[0], next.args[1]) }))
      .sort((a, b) => b.score - a.score)[0];
    const freeRear = (row, col) => roofRescue.reserve > 0 && col <= 2 &&
      !plants.some(plant => plant.row === row && plant.col <= 2 && plant.col !== col && plant.seed === POT &&
        !plants.some(other => other.row === row && other.col === plant.col && other.seed !== POT));
    const melonScore = (row, col) => {
      if (col < 1 || col > 6 || freeRear(row, col) || (threatIn(row)?.x ?? 900) < 135 + 80 * col) return 0;
      const splash = ground.filter(zombie => Math.abs(zombie.row - row) <= 1 && zombie.x < 780).length;
      const existing = plants.filter(plant => plant.row === row && plant.seed === MELON).length;
      return 21 + Math.min(splash, 8) * 2 - existing * 15 - Math.abs(col - 2) * 3 - Math.abs(row - 2);
    };
    const melonCost = card(MELON)?.cost ?? 300;
    const upgradeBudget = melonCost + Math.max(50, roofRescue.reserve);
    if (card(MELON)?.ready && sun >= upgradeBudget) {
      const melon = select(MELON, melonScore);
      if (melon?.score > 0) return take(melon.next, '用西瓜投手的溅射清理相邻行的密集来敌。');
      const site = select(POT, melonScore);
      if (site?.score > 0 && sun >= upgradeBudget + (card(POT)?.cost ?? 25)) {
        return take(site.next, '在投手能覆盖来敌的位置准备西瓜投手的花盆。');
      }
    }
    if (card(UMBRELLA)?.ready && board.wave >= 5 && sun >= 150) {
      const umbrellas = plants.filter(plant => plant.seed === UMBRELLA);
      const exposed = plants.filter(plant => [SUNFLOWER, CABBAGE, KERNEL, MELON].includes(plant.seed) &&
        !umbrellas.some(umbrella => Math.abs(umbrella.row - plant.row) <= 1 &&
          Math.abs(umbrella.col - plant.col) <= 1));
      const shieldScore = (row, col) => {
        if (col > 4 || freeRear(row, col)) return 0;
        return exposed.filter(plant => Math.abs(plant.row - row) <= 1 && Math.abs(plant.col - col) <= 1)
          .reduce((score, plant) => score + (plant.seed === MELON ? 5 : plant.seed === SUNFLOWER ? 1 : 2), 0) +
          ([1, 3].includes(row) && col >= 1 && col <= 2 &&
            !umbrellas.some(umbrella => umbrella.row === row && umbrella.col <= 2) ? 3 : 0);
      };
      const umbrella = select(UMBRELLA, shieldScore);
      if (umbrella?.score >= 5) return take(umbrella.next, '让保护伞覆盖前排投手和容易被蹦极偷走的屋顶后排。');
      const site = select(POT, shieldScore);
      if (site?.score >= 5 && sun >= Math.max(150, roofRescue.reserve + 125)) {
        return take(site.next, '给能保护多株植物的叶子保护伞准备花盆。');
      }
    }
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
    if (melonRoof && coveredRows.size >= 4 && power >= 1 &&
        x >= 375 && card(MELON)?.ready && sun < (card(MELON).cost ?? 300) + Math.max(50, roofRescue.reserve)) continue;

    const roofGuns = melonRoof ? [CABBAGE, KERNEL] : [MELON, CABBAGE, KERNEL];
    const guns = roof ? roofGuns : isNight ?
      [PUFF, SEA_SHROOM, FUME, REPEATER, PEA, SCAREDY, SNOW_PEA] :
      (power === 0 && sun < 300 ? [PEA, SNOW_PEA, REPEATER] : [REPEATER, SNOW_PEA, PEA]);
    const mine = power === 0 && x >= 370 && !pool && !isNight && !roof && economyCount < 4 &&
      closest(options(row, MINE).filter(({ args: [, col] }) => 40 + col * 80 < x - 270), 2);
    if (mine && !plants.some(plant => plant.row === row && plant.seed === MINE)) {
      return take(mine, '用能及时启动的土豆雷守住开局，节省阳光。');
    }
    const shot = guns.map(seed => shooter(row, seed, threat)).find(next => next && (!melonRoof || x < 375 ||
      next.args[1] > 2 || !roofRescue.reserve || plants.some(plant => plant.row === row && plant.col <= 2 &&
        plant.col !== next.args[1] && plant.seed === POT && !plants.some(other => other.row === row &&
          other.col === plant.col && other.seed !== POT))));
    if (shot) return take(shot, '按来敌距离，把火力补在当前僵尸前进方向上的空格。');
    if (water(row) || roof) {
      if (melonRoof && (x < 260 || plants.some(plant => plant.row === row && plant.seed === POT &&
          reaches(plant, threat, 1) && !plants.some(other => other.row === row && other.col === plant.col && other.seed !== POT)))) continue;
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
    if (melonRoof && coveredRows.size >= 4 && existing >= 1) continue;
    const seeds = roof ? (melonRoof ? [CABBAGE, KERNEL] : [CABBAGE, KERNEL, MELON]) : isNight ? [PUFF, FUME, PEA, SCAREDY] :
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
      if (needsFogBalloonGuard(state) &&
          !(state.seedchooser?.selected ?? []).some(card => card.seed === CACTUS)) {
        const cactus = commands.find(command => command.action === 'pickSeed' && command.args[0] === CACTUS);
        if (cactus) return { ...cactus, reason: '预告有气球僵尸，先选仙人掌。' };
        const cactusUnlocked = state.seedchooser?.availableSeeds?.includes(CACTUS) ?? (state.board.level ?? state.level) >= 33;
        if (start && cactusUnlocked) {
          const priority = preferredSeeds(state);
          const rank = seed => (priority.includes(seed) ? priority.indexOf(seed) : priority.length);
          const replace = commands.filter(command => command.action === 'unpickSeed')
            .sort((a, b) => rank(b.args[0]) - rank(a.args[0]))[0];
          if (replace) return { ...replace, reason: '腾出卡位给能打气球的仙人掌。' };
        }
      }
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
