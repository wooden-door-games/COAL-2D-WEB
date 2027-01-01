// standalone-boot.js
// Clean standalone game bootstrapper (NO editor UI).
// Renders the Wooden Construct styled Main Menu (blurred glowing spheres, tabs, DonationAlerts modal,
// Menu Music from soundtracks/, Settings/Skins/Achievements integration, and multi-transport Co-op).

(function () {
  'use strict';

  let _pristineGameDataJson = '';
  let _menuMusicHowl = null;
  let _menuMusicSoundId = null;
  let _menuMusicSeek = 0;
  let _menuMusicTimer = null;
  let _menuUnlockBound = false;
  let _menuPausedForBlur = false;
  let _menuDesiredPlaying = false;
  let _mobileAudioUnlocked = false;
  let _menuFocusBound = false;

  // Minimal safe no-op shims for editor-only globals referenced inside shared runtime files
  function installRuntimeShims() {
    const noop = () => {};
    if (typeof window.Builder === 'undefined') {
      window.Builder = { active: false, painting: false, hover: null, begin: noop, stroke: noop, end: noop, render: noop };
    }
    if (typeof window.SpriteEditor === 'undefined') {
      window.SpriteEditor = { active: false, mode: '', onMouseDown: noop, onMouseMove: () => false, onMouseUp: noop, exit: noop, render: noop };
    }
    if (typeof window.ContextMenu === 'undefined') {
      window.ContextMenu = { open: noop, close: noop };
    }
    if (typeof window.InsertMenu === 'undefined') {
      window.InsertMenu = { open: noop, close: noop };
    }
    if (typeof window.Explorer === 'undefined') {
      window.Explorer = { render: noop, renderProps: noop, deselectAll: noop, validateSelection: noop };
    }
    if (typeof window.EngineSettings === 'undefined') {
      window.EngineSettings = { get: () => ({ instantRetroMinigamePass: false }) };
    }
    if (typeof window.CRTEditor === 'undefined') {
      window.CRTEditor = { active: false };
    }
    if (typeof window.HistoryStack === 'undefined') {
      window.HistoryStack = { push: noop, undo: noop, redo: noop };
    }
    if (typeof window.scheduleAutosave === 'undefined') {
      window.scheduleAutosave = noop;
    }
    if (typeof window.setPlayState === 'undefined') {
      window.setPlayState = (playing) => {
        document.body.classList.toggle('playing', !!playing);
      };
    }
    if (typeof window.stopPlay === 'undefined') {
      window.stopPlay = (reasonMsg = '', isError = false) => {
        try {
          if (typeof GameMenu !== 'undefined' && GameMenu.closeAll) GameMenu.closeAll();
          if (typeof Coop !== 'undefined' && Coop.netMode) Coop.stopNetwork();
          else if (typeof Coop !== 'undefined' && Coop.active) Coop.reset(true);
          if (typeof Viewport !== 'undefined' && Viewport.stopPlay) Viewport.stopPlay();
          if (typeof ScriptEngine !== 'undefined') {
            ScriptEngine.stopScriptSounds?.();
          }
          if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.forceStop) RetroMinigameUI.forceStop();
          if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.forceStop) GeneratorMinigameUI.forceStop();
          if (typeof GameUI !== 'undefined' && GameUI.close) GameUI.close();
          if (typeof CoalEvents !== 'undefined' && CoalEvents.reset) CoalEvents.reset();
        } catch (_) {}
        restorePristineLevelData();
        showLobbyScreen(reasonMsg, isError);
      };
    }
    if (typeof window.AppLog === 'undefined') {
      window.AppLog = () => {};
    }
    if (typeof window.EngineTasks === 'undefined') {
      window.EngineTasks = { start: noop, update: noop, finish: noop, pulse: noop, clear: noop };
    }
    if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
      CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, radii) {
        let r = Array.isArray(radii) ? (Number(radii[0]) || 0) : (Number(radii) || 0);
        if (w < 0) { x += w; w = -w; }
        if (h < 0) { y += h; h = -h; }
        r = Math.max(0, Math.min(r, w / 2, h / 2));
        this.moveTo(x + r, y);
        this.arcTo(x + w, y, x + w, y + h, r);
        this.arcTo(x + w, y + h, x, y + h, r);
        this.arcTo(x, y + h, x, y, r);
        this.arcTo(x, y, x + w, y, r);
        this.closePath();
        return this;
      };
    }
  }

  let _config = {
    title: 'Game',
    version: '1.0.0',
    appId: 'coal2d-game',
    allowCoop: true,
    maxPlayers: 4,
    logoPath: '',
    donationUrl: '',
    menuMusicTrack: '',
    customRelayUrl: '',
    vercelRelayUrl: '/api/relay',
    enableCustomWs: true,
    enableVercelRelay: true,
    enableMqtt: true,
    enableWebrtc: true,
    enableBtTrackers: true,
    enablePeerJs: true,
    iceServers: null
  };

  let _netTransport = null;
  let _lobbyEl = null;
  let _menuView = 'main'; // 'main' | 'coop'
  let _coopRole = 'none'; // 'none' | 'player' | 'host'

  function loadJson(url) {
    return fetch(url, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} while loading ${url}`);
      return r.json();
    });
  }

  function formatMb(bytes) {
    const mb = Math.max(0, Number(bytes) || 0) / (1024 * 1024);
    return mb >= 100 ? mb.toFixed(0) : mb.toFixed(1);
  }

  function ensureLoaderProgressUi() {
    const ov = document.getElementById('sg-loader');
    if (!ov) return null;
    let statusEl = ov.querySelector('#sg-loader-status');
    let barWrap = ov.querySelector('#sg-loader-bar-wrap');
    let barFill = ov.querySelector('#sg-loader-bar-fill');
    let metaEl = ov.querySelector('#sg-loader-meta');
    if (!statusEl) {
      statusEl = document.createElement('div');
      statusEl.id = 'sg-loader-status';
      statusEl.className = 'sg-loader-status';
      statusEl.textContent = 'Загрузка игры...';
      ov.appendChild(statusEl);
    }
    if (!barWrap) {
      barWrap = document.createElement('div');
      barWrap.id = 'sg-loader-bar-wrap';
      barWrap.className = 'sg-loader-bar';
      barFill = document.createElement('div');
      barFill.id = 'sg-loader-bar-fill';
      barFill.className = 'sg-loader-bar-fill is-indeterminate';
      barWrap.appendChild(barFill);
      ov.appendChild(barWrap);
    }
    if (!metaEl) {
      metaEl = document.createElement('div');
      metaEl.id = 'sg-loader-meta';
      metaEl.className = 'sg-loader-meta';
      ov.appendChild(metaEl);
    }
    return { statusEl, barFill, metaEl };
  }

  function updateLoaderProgress(label, receivedBytes, totalBytes, isCompressed = false) {
    const ui = ensureLoaderProgressUi();
    if (!ui) return;
    if (label) ui.statusEl.textContent = label;
    if (receivedBytes == null) {
      return;
    }
    const showExact = !isCompressed && totalBytes > 0 && receivedBytes <= totalBytes;
    if (showExact) {
      const pct = Math.max(0, Math.min(100, Math.round((receivedBytes / totalBytes) * 100)));
      ui.barFill.classList.remove('is-indeterminate');
      ui.barFill.style.width = `${pct}%`;
      ui.metaEl.textContent = `${formatMb(receivedBytes)} / ${formatMb(totalBytes)} МБ · ${pct}%`;
    } else if (receivedBytes > 0) {
      ui.barFill.classList.add('is-indeterminate');
      ui.metaEl.textContent = `${formatMb(receivedBytes)} МБ загружено...`;
    } else {
      ui.barFill.classList.add('is-indeterminate');
      ui.metaEl.textContent = 'Подключение к серверу...';
    }
  }

  async function loadTextWithProgress(url, onProgress) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} while loading ${url}`);
    const contentLenHeader = res.headers.get('content-length');
    const totalBytes = contentLenHeader ? parseInt(contentLenHeader, 10) : 0;
    const enc = String(res.headers.get('content-encoding') || '').trim().toLowerCase();
    const isCompressed = Boolean(enc && enc !== 'identity');

    if (!res.body || typeof res.body.getReader !== 'function') {
      onProgress?.(0, totalBytes, isCompressed);
      const buf = await res.arrayBuffer();
      onProgress?.(buf.byteLength, totalBytes || buf.byteLength, false);
      return new TextDecoder('utf-8').decode(buf);
    }

    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    let lastPaint = 0;
    onProgress?.(0, totalBytes, isCompressed);

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        chunks.push(value);
        received += value.byteLength;
        const now = performance.now();
        if (now - lastPaint > 60) {
          lastPaint = now;
          onProgress?.(received, totalBytes, isCompressed);
        }
      }
    }
    onProgress?.(received, (!isCompressed && totalBytes > 0) ? totalBytes : received, false);

    // Combine chunks safely without extra string concatenation overhead
    const merged = new Uint8Array(received);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      merged.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return new TextDecoder('utf-8').decode(merged);
  }

  function restorePristineLevelData() {
    if (!_pristineGameDataJson || typeof Level === 'undefined') return;
    try {
      const fresh = JSON.parse(_pristineGameDataJson);
      Level.data = fresh;
      Level._objMapSrc = null;
      Level._objMap = null;
      Level._objMapLen = -1;
      if (typeof Level.migrate === 'function') Level.migrate();
      if (typeof Level._bindLevelAccessors === 'function') Level._bindLevelAccessors();
      _capturePristineLevelsIndex();
      switchToStartLevel();
    } catch (_) {}
  }

  // ---------- Solo auto-save & continue system (standalone only) ----------
  const _SOLO_SAVE_VERSION = 1;
  const _TRACKED_OBJ_FIELDS = [
    'x', 'y', 'rotation', 'visible', 'opacity', 'w', 'h', 'scaleX', 'scaleY',
    'solid', 'collisionMode', 'locked', 'text', 'spriteId', 'imageId',
    'color', 'intensity', 'radius', 'enabled'
  ];
  const _TRACKED_PROMPT_FIELDS = [
    'enabled', 'actionText', 'objectText', 'keyCode', 'holdDuration', 'distance', 'offsetX', 'offsetY'
  ];
  let _pristineLevelsIndex = null; // Map<lvlId, { map: Map<objId, snapshot> }>
  let _soloSaveTimer = null;
  let _soloLastDirtySig = '';
  let _soloLastSaveAt = 0;
  let _soloAccumulatedPlayMs = 0;
  let _soloSessionStartedAt = 0;

  function _soloSaveKey() {
    const id = String(_config.appId || 'coal2d-game').trim() || 'coal2d-game';
    return `coal2d_solo_save_v1::${id}`;
  }

  function _cloneTrackedPrompt(p) {
    if (!p || typeof p !== 'object') return null;
    const out = {};
    for (let i = 0; i < _TRACKED_PROMPT_FIELDS.length; i++) {
      const k = _TRACKED_PROMPT_FIELDS[i];
      if (p[k] !== undefined) out[k] = p[k];
    }
    return out;
  }

  function _cloneTrackedObj(o) {
    if (!o || typeof o !== 'object' || !o.id) return null;
    const out = { id: o.id };
    for (let i = 0; i < _TRACKED_OBJ_FIELDS.length; i++) {
      const k = _TRACKED_OBJ_FIELDS[i];
      if (o[k] !== undefined) out[k] = o[k];
    }
    if (o.prompt && typeof o.prompt === 'object') {
      out.prompt = _cloneTrackedPrompt(o.prompt);
    }
    return out;
  }

  function _cloneAddedObj(o) {
    if (!o || typeof o !== 'object') return null;
    try {
      const raw = JSON.parse(JSON.stringify(o));
      if (raw && typeof raw.dataUrl === 'string' && raw.dataUrl.length > 256) delete raw.dataUrl;
      return raw;
    } catch (_) {
      return null;
    }
  }

  function _capturePristineLevelsIndex() {
    if (typeof Level === 'undefined' || !Level.data?.levels) return;
    const idx = new Map();
    const lvls = Level.data.levels;
    const keys = Object.keys(lvls);
    for (let i = 0; i < keys.length; i++) {
      const lid = keys[i];
      const lvl = lvls[lid];
      if (!lvl || !Array.isArray(lvl.objects)) continue;
      const objMap = new Map();
      for (let j = 0; j < lvl.objects.length; j++) {
        const snap = _cloneTrackedObj(lvl.objects[j]);
        if (snap) objMap.set(snap.id, snap);
      }
      idx.set(lid, objMap);
    }
    _pristineLevelsIndex = idx;
  }

  function _diffLevelObjects() {
    if (typeof Level === 'undefined' || !Level.data?.levels || !_pristineLevelsIndex) return {};
    const diffs = {};
    const curLvlId = Level.data.currentLevelId;
    const lvls = Level.data.levels;
    const lvlIds = Object.keys(lvls);

    for (let li = 0; li < lvlIds.length; li++) {
      const lid = lvlIds[li];
      const lvl = lvls[lid];
      if (!lvl) continue;
      const curObjs = (lid === curLvlId && Array.isArray(Level.data.objects))
        ? Level.data.objects
        : (Array.isArray(lvl.objects) ? lvl.objects : []);
      const baseMap = _pristineLevelsIndex.get(lid);
      if (!baseMap) continue;

      const curIds = new Set();
      const addedObjects = [];
      const modified = {};
      let hasChange = false;

      for (let oi = 0; oi < curObjs.length; oi++) {
        const obj = curObjs[oi];
        if (!obj || !obj.id) continue;
        curIds.add(obj.id);
        const base = baseMap.get(obj.id);
        if (!base) {
          const cloned = _cloneAddedObj(obj);
          if (cloned) {
            addedObjects.push(cloned);
            hasChange = true;
          }
          continue;
        }
        const patch = {};
        let objChanged = false;
        for (let fi = 0; fi < _TRACKED_OBJ_FIELDS.length; fi++) {
          const fk = _TRACKED_OBJ_FIELDS[fi];
          const cv = obj[fk];
          const bv = base[fk];
          if (cv !== bv && !(cv === undefined && bv === undefined)) {
            if (typeof cv === 'number' && typeof bv === 'number' && Math.abs(cv - bv) < 1e-4) continue;
            patch[fk] = cv === undefined ? null : cv;
            objChanged = true;
          }
        }
        if (obj.prompt || base.prompt) {
          const pPatch = {};
          let pChanged = false;
          for (let pi = 0; pi < _TRACKED_PROMPT_FIELDS.length; pi++) {
            const pk = _TRACKED_PROMPT_FIELDS[pi];
            const cv = obj.prompt ? obj.prompt[pk] : undefined;
            const bv = base.prompt ? base.prompt[pk] : undefined;
            if (cv !== bv && !(cv === undefined && bv === undefined)) {
              if (typeof cv === 'number' && typeof bv === 'number' && Math.abs(cv - bv) < 1e-4) continue;
              pPatch[pk] = cv === undefined ? null : cv;
              pChanged = true;
            }
          }
          if (pChanged) {
            patch.prompt = pPatch;
            objChanged = true;
          }
        }
        if (objChanged) {
          modified[obj.id] = patch;
          hasChange = true;
        }
      }

      const destroyedIds = [];
      baseMap.forEach((_, bid) => {
        if (!curIds.has(bid)) {
          destroyedIds.push(bid);
          hasChange = true;
        }
      });

      if (hasChange) {
        const entry = {};
        if (destroyedIds.length) entry.destroyedIds = destroyedIds;
        if (addedObjects.length) entry.addedObjects = addedObjects;
        if (Object.keys(modified).length) entry.modified = modified;
        diffs[lid] = entry;
      }
    }
    return diffs;
  }

  function _applyLevelDiffs(levelDiffs) {
    if (!levelDiffs || typeof levelDiffs !== 'object' || typeof Level === 'undefined' || !Level.data?.levels) return;
    const lvlIds = Object.keys(levelDiffs);
    for (let li = 0; li < lvlIds.length; li++) {
      const lid = lvlIds[li];
      const diff = levelDiffs[lid];
      const lvl = Level.data.levels[lid];
      if (!diff || !lvl || !Array.isArray(lvl.objects)) continue;

      if (Array.isArray(diff.destroyedIds) && diff.destroyedIds.length) {
        const delSet = new Set(diff.destroyedIds);
        lvl.objects = lvl.objects.filter(o => !o || !delSet.has(o.id));
      }

      if (Array.isArray(diff.addedObjects) && diff.addedObjects.length) {
        const existing = new Set(lvl.objects.map(o => o?.id).filter(Boolean));
        for (let ai = 0; ai < diff.addedObjects.length; ai++) {
          const ao = diff.addedObjects[ai];
          if (ao && ao.id && !existing.has(ao.id)) {
            lvl.objects.push(JSON.parse(JSON.stringify(ao)));
            existing.add(ao.id);
          }
        }
      }

      if (diff.modified && typeof diff.modified === 'object') {
        const byId = new Map();
        for (let oi = 0; oi < lvl.objects.length; oi++) {
          if (lvl.objects[oi]?.id) byId.set(lvl.objects[oi].id, lvl.objects[oi]);
        }
        const modIds = Object.keys(diff.modified);
        for (let mi = 0; mi < modIds.length; mi++) {
          const oid = modIds[mi];
          const obj = byId.get(oid);
          const patch = diff.modified[oid];
          if (!obj || !patch) continue;
          const pKeys = Object.keys(patch);
          for (let ki = 0; ki < pKeys.length; ki++) {
            const pk = pKeys[ki];
            if (pk === 'prompt' && patch.prompt && typeof patch.prompt === 'object') {
              if (!obj.prompt || typeof obj.prompt !== 'object') obj.prompt = {};
              const prKeys = Object.keys(patch.prompt);
              for (let pri = 0; pri < prKeys.length; pri++) {
                const prk = prKeys[pri];
                const v = patch.prompt[prk];
                if (v === null) delete obj.prompt[prk];
                else obj.prompt[prk] = v;
              }
            } else {
              const v = patch[pk];
              if (v === null) delete obj[pk];
              else obj[pk] = v;
            }
          }
        }
      }
    }
    Level._objMapSrc = null;
    Level._objMap = null;
    Level._objMapLen = -1;
  }

  function _isSoloSaveSafeNow() {
    if (_isCoopActive()) return false;
    if (typeof Viewport === 'undefined' || Viewport.mode !== 'play' || !Viewport.play) return false;
    if (typeof ScriptEngine === 'undefined' || !ScriptEngine.running) return false;
    if (Viewport.transition?.active || Viewport.camCutscene?.active || Viewport.trainCrash?.active) return false;
    const p = Viewport.play;
    if (p.controlsEnabled === false || p.stuckToId || p.stuckLockControls) return false;
    if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.isBlocking?.()) return false;
    if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.isBlocking?.()) return false;
    if (typeof GameUI !== 'undefined' && (GameUI.isOpen?.() || GameUI.blocking?.())) return false;
    if (ScriptEngine.pipesMinigame?.active) return false;
    if (typeof CoalEvents !== 'undefined' && CoalEvents.isSequenceActive?.()) return false;
    if (typeof Level !== 'undefined' && Level.isSideView?.() && !p.grounded && !p.ladderId && !p.sofaId) return false;
    if (ScriptEngine._playtestEnv?.parkourActive) return false;
    return true;
  }

  function _getCurrentSoloPlayTimeMs() {
    const active = _soloSessionStartedAt > 0 ? Math.max(0, Date.now() - _soloSessionStartedAt) : 0;
    return Math.max(0, _soloAccumulatedPlayMs + active);
  }

  function _computeSoloDirtySig() {
    if (typeof Viewport === 'undefined' || !Viewport.play || typeof Level === 'undefined') return '';
    const p = Viewport.play;
    const lvlId = Level.getCurrentLevel?.()?.id || Level.data?.currentLevelId || '';
    const inv = Array.isArray(ScriptEngine?.inventory)
      ? ScriptEngine.inventory.map(it => `${it?.id || ''}:${it?.on ? 1 : 0}`).join(',')
      : '';
    const envCnt = ScriptEngine?._playtestEnv ? Object.keys(ScriptEngine._playtestEnv).length : 0;
    const inter = ScriptEngine?.runStats?.interactions || 0;
    const activeSlot = ScriptEngine?.activeSlotIdx ?? -1;
    const qx = Math.round((p.x || 0) / 8);
    const qy = Math.round((p.y || 0) / 8);
    return `${lvlId}|${qx},${qy}|${activeSlot}|${inv}|${envCnt}|${inter}`;
  }

  function collectSoloSavePayload() {
    if (typeof Viewport === 'undefined' || !Viewport.play || typeof Level === 'undefined' || typeof ScriptEngine === 'undefined') {
      return null;
    }
    const curLvl = Level.getCurrentLevel?.();
    if (!curLvl || !curLvl.id) return null;
    const p = Viewport.play;
    const cleanSpeed = (_devSpeedMult !== 1) ? _getBaseWalkSpeed() : (Number.isFinite(p.speed) && p.speed > 0 ? p.speed : _getBaseWalkSpeed());
    const lastPos = (Viewport._levelLastPlayerPos && typeof Viewport._levelLastPlayerPos.entries === 'function')
      ? Array.from(Viewport._levelLastPlayerPos.entries()).map(([k, v]) => [k, { x: v.x, y: v.y, angle: v.angle || 0 }])
      : [];
    const inv = Array.isArray(ScriptEngine.inventory)
      ? ScriptEngine.inventory.map(it => {
          const copy = { ...it };
          if (typeof copy.icon === 'string' && copy.icon.length > 512) delete copy.icon;
          return copy;
        })
      : [];
    return {
      v: _SOLO_SAVE_VERSION,
      appId: _config.appId || 'coal2d-game',
      savedAt: Date.now(),
      playTimeMs: _getCurrentSoloPlayTimeMs(),
      levelId: curLvl.id,
      levelName: curLvl.header || curLvl.name || curLvl.id,
      player: {
        x: Math.round((p.x || 0) * 100) / 100,
        y: Math.round((p.y || 0) * 100) / 100,
        camX: Math.round((p.camX ?? p.x ?? 0) * 100) / 100,
        camY: Math.round((p.camY ?? p.y ?? 0) * 100) / 100,
        angle: Math.round((p.angle || 0) * 1000) / 1000,
        facing: p.facing === -1 ? -1 : 1,
        speed: cleanSpeed,
        jumpMultiplier: Number.isFinite(p.jumpMultiplier) && p.jumpMultiplier > 0 ? p.jumpMultiplier : 1,
        zoom: Number.isFinite(p.zoom) && p.zoom > 0.1 ? Math.round(p.zoom * 1000) / 1000 : undefined
      },
      inventory: inv,
      activeSlotIdx: Number.isInteger(ScriptEngine.activeSlotIdx) ? ScriptEngine.activeSlotIdx : -1,
      lastPosByLevel: lastPos,
      engineState: ScriptEngine.exportSoloState?.() || null,
      levelDiffs: _diffLevelObjects()
    };
  }

  function _syncSoloSaveBadge() {
    const tag = document.getElementById('sg-solo-save-tag');
    if (!tag) return;
    tag.classList.toggle('hidden', !loadSoloSave());
  }

  function saveSoloProgress(force = false) {
    if (!_isSoloSaveSafeNow()) return false;
    const sig = _computeSoloDirtySig();
    if (!force && sig && sig === _soloLastDirtySig && (Date.now() - _soloLastSaveAt) < 12000) {
      return false;
    }
    const payload = collectSoloSavePayload();
    if (!payload) return false;
    try {
      localStorage.setItem(_soloSaveKey(), JSON.stringify(payload));
      _soloLastDirtySig = sig;
      _soloLastSaveAt = Date.now();
      return true;
    } catch (_) {
      return false;
    }
  }

  function scheduleSoloSave(delayMs = 300) {
    if (_soloSaveTimer) {
      clearTimeout(_soloSaveTimer);
      _soloSaveTimer = null;
    }
    _soloSaveTimer = setTimeout(() => {
      _soloSaveTimer = null;
      saveSoloProgress(true);
    }, Math.max(50, Number(delayMs) || 300));
  }

  function loadSoloSave() {
    try {
      const raw = localStorage.getItem(_soloSaveKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (parsed.v !== _SOLO_SAVE_VERSION) return null;
      const curAppId = _config.appId || 'coal2d-game';
      if (parsed.appId && parsed.appId !== curAppId) return null;
      if (!parsed.levelId || typeof Level === 'undefined' || !Level.data?.levels?.[parsed.levelId]) return null;
      if (!parsed.player || !Number.isFinite(Number(parsed.player.x)) || !Number.isFinite(Number(parsed.player.y))) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function clearSoloSave() {
    if (_soloSaveTimer) {
      clearTimeout(_soloSaveTimer);
      _soloSaveTimer = null;
    }
    _soloLastDirtySig = '';
    _soloLastSaveAt = 0;
    try { localStorage.removeItem(_soloSaveKey()); } catch (_) {}
    _syncSoloSaveBadge();
  }

  function _formatSaveTimestamp(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return 'недавно';
    const d = new Date(n);
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return `сегодня в ${hh}:${mm}`;
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}.${mo} в ${hh}:${mm}`;
  }

  function _formatPlayDuration(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) return `${hrs} ч ${mins} мин`;
    if (mins > 0) return `${mins} мин ${secs} сек`;
    return `${secs} сек`;
  }

  function showLoadError(msg) {
    const ov = document.getElementById('sg-loader');
    if (!ov) return;
    ov.classList.remove('hidden');
    ov.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'sg-error-box';
    const h = document.createElement('h2');
    h.textContent = 'Не удалось загрузить игру';
    const p = document.createElement('p');
    p.textContent = String(msg || 'Проверьте наличие файлов game.data.json и config.json рядом с index.html.');
    box.append(h, p);
    ov.appendChild(box);
  }

  function hideLoader() {
    const ov = document.getElementById('sg-loader');
    if (!ov) return;
    ov.classList.add('sg-fade');
    setTimeout(() => ov.classList.add('hidden'), 260);
  }

  function getSavedNick() {
    try { return localStorage.getItem('sg_player_nick') || ''; } catch (_) { return ''; }
  }
  function saveNick(v) {
    try { localStorage.setItem('sg_player_nick', String(v || '').slice(0, 24)); } catch (_) {}
  }
  function getSavedSkinId() {
    try { return localStorage.getItem('sg_player_skin') || ''; } catch (_) { return ''; }
  }

  function formatDiagLines(list) {
    if (!Array.isArray(list) || !list.length) return 'Диагностический журнал пока пуст.';
    return list.map(d => {
      const ep = d.endpoint ? ` [${d.endpoint}]` : '';
      const det = d.detail ? ` — ${d.detail}` : '';
      return `${d.time} [${d.level.toUpperCase()}] ${d.code}${ep}${det}`;
    }).join('\n');
  }

  function getMusicVolMultiplier() {
    if (typeof GameMenu !== 'undefined' && typeof GameMenu.getVolumes === 'function') {
      return Number(GameMenu.getVolumes().music ?? 1);
    }
    return 1;
  }

  function syncMenuMusicVolume() {
    if (!_menuMusicHowl) return;
    try {
      const target = Math.max(0, Math.min(1, 0.72 * getMusicVolMultiplier()));
      _menuMusicHowl.volume(target);
    } catch (_) {}
  }

  function isWindowFocused() {
    if (document.hidden) return false;
    if (typeof document.hasFocus === 'function') {
      return document.hasFocus();
    }
    return true;
  }

  function _killExtraMenuSounds(h, keepId) {
    if (!h) return;
    try {
      const sounds = Array.isArray(h._sounds) ? h._sounds.slice() : [];
      for (let i = 0; i < sounds.length; i++) {
        const s = sounds[i];
        if (!s || s._id == null) continue;
        if (keepId != null && s._id === keepId) continue;
        try { h.stop(s._id); } catch (_) {}
      }
    } catch (_) {}
  }

  function _hasMenuSoundId(h, sid) {
    if (!h || sid == null) return false;
    try {
      const sounds = Array.isArray(h._sounds) ? h._sounds : [];
      return sounds.some(s => s && s._id === sid);
    } catch (_) {
      return false;
    }
  }

  function _readMenuSeek(h, sid) {
    if (!h) return NaN;
    try {
      // Never pass a single numeric arg to Howler.seek() — if the ID is stale,
      // Howler interprets it as a target timestamp in seconds.
      if (sid != null && Array.isArray(h._sounds)) {
        const s = h._sounds.find(x => x && x._id === sid);
        if (s && typeof s._seek === 'number' && Number.isFinite(s._seek)) {
          return s._seek;
        }
      }
      const pos = Number(h.seek());
      return Number.isFinite(pos) ? pos : NaN;
    } catch (_) {
      return NaN;
    }
  }

  function _isMenuMusicPlaying() {
    if (!_menuMusicHowl) return false;
    try {
      return Boolean(_menuMusicHowl.playing());
    } catch (_) {
      return false;
    }
  }

  function _ensureMenuMusicStartedOrResumed() {
    const h = _menuMusicHowl;
    if (!h) return;
    if (document.body.classList.contains('playing') || _menuPausedForBlur || !isWindowFocused()) {
      _menuDesiredPlaying = false;
      try { h.pause(); } catch (_) {}
      return;
    }
    _menuDesiredPlaying = true;
    try {
      if (typeof Howler !== 'undefined' && Howler.ctx && Howler.ctx.state === 'suspended') {
        Howler.ctx.resume().catch(() => {});
      }
      // Never queue another play() while still loading — onload will start the single instance.
      if (typeof h.state === 'function' && h.state() === 'loading') {
        return;
      }
      // If any sound is already playing, deduplicate immediately instead of spawning another.
      if (h.playing()) {
        if (_menuMusicSoundId == null || !h.playing(_menuMusicSoundId)) {
          const playingSound = (Array.isArray(h._sounds) ? h._sounds : []).find(s => s && !s._paused && !s._ended);
          if (playingSound && playingSound._id != null) _menuMusicSoundId = playingSound._id;
        }
        _killExtraMenuSounds(h, _menuMusicSoundId);
        syncMenuMusicVolume();
        return;
      }
      // Reuse the exact existing sound ID when possible so seek position never resets or duplicates.
      if (_hasMenuSoundId(h, _menuMusicSoundId)) {
        _killExtraMenuSounds(h, _menuMusicSoundId);
        h.play(_menuMusicSoundId);
      } else {
        _killExtraMenuSounds(h, null);
        _menuMusicSoundId = h.play();
      }
      if (_menuMusicSeek > 0.25 && _hasMenuSoundId(h, _menuMusicSoundId)) {
        try {
          const cur = _readMenuSeek(h, _menuMusicSoundId);
          if (!Number.isFinite(cur) || cur < 0.1) {
            h.seek(_menuMusicSeek, _menuMusicSoundId);
          }
        } catch (_) {}
      }
      _killExtraMenuSounds(h, _menuMusicSoundId);
      syncMenuMusicVolume();
    } catch (_) {}
  }

  function _resumeMenuMusicFromSeek() {
    _ensureMenuMusicStartedOrResumed();
  }

  function unlockMobileAudio() {
    if (typeof Howler !== 'undefined') {
      try {
        Howler.autoUnlock = true;
        if (typeof Howler.mute === 'function') Howler.mute(false);
      } catch (_) {}
      const ctx = Howler.ctx;
      if (ctx) {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          try { ctx.resume().catch(() => {}); } catch (_) {}
        }
        if (!_mobileAudioUnlocked && ctx.state !== 'closed') {
          try {
            const buf = ctx.createBuffer(1, 1, 22050);
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);
            if (src.start) src.start(0);
            else if (src.noteOn) src.noteOn(0);
            _mobileAudioUnlocked = true;
          } catch (_) {}
        }
      }
    }
    if (!document.body.classList.contains('playing') && !_menuPausedForBlur && isWindowFocused()) {
      if (_menuMusicHowl && !_isMenuMusicPlaying()) {
        _ensureMenuMusicStartedOrResumed();
      }
    }
  }

  function bindMenuFocusHandlers() {
    if (_menuFocusBound) return;
    _menuFocusBound = true;
    const pauseForFocusLoss = () => {
      if (document.body.classList.contains('playing')) return;
      _menuPausedForBlur = true;
      _menuDesiredPlaying = false;
      const h = _menuMusicHowl;
      if (!h) return;
      try {
        const curPos = _readMenuSeek(h, _menuMusicSoundId);
        if (Number.isFinite(curPos) && curPos >= 0) {
          _menuMusicSeek = curPos;
        }
        // Unconditionally pause EVERY sound instance inside the Howl and kill any duplicates.
        _killExtraMenuSounds(h, _menuMusicSoundId);
        h.pause();
      } catch (_) {}
    };
    const resumeForFocusGain = () => {
      if (document.body.classList.contains('playing')) return;
      if (document.hidden || !isWindowFocused()) return;
      _menuPausedForBlur = false;
      _menuDesiredPlaying = true;
      if (_menuMusicHowl) {
        _ensureMenuMusicStartedOrResumed();
      } else {
        startMenuMusic();
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pauseForFocusLoss();
      else resumeForFocusGain();
    });
    window.addEventListener('blur', pauseForFocusLoss);
    window.addEventListener('focus', resumeForFocusGain);
    window.addEventListener('pagehide', pauseForFocusLoss);
    window.addEventListener('pageshow', resumeForFocusGain);
  }

  function startMenuMusic() {
    bindMenuFocusHandlers();
    bindMenuAudioUnlock();
    const track = String(_config.menuMusicTrack || '').trim();
    if (!track || typeof Howl === 'undefined') return;
    if (document.body.classList.contains('playing')) return;
    if (!isWindowFocused()) {
      _menuPausedForBlur = true;
      _menuDesiredPlaying = false;
      return;
    }
    _menuPausedForBlur = false;
    _menuDesiredPlaying = true;
    if (_menuMusicHowl) {
      _ensureMenuMusicStartedOrResumed();
      return;
    }

    const srcUrl = track.startsWith('data:') || /^https?:\/\//i.test(track)
      ? track
      : `./soundtracks/${encodeURIComponent(track)}`;

    const targetVol = Math.max(0, Math.min(1, 0.72 * getMusicVolMultiplier()));
    try {
      _menuMusicSeek = 0;
      _menuMusicSoundId = null;
      const howl = new Howl({
        src: [srcUrl],
        loop: true,
        html5: false,
        volume: targetVol,
        onload: () => {
          if (_menuMusicHowl !== howl) return;
          if (_menuDesiredPlaying && !document.body.classList.contains('playing') && !_menuPausedForBlur && isWindowFocused()) {
            _ensureMenuMusicStartedOrResumed();
          }
        },
        onplay: (id) => {
          if (_menuMusicHowl !== howl) {
            try { howl.stop(id); } catch (_) {}
            return;
          }
          if (!_menuDesiredPlaying || document.body.classList.contains('playing') || _menuPausedForBlur || !isWindowFocused()) {
            try {
              const curPos = _readMenuSeek(howl, id);
              if (Number.isFinite(curPos) && curPos >= 0) _menuMusicSeek = curPos;
              howl.pause(id);
            } catch (_) {}
            _killExtraMenuSounds(howl, _menuMusicSoundId);
            return;
          }
          if (_menuMusicSoundId != null && id !== _menuMusicSoundId) {
            try { howl.stop(id); } catch (_) {}
            return;
          }
          _menuMusicSoundId = id;
          _killExtraMenuSounds(howl, id);
          syncMenuMusicVolume();
        },
        onloaderror: () => {
          if (_menuMusicHowl !== howl) return;
          try { howl.unload(); } catch (_) {}
          _menuMusicHowl = null;
          _menuMusicSoundId = null;
          _menuMusicSeek = 0;
          _menuDesiredPlaying = false;
        },
        onplayerror: () => {
          bindMenuAudioUnlock();
        }
      });
      _menuMusicHowl = howl;
      _ensureMenuMusicStartedOrResumed();
    } catch (_) {}
  }

  function bindMenuAudioUnlock() {
    if (_menuUnlockBound) return;
    _menuUnlockBound = true;
    const unlock = () => unlockMobileAudio();
    window.addEventListener('touchstart', unlock, { passive: true });
    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('click', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  function stopMenuMusic(fadeMs = 320) {
    _menuPausedForBlur = false;
    _menuDesiredPlaying = false;
    if (_menuMusicTimer) { clearTimeout(_menuMusicTimer); _menuMusicTimer = null; }
    if (!_menuMusicHowl) return;
    const h = _menuMusicHowl;
    const sid = _menuMusicSoundId;
    _menuMusicHowl = null;
    _menuMusicSoundId = null;
    _menuMusicSeek = 0;
    try {
      _killExtraMenuSounds(h, sid);
      const playingNow = sid != null ? h.playing(sid) : h.playing();
      if (fadeMs > 0 && playingNow) {
        const cur = Number(h.volume() || 0.5);
        if (sid != null) h.fade(cur, 0, fadeMs, sid);
        else h.fade(cur, 0, fadeMs);
        _menuMusicTimer = setTimeout(() => {
          try { h.stop(); h.unload(); } catch (_) {}
        }, fadeMs + 30);
      } else {
        h.stop();
        h.unload();
      }
    } catch (_) {
      try { h.unload(); } catch (__) {}
    }
  }

  function setSubpanelOpen(isOpen) {
    if (!_lobbyEl) return;
    _lobbyEl.classList.toggle('sg-subpanel-open', Boolean(isOpen));
  }

  function renderProvidersList() {
    const details = document.createElement('details');
    details.className = 'sg-details';
    const sum = document.createElement('summary');
    sum.textContent = 'Провайдеры подключения';
    const ul = document.createElement('ul');
    ul.className = 'sg-provider-list';
    const items = [
      '1. Vercel HTTPS Relay (/api/relay · порт 443)',
      '2. Свой WebSocket Relay (customRelayUrl)',
      '3. WebRTC P2P DataChannel (прямое соединение)',
      '4. MQTT-over-WSS (Eclipse / Mosquitto / HiveMQ / EMQX)',
      '5. Резерв HTTPS/WSS (ntfy.sh, WebTorrent трекеры, PeerJS)'
    ];
    items.forEach(txt => {
      const li = document.createElement('li');
      li.textContent = txt;
      ul.appendChild(li);
    });
    details.append(sum, ul);
    return details;
  }

  function closeDonateModal() {
    const backdrop = document.getElementById('sg-donate-modal');
    if (backdrop) backdrop.remove();
    if (typeof GameMenu === 'undefined' || !GameMenu.isAnyPanelOpen?.()) {
      setSubpanelOpen(false);
    }
  }

  function openDonateModal() {
    closeDonateModal();
    setSubpanelOpen(true);
    const url = String(_config.donationUrl || '').trim();

    const backdrop = document.createElement('div');
    backdrop.id = 'sg-donate-modal';
    backdrop.className = 'sg-modal-backdrop';

    const card = document.createElement('div');
    card.className = 'sg-modal-card';

    const head = document.createElement('div');
    head.className = 'sg-card-head';
    const hTitle = document.createElement('span');
    hTitle.textContent = 'Внешний переход';
    head.appendChild(hTitle);

    const body = document.createElement('div');
    body.className = 'sg-modal-body';

    const msg = document.createElement('div');
    msg.innerHTML = url
      ? 'Вы покидаете <b>COAL 2D</b> и переходите на сайт <b>DonationAlerts</b> для поддержки разработки. Продолжить?'
      : 'Ссылка на DonationAlerts не указана при сборке этого билда.';

    const acts = document.createElement('div');
    acts.className = 'sg-modal-actions';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'sg-btn sg-btn-small sg-btn-center';
    btnCancel.textContent = url ? 'Отмена' : 'Закрыть';
    btnCancel.onclick = () => closeDonateModal();
    acts.appendChild(btnCancel);

    if (url) {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'sg-btn sg-btn-primary sg-btn-small sg-btn-center';
      link.style.textDecoration = 'none';
      link.textContent = 'Перейти на DonationAlerts';
      link.onclick = () => {
        setTimeout(() => closeDonateModal(), 80);
      };
      acts.appendChild(link);
    }

    body.append(msg, acts);
    card.append(head, body);
    backdrop.appendChild(card);
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closeDonateModal();
    };
    document.body.appendChild(backdrop);
  }

  function closeContinueModal() {
    const backdrop = document.getElementById('sg-continue-modal');
    if (backdrop) backdrop.remove();
    if (!document.getElementById('sg-donate-modal') && (typeof GameMenu === 'undefined' || !GameMenu.isAnyPanelOpen?.())) {
      setSubpanelOpen(false);
    }
  }

  function openContinueModal(save) {
    closeContinueModal();
    if (!save) {
      launchSolo(false);
      return;
    }
    setSubpanelOpen(true);

    const backdrop = document.createElement('div');
    backdrop.id = 'sg-continue-modal';
    backdrop.className = 'sg-modal-backdrop';

    const card = document.createElement('div');
    card.className = 'sg-modal-card';

    const head = document.createElement('div');
    head.className = 'sg-card-head';
    const hTitle = document.createElement('span');
    hTitle.textContent = 'Сохранённая игра';
    head.appendChild(hTitle);

    const body = document.createElement('div');
    body.className = 'sg-modal-body';

    const msg = document.createElement('div');
    msg.textContent = 'Найдено автосохранение одиночной игры. Продолжить с того же места или стереть прогресс и начать заново?';

    const meta = document.createElement('div');
    meta.className = 'sg-save-meta';
    const lvlLine = document.createElement('div');
    lvlLine.append('Локация: ');
    const lvlStrong = document.createElement('strong');
    lvlStrong.textContent = String(save.levelName || save.levelId || 'Уровень');
    lvlLine.appendChild(lvlStrong);

    const timeLine = document.createElement('div');
    timeLine.append(`Сохранено ${_formatSaveTimestamp(save.savedAt)} · В игре: ${_formatPlayDuration(save.playTimeMs)}`);
    meta.append(lvlLine, timeLine);

    const acts = document.createElement('div');
    acts.className = 'sg-modal-actions-col';

    const btnResume = document.createElement('button');
    btnResume.type = 'button';
    btnResume.className = 'sg-btn sg-btn-primary sg-btn-center';
    btnResume.textContent = 'Продолжить игру';
    btnResume.onclick = () => {
      closeContinueModal();
      launchSolo(true);
    };

    const btnWipe = document.createElement('button');
    btnWipe.type = 'button';
    btnWipe.className = 'sg-btn sg-btn-danger sg-btn-center';
    btnWipe.textContent = 'Стереть сейв и начать заново';
    btnWipe.onclick = () => {
      closeContinueModal();
      clearSoloSave();
      launchSolo(false);
    };

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'sg-btn sg-btn-center';
    btnCancel.textContent = 'Отмена';
    btnCancel.onclick = () => closeContinueModal();

    acts.append(btnResume, btnWipe, btnCancel);
    body.append(msg, meta, acts);
    card.append(head, body);
    backdrop.appendChild(card);
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closeContinueModal();
    };
    document.body.appendChild(backdrop);
  }

  function setMenuView(view, role = 'none') {
    _menuView = view;
    if (role !== undefined) _coopRole = role;
    if (!_lobbyEl) return;
    const headTitle = _lobbyEl.querySelector('#sg-card-title');
    const backBtn = _lobbyEl.querySelector('#sg-back-btn');
    const mainTab = _lobbyEl.querySelector('#sg-tab-main');
    const coopTab = _lobbyEl.querySelector('#sg-tab-coop');
    const btnRolePlayer = _lobbyEl.querySelector('#sg-role-player');
    const btnRoleHost = _lobbyEl.querySelector('#sg-role-host');
    const subPlayer = _lobbyEl.querySelector('#sg-sub-player');
    const subHost = _lobbyEl.querySelector('#sg-sub-host');

    const isCoop = _menuView === 'coop';
    if (headTitle) headTitle.textContent = isCoop ? 'МУЛЬТИПЛЕЕР (BETA)' : 'ГЛАВНОЕ МЕНЮ';
    if (backBtn) backBtn.classList.toggle('hidden', !isCoop);
    if (mainTab) mainTab.classList.toggle('hidden', isCoop);
    if (coopTab) coopTab.classList.toggle('hidden', !isCoop);

    if (btnRolePlayer) btnRolePlayer.classList.toggle('is-selected', _coopRole === 'player');
    if (btnRoleHost) btnRoleHost.classList.toggle('is-selected', _coopRole === 'host');
    if (subPlayer) subPlayer.classList.toggle('hidden', _coopRole !== 'player');
    if (subHost) subHost.classList.toggle('hidden', _coopRole !== 'host');
  }

  function ensureLobbyDom() {
    if (_lobbyEl) return _lobbyEl;
    const el = document.createElement('div');
    el.id = 'sg-lobby';
    el.className = 'sg-lobby hidden';

    // Blurred glowing floating spheres background
    const orbs = document.createElement('div');
    orbs.className = 'sg-orbs';
    orbs.setAttribute('aria-hidden', 'true');
    for (let i = 1; i <= 5; i++) {
      const orb = document.createElement('div');
      orb.className = `sg-orb sg-orb-${i}`;
      orbs.appendChild(orb);
    }
    const veil = document.createElement('div');
    veil.className = 'sg-blur-veil';
    veil.setAttribute('aria-hidden', 'true');

    const shell = document.createElement('div');
    shell.className = 'sg-shell';

    // Centered Logo
    const logoWrap = document.createElement('div');
    logoWrap.className = 'sg-logo-wrap';
    if (_config.logoPath) {
      const img = document.createElement('img');
      img.className = 'sg-logo-img';
      img.src = _config.logoPath;
      img.alt = _config.title || 'Game Logo';
      img.onerror = () => {
        img.remove();
        const fallback = document.createElement('h1');
        fallback.className = 'sg-title';
        fallback.textContent = _config.title || 'COAL 2D';
        logoWrap.prepend(fallback);
      };
      logoWrap.appendChild(img);
    } else {
      const fallback = document.createElement('h1');
      fallback.className = 'sg-title';
      fallback.textContent = _config.title || 'COAL 2D';
      logoWrap.appendChild(fallback);
    }
    const ver = document.createElement('div');
    ver.className = 'sg-ver';
    ver.textContent = `v${_config.version || '1.0.0'}`;
    logoWrap.appendChild(ver);

    // Main Wooden Construct Card
    const card = document.createElement('div');
    card.className = 'sg-card';

    const cardHead = document.createElement('div');
    cardHead.className = 'sg-card-head';
    const cardTitle = document.createElement('span');
    cardTitle.id = 'sg-card-title';
    cardTitle.textContent = 'ГЛАВНОЕ МЕНЮ';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'sg-back-btn';
    backBtn.className = 'sg-back-btn hidden';
    backBtn.textContent = '← Назад';
    backBtn.onclick = () => {
      showBanner('', false);
      setMenuView('main', 'none');
    };
    cardHead.append(cardTitle, backBtn);

    const cardBody = document.createElement('div');
    cardBody.className = 'sg-card-body';

    const banner = document.createElement('div');
    banner.id = 'sg-banner';
    banner.className = 'sg-banner hidden';

    // TAB 1: Main Menu Buttons
    const tabMain = document.createElement('div');
    tabMain.id = 'sg-tab-main';
    tabMain.className = 'sg-menu-list';

    const makeMenuBtn = (label, dotCls, onClick, opts = {}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sg-btn' + (opts.primary ? ' sg-btn-primary' : '');
      const left = document.createElement('span');
      left.className = 'sg-btn-row';
      const dot = document.createElement('span');
      dot.className = `sg-dot ${dotCls}`;
      const txt = document.createElement('span');
      txt.textContent = label;
      left.append(dot, txt);
      b.appendChild(left);
      if (opts.tag) {
        const tg = document.createElement('span');
        tg.className = 'sg-beta-tag';
        tg.textContent = opts.tag;
        b.appendChild(tg);
      }
      b.onclick = onClick;
      return b;
    };

    const btnSolo = makeMenuBtn('Играть в соло (Эпизод 1)', 'sg-dot-blue', () => {
      showBanner('', false);
      const save = loadSoloSave();
      if (save) {
        openContinueModal(save);
      } else {
        launchSolo(false);
      }
    }, { primary: true });
    btnSolo.id = 'sg-btn-solo';
    const saveTag = document.createElement('span');
    saveTag.id = 'sg-solo-save-tag';
    saveTag.className = 'sg-beta-tag sg-save-tag hidden';
    saveTag.textContent = 'Есть сейв';
    btnSolo.appendChild(saveTag);
    tabMain.appendChild(btnSolo);

    const canCoop = !!(_config.allowCoop && typeof window.NetCoop !== 'undefined');
    if (canCoop) {
      const btnMulti = makeMenuBtn('Мультиплеер', 'sg-dot-green', () => {
        showBanner('', false);
        setMenuView('coop', _coopRole);
      }, { tag: 'BETA' });
      tabMain.appendChild(btnMulti);
    }

    const div1 = document.createElement('div');
    div1.className = 'sg-divider';
    tabMain.appendChild(div1);

    tabMain.appendChild(makeMenuBtn('Настройки', 'sg-dot-gray', () => {
      if (typeof GameMenu !== 'undefined') GameMenu.openPanel?.('settings');
    }));
    tabMain.appendChild(makeMenuBtn('Скины', 'sg-dot-blue', () => {
      if (typeof GameMenu !== 'undefined') GameMenu.openPanel?.('skins');
    }));
    tabMain.appendChild(makeMenuBtn('Достижения', 'sg-dot-gold', () => {
      if (typeof GameMenu !== 'undefined') GameMenu.openPanel?.('achievements');
    }));

    const div2 = document.createElement('div');
    div2.className = 'sg-divider';
    tabMain.appendChild(div2);

    tabMain.appendChild(makeMenuBtn('Поддержать разработку', 'sg-dot-amber', () => openDonateModal()));

    // TAB 2: Multiplayer Tab
    const tabCoop = document.createElement('div');
    tabCoop.id = 'sg-tab-coop';
    tabCoop.className = 'sg-menu-list hidden';

    if (canCoop) {
      const nickLbl = document.createElement('label');
      nickLbl.className = 'sg-field-lbl';
      const nickTxt = document.createElement('span');
      nickTxt.textContent = 'Ваш никнейм (сохраняется автоматически)';
      const nickInput = document.createElement('input');
      nickInput.type = 'text';
      nickInput.id = 'sg-nick';
      nickInput.className = 'sg-input';
      nickInput.maxLength = 24;
      nickInput.placeholder = 'Введите никнейм...';
      nickInput.value = getSavedNick() || `Игрок_${Math.floor(100 + Math.random() * 899)}`;
      nickInput.addEventListener('input', () => saveNick(nickInput.value.trim()));
      nickLbl.append(nickTxt, nickInput);

      const roleAsk = document.createElement('div');
      roleAsk.className = 'sg-role-prompt';
      roleAsk.textContent = 'Кем вы хотите быть?';

      const roleTabs = document.createElement('div');
      roleTabs.className = 'sg-role-tabs';

      const btnRolePlayer = document.createElement('button');
      btnRolePlayer.type = 'button';
      btnRolePlayer.id = 'sg-role-player';
      btnRolePlayer.className = 'sg-btn sg-btn-center';
      btnRolePlayer.textContent = 'Я игрок!';
      btnRolePlayer.onclick = () => setMenuView('coop', 'player');

      const btnRoleHost = document.createElement('button');
      btnRoleHost.type = 'button';
      btnRoleHost.id = 'sg-role-host';
      btnRoleHost.className = 'sg-btn sg-btn-center';
      btnRoleHost.textContent = 'Я хост!';
      btnRoleHost.onclick = () => setMenuView('coop', 'host');

      roleTabs.append(btnRolePlayer, btnRoleHost);

      // Subtab: Join by code
      const subPlayer = document.createElement('div');
      subPlayer.id = 'sg-sub-player';
      subPlayer.className = 'sg-subtab hidden';

      const codeInput = document.createElement('input');
      codeInput.type = 'text';
      codeInput.id = 'sg-room-code';
      codeInput.className = 'sg-input sg-code';
      codeInput.maxLength = 8;
      codeInput.placeholder = 'КОД';

      const urlRoom = new URLSearchParams(window.location.search).get('room');
      if (urlRoom) {
        codeInput.value = window.NetCoop.normalizeCode(urlRoom);
      }

      const btnJoin = document.createElement('button');
      btnJoin.type = 'button';
      btnJoin.className = 'sg-btn sg-btn-primary sg-btn-center';
      btnJoin.textContent = 'Подключиться';
      btnJoin.onclick = () => launchCoopJoin(codeInput.value.trim(), nickInput.value.trim());
      codeInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          launchCoopJoin(codeInput.value.trim(), nickInput.value.trim());
        }
      });

      const joinRow = document.createElement('div');
      joinRow.className = 'sg-row';
      joinRow.append(codeInput, btnJoin);
      subPlayer.appendChild(joinRow);

      // Subtab: Host room
      const subHost = document.createElement('div');
      subHost.id = 'sg-sub-host';
      subHost.className = 'sg-subtab hidden';

      const btnHost = document.createElement('button');
      btnHost.type = 'button';
      btnHost.className = 'sg-btn sg-btn-primary sg-btn-center';
      btnHost.textContent = 'Создать комнату';
      btnHost.onclick = () => launchCoopHost(nickInput.value.trim());
      subHost.appendChild(btnHost);

      const statusLine = document.createElement('div');
      statusLine.id = 'sg-net-status';
      statusLine.className = 'sg-status hidden';

      const providers = renderProvidersList();

      const diagDetails = document.createElement('details');
      diagDetails.id = 'sg-diag';
      diagDetails.className = 'sg-details sg-diag hidden';
      const diagSum = document.createElement('summary');
      diagSum.textContent = 'Журнал подключения (логи)';
      const diagPre = document.createElement('pre');
      diagPre.id = 'sg-diag-log';
      const diagCopy = document.createElement('button');
      diagCopy.type = 'button';
      diagCopy.className = 'sg-btn sg-btn-small sg-btn-center';
      diagCopy.textContent = 'Скопировать лог';
      diagCopy.onclick = () => {
        try { navigator.clipboard?.writeText(diagPre.textContent || ''); } catch (_) {}
        diagCopy.textContent = 'Скопировано';
        setTimeout(() => { diagCopy.textContent = 'Скопировать лог'; }, 1400);
      };
      diagDetails.append(diagSum, diagPre, diagCopy);

      tabCoop.append(nickLbl, roleAsk, roleTabs, subPlayer, subHost, statusLine, providers, diagDetails);

      if (urlRoom) {
        _menuView = 'coop';
        _coopRole = 'player';
      }
    }

    cardBody.append(banner, tabMain, tabCoop);
    card.append(cardHead, cardBody);
    shell.append(logoWrap, card);
    el.append(orbs, veil, shell);
    (document.getElementById('viewport-wrap') || document.body).appendChild(el);
    _lobbyEl = el;
    setMenuView(_menuView, _coopRole);
    return el;
  }

  function showBanner(msg, isError = false) {
    const el = document.getElementById('sg-banner');
    if (!el) return;
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = msg;
    el.classList.toggle('is-error', !!isError);
    el.classList.remove('hidden');
  }

  function updateNetStatus(text, isErr = false) {
    const el = document.getElementById('sg-net-status');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
    el.classList.toggle('is-error', !!isErr);
  }

  function updateDiagnostics(tr) {
    const wrap = document.getElementById('sg-diag');
    const pre = document.getElementById('sg-diag-log');
    if (!wrap || !pre || !tr) return;
    const list = tr.getDiagnostics?.() || [];
    if (list.length > 0) {
      wrap.classList.remove('hidden');
      pre.textContent = formatDiagLines(list);
    }
  }

  function showLobbyScreen(reasonMsg = '', isError = false) {
    _soloSessionStartedAt = 0;
    document.body.classList.remove('playing');
    if (typeof GameMenu !== 'undefined' && GameMenu.onPlayStop) {
      try { GameMenu.onPlayStop(); } catch (_) {}
    }
    const el = ensureLobbyDom();
    el.classList.remove('hidden');
    setSubpanelOpen(false);
    _syncSoloSaveBadge();
    if (reasonMsg) showBanner(reasonMsg, isError);
    if (typeof Viewport !== 'undefined' && Viewport.render) {
      try { Viewport.resize?.(); Viewport.render(); } catch (_) {}
    }
    startMenuMusic();
  }

  function hideLobbyScreen() {
    closeDonateModal();
    closeContinueModal();
    setSubpanelOpen(false);
    if (_lobbyEl) _lobbyEl.classList.add('hidden');
    showBanner('', false);
    stopMenuMusic(320);
  }

  function buildTransport() {
    const tr = new window.NetCoop.NetworkCoopTransport({
      appId: _config.appId,
      gameVersion: _config.version,
      maxPlayers: _config.maxPlayers,
      customRelayUrl: _config.customRelayUrl,
      vercelRelayUrl: _config.vercelRelayUrl,
      enableCustomWs: _config.enableCustomWs,
      enableVercelRelay: _config.enableVercelRelay,
      enableMqtt: _config.enableMqtt,
      enableWebrtc: _config.enableWebrtc,
      enableBtTrackers: _config.enableBtTrackers,
      enablePeerJs: _config.enablePeerJs,
      iceServers: Array.isArray(_config.iceServers) && _config.iceServers.length ? _config.iceServers : undefined
    });
    tr.onStatus((info) => {
      updateNetStatus(info.text, info.status === 'error');
      updateDiagnostics(tr);
    });
    tr.onError(() => updateDiagnostics(tr));
    return tr;
  }

  function switchToStartLevel() {
    if (typeof Level === 'undefined' || !Level.data) return;
    const startId = (Level.data.startLevelId && Level.data.levels?.[Level.data.startLevelId])
      ? Level.data.startLevelId
      : (typeof Viewport !== 'undefined' && Viewport.getStartLevelName ? Viewport.getStartLevelName() : null);
    if (startId && typeof Level.switchLevel === 'function') {
      Level.switchLevel(startId, { savePrev: false, restoreCam: false });
    }
  }

  function launchSolo(useSave = false) {
    unlockMobileAudio();
    const save = useSave ? loadSoloSave() : null;
    restorePristineLevelData();
    let pristineSnapshot = null;
    if (save && typeof Level !== 'undefined') {
      try {
        pristineSnapshot = Level.undoSnapshot?.() || null;
        if (save.levelDiffs) _applyLevelDiffs(save.levelDiffs);
        if (save.levelId && typeof Level.switchLevel === 'function') {
          Level.switchLevel(save.levelId, { savePrev: false, restoreCam: false });
        }
      } catch (_) {
        restorePristineLevelData();
        pristineSnapshot = null;
      }
    }
    _soloAccumulatedPlayMs = save ? Math.max(0, Number(save.playTimeMs) || 0) : 0;
    _soloSessionStartedAt = Date.now();
    _soloLastDirtySig = '';
    _soloLastSaveAt = Date.now();
    hideLobbyScreen();
    document.body.classList.add('playing');
    try { document.activeElement?.blur?.(); } catch (_) {}
    if (typeof Viewport !== 'undefined' && Viewport.startPlay) {
      Viewport.startPlay(null, { coop: false, resumeSave: save, pristineSnapshot });
      Viewport.render?.();
    }
  }

  function setLobbyBusy(busy) {
    if (!_lobbyEl) return;
    _lobbyEl.querySelectorAll('button, input').forEach(node => { node.disabled = !!busy; });
  }

  async function launchCoopHost(rawNick) {
    unlockMobileAudio();
    _closeDevPanelForCoop();
    const nick = rawNick || 'Host';
    saveNick(nick);
    showBanner('', false);
    setLobbyBusy(true);
    try {
      restorePristineLevelData();
      _netTransport = buildTransport();
      const info = await _netTransport.hostRoom({
        name: nick,
        skinId: getSavedSkinId() || localStorage.getItem('coal2d_skin') || null,
        color: '#38bdf8',
        device: window.innerWidth <= 820 ? 'mobile' : 'pc'
      });
      hideLobbyScreen();
      document.body.classList.add('playing');
      try { document.activeElement?.blur?.(); } catch (_) {}
      Viewport.startPlay(null, {
        coop: false,
        netTransport: _netTransport,
        netMeta: {
          name: nick,
          skinId: getSavedSkinId() || localStorage.getItem('coal2d_skin') || null,
          color: '#38bdf8',
          onHostLeft: (msg) => window.stopPlay?.(msg, true),
          onKicked: (msg) => window.stopPlay?.(msg, true)
        }
      });
      Viewport.render?.();
      if (typeof Coop !== 'undefined' && Coop.showToast) {
        Coop.showToast(`Комната ${info.roomCode} открыта! Нажмите на бейдж сверху, чтобы скопировать ссылку.`);
      }
    } catch (err) {
      updateDiagnostics(_netTransport);
      try { _netTransport?.close?.(); } catch (_) {}
      _netTransport = null;
      showBanner(`${err?.title || 'Ошибка'}: ${err?.message || String(err)}`, true);
    } finally {
      setLobbyBusy(false);
    }
  }

  async function launchCoopJoin(rawCode, rawNick) {
    unlockMobileAudio();
    _closeDevPanelForCoop();
    const nick = rawNick || 'Player';
    saveNick(nick);
    showBanner('', false);
    setLobbyBusy(true);
    try {
      restorePristineLevelData();
      _netTransport = buildTransport();
      await _netTransport.joinRoom(rawCode, {
        name: nick,
        skinId: getSavedSkinId() || localStorage.getItem('coal2d_skin') || null,
        color: '#fbbf24',
        device: window.innerWidth <= 820 ? 'mobile' : 'pc'
      });
      hideLobbyScreen();
      document.body.classList.add('playing');
      try { document.activeElement?.blur?.(); } catch (_) {}
      Viewport.startPlay(null, {
        coop: false,
        netTransport: _netTransport,
        netMeta: {
          name: nick,
          skinId: getSavedSkinId() || localStorage.getItem('coal2d_skin') || null,
          color: '#fbbf24',
          onHostLeft: (msg) => window.stopPlay?.(msg, true),
          onKicked: (msg) => window.stopPlay?.(msg, true)
        }
      });
      Viewport.render?.();
    } catch (err) {
      updateDiagnostics(_netTransport);
      try { _netTransport?.close?.(); } catch (_) {}
      _netTransport = null;
      showBanner(`${err?.title || 'Ошибка'}: ${err?.message || String(err)}`, true);
    } finally {
      setLobbyBusy(false);
    }
  }

  let _loopStarted = false;
  let _inputBound = false;

  function bindGameplayInput() {
    if (_inputBound) return;
    _inputBound = true;

    const ruMap = { ц: 'w', ф: 'a', ы: 's', в: 'd', у: 'e', а: 'f', й: 'q', к: 'r', е: 't', п: 'g', м: 'v', и: 'b', з: 'p', щ: 'o', ш: 'i', н: 'y', г: 'u', я: 'z', ч: 'x', с: 'c' };
    const arrowMap = { ArrowLeft: 'arrowleft', ArrowRight: 'arrowright', ArrowUp: 'arrowup', ArrowDown: 'arrowdown' };

    window.addEventListener('keydown', (e) => {
      if (['TEXTAREA', 'INPUT', 'SELECT'].includes(e.target?.tagName) && e.key !== 'Escape') return;
      if (typeof GameUI !== 'undefined') {
        if (GameUI.isOpen?.() && (e.key === 'Escape' || e.key === 'Enter')) {
          e.preventDefault();
          GameUI.close();
          return;
        }
        if (GameUI.blocking?.()) return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.code === 'KeyW' || e.key?.toLowerCase() === 'w')) {
        e.preventDefault();
      }
      if (typeof Viewport === 'undefined' || Viewport.mode !== 'play') {
        if (e.key === 'Escape') {
          const contModal = document.getElementById('sg-continue-modal');
          if (contModal) {
            e.preventDefault();
            closeContinueModal();
            return;
          }
          const donateModal = document.getElementById('sg-donate-modal');
          if (donateModal) {
            e.preventDefault();
            closeDonateModal();
            return;
          }
          if (typeof GameMenu !== 'undefined' && GameMenu.isAnyPanelOpen?.()) {
            e.preventDefault();
            GameMenu.closeAll();
          }
        }
        return;
      }

      if (typeof Coop !== 'undefined' && Coop.active && Coop.handlePlayKeyDown?.(e)) return;
      if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.isBlocking?.()) return;
      if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.isBlocking?.()) return;
      if (typeof CoalEvents !== 'undefined') {
        if (CoalEvents.onKeyDown && CoalEvents.onKeyDown(e)) return;
        if (CoalEvents.isBlocking && CoalEvents.isBlocking()) {
          if (e.key === 'Escape') e.preventDefault();
          return;
        }
      }
      if (e.code === 'Tab' || e.key === 'Tab') {
        e.preventDefault();
        if (typeof GameMenu !== 'undefined') {
          if (GameMenu.toggleMenu) GameMenu.toggleMenu();
          else if (GameMenu.toggleDropdown) GameMenu.toggleDropdown();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (typeof GameMenu !== 'undefined') {
          if (GameMenu.isAnyPanelOpen?.()) GameMenu.closeAll();
          else if (GameMenu.toggleMenu) GameMenu.toggleMenu();
          else if (GameMenu.toggleDropdown) GameMenu.toggleDropdown();
          return;
        }
        window.stopPlay?.();
        return;
      }
      if (e.key === 'F11') {
        e.preventDefault();
        try {
          if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
          else document.exitFullscreen?.();
        } catch (_) {}
        return;
      }
      if (Viewport.isInputLocked?.()) {
        e.preventDefault();
        return;
      }
      const num = parseInt(e.key, 10);
      if (!isNaN(num) && num >= 1 && typeof ScriptEngine !== 'undefined' && num <= ScriptEngine.inventory.length) {
        ScriptEngine.activeSlotIdx = ScriptEngine.activeSlotIdx === num - 1 ? -1 : num - 1;
        return;
      }
      if (e.code === 'Space' || arrowMap[e.key]) e.preventDefault();
      const rawK = String(e.key || '').toLowerCase();
      const codeKey = e.code === 'Space' ? 'space' : (e.code === 'Enter' ? 'enter' : (arrowMap[e.key] || (/^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : '')));
      const k = ruMap[rawK] || arrowMap[e.key] || (rawK.length === 1 ? rawK : codeKey) || codeKey;
      if (k && (!e.repeat || k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow') || k === 'space')) {
        Viewport.play.keys[k] = true;
      }
      if (e.code === 'Space') Viewport.play.keys.space = true;
      if (k && !e.repeat && typeof ScriptEngine !== 'undefined' && ScriptEngine.fireKeyEvent) {
        ScriptEngine.fireKeyEvent('pressed', k);
      }
      if (k === 'f' && !e.repeat) Viewport.toggleFlashlight?.();
    });

    window.addEventListener('keyup', (e) => {
      if (typeof Viewport === 'undefined') return;
      if (e.code === 'Space') {
        Viewport.spaceDown = false;
        if (Viewport.play?.keys) Viewport.play.keys.space = false;
      }
      const rawK = String(e.key || '').toLowerCase();
      const codeKey = e.code === 'Space' ? 'space' : (e.code === 'Enter' ? 'enter' : (arrowMap[e.key] || (/^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : '')));
      const k = ruMap[rawK] || arrowMap[e.key] || (rawK.length === 1 ? rawK : codeKey) || codeKey;
      if (k && Viewport.play?.keys) Viewport.play.keys[k] = false;
      if (codeKey && Viewport.play?.keys) Viewport.play.keys[codeKey] = false;
      if (Viewport.mode === 'play' && k && typeof ScriptEngine !== 'undefined' && ScriptEngine.fireKeyEvent) {
        ScriptEngine.fireKeyEvent('released', k);
      }
    });

    window.addEventListener('blur', () => {
      if (typeof Viewport !== 'undefined' && Viewport.play?.keys) {
        const ks = Viewport.play.keys;
        for (const key in ks) ks[key] = false;
      }
    });

    const syncViewportWrap = () => {
      const wrap = document.getElementById('viewport-wrap');
      const vv = window.visualViewport;
      if (wrap && vv && vv.height > 120) {
        wrap.style.height = `${Math.round(vv.height)}px`;
        wrap.style.top = `${Math.max(0, Math.round(vv.offsetTop || 0))}px`;
      } else if (wrap) {
        wrap.style.height = '';
        wrap.style.top = '';
      }
      if (typeof Viewport !== 'undefined') {
        Viewport.resize?.();
        if (Viewport.mode !== 'play') Viewport.render?.();
      }
    };
    window.addEventListener('resize', syncViewportWrap);
    window.addEventListener('orientationchange', () => setTimeout(syncViewportWrap, 80));
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewportWrap);
      window.visualViewport.addEventListener('scroll', syncViewportWrap);
    }
    syncViewportWrap();
  }

  function startGameLoop() {
    if (_loopStarted) return;
    _loopStarted = true;
    let last = performance.now();
    function frame(t) {
      requestAnimationFrame(frame);
      const dt = Math.min(Math.max(0, (t - last) / 1000), 0.1);
      last = t;
      if (typeof Viewport !== 'undefined' && Viewport.mode === 'play') {
        Viewport.update?.(dt);
        Viewport.render?.();
      }
    }
    requestAnimationFrame(frame);
  }

  async function bootStandalone() {
    document.body.classList.add('standalone-game-mode');
    installRuntimeShims();

    try {
      try {
        const cfg = await loadJson('./config.json');
        if (cfg && typeof cfg === 'object') _config = { ..._config, ...cfg };
      } catch (_) {}

      if (_config.title) document.title = _config.title;

      updateLoaderProgress('Загрузка данных игры...', 0, 0, false);
      const rawGameData = await loadTextWithProgress('./game.data.json', (loaded, total, isComp) => {
        updateLoaderProgress('Загрузка данных игры...', loaded, total, isComp);
      });
      updateLoaderProgress('Подготовка мира...', null, 0, false);
      await new Promise((r) => setTimeout(r, 16));
      let data = null;
      try {
        data = JSON.parse(rawGameData);
      } catch (_) {
        throw new Error('Файл game.data.json повреждён или загрузился не полностью.');
      }
      if (!data || typeof data !== 'object') {
        throw new Error('game.data.json is empty or invalid.');
      }
      _pristineGameDataJson = rawGameData;

      if (typeof Level !== 'undefined') {
        Level.data = data;
        Level._objMapSrc = null;
        Level._objMap = null;
        Level._objMapLen = -1;
        if (typeof Level.migrate === 'function') Level.migrate();
        if (typeof Level._bindLevelAccessors === 'function') Level._bindLevelAccessors();
        _capturePristineLevelsIndex();
        switchToStartLevel();
      }

      if (typeof GameMenu !== 'undefined') {
        GameMenu.ensureDom?.();
      }
      if (typeof Viewport !== 'undefined') {
        Viewport.init?.();
        const spawn = (typeof Level !== 'undefined' && Level.data?.objects)
          ? Level.data.objects.find(o => o && (o.type === 'playerSpawn' || o.type === 'spawn'))
          : null;
        if (spawn && Viewport.cam) {
          Viewport.cam.x = spawn.x || 0;
          Viewport.cam.y = spawn.y || 0;
        }
        Viewport.resize?.();
        Viewport.render?.();
      }

      if (typeof window.hydrateIcons === 'function') {
        window.hydrateIcons(document.body);
      }

      hideLoader();
      bindGameplayInput();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) saveSoloProgress(true);
      });
      window.addEventListener('pagehide', () => saveSoloProgress(true));
      window.addEventListener('beforeunload', () => saveSoloProgress(true));
      startGameLoop();
      showLobbyScreen();
    } catch (err) {
      console.error('[StandaloneBoot]', err);
      showLoadError(err?.message || String(err));
    }
  }

  // ---------- Hidden solo developer panel (console command: dev()) ----------
  let _devPanelEl = null;
  let _devPanelVisible = false;
  let _devSpeedMult = 1;
  let _devLastLvlId = null;
  let _devLastInvSig = '';

  function _isCoopActive() {
    return typeof Coop !== 'undefined' && !!(Coop.active || Coop.netMode);
  }

  function _getBaseWalkSpeed() {
    return (typeof Level !== 'undefined' && Number(Level.data?.player?.walkSpeed)) || 185;
  }

  function _applyDevSpeed() {
    if (_isCoopActive()) return;
    if (typeof Viewport !== 'undefined' && Viewport.play) {
      Viewport.play.speed = Math.round(_getBaseWalkSpeed() * _devSpeedMult);
    }
    if (_devPanelEl) {
      const valEl = _devPanelEl.querySelector('#sg-dev-speed-val');
      const slider = _devPanelEl.querySelector('#sg-dev-speed-slider');
      if (valEl) valEl.textContent = `${_devSpeedMult.toFixed(_devSpeedMult % 1 === 0 ? 0 : 2).replace(/\.?0+$/, '')}× (${Math.round(_getBaseWalkSpeed() * _devSpeedMult)})`;
      if (slider) slider.value = String(_devSpeedMult);
      _devPanelEl.querySelectorAll('.sg-dev-chip').forEach((ch) => {
        ch.classList.toggle('is-active', Math.abs(Number(ch.dataset.mult) - _devSpeedMult) < 0.01);
      });
    }
  }

  function _renderDevLevels() {
    if (!_devPanelEl || typeof Level === 'undefined' || !Level.data?.levels) return;
    const list = _devPanelEl.querySelector('#sg-dev-levels');
    if (!list) return;
    list.innerHTML = '';
    const curId = Level.data.currentLevelId;
    const entries = Object.values(Level.data.levels).filter(Boolean);
    entries.forEach((lvl) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sg-dev-lvl' + (lvl.id === curId ? ' is-current' : '');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = lvl.name || lvl.id;
      const tagSpan = document.createElement('span');
      tagSpan.className = 'sg-dev-lvl-tag';
      tagSpan.textContent = lvl.viewMode === 'side' ? 'SIDE' : 'TOP';
      btn.append(nameSpan, tagSpan);
      btn.onclick = () => {
        btn.blur();
        if (_isCoopActive()) {
          _closeDevPanelForCoop();
          return;
        }
        const targetName = lvl.name || lvl.id;
        if (typeof Viewport !== 'undefined' && Viewport.mode === 'play' && typeof Viewport.startLevelTransition === 'function') {
          Viewport.startLevelTransition(targetName, false);
        } else {
          launchSolo();
          setTimeout(() => {
            if (!_isCoopActive() && typeof Viewport !== 'undefined' && typeof Viewport.startLevelTransition === 'function') {
              Viewport.startLevelTransition(targetName, false);
            }
          }, 80);
        }
        setTimeout(() => {
          _applyDevSpeed();
          _renderDevLevels();
        }, 180);
      };
      list.appendChild(btn);
    });
  }

  function _getDevItemAddKey(def) {
    if (!def) return null;
    if (def.name && typeof ItemDefs !== 'undefined' && ItemDefs.find?.(def.name)?.id === def.id) {
      return def.name;
    }
    return def.id || def.name || null;
  }

  function _countDevItem(def) {
    if (!def || typeof ScriptEngine === 'undefined' || !Array.isArray(ScriptEngine.inventory)) return 0;
    let count = 0;
    for (let i = 0; i < ScriptEngine.inventory.length; i++) {
      const it = ScriptEngine.inventory[i];
      if (!it) continue;
      if (it.itemId === def.id || it.id === def.id || (def.name && (it.id === def.name || it.name === def.name))) count++;
    }
    return count;
  }

  function _getDevInvSig() {
    if (typeof ScriptEngine === 'undefined' || !Array.isArray(ScriptEngine.inventory)) return '';
    return ScriptEngine.inventory.map(it => `${it?.itemId || ''}:${it?.id || ''}`).join('|');
  }

  function _giveDevItem(def) {
    if (_isCoopActive()) {
      _closeDevPanelForCoop();
      return;
    }
    const key = _getDevItemAddKey(def);
    if (!key || typeof ScriptEngine === 'undefined' || typeof ScriptEngine.addItem !== 'function') return;
    const doAdd = () => {
      if (_isCoopActive()) {
        _closeDevPanelForCoop();
        return;
      }
      ScriptEngine.addItem(key);
      _devLastInvSig = _getDevInvSig();
      _renderDevItems();
    };
    if (typeof Viewport !== 'undefined' && Viewport.mode === 'play' && ScriptEngine.running) {
      doAdd();
    } else {
      launchSolo();
      setTimeout(() => {
        if (!_isCoopActive() && ScriptEngine.running) doAdd();
      }, 120);
    }
  }

  function _renderDevItems() {
    if (!_devPanelEl || typeof Level === 'undefined') return;
    const list = _devPanelEl.querySelector('#sg-dev-items');
    if (!list) return;
    list.innerHTML = '';
    const entries = Object.values(Level.data?.items || {}).filter(Boolean);
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'sg-dev-empty';
      empty.textContent = 'Предметов нет';
      list.appendChild(empty);
      return;
    }
    entries.forEach((def) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sg-dev-item';
      const disp = String(def.displayName || '').trim();
      const mainText = disp || def.name || def.id;

      const mainWrap = document.createElement('span');
      mainWrap.className = 'sg-dev-item-main';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'sg-dev-item-name';
      nameSpan.textContent = mainText;
      mainWrap.appendChild(nameSpan);

      if (disp && def.name && disp !== def.name) {
        const idSpan = document.createElement('span');
        idSpan.className = 'sg-dev-item-id';
        idSpan.textContent = def.name;
        mainWrap.appendChild(idSpan);
      }

      const cnt = _countDevItem(def);
      const badge = document.createElement('span');
      badge.className = 'sg-dev-item-cnt' + (cnt > 0 ? ' has-item' : '');
      badge.textContent = cnt > 0 ? `×${cnt}` : '+';

      btn.append(mainWrap, badge);
      btn.title = `Выдать: ${mainText}${def.name && disp !== def.name ? ` (${def.name})` : ''}`;
      btn.onclick = () => {
        btn.blur();
        _giveDevItem(def);
      };
      list.appendChild(btn);
    });
  }

  function _ensureDevPanel() {
    if (_devPanelEl) return _devPanelEl;
    const el = document.createElement('div');
    el.id = 'sg-dev-panel';
    el.className = 'sg-dev-panel hidden';

    const head = document.createElement('div');
    head.className = 'sg-dev-head';
    const title = document.createElement('span');
    title.textContent = 'DEV · SOLO';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sg-dev-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Закрыть';
    closeBtn.onclick = () => {
      closeBtn.blur();
      setDevPanelVisible(false);
    };
    head.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'sg-dev-body';

    const speedSec = document.createElement('div');
    speedSec.className = 'sg-dev-sec';
    const speedRow = document.createElement('div');
    speedRow.className = 'sg-dev-row';
    const speedLbl = document.createElement('span');
    speedLbl.textContent = 'Скорость';
    const speedVal = document.createElement('span');
    speedVal.id = 'sg-dev-speed-val';
    speedVal.className = 'sg-dev-val';
    speedRow.append(speedLbl, speedVal);

    const slider = document.createElement('input');
    slider.id = 'sg-dev-speed-slider';
    slider.type = 'range';
    slider.className = 'sg-dev-slider';
    slider.min = '0.5';
    slider.max = '6';
    slider.step = '0.25';
    slider.value = String(_devSpeedMult);
    slider.oninput = () => {
      _devSpeedMult = Math.max(0.25, Math.min(8, Number(slider.value) || 1));
      _applyDevSpeed();
    };
    slider.onchange = () => slider.blur();

    const presets = document.createElement('div');
    presets.className = 'sg-dev-presets';
    [1, 1.5, 2, 3, 5].forEach((m) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'sg-dev-chip';
      chip.dataset.mult = String(m);
      chip.textContent = `${m}×`;
      chip.onclick = () => {
        chip.blur();
        _devSpeedMult = m;
        _applyDevSpeed();
      };
      presets.appendChild(chip);
    });
    speedSec.append(speedRow, slider, presets);

    const lvlSec = document.createElement('div');
    lvlSec.className = 'sg-dev-sec';
    const lvlRow = document.createElement('div');
    lvlRow.className = 'sg-dev-row';
    const lvlLbl = document.createElement('span');
    lvlLbl.textContent = 'Уровни';
    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'sg-dev-btn';
    restartBtn.textContent = 'Рестарт';
    restartBtn.onclick = () => {
      restartBtn.blur();
      if (_isCoopActive()) { _closeDevPanelForCoop(); return; }
      const cur = typeof Level !== 'undefined' ? Level.getCurrentLevel?.() : null;
      if (cur && typeof Viewport !== 'undefined' && Viewport.mode === 'play') {
        Viewport.startLevelTransition(cur.name || cur.id, false);
        setTimeout(() => {
          _applyDevSpeed();
          _renderDevLevels();
        }, 180);
      }
    };
    lvlRow.append(lvlLbl, restartBtn);

    const lvlList = document.createElement('div');
    lvlList.id = 'sg-dev-levels';
    lvlList.className = 'sg-dev-levels';
    lvlSec.append(lvlRow, lvlList);

    const itemSec = document.createElement('div');
    itemSec.className = 'sg-dev-sec';
    const itemRow = document.createElement('div');
    itemRow.className = 'sg-dev-row';
    const itemLbl = document.createElement('span');
    itemLbl.textContent = 'Предметы';
    const clearInvBtn = document.createElement('button');
    clearInvBtn.type = 'button';
    clearInvBtn.className = 'sg-dev-btn';
    clearInvBtn.textContent = 'Очистить';
    clearInvBtn.onclick = () => {
      clearInvBtn.blur();
      if (_isCoopActive()) { _closeDevPanelForCoop(); return; }
      if (typeof ScriptEngine !== 'undefined' && Array.isArray(ScriptEngine.inventory)) {
        ScriptEngine.inventory.length = 0;
        ScriptEngine.activeSlotIdx = -1;
        _devLastInvSig = '';
        _renderDevItems();
      }
    };
    itemRow.append(itemLbl, clearInvBtn);

    const itemList = document.createElement('div');
    itemList.id = 'sg-dev-items';
    itemList.className = 'sg-dev-items';
    itemSec.append(itemRow, itemList);

    const retroSec = document.createElement('div');
    retroSec.className = 'sg-dev-sec';
    const retroRow = document.createElement('div');
    retroRow.className = 'sg-dev-row';
    const retroLbl = document.createElement('span');
    retroLbl.textContent = 'Терминал';
    const retroState = document.createElement('span');
    retroState.id = 'sg-dev-retro-state';
    retroState.className = 'sg-dev-state';
    retroRow.append(retroLbl, retroState);
    const retroBtn = document.createElement('button');
    retroBtn.id = 'sg-dev-retro-pass';
    retroBtn.type = 'button';
    retroBtn.className = 'sg-dev-btn sg-dev-btn-wide';
    retroBtn.textContent = 'Пройти мини-игру';
    retroBtn.onclick = () => {
      retroBtn.blur();
      if (_isCoopActive()) { _closeDevPanelForCoop(); return; }
      if (typeof RetroMinigameUI !== 'undefined' && typeof RetroMinigameUI.completeCurrent === 'function') {
        RetroMinigameUI.completeCurrent();
      }
      _syncDevRetroBtn();
    };
    retroSec.append(retroRow, retroBtn);

    body.append(speedSec, retroSec, itemSec, lvlSec);
    el.append(head, body);
    document.body.appendChild(el);
    _devPanelEl = el;
    _applyDevSpeed();
    _syncDevRetroBtn();
    _renderDevItems();
    _renderDevLevels();
    return el;
  }

  function _syncDevRetroBtn() {
    if (!_devPanelEl) return;
    const btn = _devPanelEl.querySelector('#sg-dev-retro-pass');
    const st = _devPanelEl.querySelector('#sg-dev-retro-state');
    const isActive = !_isCoopActive()
      && typeof RetroMinigameUI !== 'undefined'
      && !!RetroMinigameUI.active
      && RetroMinigameUI.phase !== 'outro';
    if (btn) {
      btn.disabled = !isActive;
      btn.classList.toggle('is-ready', isActive);
    }
    if (st) {
      st.textContent = isActive ? 'активен' : 'не запущен';
      st.classList.toggle('is-ready', isActive);
    }
  }

  function _closeDevPanelForCoop() {
    _devSpeedMult = 1;
    setDevPanelVisible(false);
  }

  function setDevPanelVisible(show) {
    if (show && _isCoopActive()) {
      console.warn('Dev panel is available in solo mode only.');
      return false;
    }
    _devPanelVisible = !!show;
    const el = _ensureDevPanel();
    el.classList.toggle('hidden', !_devPanelVisible);
    if (_devPanelVisible) {
      _devLastInvSig = _getDevInvSig();
      _applyDevSpeed();
      _syncDevRetroBtn();
      _renderDevItems();
      _renderDevLevels();
    }
    return _devPanelVisible;
  }

  // Re-sync dev level highlight, inventory counts, speed multiplier & solo autosave
  let _soloAutoSaveTick = 0;
  setInterval(() => {
    if (_isCoopActive()) {
      if (_devPanelVisible || _devSpeedMult !== 1) _closeDevPanelForCoop();
      return;
    }
    _soloAutoSaveTick++;
    if (_soloAutoSaveTick >= 6) {
      _soloAutoSaveTick = 0;
      saveSoloProgress(false);
    }
    const curId = (typeof Level !== 'undefined' && Level.data) ? Level.data.currentLevelId : null;
    if (curId && curId !== _devLastLvlId) {
      _devLastLvlId = curId;
      if (_devSpeedMult !== 1) _applyDevSpeed();
      if (_devPanelVisible) _renderDevLevels();
    }
    if (_devPanelVisible) {
      _syncDevRetroBtn();
      const invSig = _getDevInvSig();
      if (invSig !== _devLastInvSig) {
        _devLastInvSig = invSig;
        _renderDevItems();
      }
    }
  }, 400);

  window.dev = (force) => {
    const next = typeof force === 'boolean' ? force : !_devPanelVisible;
    return setDevPanelVisible(next);
  };

  window.StandaloneGame = {
    getConfig: () => ({ ..._config }),
    showLobby: showLobbyScreen,
    syncMenuMusicVolume,
    unlockMobileAudio,
    onSubpanelOpen: () => setSubpanelOpen(true),
    onSubpanelClose: () => {
      if (!document.getElementById('sg-donate-modal') && !document.getElementById('sg-continue-modal')) {
        setSubpanelOpen(false);
      }
    },
    launchSolo,
    launchCoopHost,
    launchCoopJoin,
    toggleDevPanel: (force) => window.dev(force),
    canSaveSoloNow: _isSoloSaveSafeNow,
    saveBeforeExit: () => saveSoloProgress(true),
    scheduleSoloSave,
    clearSoloSave,
    hasSoloSave: () => !!loadSoloSave()
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootStandalone);
  } else {
    bootStandalone();
  }
})();
