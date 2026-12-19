// 設定とは別に、クリアしたステージごとの最高スコアを保存する（ステージの code をキーにする）。
export function createRecords(getStorage = () => localStorage) {
  const sessionBest = new Map();
  const keyFor = (stage) => `sky-ace-best:${stage.code}`;
  let warned = false;

  function warn(error) {
    if (warned) return;
    warned = true;
    console.warn('記録の保存先にアクセスできません。今回の起動中のみ記録します', error);
  }

  function best(stage) {
    const key = keyFor(stage);
    const current = sessionBest.get(key) ?? 0;
    try {
      const saved = Number(getStorage().getItem(key));
      if (Number.isSafeInteger(saved) && saved > current) return saved;
    } catch (error) {
      warn(error);
    }
    return current;
  }

  function submit(stage, result, eligible = true) {
    const previous = best(stage);
    if (!eligible || !result.success || !Number.isSafeInteger(result.score) || result.score <= previous) {
      return { best: previous, previous, improved: false };
    }
    const key = keyFor(stage);
    sessionBest.set(key, result.score);
    let saved = true;
    try {
      getStorage().setItem(key, String(result.score));
    } catch (error) {
      warn(error);
      saved = false;
    }
    return { best: result.score, previous, improved: true, saved };
  }

  return { best, submit };
}
