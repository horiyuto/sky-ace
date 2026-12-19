// 進行状況: クリアしたステージを端末に保存し、次のステージを解放する（ステージの code で覚える）。
// 以前の版（最初から2面を選べた版）で付いたクリア記録（ステージごとのベスト）も、クリア済みとして引き継ぐ。
export const PROGRESS_KEY = 'sky-ace-progress';

export function createProgress(stages, { getStorage = () => localStorage, records = null } = {}) {
  // 保存できない環境でも、起動中のクリアは覚えておく
  const session = new Set();
  let cleared = new Set();
  let warned = false;

  function warn(error) {
    if (warned) return;
    warned = true;
    console.warn('進行状況の保存先にアクセスできません。今回の起動中のみ記録します', error);
  }

  function readSaved() {
    let raw;
    try {
      raw = getStorage().getItem(PROGRESS_KEY);
    } catch (error) {
      warn(error);
      return [];
    }
    if (!raw) return [];
    try {
      const data = JSON.parse(raw);
      return Array.isArray(data?.cleared) ? data.cleared.filter((c) => typeof c === 'string') : [];
    } catch {
      return []; // 壊れたデータは読まない（次のクリアで書き直す）
    }
  }

  /** 保存先・旧版の記録・起動中のクリアから読み直す */
  function refresh() {
    cleared = new Set([...readSaved(), ...session]);
    if (records) for (const st of stages) if (records.best(st) > 0) cleared.add(st.code);
    return api;
  }

  const isCleared = (i) => i >= 0 && i < stages.length && cleared.has(stages[i].code);
  /** 1面は最初から。ほかは1つ前の面をクリアすると解放（自分自身をクリア済みなら当然選べる） */
  const isUnlocked = (i) => i === 0 || isCleared(i) || isCleared(i - 1);
  const allCleared = () => stages.every((_, i) => isCleared(i));

  /**
   * クリアを記録する。戻り値: { first: 初クリアか, unlocked: 新しく選べるようになった面の番号の配列,
   * allClear: 全面クリア済みか, firstAllClear: 今回で初めて全面クリアしたか, saved: 端末に保存できたか }
   */
  function markCleared(index) {
    const before = stages.map((_, i) => isUnlocked(i));
    const wasAll = allCleared();
    const first = !isCleared(index);
    const code = stages[index].code;
    session.add(code);
    cleared.add(code);
    let saved = true;
    try {
      // 別のタブで増えた分も消さないよう、保存済みの内容と合わせて書く
      const all = new Set([...readSaved(), ...cleared]);
      getStorage().setItem(PROGRESS_KEY, JSON.stringify({ cleared: [...all] }));
      cleared = all;
    } catch (error) {
      warn(error);
      saved = false;
    }
    const unlocked = stages.map((_, i) => i).filter((i) => !before[i] && isUnlocked(i));
    const allClear = allCleared();
    return { first, unlocked, allClear, firstAllClear: allClear && !wasAll, saved };
  }

  /** タイトルで Enter を押したときに出撃する面: まだクリアしていない最初の解放済みの面（全部クリア済みなら最終面） */
  function nextIndex() {
    for (let i = 0; i < stages.length; i++) if (isUnlocked(i) && !isCleared(i)) return i;
    return stages.length - 1;
  }

  const api = {
    refresh,
    isCleared,
    isUnlocked,
    markCleared,
    nextIndex,
    get clearedCount() { return stages.filter((_, i) => isCleared(i)).length; },
    get allClear() { return allCleared(); },
  };
  refresh();
  return api;
}
