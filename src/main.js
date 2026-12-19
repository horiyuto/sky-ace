// エントリポイント: 画面遷移・メインループ・入力/描画/音のつなぎ込み
import { Game } from './game.js';
import { STAGES, formatTime, rankFor } from './stage.js';
import { createAutopilot } from './autopilot.js';
import { createRecords } from './records.js';
import { createProgress } from './progress.js';
import { GameView } from './render/view.js';
import { Hud } from './hud.js';
import { AudioManager } from './audio.js';
import { BGM_TRACKS } from './bgm-tracks.js';
import { InputManager, loadSettings, saveSettings } from './input.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEBUG = params.get('debug');
const AUTOPILOT = params.get('autopilot') === '1';
// 自動操縦やデバッグでのクリアは、記録にも解放にも数えない
const RECORD_ELIGIBLE = !AUTOPILOT && DEBUG !== 'win' && DEBUG !== 'lose';
const SEED = params.has('seed') ? Number(params.get('seed')) : null;
const START_STAGE = Math.min(STAGES.length, Math.max(1, Number(params.get('stage')) || 1)) - 1;
const SCREENS = ['title', 'settings', 'howto', 'pause', 'result'];
const PREVIEW_NOTE = 'プレビュー（記録・解放の対象外）';
const LOCK_ICON = '<svg class="lock" viewBox="0 0 11 13" aria-hidden="true"><path d="M2 6V4.2a3.5 3.5 0 0 1 7 0V6h1a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zm1.6 0h3.8V4.2a1.9 1.9 0 0 0-3.8 0z"/></svg>';
const randomSeed = () => (Math.random() * 0x7fffffff) >>> 0;
const points = (score) => `${score.toLocaleString('ja-JP')} pt`;

