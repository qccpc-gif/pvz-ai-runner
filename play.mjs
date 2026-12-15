import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openBrowser } from './browser.mjs';
import { createDeepSeekPlayer, DEFAULT_DEEPSEEK_MODEL } from './deepseek.mjs';
import { createScriptPlayer, createStrategyCoordinator } from './strategy.mjs';
import { createStrategyWorkspace } from './strategy-workspace.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const gameRoot = join(directory, 'pvz-probe-portable-ABI31', 'pvz-probe-portable');
const BOSS_PROBE_WASM_HASH = '97f1a4e5e64d48520aa437c80fab52f67ec7cf60612c321fb14189eb380bfe33';
const BOARD_RESULT_WON = 1;
const BOARD_RESULT_LOST = 2;
const CONTINUE_GAME_DIALOG = 37;
const MODAL_AWARD_LEVELS = new Set([15, 25, 35, 42]);
const SNAPSHOT_INTERVAL_MS = 2_000;
const TACO_REWARD_LEVEL = 35;
const SHOP_INTRO_WAIT_MS = 300_000;
const STORE_MENU_BUTTON = 107;
const TEMPORARY_API_ERRORS = new Set(['network', 'timeout', 'rate_limit', 'unavailable']);
const BATTLE_FALLBACK_TIMEOUT_MS = 4_500;
const PEASHOOTER_SEED = 0;
const SUNFLOWER_SEED = 1;
const TANGLEKELP_SEED = 19;
const assets = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['style.css', 'text/css; charset=utf-8'],
  ['pvz-api.js', 'text/javascript; charset=utf-8'],
  ['pvz.zip', 'application/zip'],
  ['static/jszip.min.js', 'text/javascript; charset=utf-8'],
  ['static/pvz-portable.js', 'text/javascript; charset=utf-8'],
  ['static/pvz-portable.wasm', 'application/wasm'],
]);

