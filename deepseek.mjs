export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

const SYSTEM_PROMPT = `你负责根据最新盘面执行一步植物大战僵尸冒险操作，战场持续运行。用 strategy 的目标、优先行、预留阳光和战术决定动作。按 snapshot 核对这一步现在是否有效。眼前有进屋风险且当前动作能救场时，可以暂时偏离计划。没有合适动作时，按 commands 里的 wait 等待并重读盘面。

只输出一个 JSON 对象，含 action 和 args，可附一句与实际动作一致的 reason。种植时 action 为 plant，args 是整数 [行,列,种子ID]。只用 plantOptions 中列出的种子和格子，第 r 个 columnsByRow 是第 r 行可用列。核对种子 ID、行、列和费用。其他动作照抄 commands 中的一组 action 和 args。

行列从 0 开始，较小的列号靠近房子。threatsByRow 是各行离房子最近的僵尸，x 是像素，col 是粗略位置。mowerReady 为 false 表示该行没有小推车。若提供 peaMaxCol，它是豌豆类射手还能瞄到该僵尸的最大列号，-1 表示没有这样的格子。peaColsInReach 是现有可瞄到它的豌豆射位。

能种植的格子也要核对是否来得及起效。已经被当前敌人经过的格子无法挡住它。土豆雷约需 15 秒启动，樱桃炸弹可覆盖相邻行，潜水中的僵尸在浮出后可被豌豆射中。泳池的第 2、3 行是水面，openPadCols 是可种陆生植物的空睡莲格。asleep 为 true 的植物尚未工作，传送带植物免费，阳光和关卡奖励默认自动收集。`;

const STRATEGY_PROMPT = `你负责植物大战僵尸冒险模式的战术规划。操作由另一个模型实时完成。规划用于接下来的几波，请给出可按盘面变化执行的优先级。输出一个 JSON 对象，形如 {"objective":"先补齐水路火力","priorityRows":[2,3],"reserveSun":100,"tactics":["保留首个睡莲给射手","无小推车行出现近敌时优先救场"],"preferredSeeds":[]}。行列从 0 开始。tactics 最多 3 条，每条不超过 80 字。reserveSun 是建议为下一项防守建设预留的阳光，没有固定预算时填 0。

选卡时根据 availableSeeds 和 seedchooser.need 填写按优先级排序的种子 ID。考虑低价常驻火力、经济、拖延和紧急伤害。泳池水路是第 2、3 行，睡莲加豌豆射手成本 125。3-3 会遇到潜水僵尸，提前用后排射手和前方坚果组成防线，让潜水僵尸啃咬时浮出水面。樱桃炸弹可以覆盖相邻行。白天优先考虑可立即工作的植物。战斗中 preferredSeeds 填空数组，按小推车、敌人距离和现有火力确定优先行，兼顾经济与防守。无需给具体操作坐标。教程关也是规划目标。board.level 为 1 时在唯一的草坪行布置两株豌豆射手，为 2 时完成三株向日葵的教程并给已出现僵尸的行布防。有铲子教学时依据当前教程阶段推进。`;

const HTTP_ERRORS = {
  400: ['request', '请求格式被拒绝，请检查模型和接口兼容性'],
  401: ['authentication', '认证失败，请检查 API Key'],
  402: ['balance', '账户余额不足'],
  403: ['permission', '当前凭据没有调用权限'],
  404: ['endpoint', '接口或模型不存在，请检查 Base URL 和模型名'],
  408: ['timeout', '服务端请求超时'],
  422: ['request', '请求参数被拒绝，请检查模型和接口兼容性'],
  429: ['rate_limit', '达到请求速率或并发上限，请稍后再试'],
  504: ['timeout', '服务端请求超时'],
};

function decisionError(code, message, status) {
  return Object.assign(new Error(message), { code, status });
}

function completionUrl(baseUrl) {
  const message = 'DeepSeek Base URL 必须是有效的 HTTP(S) 地址';
  if (!URL.canParse(baseUrl)) throw decisionError('config', message);
  const url = new URL(baseUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw decisionError('config', message);
  }
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/chat/completions') ? path : `${path}/chat/completions`;
  return url.href;
}

async function complete(fetchImpl, url, apiKey, body, stopSignal) {
  const timeout = AbortSignal.timeout(30_000);
  const signal = stopSignal ? AbortSignal.any([timeout, stopSignal]) : timeout;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      signal,
    });
  } catch {
    stopSignal?.throwIfAborted();
    if (timeout.aborted) throw decisionError('timeout', '连接 DeepSeek 超时');
    throw decisionError('network', '无法连接 DeepSeek，请检查网络或 Base URL');
  }

  if (!response.ok) {
    const { status } = response;
    const fallback = status >= 500 ? ['unavailable', '服务暂时不可用，请稍后再试'] : ['upstream', '请求失败'];
    const [code, description] = HTTP_ERRORS[status] ?? fallback;
    throw decisionError(code, `DeepSeek 返回 HTTP ${status}。${description}`, status);
  }

  try {
    return await response.json();
  } catch {
    stopSignal?.throwIfAborted();
    if (timeout.aborted) throw decisionError('timeout', '读取 DeepSeek 响应超时');
    throw decisionError('invalid_response', 'DeepSeek 响应格式无效');
  }
}

