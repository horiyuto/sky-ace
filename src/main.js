// エントリポイント: 画面遷移・メインループ・入力/描画/音のつなぎ込み
import { Game } from './game.js';
import { createTerrain } from './terrain.js';
import { stepFlight } from './flight.js';
import { MISSION, formatTime } from './mission.js';
import { GameView } from './render/view.js';
import { Hud } from './hud.js';
import { AudioManager } from './audio.js';
import { InputManager, loadSettings, saveSettings } from './input.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEBUG = params.get('debug');
const AUTOPILOT = params.get('autopilot') === '1';
const SEED = params.has('seed') ? Number(params.get('seed')) : null;
const SCREENS = ['title', 'settings', 'howto', 'briefing', 'pause', 'result'];
const randomSeed = () => (Math.random() * 0x7fffffff) >>> 0;

function boot() {
  const settings = loadSettings();
  if (params.get('touch') === '1') settings.isTouch = true;
  const body = document.body;
  body.classList.toggle('touch', settings.isTouch);

  const terrain = createTerrain({ seed: 7 });
  let view;
  try {
    view = new GameView($('gl'), terrain, { quality: settings.quality });
  } catch (err) {
    console.error(err);
    $('error').classList.add('show');
    $('title').classList.remove('show');
    return;
  }
  const hud = new Hud($('hud'));
  hud.touch = settings.isTouch;
  const audio = new AudioManager();
  audio.enabled = settings.sound;
  const input = new InputManager({
    root: body,
    stickZone: $('stick-zone'),
    stickBase: $('stick-base'),
    stickKnob: $('stick-knob'),
    buttons: {
      gun: $('btn-gun'),
      missile: $('btn-msl'),
      target: $('btn-tgt'),
      boost: $('btn-boost'),
      brake: $('btn-brake'),
      camera: $('btn-cam'),
      pause: $('btn-pause'),
    },
    settings,
  });

  let state = 'title';
  let game = null;
  let attract = true;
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
  }

  function applyMode() {
    body.classList.toggle('mode-tilt', settings.mode === 'tilt');
    body.classList.toggle('mode-stick', settings.mode !== 'tilt');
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
      if (p && p.then) {
        p.then(() => {
          if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
        }).catch(() => {});
      }
    } catch { /* 非対応 */ }
  }

  // ---------- ゲーム開始・終了 ----------
  function startAttract() {
    game = new Game({ seed: randomSeed(), terrain, autopilot: true, invulnerable: true });
    attract = true;
    view.setGame(game);
    view.rig.mode = 'chase';
    hud.reset();
  }

  function toTitle() {
    setState('title');
    show('title');
    startAttract();
  }

  function openBriefing() {
    audio.init();
    audio.click();
    $('brief-code').textContent = MISSION.code;
    $('brief-title').textContent = MISSION.title;
    const list = $('brief-text');
    list.textContent = '';
    for (const line of MISSION.briefing) {
      const li = document.createElement('li');
      li.textContent = line;
      list.appendChild(li);
    }
    $('brief-control').textContent = settings.isTouch
      ? settings.mode === 'tilt'
        ? '操作: 傾き操作（出撃時の構え方が基準になります）'
        : '操作: 仮想スティック（画面左側をドラッグ）'
      : '操作: キーボード（W/S 機首下げ/上げ・A/D ロール・Space 機銃・F ミサイル）';
    setState('briefing');
    show('briefing');
  }

  function sortie() {
    audio.init();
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
    startMission();
  }

  function startMission() {
    game = new Game({ seed: SEED ?? randomSeed(), terrain, autopilot: AUTOPILOT });
    attract = false;
    view.setGame(game);
    view.rig.mode = 'chase';
    hud.reset();
    hud.message('交戦開始', undefined, 2.2, true);
    playTime = 0;
    calibrated = false;
    tiltWait = 0;
    debugDone = false;
    lastResult = null;
    show(null);
    setState('play');
  }

  function pause() {
    if (state !== 'play') return;
    setState('pause');
    show('pause');
  }

  function resume() {
    if (state !== 'pause') return;
    audio.resume();
    show(null);
    setState('play');
  }

  function showResult(r) {
    lastResult = r;
    $('result-head').textContent = r.success ? 'MISSION ACCOMPLISHED' : 'MISSION FAILED';
    $('result-head').className = r.success ? 'ok' : 'ng';
    $('result-reason').textContent = r.success ? '全敵機撃墜' : r.reason || '';
    $('r-kills').textContent = `${r.kills} / ${r.total}`;
    $('r-time').textContent = formatTime(r.time);
    $('r-hp').textContent = `${Math.round(r.hp)}%`;
    $('r-msl').textContent = String(r.missilesUsed);
    $('r-score').textContent = String(r.score);
    $('r-rank').textContent = r.rank;
    $('r-rank').dataset.rank = r.rank;
    setState('result');
    show('result');
  }

  // ---------- 設定 ----------
  function refreshSettings() {
    for (const el of document.querySelectorAll('[data-set]')) {
      const key = el.dataset.set;
      el.classList.toggle('on', String(settings[key]) === el.dataset.val);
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
      audio.click();
      if (key === 'mode') {
        applyMode();
        if (val === 'tilt') {
          input.requestTilt().then((ok) => {
            if (!ok) toast('傾きセンサーの許可が得られませんでした');
            else { calibrated = false; tiltWait = 0; }
          });
        }
      }
      if (key === 'sound') audio.setEnabled(val);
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

  // ---------- ボタン ----------
  const on = (id, fn) => $(id).addEventListener('click', (e) => { e.preventDefault(); fn(); });
  on('btn-start', openBriefing);
  on('btn-settings', () => { audio.init(); audio.click(); openSettings('title'); });
  on('btn-howto', () => { audio.init(); audio.click(); show('howto'); });
  on('btn-howto-close', () => { audio.click(); show('title'); });
  on('btn-settings-close', closeSettings);
  on('btn-sortie', sortie);
  on('btn-brief-back', () => { audio.click(); setState('title'); show('title'); });
  on('btn-resume', () => { audio.click(); resume(); });
  on('btn-retry', () => { audio.click(); enterFullscreen(); startMission(); });
  on('btn-pause-settings', () => { audio.click(); openSettings('pause'); });
  on('btn-quit', () => { audio.click(); toTitle(); });
  on('btn-again', () => { audio.click(); enterFullscreen(); startMission(); });
  on('btn-result-title', () => { audio.click(); toTitle(); });
  $('btn-recal').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (input.calibrate()) hud.message('基準姿勢をリセット', undefined, 1.2);
  });
  $('btn-dismiss-rotate').addEventListener('click', () => body.classList.add('portrait-ok'));

  window.addEventListener('keydown', (e) => {
    if (state === 'pause' && (e.code === 'Escape' || e.code === 'KeyP')) resume();
    else if (state === 'title' && e.code === 'Enter') openBriefing();
    else if (state === 'briefing' && e.code === 'Enter') sortie();
    else if (state === 'result' && e.code === 'Enter') startMission();
  });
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

  // リザルト表示中の背景: 生存機はそのまま飛び続ける
  function cosmetic(dt) {
    const p = game.player;
    for (const pl of game.planes) {
      if (pl.removed || !pl.alive) continue;
      if (pl === p) {
        const agl = p.pos.y - terrain.groundAt(p.pos.x, p.pos.z);
        stepFlight(p, { pitch: agl < 600 ? 0.5 : 0, roll: 0, yaw: 0, assist: true }, dt);
      } else {
        pl.pos.addScaledVector(pl.vel, dt);
      }
    }
  }

  function tiltChecks(dt) {
    if (settings.mode !== 'tilt' || calibrated) return;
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
    if (!DEBUG || playTime < 1.5 || game.phase !== 'combat') return;
    if (DEBUG === 'win') {
      for (const e of game.enemies) if (e.alive) game.kill(e, game.player, 'missile');
    } else if (DEBUG === 'lose' && !debugDone) {
      debugDone = true;
      game.damage(game.player, 999, null, 'missile');
    }
  }

  let last = performance.now();
  const portraitMq = window.matchMedia('(orientation: portrait) and (pointer: coarse)');
  function frame(now) {
    requestAnimationFrame(frame);
    const rawMs = now - last;
    last = now;
    const dt = Math.min(Math.max(rawMs, 0) / 1000, 0.1);
    if (dt <= 0) return;

    if (state === 'play') {
      if (input.consume('pause')) {
        pause();
      } else if (portraitMq.matches && !body.classList.contains('portrait-ok')) {
        // 横向きにするまで待機（#rotate を表示中）
        input.releaseAll();
      } else {
        playTime += dt;
        if (input.consume('missile')) game.requestMissile();
        if (input.consume('target')) game.requestSwitch();
        if (input.consume('camera')) view.rig.cycle();
        tiltChecks(dt);
        debugHooks();
        stepGame(dt, input.read());
      }
    } else if (attract) {
      stepGame(dt, {});
    } else if (state === 'result') {
      cosmetic(dt);
    }

    const paused = state === 'pause';
    const events = game.drainEvents();
    if (events.length) {
      view.onEvents(events);
      if (!attract) {
        hud.onEvents(events, game);
        audio.onEvents(events, game, view.camera.position);
        for (const e of events) if (e.type === 'result' && state === 'play') showResult(e.result);
      }
    }
    if (attract && game.ended) startAttract();

    if (!paused) view.update(dt, { orbit: false });
    view.render();
    const showHud = !attract && (state === 'play' || state === 'pause');
    hud.draw(showHud ? game : null, view, paused ? 0 : dt, { paused, cockpit: view.rig.mode === 'cockpit' });
    audio.update(dt, game, { active: !attract && state === 'play' });
    if (!paused && rawMs < 250) view.adapt(rawMs);
  }

  applyMode();
  updateInsets();
  startAttract();
  setState('title');
  show('title');
  body.classList.add('ready');
  requestAnimationFrame(frame);

  // デバッグ・自動テスト用
  window.__skyace = {
    get game() { return game; },
    get state() { return state; },
    get lastResult() { return lastResult; },
    view, hud, audio, input, settings,
    startMission, toTitle, pause, resume, openBriefing, sortie,
  };
  if (params.get('start') === '1') startMission();
}

boot();
