// null means missing. A failed read (undefined) must never authorize a write.
function decode(raw, game) {
  if (raw === null) return null;
  if (typeof raw !== 'string') return undefined;
  const data = /^\d+$/.test(raw)
    ? { v: 0, unlocked: Number(raw), best: [], run: null }
    : JSON.parse(raw);
  if (!data || !Number.isInteger(data.v) || data.v < 0 || data.v > game.version ||
      !Number.isInteger(data.unlocked) || data.unlocked < 1 || data.unlocked > game.count ||
      !Array.isArray(data.best) || data.best.length > game.count ||
      !data.best.every(n => n === null || (Number.isInteger(n) && n >= 0)) ||
      (data.v >= 2 && (!Array.isArray(data.cleared) || data.cleared.length > game.count ||
        !data.cleared.every(x => typeof x === 'boolean'))) ||
      (data.run != null && (!Number.isInteger(data.run.stage) || data.run.stage < 0 ||
        data.run.stage >= game.count || !Array.isArray(data.run.deck) || !Array.isArray(data.run.towers)))) {
    return undefined;
  }
  return data;
}

async function bounded(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Storage timeout')), ms);
    })]);
  } finally { clearTimeout(timer); }
}

// Preserve cumulative clears and best waves. Only the latest save controls resume,
// including a null snapshot after finishing a run.
export function createProgress(game, local, native, nativeKey = game.key, timeout = 2500) {
  let queue = Promise.resolve();
  let revision = 0;
  let writing = false;

  function combine(a, b) {
    if (!a || !b) return a || b;
    const merged = game.merge(a, b);
    const revA = Number.isSafeInteger(a.savedAt) ? a.savedAt : 0;
    const revB = Number.isSafeInteger(b.savedAt) ? b.savedAt : 0;
    if (revA !== revB) merged.run = (revA > revB ? a : b).run ?? null;
    merged.savedAt = Math.max(revA, revB);
    return merged;
  }

  function readLocal() {
    try { return decode(local.getItem(game.key), game); }
    catch { return undefined; }
  }
  async function readNative() {
    try { return decode(await bounded(native.getItem(nativeKey), timeout), game); }
    catch { return undefined; }
  }

  function writeLocal(data, existing) {
    if (existing === undefined) return false;
    try {
      const text = JSON.stringify(data);
      local.setItem(game.key, text);
      return local.getItem(game.key) === text;
    } catch { return false; }
  }

  async function writeNative(data) {
    // A timed out bridge can still complete later. Don't overlap native writes.
    if (writing) return false;
    writing = true;
    try {
      const set = Promise.resolve().then(() => native.setItem(nativeKey, JSON.stringify(data)));
      await bounded(set.finally(() => { writing = false; }), timeout);
      return true;
    } catch { return false; }
  }

  async function load() {
    const backup = await readNative();
    const web = readLocal();
    const data = combine(web, backup);
    const status = { local: web !== undefined, native: backup !== undefined };
    if (!data) return status; // opening the game alone must never create an empty save
    game.apply(data);
    revision = Number.isSafeInteger(data.savedAt) ? data.savedAt : 0;
    const initial = { ...game.current(), savedAt: revision };
    if (web !== undefined && JSON.stringify(web) !== JSON.stringify(initial)) {
      status.local = writeLocal(initial, web);
    }
    if (backup !== undefined && JSON.stringify(backup) !== JSON.stringify(initial)) {
      status.native = await writeNative(initial);
    }
    return status;
  }

  // Sync first, even if the WebView closes while the SDK call is in flight.
  function save() {
    const web = readLocal();
    const current = game.current();
    const merged = game.merge(current, web);
    revision = Math.max(Date.now(), revision + 1, (Number.isSafeInteger(web?.savedAt) ? web.savedAt : 0) + 1);
    game.apply({ ...merged, run: current.run });
    const packet = { ...game.current(), savedAt: revision };
    const wrote = writeLocal(packet, web);

    queue = queue.then(async () => {
      const backup = await readNative();
      if (backup === undefined) return { local: wrote, native: false };
      // During an outstanding read another wave may have ended. Merge with
      // the live counters, never apply the old run over a new game.
      const before = game.current();
      const latest = readLocal();
      const combined = game.merge(game.merge(before, latest), backup);
      game.apply({ ...combined, run: before.run });
      const result = { ...game.current(), savedAt: revision };
      const localOK = JSON.stringify(result) === JSON.stringify(packet) && wrote
        ? true : writeLocal(result, latest);
      return { local: localOK, native: await writeNative(result) };
    });
    return queue;
  }

  async function restore(through) {
    if (!Number.isInteger(through) || through < 1 || through > game.count) throw Error('Invalid stage');
    const previous = game.current();
    const cleared = previous.cleared.map((done, i) => done || i < through);
    game.apply({ ...previous, cleared });
    const status = await save();
    if (!status.local && !status.native) game.apply(previous);
    return status;
  }
  return { load, save, restore };
}