function readJsonResult(result, label) {
  const choice = result?.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw decisionError('invalid_response', `DeepSeek 的${label}结果被截断`);
  }
  if (choice?.finish_reason === 'content_filter') {
    throw decisionError('content_filter', `DeepSeek 的${label}结果被服务端过滤`);
  }
  try {
    return JSON.parse(choice?.message?.content);
  } catch {
    throw decisionError('invalid_response', `DeepSeek 未返回有效的${label} JSON`);
  }
}

function readDecision(result, commands) {
  const decision = readJsonResult(result, '动作');
  const command = Array.isArray(decision?.args) && commands.find(({ action, args }) =>
    action === decision.action && args.length === decision.args.length &&
    args.every((arg, index) => arg === decision.args[index]));
  if (!command) {
    throw decisionError('invalid_response', 'DeepSeek 返回的动作或参数不在当前选项中');
  }

  const reason = typeof decision.reason === 'string'
    ? decision.reason.replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 200)
    : '';
  const { action, args } = command;
  return { action, args, reason };
}

function readStrategy(result, availableSeeds) {
  const strategy = readJsonResult(result, '规划');
  if (typeof strategy?.objective !== 'string' || !strategy.objective.trim() ||
      !Array.isArray(strategy.tactics) || !Array.isArray(strategy.priorityRows) ||
      !Number.isInteger(strategy.reserveSun) || strategy.reserveSun < 0) {
    throw decisionError('invalid_response', 'DeepSeek 规划缺少目标、战术、优先行或预留阳光');
  }
  const unique = values => [...new Set(values)];
  return {
    objective: strategy.objective.trim().slice(0, 100),
    priorityRows: unique(strategy.priorityRows.filter(row => Number.isInteger(row) && row >= 0 && row < 6)),
    reserveSun: strategy.reserveSun,
    tactics: strategy.tactics.filter(value => typeof value === 'string' && value.trim())
      .slice(0, 3).map(value => value.trim().slice(0, 80)),
    preferredSeeds: Array.isArray(strategy.preferredSeeds)
      ? unique(strategy.preferredSeeds.filter(seed => availableSeeds.some(card => card.seed === seed))) : [],
  };
}

function describeOptions(commands, seedbank) {
  const plantOptions = new Map();
  const otherCommands = [];
  for (const command of commands) {
    if (command.action !== 'plant') {
      otherCommands.push(command);
      continue;
    }
    const [row, col, seed] = command.args;
    if (!plantOptions.has(seed)) {
      const { seedName, cost } = seedbank?.find(card => card.seed === seed) ?? {};
      plantOptions.set(seed, { seed, seedName, cost, columnsByRow: Array.from({ length: 6 }, () => []) });
    }
    plantOptions.get(seed).columnsByRow[row].push(col);
  }
  return { plantOptions: [...plantOptions.values()], commands: otherCommands };
}

export function createDeepSeekPlayer({
  apiKey,
  baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
  model = DEFAULT_DEEPSEEK_MODEL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) throw decisionError('config', '请设置 DEEPSEEK_API_KEY');
  const modelName = typeof model === 'string' ? model.trim() : '';
  if (!modelName) throw decisionError('config', '请设置有效的 DeepSeek 模型名');
  const url = completionUrl(baseUrl);

  async function decide(state, previous, stopSignal, onAttempt, strategy) {
    const { commands, profile, ...snapshot } = state;
    if (!Array.isArray(commands) || commands.length === 0) {
      throw decisionError('invalid_state', '当前没有可供 DeepSeek 选择的命令');
    }
    const request = {
      model: modelName,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify({ snapshot, ...describeOptions(commands, snapshot.seedbank), previous, strategy }) },
      ],
      response_format: { type: 'json_object' },
      thinking: { type: 'disabled' },
      max_tokens: 512,
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = { ...request, messages: [...request.messages] };
      let modelOutput = null;
      try {
        const result = await complete(fetchImpl, url, key, JSON.stringify(prompt), stopSignal);
        modelOutput = result?.choices?.[0] ?? null;
        return readDecision(result, commands);
      } catch (error) {
        stopSignal?.throwIfAborted();
        if (error.code !== 'invalid_response') throw error;
        if (attempt === 1) throw decisionError('invalid_response', `${error.message}。已重试一次。`);
        request.messages.push({
          role: 'user',
          content: '上个结果无效。只输出含 action 和 args 的 JSON 对象。先核对 plantOptions 里的种子 ID，再核对相应行的列。若没有合适的种植选项，照抄 commands 中的其他可用动作。',
        });
      } finally {
        onAttempt?.({ prompt, modelOutput });
      }
    }
  }

  async function plan(state, previousStrategy, trigger, stopSignal, onAttempt) {
    const { commands, profile, dialogs, emergencyPlant, ...snapshot } = state;
    const availableSeeds = commands.filter(command => command.action === 'pickSeed')
      .map(command => ({ seed: command.args[0], description: command.description }));
    const prompt = {
      model: modelName,
      messages: [
        { role: 'system', content: STRATEGY_PROMPT },
        { role: 'user', content: JSON.stringify({ snapshot, availableSeeds, previousStrategy, trigger }) },
      ],
      response_format: { type: 'json_object' },
      thinking: { type: 'enabled' },
      reasoning_effort: 'low',
      max_tokens: 4096,
    };
    let modelOutput = null;
    try {
      const result = await complete(fetchImpl, url, key, JSON.stringify(prompt), stopSignal);
      modelOutput = result?.choices?.[0] ?? null;
      return readStrategy(result, availableSeeds);
    } finally {
      onAttempt?.({ prompt, modelOutput });
    }
  }

  return { decide, plan };
}
