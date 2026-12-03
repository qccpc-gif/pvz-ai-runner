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
const MIN_SPARE_POTS = 6;
const HEAD_RETRACTING = 90;
const BUNGEES_DOWN = 83;

function rankLanes(state) {
  return ROWS.map(row => {
    const plants = (state.plants ?? []).filter(plant => plant.row === row);
    const targets = (state.zombies ?? []).filter(zombie =>
      zombie.row === row && zombie.typeName !== 'BOSS' && zombie.typeName !== 'BUNGEE' && zombie.x > -175);
    const lead = targets.reduce((nearest, zombie) => Math.min(nearest, zombie.x), 920);
    const hp = targets.reduce((sum, zombie) => sum + zombie.hp + (zombie.helmHp ?? 0) + (zombie.shieldHp ?? 0), 0);
    const guns = plants.filter(plant => FIREPOWER.has(plant.seed));
    const power = guns.reduce((sum, plant) => sum + FIREPOWER.get(plant.seed), 0);
    const rearPower = guns.filter(plant => 80 * plant.col + 32 < lead + 40)
      .reduce((sum, plant) => sum + FIREPOWER.get(plant.seed), 0);
    const openPots = plants.filter(plant => plant.seed === POT && plant.col < ROOF_COLUMNS &&
      !plants.some(other => other.col === plant.col && other.seed !== POT));
    return { row, lead, hp, targets, guns, power, rearPower, openPots, mowerReady: (state.mowerRows ?? []).includes(row) };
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

function chooseBattleAction(state, previous) {
  const { boss, commands, plants = [], seedbank = [] } = state;
  const command = name => commands.find(candidate => candidate.action === name);
  const collection = command('collectAwards') ?? command('collectSun');
  if (collection) return collection;
  const wait = command('wait');
  const placements = commands.filter(action =>
    action.action === 'plant' && action.args[0] < ROWS.length &&
    !(previous?.result?.ok === false && previous.action === action.action &&
      action.args.every((arg, index) => arg === previous.args[index])));
  if (!placements.length) return wait;

  const lanes = rankLanes(state);
  const emptyPots = lanes.reduce((sum, lane) => sum + lane.openPots.length, 0);
  const shooters = lanes.reduce((sum, lane) => sum + lane.guns.length, 0);
  const ready = seed => seedbank.filter(card => card.seed === seed && card.ready).length;
  const count = seed => seedbank.filter(card => card.seed === seed).length;
  const onBoard = seed => plants.some(plant => plant.seed === seed && !plant.asleep);
  const activeBall = boss?.projectile;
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
    if (inDanger(row, col) || lane.lead < plantX + 15 && lane.lead > plantX - 120) return 0;
    const ballX = activeBall?.x ?? 520;
    if (row === activeBall?.row && (activeBall.type === 'fire' || activeBall.type === 'ice') &&
        plantX + 100 >= ballX && plantX - 60 <= ballX) return 0;
    return 40 - Math.abs(col - 2) * 2 + Math.min(8, (lane.lead - plantX) / 100);
  };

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
  }

  const pepper = !onBoard(PEPPER) && choosePlacement(placements, (row, col, seed) => {
    if (seed !== PEPPER || !counterSite(row, col) || row === activeBall?.row) return 0;
    const lane = lanes[row];
    const critical = lane.lead < 235 && !lane.mowerReady && (lane.rearPower < 1.5 || lane.hp >= 850);
    const crushesHeavyWave = lane.hp >= 1200 && lane.lead < 385 &&
      (!lane.mowerReady || lane.rearPower < 1.5);
    if (critical) return 130 + lane.hp / 60 - lane.lead / 10;
    if (lethalPepper) return 125 + counterSite(row, col);
    if (count(PEPPER) <= 1 || activeBall?.type === 'ice') return 0;
    if (headWindow && boss.frozenTicks < 75) {
      return 80 + Math.min(lane.hp / 30, 25) + counterSite(row, col) / 10;
    }
    return crushesHeavyWave ? 70 + lane.hp / 100 : 0;
  });
  if (pepper) return take(pepper, lethalPepper ? 'Boss 头部暴露，用火爆辣椒争取完成最后一击。' :
    '用备用火爆辣椒削减暴露的 Boss 血量，或清理逼近的重兵行。');

  const dangerousLanes = lanes.filter(lane => !lane.mowerReady && lane.lead < 295 && lane.rearPower < 1.5);
  const freeze = !onBoard(ICE) && activeBall?.type !== 'fire' &&
    (dangerousLanes.length >= 2 || count(ICE) > 1 &&
      ((headWindow && boss.frozenTicks < 85 && shooters >= 4) || boss?.phase === BUNGEES_DOWN));
  if (freeze) {
    const ice = choosePlacement(placements, (row, col, seed) =>
      seed === ICE && row !== activeBall?.row ? counterSite(row, col) : 0);
    if (ice) return take(ice, '用富余的寒冰菇延长 Boss 低头时间或冻结逼近的僵尸。');
  }

  const deployment = choosePlacement(placements, (row, col, seed) => {
    const lane = lanes[row];
    if (col >= ROOF_COLUMNS || row === activeBall?.row || inDanger(row, col) || !FIREPOWER.has(seed)) return 0;
    const tileX = 40 + col * 80;
    if (lane.lead < tileX + 25) return 0;
    const exposed = lane.lead < tileX + 100;
    if (exposed && seed === MELON && lane.rearPower > 0) return 0;
    const uncovered = lane.power < 0.8;
    const lastPot = lane.openPots.length <= 1;
    if (lastPot && !uncovered && emptyPots <= MIN_SPARE_POTS && !ready(POT) &&
        lane.lead > 500 && seedbank.length < CONVEYOR_BACKLOG) return 0;
    const value = seed === MELON ? 12 : seed === CABBAGE ? 7 : 4;
    const nearby = lanes.filter(other => Math.abs(other.row - row) <= 1 && other.lead < 650).length;
    return 88 + value + (uncovered ? 36 : 0) + (lane.lead < 650 ? 16 : 0) -
      11 * lane.power - (lastPot ? 22 : 0) - (exposed ? 25 : 0) +
      (seed === MELON ? nearby * 3 : 0) - Math.abs(col - 3) * 3;
  });

  const pot = choosePlacement(placements, (row, col, seed) => {
    if (seed !== POT || row === activeBall?.row || inDanger(row, col)) return 0;
    const lane = lanes[row];
    if (col > 7 || lane.lead < 40 + 80 * col + 45) return 0;
    if (col >= ROOF_COLUMNS) return seedbank.length >= CONVEYOR_BACKLOG && count(POT) >= 3 ? 8 - col : 0;
    const urgent = !lane.power && lane.lead < 540;
    const missing = !lane.openPots.length;
    if (missing || emptyPots < MIN_SPARE_POTS || seedbank.length >= CONVEYOR_BACKLOG || count(POT) >= 2) {
      return 34 + (missing ? 38 : 0) + (urgent ? 38 : 0) + (emptyPots < MIN_SPARE_POTS ? 19 : 0) -
        lane.openPots.length * 5 - Math.abs(col - 3) * 3;
    }
    return 0;
  });
  if (deployment) return take(deployment, '按逐行火力和来敌距离布置投手，优先在屋顶坡面建立分散火力。');
  if (pot) return take(pot, '补充坡面空花盆，保留各行的反制落点并腾出传送带空间。');

  if (boss?.phase === HEAD_RETRACTING && seedbank.length >= CONVEYOR_BACKLOG && count(PEPPER) >= 4 && !onBoard(PEPPER)) {
    const surplus = choosePlacement(placements, (row, col, seed) =>
      seed === PEPPER && lanes[row].targets.length ? counterSite(row, col) : 0);
    if (surplus) return take(surplus, '传送带辣椒积压，用富余的一张清理当前有敌人的行。');
  }
  return wait;
}

export function createScriptPlayer() {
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
      if (state.screenName === 'PLAYING') return chooseBattleAction(state, previous);
      return state.commands.find(action => action.action !== 'wait') ?? state.commands[0];
    },
  };
}
