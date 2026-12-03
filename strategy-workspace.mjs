import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const formatLevel = level => `${Math.ceil(level / 10)}-${(level - 1) % 10 + 1}`;
const digest = source => createHash('sha256').update(source).digest('hex');

async function publish(path, contents) {
  const staged = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(staged, contents, { flag: 'wx' });
    await rename(staged, path);
  } catch (error) {
    await unlink(staged).catch(() => {});
    throw error;
  }
}

async function writeOnce(path, contents) {
  if (await readOptional(path)) return;
  try {
    await publish(path, contents);
  } catch (error) {
    if (!await readOptional(path)) throw error;
  }
}

async function readOptional(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function createStrategyWorkspace({ directory, sessionDirectory, sourceOverride, record }) {
  const working = join(sessionDirectory, 'scripts');
  const revisions = join(working, 'revisions');
  const logs = join(directory, 'logs');
  const archive = join(logs, 'strategies', 'passed');
  const levels = new Map();

  function log(event, level, details) {
    return record({ event, occurredAt: new Date().toISOString(), level: formatLevel(level), ...details });
  }

  async function previousWin(level) {
    if (level <= 1) return;
    const currentSession = levels.get(level - 1)?.win;
    if (currentSession) return currentSession;

    const candidates = await readdir(archive, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    let latest;
    for (const candidate of candidates) {
      if (!candidate.isDirectory() || !/^[a-f\d]{64}$/.test(candidate.name)) continue;
      const folder = join(archive, candidate.name);
      const proof = await readOptional(join(folder, `${formatLevel(level - 1)}.json`));
      if (!proof) continue;
      const { clearedAt } = JSON.parse(proof);
      if (!latest || clearedAt > latest.clearedAt) {
        const path = join(folder, 'strategy.mjs');
        const source = await readOptional(path);
        if (source && digest(source) === candidate.name) latest = { hash: candidate.name, path, clearedAt };
      }
    }
    return latest;
  }

  async function previousEdit(level) {
    const entries = await readdir(logs, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const sessions = entries.filter(entry =>
      entry.isDirectory() && entry.name !== basename(sessionDirectory) && /^\d{4}-\d{2}-\d{2}T/.test(entry.name));
    sessions.sort((a, b) => b.name.localeCompare(a.name));
    for (const session of sessions) {
      const root = join(logs, session.name);
      const history = await readOptional(join(root, 'script-changes.jsonl'));
      if (!history) continue;
      const events = history.toString('utf8').trim().split('\n').flatMap(line => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
      const specified = events.find(event => event?.event === 'script_copied' &&
        event.level === formatLevel(level) && event.source === 'specified_copy');
      for (const event of events.reverse()) {
        if (event?.event !== 'script_activated' || event.level !== formatLevel(level) ||
            (!event.previousHash && event.hash !== specified?.hash) || !/^[a-f\d]{64}$/.test(event.hash)) continue;
        const path = join(root, 'scripts', 'revisions', `${event.hash}.mjs`);
        const source = await readOptional(path);
        if (source && digest(source) === event.hash) return { hash: event.hash, path };
      }
    }
  }

  async function forLevel(level) {
    if (!Number.isInteger(level) || level <= 0) throw new Error(`无法为关卡 ${level} 创建脚本。`);
    let entry = levels.get(level);
    if (!entry) {
      await mkdir(revisions, { recursive: true });
      const override = sourceOverride && basename(sourceOverride) === `${formatLevel(level)}.mjs`;
      const edit = override || levels.get(level - 1)?.win ? undefined : await previousEdit(level);
      const win = override || edit ? undefined : await previousWin(level);
      const inherited = edit ?? win;
      const from = override ? sourceOverride : inherited?.path ?? join(directory, 'strategy.mjs');
      const source = await readFile(from);
      const hash = digest(source);
      if (inherited && hash !== inherited.hash) throw new Error(`脚本内容与归档不符。${from}`);
      const path = join(working, `${formatLevel(level)}.mjs`);
      await writeOnce(path, source);
      const initialSource = override ? 'specified_copy' : edit ? 'previous_edit' : win ? 'previous_win' : 'project';
      entry = { path, activations: [] };
      levels.set(level, entry);
      await log('script_copied', level, { path, from, hash, source: initialSource });
    }

    const source = await readOptional(entry.path);
    const hash = source && digest(source);
    if (hash && hash === entry.active?.hash) return { ...entry.active, changed: false };
    if (!entry.rejected || entry.rejected.hash !== hash) {
      let player;
      let failure;
      const snapshot = hash && join(revisions, `${hash}.mjs`);
      if (source) {
        await writeOnce(snapshot, source);
        try {
          if (digest(await readFile(snapshot)) !== hash) throw new Error('脚本快照内容与版本号不符。');
          const { createScriptPlayer } = await import(pathToFileURL(snapshot).href);
          if (typeof createScriptPlayer !== 'function') throw new Error('缺少 createScriptPlayer 导出。');
          player = createScriptPlayer();
          if (typeof player?.plan !== 'function' || typeof player?.decide !== 'function') {
            throw new Error('createScriptPlayer 必须返回 plan 和 decide 函数。');
          }
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error);
        }
      } else {
        failure = '找不到关卡脚本文件。';
      }
      if (failure !== undefined) {
        entry.rejected = { hash, failure };
        await log('script_rejected', level, { path: entry.path, hash: hash ?? null, error: failure, retainedHash: entry.active?.hash ?? null });
      } else {
        const previousHash = entry.active?.hash ?? null;
        const activatedAt = new Date().toISOString();
        entry.active = { player, hash, path: entry.path };
        entry.source = source;
        entry.rejected = undefined;
        entry.activations.push({ hash, activatedAt, snapshot });
        await log('script_activated', level, { path: entry.path, hash, previousHash, activatedAt, snapshot });
        return { ...entry.active, changed: true };
      }
    }
    if (!entry.active) throw new Error(`加载关卡脚本失败。${entry.rejected.failure} ${entry.path}`);
    return { ...entry.active, changed: false };
  }

  async function archiveWin(level) {
    const entry = levels.get(level);
    if (!entry?.active) return;
    if (entry.win) return entry.win;
    const { hash } = entry.active;
    const folder = join(archive, hash);
    const path = join(folder, 'strategy.mjs');
    await mkdir(folder, { recursive: true });
    await writeOnce(path, entry.source);
    if (digest(await readFile(path)) !== hash) throw new Error(`通关脚本内容与归档不符。${path}`);
    const clearedAt = new Date().toISOString();
    const proof = { level: formatLevel(level), clearedAt, hash, session: basename(sessionDirectory), activations: entry.activations };
    await publish(join(folder, `${proof.level}.json`), JSON.stringify(proof, null, 2) + '\n');
    const files = await readdir(folder);
    const passed = files.filter(file => /^\d+-\d+\.json$/.test(file))
      .map(file => basename(file, '.json')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    await log('script_passed', level, { ...proof, path, levels: passed });
    entry.win = { hash, path, levels: passed };
    return entry.win;
  }

  return { forLevel, archiveWin };
}