async function serveGame(port) {
  const server = createServer(async (request, response) => {
    const filename = (request.url ?? '').split('?')[0].slice(1) || 'index.html';
    const contentType = assets.get(filename);
    if (!contentType) {
      response.writeHead(404).end();
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }

    const path = join(gameRoot, filename);
    try {
      const file = await stat(path);
      const headers = { 'Content-Type': contentType, 'Content-Length': file.size };
      if (filename === 'index.html' || filename === 'pvz.zip' || filename.endsWith('.wasm')) headers['Cache-Control'] = 'no-store';
      response.writeHead(200, headers);
      if (request.method === 'HEAD') response.end();
      else await pipeline(createReadStream(path), response);
    } catch {
      if (response.headersSent) response.destroy();
      else response.writeHead(404).end();
    }
  });

  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}/index.html` };
}

async function attachAdapter(browser, url) {
  const [adapterSource, binary] = await Promise.all([
    readFile(join(directory, 'game-adapter.js'), 'utf8'),
    readFile(join(gameRoot, 'static', 'pvz-portable.wasm')),
  ]);
  const bossSource = createHash('sha256').update(binary).digest('hex') === BOSS_PROBE_WASM_HASH
    ? await readFile(join(directory, 'boss-probe.js'), 'utf8')
    : '';
  const fromLauncher = new URL(url).searchParams.has('launcher');
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await browser.evaluate(`location.href === ${JSON.stringify(url)} && document.readyState !== 'loading' && typeof window.PVZ === 'object'`)) {
      await browser.evaluate(bossSource + '\n' + adapterSource);
      if (fromLauncher) {
        const archive = join(gameRoot, 'pvz.zip');
        const file = await stat(archive).catch(error => {
          if (error.code === 'ENOENT') throw new Error(`找不到游戏资源包 ${archive}。`);
          throw error;
        });
        if (!file.isFile() || file.size === 0) throw new Error(`游戏资源包无效或为空。${archive}`);
        await browser.setFileInput('#resource-zip-input', archive);
      }
      return browser.evaluate('PvzDeepSeekGame.ready()', 95_000);
    }
    await delay(200);
  }
  throw new Error('等待游戏页面加载超时。');
}

async function enterMenu(browser, signal) {
  // The native title screen ignores keyboard input until its resources finish loading.
  // The ABI's direct advance() call bypasses that readiness check.
  await browser.evaluate('document.getElementById("canvas").focus()');
  const deadline = Date.now() + 30_000;
  while (!signal.aborted) {
    const screen = await browser.evaluate('globalThis.Asyncify?.currData == null ? PVZ.screenName() : null');
    if (screen && screen !== 'TITLE') return;
    if (Date.now() >= deadline) throw new Error('标题画面加载超时。');
    if (screen === 'TITLE') await browser.pressEnter();
    await delay(500);
  }
}

async function saveProgress(browser) {
  const saved = await browser.evaluate(`(async () => {
    await syncSaves();
    return syncSaves();
  })()`, 35_000);
  if (!saved) throw new Error('无法将游戏进度写入存档。');
}

async function reloadSavedAdventure(browser, pageUrl, parameter, value, signal) {
  await saveProgress(browser);
  if (signal.aborted) return;

  // Change the URL so attachAdapter cannot mistake the previous document for the new one.
  const nextPage = new URL(pageUrl);
  nextPage.searchParams.set(parameter, value);
  await browser.navigate(nextPage.href);
  await attachAdapter(browser, nextPage.href);
  await enterMenu(browser, signal);
}

async function resumeAfterGarden(browser, signal) {
  for (let attempt = 0; attempt < 16 && !signal.aborted; attempt++) {
    const careReady = await browser.evaluate(`(() => {
      const board = PVZ.board();
      return PVZ.screenName() === 'ZEN_GARDEN' && PVZ.zen()?.potCount > 0 &&
        board?.tutorialName?.startsWith('ZEN_GARDEN_');
    })()`);
    if (careReady) {
      const result = await browser.evaluate('PvzDeepSeekGame.waterGardenAndReturn()', 25_000);
      await saveProgress(browser);
      return result;
    }
    await browser.pressEnter();
    await delay(600);
  }
  if (!signal.aborted) throw new Error('未能推进戴夫的花园介绍。');
}

async function finishSession(browser) {
  const discarded = await browser.evaluate(`(async () => {
    const discarded = await globalThis.PvzDeepSeekGame?.discardLostBoard();
    if (typeof syncSaves === 'function') {
      // The first call can join a save that started before the lost board was removed.
      await syncSaves();
      if (await syncSaves()) return discarded === true;
    }
    if (discarded) throw new Error('失败战场的清理尚未写入浏览器存档。');
    return false;
  })()`, 35_000);
  if (discarded) console.log('已清理失败战场的存档，下次从该关开头开始。');
}

async function visitStore(browser) {
  return browser.evaluate(`(async () => {
    const game = globalThis.PVZ;
    const menu = game.actions().find(action => action.type === 'menu');
    if (!menu?.items?.some(item => item.id === ${STORE_MENU_BUTTON}) || (game.profile()?.level ?? 0) < 25) {
      throw new Error('当前档案的戴夫商店不可用。');
    }
    game.menuPress(${STORE_MENU_BUTTON});
    let sawStore = false;
    const deadline = Date.now() + ${SHOP_INTRO_WAIT_MS};
    while (Date.now() < deadline) {
      if (globalThis.Asyncify?.currData != null) sawStore = true;
      else if (sawStore) return true;
      else if (deadline - Date.now() < ${SHOP_INTRO_WAIT_MS - 3000}) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error(sawStore ? '等待关闭戴夫商店超时。' : '未能打开戴夫商店。');
  })()`, SHOP_INTRO_WAIT_MS + 5000);
}

function chooseSmokeAction(state, planted) {
  if (state.screenName === 'PLAYING') {
    if (planted) return state.commands.find(command => command.action === 'wait');
    const plant = state.commands.find(command => command.action === 'plant' && command.args[2] === 0);
    if (plant) return plant;
  }

  for (const action of ['newUser', 'useUser', 'menuPress', 'advance', 'pressDialog', 'wait']) {
    const command = state.commands.find(candidate => candidate.action === action);
    if (command) return command;
  }
  throw new Error(`自检在 ${state.screenName} 找不到可执行的操作。`);
}

function setupCommand(state) {
  if (state.emergencyPlant) return state.emergencyPlant;
  if (state.board?.special === 'WHACK_A_ZOMBIE') {
    const nearest = state.threatsByRow?.[0];
    const urgent = nearest?.danger === 'CRITICAL' && state.commands.find(command =>
      command.action === 'whack' && command.args[0] === nearest.row);
    if (urgent) return urgent;
  }
  if (state.commands.length !== 1) return undefined;
  const [command] = state.commands;
  const isSetup = ['wait', 'advance', 'newUser', 'useUser', 'menuPress', 'pickSeed', 'startLevel', 'awardStart', 'whack']
    .includes(command.action);
  return isSetup ? command : undefined;
}

function battleFallback(state) {
  if (state.screenName !== 'PLAYING' || state.boardResult !== 0 || state.board?.modeName !== 'ADVENTURE' ||
      state.board.level <= 2 || !['1_DAY', '3_POOL'].includes(state.board.background) || state.board.conveyorBelt) return;
  if (state.emergencyPlant) return state.emergencyPlant;

  const threats = state.threatsByRow;
  if (threats.some(threat => !threat.mowerReady && threat.x < 165 && !threat.peaColsInReach?.length)) return;
  for (const threat of threats) {
    if (threat.x < 200 || threat.peaColsInReach?.length !== 0 || state.plants.some(plant =>
      plant.seedName === 'THREEPEATER' && !plant.asleep && Math.abs(plant.row - threat.row) <= 1)) continue;
    const shooter = state.commands.find(({ action, args: [row, col, seed] }) => action === 'plant' &&
      seed === PEASHOOTER_SEED && row === threat.row && col <= 2 && col < threat.peaMaxCol);
    if (shooter) return { ...shooter, reason: '接口暂时不可用，在有来敌且缺火力的行补后排豌豆射手。' };
  }

  if (state.plants.filter(plant => plant.seed === SUNFLOWER_SEED).length >= 2) return;
  const sunflower = state.commands.find(({ action, args: [row, col, seed] }) => action === 'plant' &&
    seed === SUNFLOWER_SEED && col === 1 && !threats.some(threat => threat.row === row));
  if (sunflower) return { ...sunflower, reason: '接口暂时不可用，在没有来敌的行补基础向日葵。' };
}

function prioritizeSeedSelection(state, strategy) {
  if (state.screenName !== 'SEED_CHOOSER') return state;
  const start = state.commands.find(command => command.action === 'startLevel');
  if (start) return strategy ? { ...state, commands: [start] } : state;
  const picks = state.commands.filter(command => command.action === 'pickSeed');
  if (!picks.length) return state;
  if (state.board?.background === '3_POOL' && state.board.modeName === 'ADVENTURE' && state.seedchooser?.need >= 4) {
    const kelp = picks.find(command => command.args[0] === TANGLEKELP_SEED);
    if (kelp) return { ...state, commands: [{ ...kelp, reason: '给泳池留一张不依赖睡莲的救场牌。' }] };
  }
  if (!strategy) return state;
  const preferred = strategy.preferredSeeds.find(seed => picks.some(command => command.args[0] === seed));
  const ranked = picks.find(command => command.args[0] === preferred);
  return { ...state, commands: ranked ? [{ ...ranked, reason: '按开局计划选卡' }] : picks };
}

function formatLevel(level) {
  return `${Math.ceil(level / 10)}-${(level - 1) % 10 + 1}`;
}

function gameLost(state) {
  return state.screenName === 'ZOMBIES_WON' || state.boardResult === BOARD_RESULT_LOST;
}

async function decideWhilePlaying({ decide, state, previous, strategy, signal, onAttempt, readStatus, checkClock }) {
  if (state.screenName !== 'PLAYING') return decide(state, previous, signal, onAttempt, strategy);

  const turn = new AbortController();
  const fallbackTimeout = battleFallback(state) && AbortSignal.timeout(BATTLE_FALLBACK_TIMEOUT_MS);
  const turnSignal = AbortSignal.any(fallbackTimeout ? [signal, turn.signal, fallbackTimeout] : [signal, turn.signal]);
  const pollMs = state.board?.special === 'WHACK_A_ZOMBIE' ? 120 : 300;
  const decision = decide(state, previous, turnSignal, onAttempt, strategy);
  const watch = (async () => {
    while (true) {
      await delay(pollMs, undefined, { signal: turnSignal });
      const current = await readStatus();
      turnSignal.throwIfAborted();
      if (!current || current.boardResult !== state.boardResult || gameLost(current) ||
          current.level !== state.level || current.screenName !== state.screenName) {
        return null;
      }
      checkClock(current);
      if (current.urgentWhack) return null;
    }
  })();
  try {
    return await Promise.race([decision, watch]);
  } catch (error) {
    if (fallbackTimeout?.aborted && !signal.aborted) {
      throw Object.assign(new Error('操作请求超过战场等待时间'), { code: 'timeout' });
    }
    throw error;
  } finally {
    turn.abort();
    await Promise.allSettled([decision, watch]);
  }
}

async function createDecisionLog(mode) {
  const root = join(directory, 'logs');
  await mkdir(root, { recursive: true });
  const startedAt = new Date().toISOString().replace(/[:.]/g, '-');
  const sessionDirectory = await mkdtemp(join(root, `${startedAt}-`));
  async function writeEvent(filename, fields) {
    const path = join(sessionDirectory, filename);
    await writeFile(`${path}.tmp`, JSON.stringify(fields, null, 2) + '\n', 'utf8');
    await rename(`${path}.tmp`, path);
    return path;
  }

  await writeEvent('run-started.json', { pid: process.pid, mode, startedAt: new Date().toISOString() });
  console.log(`本次决策日志 ${sessionDirectory}`);

  let logFile;
  let loggedLevel;
  let lastObserved;
  let lastSnapshot;
  let sequence = 0;
  async function observe(state) {
    const { screenName, level, ticks, boardResult, cutscene, sun, board, boss, mowerRows, threatsByRow, plants, zombies, seedbank,
      pots, potSeeds, cursor } = state;
    lastObserved = { screenName, level: level > 0 ? formatLevel(level) : null, ticks, boardResult, cutscene };
    const signature = JSON.stringify([screenName, level, boardResult, board?.wave, mowerRows,
      boss?.phase, boss?.projectile?.type, boss?.projectile?.row,
      threatsByRow?.map(({ row, danger }) => [row, danger]).sort((a, b) => a[0] - b[0])]);
    const now = Date.now();
    if (lastSnapshot?.signature === signature && now - lastSnapshot.at < SNAPSHOT_INTERVAL_MS) return;
    const snapshot = {
      type: 'observation', at: new Date(now).toISOString(), ...lastObserved, sun, board, boss,
      mowerRows, threatsByRow, plants, zombies, seedbank, pots, potSeeds, cursor,
    };
    await appendFile(join(sessionDirectory, 'game.jsonl'), JSON.stringify(snapshot) + '\n', 'utf8');
    lastSnapshot = { signature, at: now };
  }

  async function append(level, attempts, action) {
    if (!logFile || level !== loggedLevel) {
      loggedLevel = level;
      const order = String(++sequence).padStart(3, '0');
      logFile = join(sessionDirectory, `${order}-${level ? formatLevel(level) : 'startup'}.jsonl`);
    }
    const lines = attempts.map((attempt, index) => JSON.stringify({
      ...attempt, action: index === attempts.length - 1 ? action : null,
    }));
    await appendFile(logFile, lines.join('\n') + '\n', 'utf8');
  }

  async function recordFailure(state) {
    const level = state.level > 0 ? state.level : loggedLevel;
    const { profile, commands, ...snapshot } = state;
    const path = await writeEvent('failure.json', {
      event: 'game_lost',
      occurredAt: new Date().toISOString(),
      level: level ? formatLevel(level) : null,
      transcript: logFile && loggedLevel === level ? basename(logFile) : null,
      snapshot,
    });
    console.log(`失败复盘记录 ${path}`);
  }

  async function recordEnd(event, failure) {
    const path = await writeEvent('run-ended.json', {
      event,
      occurredAt: new Date().toISOString(),
      level: loggedLevel ? formatLevel(loggedLevel) : null,
      transcript: logFile ? basename(logFile) : null,
      ...(lastObserved && { lastObserved }),
      ...(failure && { failure }),
    });
    if (event === 'run_error') console.error(`异常退出记录 ${path}`);
  }

  function recordStrategy(level, entry) {
    const path = join(sessionDirectory, `${formatLevel(level)}-plans.jsonl`);
    return appendFile(path, JSON.stringify(entry) + '\n', 'utf8');
  }

  function recordScript(entry) {
    return appendFile(join(sessionDirectory, 'script-changes.jsonl'), JSON.stringify(entry) + '\n', 'utf8');
  }

  function recordGame(entry) {
    return appendFile(join(sessionDirectory, 'game.jsonl'), JSON.stringify({
      at: new Date().toISOString(), ...entry,
    }) + '\n', 'utf8');
  }

  return { sessionDirectory, observe, append, recordStrategy, recordScript, recordGame, recordFailure, recordEnd };
}

function createScriptSession({ workspace, decisionLog, signal, report }) {
  const baseline = createScriptPlayer();
  let active;
  let engine = baseline;
  let coordinator;

  return {
    async update(state) {
      if (state.board?.modeName !== 'ADVENTURE' ||
          !['SEED_CHOOSER', 'PLAYING'].includes(state.screenName) || state.boardResult !== 0) return;
      const next = await workspace.forLevel(state.board.level);
      if (!active || next.path !== active.path || next.hash !== active.hash) {
        await coordinator?.close();
        engine = next.player;
        if (active && next.path === active.path) console.log(`已载入关卡脚本修改 ${next.path}`);
        else console.log(`可实时编辑的关卡脚本 ${next.path}`);
        active = next;
        coordinator = createStrategyCoordinator({
          plan: engine.plan, signal, report, replanMs: engine.replanMs,
          record: (level, entry) => decisionLog.recordStrategy(level, { ...entry, scriptHash: next.hash }),
        });
      }
      return coordinator.update(state);
    },
    decide(...args) { return engine.decide(...args); },
    get hash() { return active?.hash; },
    archiveWin: level => workspace.archiveWin(level),
    async close() { await coordinator?.close(); },
  };
}

async function play(browser, {
  player, pageUrl, continueAdventure, restartLevel, shopFirst, decide, strategies, scripts, decisionLog, smoke, signal, redact,
}) {
  const observe = () => browser.evaluate(`PvzDeepSeekGame.observe(${JSON.stringify(player)})`, 15_000);
  const readStatus = () => browser.evaluate('PvzDeepSeekGame.status()', 15_000);
  let clock;
  const checkClock = state => {
    if (state.screenName !== 'PLAYING' || state.boardResult !== 0 || state.ticks == null) {
      clock = undefined;
    } else if (!clock || state.level !== clock.level || state.ticks !== clock.ticks) {
      clock = { level: state.level, ticks: state.ticks, advancedAt: Date.now() };
    } else if (Date.now() - clock.advancedAt >= 5_000) {
      throw new Error(`实时战场时钟停在 ${state.ticks}，自动决策已暂停。`);
    }
  };
  let previous;
  let planted;
  let level;
  let battleLevel;
  let awardedLevel;
  let restartPending = restartLevel;
  let shoppingPending = shopFirst;
  let decisionFailures = 0;
  const smokeSteps = 50;

  for (let step = 1; !signal.aborted && (!smoke || step <= smokeSteps); step++) {
    let state = await observe();
    await decisionLog?.observe(state);
    if (state.level > 0) level = state.level;
    if (state.board?.modeName === 'ADVENTURE' && state.screenName === 'PLAYING' && state.boardResult === 0) {
      battleLevel = state.board.level;
      if (awardedLevel !== battleLevel) awardedLevel = undefined;
    }
    checkClock(state);
    if (!smoke && battleLevel && awardedLevel !== battleLevel &&
        ((state.screenName === 'AWARD' && state.nextAdventureLevel != null) ||
          (state.boardResult === BOARD_RESULT_WON && state.board?.level === battleLevel && !state.board.scaryPotter))) {
      const archive = await scripts?.archiveWin(battleLevel);
      awardedLevel = battleLevel;
      await decisionLog.recordGame({ type: 'level_won', level: formatLevel(battleLevel), archive });
      console.log(`已通关 ${formatLevel(battleLevel)}${archive ? `，脚本归档 ${archive.path}` : ''}。`);
    }
    if (!smoke && state.screenName === 'AWARD' && !continueAdventure) {
      if (!awardedLevel) console.log('已到达结算画面。');
      return;
    }
    if (!smoke && gameLost(state)) {
      console.log(`${level ? `关卡 ${formatLevel(level)}` : '本关'}结束，僵尸获胜。`);
      return state;
    }
    if (signal.aborted) return;
    if (state.board?.modeName === 'ZEN_GARDEN' && state.profile?.level === 45 &&
        ['CUTSCENE', 'ZEN_GARDEN'].includes(state.screenName)) {
      const care = await resumeAfterGarden(browser, signal);
      if (signal.aborted) return;
      await decisionLog.recordGame({ type: 'zen_garden_care', nextLevel: '5-5', ...care });
      console.log(`已浇水 ${care.watered} 盆，保存 ${care.pots} 盆花园植物，继续冒险 5-5。`);
      continue;
    }
    if (shoppingPending && state.screenName === 'MENU' &&
        state.commands.some(command => command.action === 'menuPress')) {
      console.log('已请求打开戴夫商店，关闭后继续冒险。');
      await visitStore(browser);
      shoppingPending = false;
      await decisionLog.recordGame({ type: 'store_visit_completed' });
      await reloadSavedAdventure(browser, pageUrl, 'after-store', '1', signal);
      continue;
    }
    if (!smoke && continueAdventure && state.screenName === 'AWARD' && MODAL_AWARD_LEVELS.has(state.nextAdventureLevel)) {
      // The award screen has already committed the unlock. Its modal button can suspend the WASM call.
      await reloadSavedAdventure(browser, pageUrl, 'after-unlock', state.nextAdventureLevel, signal);
      if (signal.aborted) return;
      console.log(`解锁与进度已保存，继续冒险 ${formatLevel(state.nextAdventureLevel)}。`);
      continue;
    }
    if (restartPending && state.screenName === 'DIALOG' && state.dialogs?.at(-1)?.dialogId === CONTINUE_GAME_DIALOG) {
      const fresh = await browser.evaluate(`PvzDeepSeekGame.restartSavedLevel(${JSON.stringify(player)})`, 35_000);
      restartPending = false;
      console.log(`关卡 ${formatLevel(fresh.level)} 已从头开始。`);
      continue;
    }
    if (state.screenName === 'PLAYING') restartPending = false;
    if (!state.commands.length) {
      const detail = state.dialogs?.[0]?.text;
      throw new Error(`当前画面 ${state.screenName} 需要处理${detail ? `。${detail}` : '。'}`);
    }

    const strategy = await (scripts ?? strategies)?.update(state);
    const actionState = scripts ? state : prioritizeSeedSelection(state, strategy);
    let decision = smoke ? chooseSmokeAction(state, planted) : setupCommand(actionState);
    const attempts = [];
    let execution = null;
    let localFallback = false;
    let result;
    try {
      if (!smoke && !decision) {
        try {
          decision = scripts
            ? await scripts.decide(actionState, previous, signal, undefined, strategy)
            : await decideWhilePlaying({ decide, state: actionState, previous, strategy, signal, readStatus, checkClock,
              onAttempt: attempt => attempts.push(attempt) });
          decisionFailures = 0;
          if (decision === null) continue;
        } catch (error) {
          if (signal.aborted) return;
          const temporaryApiError = TEMPORARY_API_ERRORS.has(error.code);
          if (!temporaryApiError && error.code !== 'invalid_response') throw error;
          decisionFailures += 1;
          if (temporaryApiError && state.screenName === 'PLAYING') {
            const fresh = await observe();
            await decisionLog.observe(fresh);
            checkClock(fresh);
            if (fresh.level !== state.level || fresh.screenName !== state.screenName || gameLost(fresh)) continue;
            state = fresh;
            decision = battleFallback(fresh);
            localFallback = Boolean(decision);
          }
          if (!decision) {
            const retryDelay = Math.min(8_000, 500 * 2 ** (decisionFailures - 1));
            console.warn(redact(`${step}. ${state.screenName} 本步未取得可执行决策。${error.message} 将重新读取盘面。`));
            await delay(retryDelay, undefined, { signal }).catch(error => {
              if (!signal.aborted) throw error;
            });
            continue;
          }
        }
      }
      if (!decision) throw new Error('自检没有找到推进战场的命令。');
      if (signal.aborted) return;
      const { action, args } = decision;
      const shopWaitMs = action === 'menuPress' && state.profile?.level === TACO_REWARD_LEVEL ? SHOP_INTRO_WAIT_MS : 0;
      const scene = { screenName: state.screenName, level: state.level };
      if (shopWaitMs) scene.shopWaitMs = shopWaitMs;
      execution = { name: action, args, result: null, reason: decision.reason ?? decision.description };
      if (scripts) {
        execution.source = 'script';
        execution.scriptHash = scripts.hash;
        execution.observedAtTick = state.ticks;
      }
      if (localFallback) {
        execution.source = 'local_fallback';
        execution.observedAtTick = state.ticks;
      }
      result = await browser.evaluate(
        `PvzDeepSeekGame.execute(${JSON.stringify(action)}, ${JSON.stringify(args)}, ${JSON.stringify(player)}, ${JSON.stringify(scene)})`,
        35_000 + shopWaitMs,
      );
      execution.result = result ?? null;
    } catch (error) {
      if (execution) execution.result = { error: redact(error.message) };
      throw error;
    } finally {
      if (attempts.length) await decisionLog.append(level, attempts, execution);
      else if (!smoke && execution && (execution.name !== 'wait' || execution.result?.ok === false ||
          execution.result?.error)) {
        await decisionLog.append(level, [{ prompt: null, modelOutput: null, strategy }], execution);
      }
    }
    const { action, args, reason } = decision;
    const outcome = result?.ok === false ? '未执行' : '完成';
    if (action !== 'wait' || attempts.length || smoke) {
      console.log(redact(`${step}. ${state.screenName} ${action} ${JSON.stringify(args)} ${outcome}${reason ? ` · ${reason}` : ''}`));
    }
    if (action !== 'wait') previous = { action, args, result };

    if (action === 'awardStart' && result?.ok === true && result.screenName !== 'AWARD') {
      console.log('继续冒险。');
    }

    if (smoke && action === 'plant' && state.screenName === 'PLAYING' && result?.ok !== false) planted = args;
    if (smoke && planted && action === 'wait' && state.screenName === 'PLAYING') {
      const after = await observe();
      const present = after.plants.some(plant => plant.row === planted[0] && plant.col === planted[1]);
      if (result?.ok === false || !present || !(after.ticks > state.ticks) || after.worldState !== 'RUNNING') {
        throw new Error('自检未能确认植物和持续运行的战场时钟。');
      }
      console.log(`自检通过。关卡 ${after.level} 已种下豌豆射手，观察期间时钟 ${state.ticks} → ${after.ticks}，战场持续运行。`);
      return;
    }
  }

  if (smoke && !signal.aborted) throw new Error(`自检在 ${smokeSteps} 步内未进入可操作的战场。`);
}

const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
const redact = message => apiKey ? String(message).replaceAll(apiKey, '[已隐藏]') : String(message);

async function main() {
  const { values } = parseArgs({ options: {
    serve: { type: 'boolean' },
    smoke: { type: 'boolean' },
    continue: { type: 'boolean' },
    deepseek: { type: 'boolean' },
    shop: { type: 'boolean' },
    'strategy-from': { type: 'string' },
    'restart-level': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('node play.mjs [--serve | --smoke | [--continue] [--shop] [--restart-level] [--deepseek | --strategy-from <文件>]]\n  默认用本地可热更新脚本操作游戏\n  --serve  开启本地游戏网页\n  --smoke  自检游戏及探针，无需 API Key\n  --continue  通关后自动开始下一关\n  --shop  先打开戴夫商店，关闭后继续冒险\n  --restart-level  启动时若有进行中的战场存档，从该关开头重打\n  --strategy-from  为文件名对应的关卡复制指定脚本，如 3-10.mjs\n  --deepseek  使用原有 DeepSeek 决策模式');
    return;
  }
  if (values.serve && values.smoke) throw new Error('--serve 和 --smoke 只能选一个。');
  const sourceOverride = values['strategy-from'] && resolve(values['strategy-from']);
  if (sourceOverride && (values.serve || values.smoke || values.deepseek ||
      !/^[1-5]-(10|[1-9])\.mjs$/.test(basename(sourceOverride)))) {
    throw new Error('--strategy-from 用于本地策略运行，文件名应为关卡号加 .mjs。');
  }
  const shutdown = new AbortController();
  const interrupt = () => shutdown.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  let game;
  let browser;
  let tempProfile;
  let decisionLog;
  let strategies;
  let scripts;
  let lossState;
  let failure;
  let phase = 'startup';
  try {
    if (!values.serve && !values.smoke) decisionLog = await createDecisionLog(values.deepseek ? 'deepseek' : 'script');
    const port = values.smoke ? 0 : Number(process.env.PVZ_PORT ?? '8797');
    if (!values.smoke && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      throw new Error('PVZ_PORT 必须是 1 到 65535 的整数。');
    }
    const model = process.env.DEEPSEEK_MODEL ?? DEFAULT_DEEPSEEK_MODEL;
    const player = decisionLog && values.deepseek
      ? createDeepSeekPlayer({ apiKey, model, baseUrl: process.env.DEEPSEEK_BASE_URL }) : null;
    const report = (level, triggers, strategy, error) => {
      const source = `关卡 ${formatLevel(level)} 规划 [${triggers.join(', ')}]`;
      if (error) console.warn(redact(`${source}未更新。${error}`));
      else console.log(redact(`${source}已更新 · ${strategy.objective}`));
    };
    if (player) {
      strategies = createStrategyCoordinator({
        plan: player.plan, signal: shutdown.signal, record: decisionLog.recordStrategy, report,
        replanMs: Infinity,
      });
    } else if (decisionLog) {
      const workspace = createStrategyWorkspace({
        directory, sessionDirectory: decisionLog.sessionDirectory, sourceOverride,
        record: entry => decisionLog.recordScript(entry.error ? { ...entry, error: redact(entry.error) } : entry),
      });
      scripts = createScriptSession({
        workspace, decisionLog, signal: shutdown.signal, report,
      });
    }
    game = await serveGame(port);
    console.log(`游戏服务 ${game.url}`);
    if (values.serve) {
      if (!shutdown.signal.aborted) await once(shutdown.signal, 'abort');
      return;
    }

    if (values.smoke) tempProfile = await mkdtemp(join(tmpdir(), 'pvz-smoke-'));
    const pageUrl = `${game.url}?launcher=1`;
    browser = await openBrowser({
      profile: tempProfile ?? join(directory, '.pvz-browser'), headless: values.smoke, url: pageUrl,
    });
    const abi = await attachAdapter(browser, pageUrl);
    await enterMenu(browser, shutdown.signal);
    if (shutdown.signal.aborted) return;
    console.log(`游戏探针就绪，ABI ${abi}${player ? `。模型 ${redact(model)}，思考规划 + 非思考操作`
      : scripts ? '，本地战术脚本，自动收集阳光' : ''}。`);
    phase = 'play';
    lossState = await play(browser, { player: values.smoke ? 'SmokeTest' : 'DeepSeek', pageUrl, decide: player?.decide, strategies, scripts,
      continueAdventure: values.continue, restartLevel: !values.smoke && values['restart-level'],
      shopFirst: !values.smoke && values.shop, decisionLog, smoke: values.smoke, signal: shutdown.signal, redact });
  } catch (error) {
    if (!shutdown.signal.aborted) {
      failure = { phase, code: error.code ?? null, message: redact(error.message) };
      throw error;
    }
  } finally {
    const cleanupError = (context, error) => {
      failure ??= { phase: 'cleanup', code: error.code ?? null, message: redact(error.message) };
      console.error(redact(`${context}。${error.message}`));
      process.exitCode = 1;
    };
    await (scripts ?? strategies)?.close().catch(error => cleanupError('退出时未完成策略日志', error));
    if (browser && !values.smoke) {
      if (decisionLog) {
        try {
          if (!lossState) {
            const status = await browser.evaluate('PvzDeepSeekGame.status()', 15_000);
            if (status && gameLost(status)) {
              lossState = await browser.evaluate('PvzDeepSeekGame.observe("DeepSeek")', 15_000);
            }
          }
          if (lossState) await decisionLog.recordFailure(lossState);
        } catch (error) {
          cleanupError('退出时未完成败局检查', error);
        }
      }
      await finishSession(browser).catch(error => cleanupError('退出时未完成存档处理', error));
    }
    await browser?.close().catch(error => cleanupError('退出时未完成浏览器清理', error));
    game?.server.close();
    if (tempProfile) {
      const tempParent = resolve(tmpdir()) + sep;
      const target = resolve(tempProfile);
      if (target.startsWith(`${tempParent}pvz-smoke-`)) {
        await rm(target, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      }
    }
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    if (decisionLog) {
      const outcome = failure ? 'run_error' : lossState ? 'game_lost'
        : shutdown.signal.aborted ? 'user_stopped' : 'completed';
      await decisionLog.recordEnd(outcome, failure).catch(error => cleanupError('未能写入运行结束记录', error));
    }
  }
}

try {
  await main();
} catch (error) {
  const message = error.code === 'EADDRINUSE'
    ? `端口 ${error.port} 已被占用。请修改 PVZ_PORT 后再启动。`
    : error.message;
  console.error(redact(message));
  process.exitCode = 1;
}