function boot() {
  const settings = loadSettings();
  if (params.get('touch') === '1') {
    settings.isTouch = true;
    settings.autoFire = true;
  }
  const body = document.body;
  body.classList.toggle('touch', settings.isTouch);

  let view;
  try {
    const aa = params.get('aa');
    view = new GameView($('gl'), { quality: settings.quality, touch: settings.isTouch, antialias: aa === null ? null : aa === '1' });
  } catch (err) {
    console.error(err);
    $('error').classList.add('show');
    $('title').classList.remove('show');
    return;
  }
  const hud = new Hud($('hud'));
  // ?bgm=synth で収録BGMを使わず合成BGMだけで鳴らす（確認用）
  const audio = new AudioManager({ enabled: settings.sound, musicVolume: settings.musicVolume, bgmFiles: params.get('bgm') !== 'synth' });
  const records = createRecords();
  const progress = createProgress(STAGES, { records });
  const input = new InputManager({
    root: body,
    stickZone: $('stick-zone'),
    stickBase: $('stick-base'),
    stickKnob: $('stick-knob'),
    buttons: {
      shot: $('btn-shot'),
      lock: $('btn-msl'),
      roll: $('btn-roll'),
      pause: $('btn-pause'),
    },
    settings,
  });

  let state = 'title';
  let game = null;
  let stageIndex = 0;
  let preview = false; // 未解放の面を URL で直接開いたとき（記録・解放の対象外）
  let attract = true;
  let attractIndex = 0;
  let playTime = 0;
  let calibrated = false;
  let tiltWait = 0; // 傾き操作を選んでからセンサー値を待っている時間
  let debugDone = false;
  let settingsReturn = 'title';
  let lastResult = null;

  // ---------- 画面 ----------
  function show(id) {
    for (const s of SCREENS) $(s).classList.toggle('show', s === id);
  }

  function setState(s) {
    state = s;
    body.dataset.state = s;
    input.enabled = s === 'play';
    if (s !== 'play') input.releaseAll();
    audio.setPlaying(s === 'play');
  }

  function controlLine() {
    if (!settings.isTouch) return '移動 WASD / 矢印 ・ 連射 Space ・ ロック&ミサイル F（長押し） ・ ローリング Shift';
    const move = settings.mode === 'tilt' ? '移動 スマホを傾ける' : '移動 画面左をドラッグ';
    const fire = settings.autoFire ? '射撃は自動' : '射撃 SHOT';
    return `${move} ・ ${fire} ・ MSL 長押しでロック ・ ROLL で回避`;
  }

  function applyMode() {
    body.classList.toggle('mode-tilt', settings.mode === 'tilt');
    body.classList.toggle('mode-stick', settings.mode !== 'tilt');
    body.classList.toggle('manual-fire', !settings.autoFire);
    hud.touch = settings.isTouch;
    hud.mode = settings.mode;
    hud.autoFire = settings.autoFire;
    $('control-line').textContent = controlLine();
  }

  /** タイトルのステージ一覧: 解放済みの面だけ選べる。未解放の面は鍵と解放条件を出す */
  function refreshTitle() {
    progress.refresh();
    const list = $('stage-list');
    list.textContent = '';
    STAGES.forEach((st, i) => {
      const open = progress.isUnlocked(i);
      const cleared = progress.isCleared(i);
      const best = records.best(st);
      const btn = document.createElement('button');
      btn.className = `stage-btn${open ? '' : ' locked'}`;
      btn.id = `btn-stage${st.id}`;
      btn.dataset.index = i;
      btn.style.setProperty('--c', st.color);
      const head = document.createElement('b');
      head.innerHTML = open ? '' : LOCK_ICON;
      head.append(`STAGE ${st.id}`);
      const name = document.createElement('span');
      name.textContent = st.short;
      const info = document.createElement('small');
      if (!open) {
        info.textContent = `STAGE ${STAGES[i - 1].id} クリアで解放`;
      } else if (best) {
        const rank = document.createElement('em');
        rank.textContent = rankFor(st, best, true);
        rank.dataset.rank = rank.textContent;
        info.append(`BEST ${best.toLocaleString('ja-JP')} `, rank);
      } else {
        info.textContent = cleared ? 'CLEAR ・ BEST —' : 'BEST —';
      }
      btn.append(head, name, info);
      if (open && !cleared && i > 0) {
        const badge = document.createElement('i');
        badge.className = 'badge';
        badge.textContent = 'NEW';
        btn.append(badge);
      } else if (cleared) {
        const badge = document.createElement('i');
        badge.className = 'badge done';
        badge.textContent = 'CLEAR';
        btn.append(badge);
      }
      btn.setAttribute('aria-label', open ? `STAGE ${st.id} ${st.short}` : `STAGE ${st.id} ${st.short}（未解放：STAGE ${STAGES[i - 1].id} をクリアすると選べます）`);
      btn.addEventListener('click', (e) => { e.preventDefault(); sortie(i); });
      list.append(btn);
    });
    const line = $('progress-line');
    line.textContent = progress.allClear ? 'ALL CLEAR ― 全ステージ制覇！' : `CLEAR ${progress.clearedCount} / ${STAGES.length}`;
    line.classList.toggle('all', progress.allClear);
    $('control-line').textContent = controlLine();
    // 次に遊ぶ面の道中の曲だけ先に取っておく（ボス曲は出撃後に読む）
    audio.prefetch(STAGES[progress.nextIndex()], { boss: false });
  }

  function toast(text, ms = 2600) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function updateInsets() {
    const cs = getComputedStyle($('safe'));
    hud.setInsets({
      l: parseFloat(cs.paddingLeft) || 0,
      r: parseFloat(cs.paddingRight) || 0,
      t: parseFloat(cs.paddingTop) || 0,
      b: parseFloat(cs.paddingBottom) || 0,
    });
  }

  function onResize() {
    input.releaseAll();
    view.resize();
    hud.resize();
    updateInsets();
  }

  function enterFullscreen() {
    if (!settings.isTouch) return;
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req || document.fullscreenElement || document.webkitFullscreenElement) return;
    try {
      const p = req.call(el, { navigationUI: 'hide' });
      p?.catch(() => toast('全画面に切り替えられないため、通常表示で続けます'));
    } catch { /* 非対応 */ }
  }

  // ---------- ゲーム開始・終了 ----------
  /** タイトルの背景デモ: 解放済みの面だけを順に流す（next: 次に遊ぶ面から始める） */
  function startAttract(next = false) {
    const open = STAGES.map((_, i) => i).filter((i) => progress.isUnlocked(i));
    if (next) attractIndex = Math.max(0, open.indexOf(progress.nextIndex()));
    const stage = STAGES[open[attractIndex++ % open.length]];
    game = new Game({ seed: randomSeed(), stage, autopilot: createAutopilot({ skill: 1 }), invulnerable: true });
    attract = true;
    view.setGame(game);
    hud.reset();
  }

  function toTitle() {
    setState('title');
    refreshTitle();
    show('title');
    startAttract(true);
  }

  function startStage(index, { fromBoss = false, preview: asPreview = false } = {}) {
    const stage = STAGES[index];
    stageIndex = index;
    preview = asPreview;
    game = new Game({
      seed: SEED ?? randomSeed(),
      stage,
      autopilot: AUTOPILOT ? createAutopilot({ skill: 1 }) : null,
      fromBoss,
    });
    audio.startStage(stage);
    attract = false;
    view.setGame(game);
    hud.startStage(stage, { fromBoss, preview });
    playTime = 0;
    calibrated = false;
    tiltWait = 0;
    debugDone = false;
    lastResult = null;
    show(null);
    setState('play');
  }

  function sortie(index, opts) {
    audio.init();
    if (!progress.isUnlocked(index)) {
      audio.deny();
      toast(`STAGE ${STAGES[index - 1].id} をクリアすると STAGE ${STAGES[index].id} が選べます`);
      return;
    }
    audio.click();
    // iOS では許可ダイアログをユーザー操作の直後に出す必要があるため最初に要求する
    const tiltReq = settings.mode === 'tilt' ? input.requestTilt() : null;
    enterFullscreen();
    if (tiltReq) {
      tiltReq.then((ok) => {
        if (!ok) {
          settings.mode = 'stick';
          applyMode();
          toast('傾きセンサーを利用できないため、スティック操作に切り替えました');
        }
      });
    }
    startStage(index, opts);
  }

  function pause() {
    if (state !== 'play') return;
    setState('pause');
    show('pause');
  }

  function resume() {
    if (state !== 'pause') return;
    if (audio.ctx) audio.resume();
    else audio.init();
    show(null);
    setState('play');
  }

  function showResult(r) {
    lastResult = r;
    $('result-head').textContent = r.success ? 'STAGE CLEAR' : 'GAME OVER';
    $('result-head').className = r.success ? 'ok' : 'ng';
    $('result-reason').textContent = r.success ? game.stage.title : r.reason || '';
    $('r-kills').textContent = `${r.kills} / ${r.total}`;
    $('r-hit').textContent = `${Math.round(r.hitRate * 100)}%`;
    $('r-chain').textContent = `×${r.maxChain}`;
    $('r-shield').textContent = `${r.shield}%`;
    $('r-time').textContent = formatTime(r.time);
    const bonus = r.bonus.clear + r.bonus.shield + r.bonus.accuracy;
    $('r-base').textContent = (r.score - bonus).toLocaleString('ja-JP');
    $('r-bonus').textContent = r.success ? `+${bonus.toLocaleString('ja-JP')}` : '—';
    $('r-bonus').title = r.success ? `クリア ${r.bonus.clear} / シールド ${r.bonus.shield} / 命中率 ${r.bonus.accuracy}` : '';
    $('r-score').textContent = r.score.toLocaleString('ja-JP');
    $('r-rank').textContent = r.rank;
    $('r-rank').dataset.rank = r.rank;
    $('btn-from-boss').hidden = !(r.reachedBoss && !r.success);
    // 記録と解放: 通常の出撃でクリアしたときだけ（ボス戦からの再開でのクリアも次の面は開く。スコア記録は対象外）
    const counts = RECORD_ELIGIBLE && !preview;
    const eligible = counts && !r.fromBoss;
    const record = records.submit(game.stage, r, eligible);
    const best = $('r-best');
    best.dataset.improved = record.improved;
    if (record.improved) {
      const heading = record.previous ? `自己ベスト更新！ +${points(record.best - record.previous)}` : '初クリア・自己ベスト登録！';
      best.textContent = `${heading} ／ ${points(record.best)}${record.saved ? '' : '（今回の起動中のみ）'}`;
    } else {
      const note = preview ? '（プレビューのため記録されません）' : r.fromBoss ? '（ボス戦からのプレイは記録対象外）' : eligible ? '' : '（記録対象外のプレイ）';
      best.textContent = `自己ベスト：${record.best ? points(record.best) : '未記録'}${note}`;
    }
    const unlock = $('r-unlock');
    unlock.hidden = true;
    unlock.dataset.kind = '';
    if (r.success && counts) {
      const pr = progress.markCleared(stageIndex);
      const later = pr.saved ? '' : '（今回の起動中のみ）';
      if (pr.firstAllClear) {
        unlock.textContent = `全ステージクリア！ おめでとう！${later}`;
        unlock.hidden = false;
      } else if (pr.unlocked.length) {
        const st = STAGES[pr.unlocked[0]];
        unlock.textContent = `STAGE ${st.id}「${st.short}」が解放されました！${later}`;
        unlock.hidden = false;
      }
      if (!unlock.hidden) audio.unlock(pr.firstAllClear);
    } else if (preview) {
      unlock.textContent = 'プレビューのプレイです。クリアしてもタイトルの解放状況は変わりません';
      unlock.dataset.kind = 'note';
      unlock.hidden = false;
    }
    const next = stageIndex + 1;
    const canNext = r.success && !preview && next < STAGES.length && progress.isUnlocked(next);
    $('btn-next').hidden = !canNext;
    $('btn-again').classList.toggle('sub', canNext);
    if (canNext) audio.prefetch(STAGES[next], { boss: false });
    setState('result');
    show('result');
  }

  // ---------- 設定 ----------
  function refreshSettings() {
    for (const el of document.querySelectorAll('[data-set]')) {
      const key = el.dataset.set;
      const selected = String(settings[key]) === el.dataset.val;
      el.classList.toggle('on', selected);
      el.setAttribute('aria-pressed', selected);
    }
    $('tilt-note').hidden = settings.isTouch;
  }

  for (const el of document.querySelectorAll('[data-set]')) {
    el.addEventListener('click', () => {
      const key = el.dataset.set;
      const raw = el.dataset.val;
      const val = raw === 'true' ? true : raw === 'false' ? false : raw;
      const prevQuality = settings.quality;
      settings[key] = val;
      saveSettings(settings);
      audio.init();
      if (key === 'sound') audio.setEnabled(val);
      if (key === 'musicVolume') audio.setMusicVolume(val);
      audio.click();
      if (key === 'mode' && val === 'tilt') {
        input.requestTilt().then((ok) => {
          if (!ok) toast('傾きセンサーの許可が得られませんでした');
          else { calibrated = false; tiltWait = 0; }
        });
      }
      applyMode();
      if (key === 'quality' && val !== prevQuality) toast('画質の変更は再読み込み後に反映されます');
      refreshSettings();
    });
  }

  function openSettings(from) {
    settingsReturn = from;
    refreshSettings();
    show('settings');
  }

  function closeSettings() {
    audio.click();
    show(settingsReturn);
  }

  function retry(fromBoss = false) {
    audio.init();
    audio.click();
    enterFullscreen();
    startStage(stageIndex, { fromBoss, preview });
  }

  // ---------- ボタン ----------
  const on = (id, fn) => $(id).addEventListener('click', (e) => { e.preventDefault(); fn(); });
  on('btn-settings', () => { audio.init(); audio.click(); openSettings('title'); });
  on('btn-howto', () => { audio.init(); audio.click(); show('howto'); });
  on('btn-howto-close', () => { audio.click(); show('title'); });
  on('btn-settings-close', closeSettings);
  on('btn-resume', () => { audio.click(); resume(); });
  on('btn-retry', () => retry(false));
  on('btn-pause-settings', () => { audio.click(); openSettings('pause'); });
  on('btn-quit', () => { audio.click(); toTitle(); });
  on('btn-again', () => retry(false));
  on('btn-next', () => sortie(stageIndex + 1));
  on('btn-from-boss', () => retry(true));
  on('btn-result-title', () => { audio.click(); toTitle(); });
  $('btn-recal').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (input.calibrate()) hud.notice('傾きの基準をリセット', 1.2);
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat || (e.target instanceof HTMLButtonElement && e.code === 'Enter')) return;
    if (state === 'pause' && (e.code === 'Escape' || e.code === 'KeyP')) resume();
    else if (state === 'title' && $('title').classList.contains('show') && e.code === 'Enter') sortie(progress.nextIndex());
    else if (state === 'result' && e.code === 'Enter') {
      if (!$('btn-next').hidden) sortie(stageIndex + 1);
      else retry(false);
    }
  });
  function unlockAudio(e) {
    if (e.isTrusted && state === 'play' && audio.ctx?.state !== 'running') audio.init();
  }
  window.addEventListener('keydown', unlockAudio, true);
  window.addEventListener('pointerdown', unlockAudio, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 200));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      audio.suspend();
    } else if (state !== 'pause') {
      audio.resume();
    }
  });
  // ピンチやダブルタップのズームを抑止
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  // ---------- ループ ----------
  function stepGame(dt, controls) {
    const n = Math.max(1, Math.ceil(dt * 60 - 1e-6));
    const h = dt / n;
    for (let i = 0; i < n; i++) game.step(h, controls);
  }

  function tiltChecks(dt) {
    if (settings.mode !== 'tilt' || calibrated || !settings.isTouch) return;
    if (input.hasTiltData()) {
      input.calibrate();
      calibrated = true;
      return;
    }
    if (input.tiltEnabled) tiltWait += dt;
    if (tiltWait > 2.5) {
      settings.mode = 'stick';
      applyMode();
      toast('傾きセンサーの値が取得できないため、スティック操作に切り替えました');
    }
  }

  function debugHooks() {
    if (!DEBUG || debugDone || playTime < 1.5) return;
    if (DEBUG === 'win') {
      if (!game.boss) {
        game.cursor = game.stage.script.length;
        game.player.s = Math.max(game.player.s, game.stage.bossAt);
      } else if (game.boss.phase !== 'enter') {
        for (const part of game.boss.parts) if (part.alive) game.killEnemy(part, 'debug');
        game.killEnemy(game.boss.core, 'debug');
        debugDone = true;
      }
    } else if (DEBUG === 'lose') {
      debugDone = true;
      game.hurt(999, 'debug', game.player);
    }
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const rawMs = now - last;
    last = now;
    const dt = Math.min(Math.max(rawMs, 0) / 1000, 0.1);
    if (dt <= 0) return;

    if (state === 'play') {
      if (input.consume('pause')) {
        pause();
      } else {
        playTime += dt;
        tiltChecks(dt);
        debugHooks();
        stepGame(dt, input.read());
      }
    } else if (attract) {
      stepGame(dt, {});
    } else if (state === 'result' && game.player.alive) {
      // リザルトの背景では景色だけ流し続ける
      game.player.s += game.railSpeed * dt;
    }

    const paused = state === 'pause';
    const events = game.drainEvents();
    if (events.length) {
      view.onEvents(events);
      if (!attract) {
        hud.onEvents(events, game);
        audio.onEvents(events, game);
        for (const e of events) if (e.type === 'result' && state === 'play') showResult(e.result);
      }
    }
    if (attract && game.ended) startAttract();

    if (!paused) view.update(dt);
    if (!paused) view.adapt(rawMs);
    view.render();
    const showHud = !attract && (state === 'play' || state === 'pause');
    hud.draw(showHud ? game : null, view, paused ? 0 : dt);
    audio.update(dt, game);
  }

  applyMode();
  updateInsets();
  refreshTitle();
  startAttract(true);
  setState('title');
  show('title');
  body.classList.add('ready');
  requestAnimationFrame(frame);

  // デバッグ・自動テスト用
  window.__skyace = {
    get game() { return game; },
    get state() { return state; },
    get lastResult() { return lastResult; },
    get stageIndex() { return stageIndex; },
    get preview() { return preview; },
    view, hud, audio, input, settings, records, progress, createAutopilot, bgmTracks: BGM_TRACKS,
    startStage: (index = 0, opts = {}) => startStage(index, { preview: !progress.isUnlocked(index), ...opts }),
    toTitle, pause, resume, sortie,
  };
  // URL から直接出撃（開発・確認用）。未解放の面はプレビュー扱いにして、記録と解放状況を変えない
  if (params.get('start') === '1') {
    const open = progress.isUnlocked(START_STAGE);
    startStage(START_STAGE, { fromBoss: params.get('boss') === '1', preview: !open });
    if (!open) toast(`STAGE ${STAGES[START_STAGE].id} は未解放のため、${PREVIEW_NOTE}で遊びます`, 4200);
  }
}

boot();
