(() => {
  // This layout comes from the shipped ABI 31 WASM. The server checks the
  // binary hash before injecting this optional, read-only probe.
  const appAddress = 510708;
  const zombieSize = 348;
  const bossType = 25;
  const bossFields = {
    phase: 40,
    health: 200,
    maxHealth: 204,
    phaseCounter: 104,
    targetCol: 128,
    targetRow: 304,
    nextHeadCounter: 316,
    ballId: 320,
    ballRow: 328,
    isFireBall: 332,
  };

  function inBounds(memory, address, length) {
    return address > 0 && address % 4 === 0 && address + length <= memory.byteLength;
  }

  function locateBoss(boss) {
    if (boss?.typeName !== 'BOSS' || boss.type !== bossType || boss.phase < 78 || boss.phase > 90 ||
        typeof wasmMemory === 'undefined' || !(wasmMemory instanceof WebAssembly.Memory)) return null;

    const memory = new DataView(wasmMemory.buffer);
    if (!inBounds(memory, appAddress, 4)) return null;
    const app = memory.getUint32(appAddress, true);
    if (!inBounds(memory, app, 1492)) return null;
    const board = memory.getUint32(app + 1488, true);
    if (!inBounds(memory, board, 160)) return null;
    const first = memory.getUint32(board + 148, true);
    const used = memory.getUint32(board + 152, true);
    const capacity = memory.getUint32(board + 156, true);
    if (!used || used > capacity || capacity > 65536 || !inBounds(memory, first, zombieSize * used)) return null;

    for (let index = 0; index < used; index++) {
      const base = first + index * zombieSize;
      const id = memory.getUint32(base + 344, true);
      if ((id >>> 16) === 0 || (id & 0xffff) !== index || memory.getUint8(base + 236)) continue;
      if (memory.getUint32(base, true) !== app || memory.getUint32(base + 4, true) !== board ||
          memory.getInt32(base + 28, true) !== boss.row || memory.getInt32(base + 36, true) !== bossType ||
          Math.trunc(memory.getFloat32(base + 44, true)) !== boss.x ||
          memory.getInt32(base + bossFields.phase, true) !== boss.phase ||
          memory.getInt32(base + bossFields.health, true) !== boss.hp ||
          memory.getInt32(base + bossFields.maxHealth, true) !== boss.maxHp) continue;
      return { memory, app, base };
    }

    return null;
  }

  function projectileX(memory, app, id) {
    // Matches the native reanimation ID lookup and collision origin.
    if (!inBounds(memory, app, 1628)) return undefined;
    const effects = memory.getUint32(app + 1624, true);
    if (!inBounds(memory, effects, 12)) return undefined;
    const reanimations = memory.getUint32(effects + 8, true);
    if (!inBounds(memory, reanimations, 12)) return undefined;
    const first = memory.getUint32(reanimations, true);
    const index = id & 0xffff;
    const capacity = memory.getUint32(reanimations + 8, true);
    if (index >= capacity || !inBounds(memory, first, 160 * (index + 1))) return undefined;
    const record = first + 160 * index;
    if (memory.getUint32(record + 156, true) !== id) return undefined;
    const center = memory.getFloat32(record + 44, true) + 75;
    return center >= -110 && center <= 550 ? Math.round(center) : undefined;
  }

  function projectile(boss) {
    const found = locateBoss(boss);
    if (!found) return null;
    const { memory, app, base } = found;
    const id = memory.getUint32(base + bossFields.ballId, true);
    const row = memory.getInt32(base + bossFields.ballRow, true);
    const isFireBall = memory.getUint8(base + bossFields.isFireBall);
    if ((id >>> 16) === 0 || row < 0 || row > 4 || isFireBall > 1) return null;
    const x = projectileX(memory, app, id);
    return { type: isFireBall ? 'fire' : 'ice', row, id, ...(x === undefined ? {} : { x }) };
  }

  function context(boss) {
    const found = locateBoss(boss);
    if (!found) return null;
    const { memory, base } = found;
    const nextHeadCounter = memory.getInt32(base + bossFields.nextHeadCounter, true);
    const timing = nextHeadCounter >= 0 && nextHeadCounter <= 5000 ? { nextHeadTicks: nextHeadCounter } : {};
    if (boss.phase === 87 || boss.phase === 88) {
      const headTicks = memory.getInt32(base + bossFields.phaseCounter, true);
      return headTicks >= 0 && headTicks <= 500 ? { ...timing, headTicks } : timing;
    }
    if (boss.phase === 89) {
      const row = memory.getInt32(base + bossFields.ballRow, true);
      const isFireBall = memory.getUint8(base + bossFields.isFireBall);
      if (row >= 0 && row <= 4 && isFireBall <= 1) {
        return { ...timing, windup: { row, type: isFireBall ? 'fire' : 'ice' } };
      }
    }
    const row = memory.getInt32(base + bossFields.targetRow, true);
    if (row < 0 || row > 3) return timing;
    if (boss.phase === 81) return { ...timing, hazard: { type: 'stomp', row, col: 5, width: 4, height: 2 } };
    const col = memory.getInt32(base + bossFields.targetCol, true);
    if (boss.phase === 85 && col >= 0 && col <= 2) {
      return { ...timing, hazard: { type: 'rv', row, col, width: 3, height: 2 } };
    }
    return timing;
  }

  globalThis.PvzBossProbe = { projectile, context };
})();
