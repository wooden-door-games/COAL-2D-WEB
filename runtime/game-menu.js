// game-menu.js
// In-game top-left hamburger menu (Dark preset style, Russian UI):
// - Скин (live skin switching without pausing, with transformation animation)
// - Достижения (progress counter, scrollable tiles, checkmark & strikethrough, reset confirmation)
// - Настройки (Character / SFX / Music volume + Control Mode + Walk Algorithm)
// - Чат (live toggle in Co-op, disabled in Solo)

(function () {
  const PREFS_KEY = 'coal2d_ingame_prefs_v1';
  const ACH_KEY_PREFIX = 'coal2d_achievements_v1';

  const DEFAULT_PREFS = {
    characterVol: 1.0,
    sfxVol: 1.0,
    musicVol: 1.0,
    gamma: 100,
    gfxPreset: 'high',
    gfxShadows: true,
    gfxBloom: true,
    gfxPostFx: true,
    gfxColorFilter: true,
    gfxLightingScale: 1,
    controlMode: 'hybrid',
    walkAlgorithm: 'advanced'
  };

  const GFX_PRESETS = {
    high: { shadows: true, bloom: true, postFx: true, colorFilter: true, lightingScale: 1 },
    medium: { shadows: true, bloom: false, postFx: true, colorFilter: true, lightingScale: 0.65 },
    low: { shadows: false, bloom: false, postFx: false, colorFilter: false, lightingScale: 0.45 }
  };

  const CONTROL_LABELS = {
    'keyboard': 'Клавиатура',
    'point-and-click': 'Мышь',
    'hybrid': 'Клавиатура и мышь'
  };

  const ALGO_LABELS = {
    'advanced': 'Умный',
    'legacy': 'Классический'
  };

  const GameAchievements = {
    _cache: new Map(),
    _spoilersRevealed: false,
    _storageWritable: true,

    _resolvePlayerId(playerRef) {
      const coopOn = (typeof Coop !== 'undefined' && Coop.active);
      if (!coopOn) return 'solo';
      const ref = (playerRef && typeof playerRef === 'object' && playerRef.__isLuaTable && playerRef.__map)
        ? playerRef.__map
        : playerRef;
      if (ref && typeof ref === 'object') {
        if (typeof ref.id === 'string' && ref.id) return ref.id;
        if (typeof ref.playerId === 'string' && ref.playerId) return ref.playerId;
      }
      if (typeof ref === 'string' && ref.trim()) return ref.trim();
      return (typeof Coop.getContextPlayerId === 'function' ? Coop.getContextPlayerId() : null) || Coop.activePlayerId || 'host';
    },

    _storageKey(playerId) {
      return playerId && playerId !== 'solo' ? `${ACH_KEY_PREFIX}_${playerId}` : ACH_KEY_PREFIX;
    },

    _syncFromStorage() {
      if (!this._storageWritable) return;
      try {
        // Test readability without throwing away in-memory state if storage is unavailable
        void localStorage.getItem(ACH_KEY_PREFIX);
        this._cache.clear();
      } catch (_) {}
    },

    _loadSet(playerId) {
      const pid = this._resolvePlayerId(playerId);
      if (this._cache.has(pid)) return this._cache.get(pid);
      const set = new Set();
      try {
        const raw = localStorage.getItem(this._storageKey(pid));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) parsed.forEach(id => { if (typeof id === 'string' && id) set.add(id); });
        }
      } catch (_) {}
      this._cache.set(pid, set);
      return set;
    },

    _saveSet(playerId, set) {
      const pid = this._resolvePlayerId(playerId);
      try {
        localStorage.setItem(this._storageKey(pid), JSON.stringify(Array.from(set)));
        this._storageWritable = true;
      } catch (err) {
        this._storageWritable = false;
        try { console.warn('[Achievements] Failed to save to localStorage:', err?.message || err); } catch (_) {}
      }
    },

    getAll() {
      const list = (typeof Level !== 'undefined' && Array.isArray(Level.data?.achievements)) ? Level.data.achievements : [];
      return list.filter(a => a && typeof a.id === 'string' && a.id.trim());
    },

    getById(id) {
      const needle = String(id || '').trim();
      if (!needle) return null;
      return this.getAll().find(a => a.id === needle) || null;
    },

    resolveAchievement(idOrName) {
      const needle = String(idOrName || '').trim();
      if (!needle) return null;
      const all = this.getAll();
      const exactId = all.find(a => a.id === needle);
      if (exactId) return exactId;
      const lower = needle.toLowerCase();
      const ciId = all.find(a => a.id.toLowerCase() === lower);
      if (ciId) return ciId;
      const ciName = all.find(a => typeof a.name === 'string' && a.name.trim().toLowerCase() === lower);
      if (ciName) return ciName;
      return null;
    },

    has(id, playerRef = null) {
      const needle = String(id || '').trim();
      if (!needle) return false;
      const def = this.resolveAchievement(needle);
      const set = this._loadSet(playerRef);
      if (def) return set.has(def.id);
      return set.has(needle);
    },

    award(id, playerRef = null) {
      const needle = String(id || '').trim();
      if (!needle) return false;
      const def = this.resolveAchievement(needle);
      if (!def) {
        try {
          if (typeof ScriptEngine !== 'undefined' && typeof ScriptEngine.log === 'function') {
            ScriptEngine.log(`Achievements: unknown achievement "${needle}" (check Technical ID in Explorer > Achievements)`, 'warn', 'Achievements');
          } else {
            console.warn(`[Achievements] Unknown achievement "${needle}"`);
          }
        } catch (_) {}
      }
      const canonicalId = def ? def.id : needle;
      const pid = this._resolvePlayerId(playerRef);
      const set = this._loadSet(pid);
      if (set.has(canonicalId)) return false;
      set.add(canonicalId);
      this._saveSet(pid, set);
      if (typeof GameMenu !== 'undefined') {
        GameMenu._showAchievementToast(def || { id: needle, name: needle }, pid);
        if (GameMenu._activePanel === 'achievements') GameMenu._renderAchievementsPanel();
      }
      return true;
    },

    awardAll(id) {
      const needle = String(id || '').trim();
      if (!needle) return false;
      let awardedAny = false;
      if (typeof Coop !== 'undefined' && Coop.active && Coop.players && Coop.players.size > 0) {
        Coop.players.forEach((rec, pid) => {
          if (rec && rec.connected !== false) {
            if (this.award(needle, pid)) awardedAny = true;
          }
        });
      } else {
        awardedAny = this.award(needle, 'solo');
      }
      return awardedAny;
    },

    reset(playerRef = null) {
      const pid = this._resolvePlayerId(playerRef);
      const existing = this._cache.get(pid);
      if (existing && typeof existing.clear === 'function') existing.clear();
      this._cache.set(pid, new Set());
      try { localStorage.removeItem(this._storageKey(pid)); } catch (_) {}
      if (typeof GameMenu !== 'undefined' && GameMenu._activePanel === 'achievements') {
        GameMenu._renderAchievementsPanel();
      }
      return true;
    }
  };
  window.GameAchievements = GameAchievements;

  const GameMenu = {
    _root: null,
    _dropdown: null,
    _panel: null,
    _toastLayer: null,
    _activeToasts: [],
    _lastToastSoundAt: 0,
    _activePanel: null, // null | 'skins' | 'settings' | 'achievements'
    _menuOpen: false,
    _prefs: null,

    _loadPrefs() {
      if (this._prefs) return this._prefs;
      let loaded = {};
      try {
        loaded = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
      } catch (_) {}
      const rawGamma = Number(loaded.gamma);
      const rawScale = Number(loaded.gfxLightingScale);
      const validScale = (rawScale === 1 || rawScale === 0.65 || rawScale === 0.45) ? rawScale : DEFAULT_PREFS.gfxLightingScale;
      const validPreset = (loaded.gfxPreset === 'high' || loaded.gfxPreset === 'medium' || loaded.gfxPreset === 'low' || loaded.gfxPreset === 'custom')
        ? loaded.gfxPreset
        : DEFAULT_PREFS.gfxPreset;
      this._prefs = {
        characterVol: clamp01(loaded.characterVol ?? DEFAULT_PREFS.characterVol),
        sfxVol: clamp01(loaded.sfxVol ?? DEFAULT_PREFS.sfxVol),
        musicVol: clamp01(loaded.musicVol ?? DEFAULT_PREFS.musicVol),
        gamma: Number.isFinite(rawGamma) ? Math.max(100, Math.min(180, Math.round(rawGamma))) : DEFAULT_PREFS.gamma,
        gfxPreset: validPreset,
        gfxShadows: typeof loaded.gfxShadows === 'boolean' ? loaded.gfxShadows : DEFAULT_PREFS.gfxShadows,
        gfxBloom: typeof loaded.gfxBloom === 'boolean' ? loaded.gfxBloom : DEFAULT_PREFS.gfxBloom,
        gfxPostFx: typeof loaded.gfxPostFx === 'boolean' ? loaded.gfxPostFx : DEFAULT_PREFS.gfxPostFx,
        gfxColorFilter: typeof loaded.gfxColorFilter === 'boolean' ? loaded.gfxColorFilter : DEFAULT_PREFS.gfxColorFilter,
        gfxLightingScale: validScale,
        controlMode: (loaded.controlMode === 'keyboard' || loaded.controlMode === 'point-and-click' || loaded.controlMode === 'hybrid')
          ? loaded.controlMode : DEFAULT_PREFS.controlMode,
        walkAlgorithm: (loaded.walkAlgorithm === 'legacy' || loaded.walkAlgorithm === 'advanced')
          ? loaded.walkAlgorithm : DEFAULT_PREFS.walkAlgorithm
      };
      return this._prefs;
    },

    _savePrefs() {
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(this._loadPrefs()));
      } catch (_) {}
    },

    getGamma() {
      const p = this._loadPrefs();
      const g = Number(p.gamma);
      return Number.isFinite(g) ? Math.max(100, Math.min(180, g)) : 100;
    },

    getGraphicsSettings() {
      const p = this._loadPrefs();
      return {
        preset: p.gfxPreset,
        shadows: p.gfxShadows !== false,
        bloom: p.gfxBloom !== false,
        postFx: p.gfxPostFx !== false,
        colorFilter: p.gfxColorFilter !== false,
        lightingScale: (p.gfxLightingScale === 1 || p.gfxLightingScale === 0.65 || p.gfxLightingScale === 0.45) ? p.gfxLightingScale : 1
      };
    },

    _detectGfxPreset(p) {
      for (const key of ['high', 'medium', 'low']) {
        const ref = GFX_PRESETS[key];
        if ((p.gfxShadows !== false) === ref.shadows
          && (p.gfxBloom !== false) === ref.bloom
          && (p.gfxPostFx !== false) === ref.postFx
          && (p.gfxColorFilter !== false) === ref.colorFilter
          && Number(p.gfxLightingScale) === ref.lightingScale) {
          return key;
        }
      }
      return 'custom';
    },

    _applyGraphicsChange() {
      if (typeof FX !== 'undefined') {
        FX._wallShadowCache = new WeakMap();
      }
      if (typeof Viewport !== 'undefined') {
        Viewport._cachedFilter = null;
        Viewport._clearRenderBatches?.();
        if (Viewport.mode === 'play' && Viewport.render) Viewport.render();
      }
    },

    getVolumes() {
      const p = this._loadPrefs();
      const hasMenuMusic = !!(typeof window !== 'undefined' && window.StandaloneGame?.getConfig?.()?.menuMusicTrack);
      return {
        character: p.characterVol,
        sfx: this.hasAudioFolder('sfx') ? p.sfxVol : 1.0,
        music: (this.hasAudioFolder('soundtracks') || hasMenuMusic) ? p.musicVol : 1.0,
        rawSfx: p.sfxVol,
        rawMusic: p.musicVol
      };
    },

    hasAudioFolder(folderName) {
      if (typeof Level === 'undefined') return false;
      const target = String(folderName || '').trim().toLowerCase();
      if (!target) return false;
      if (target === 'soundtracks' && (Level.data?.soundtracksSettings?.tracks?.length || 0) > 0) {
        return true;
      }
      if (!Level.allFolders) return false;
      return Level.allFolders().some(f => f && f.space === 'audio' && String(f.name || '').trim().toLowerCase() === target);
    },

    getAudioCategory(assetOrId) {
      if (!assetOrId) return 'other';
      if (assetOrId === '__builtin_sfx__') return 'sfx';
      if (typeof Level === 'undefined' || !Level.data) return 'other';
      if (typeof assetOrId === 'object' && assetOrId.isSoundtrackService) return 'music';
      const ostTracks = Array.isArray(Level.data.soundtracksSettings?.tracks) ? Level.data.soundtracksSettings.tracks : [];
      if (typeof assetOrId === 'string' && ostTracks.some(t => t && (t.id === assetOrId || t.name === assetOrId || t.fileName === assetOrId))) {
        return 'music';
      }
      const item = (typeof assetOrId === 'string')
        ? (Level.data.audio || []).find(a => a.id === assetOrId || a.name === assetOrId)
        : assetOrId;
      if (item && item.isSoundtrackService) return 'music';
      if (!item || !item.parent) return 'other';
      const all = Level.allFolders ? Level.allFolders().filter(f => f && f.space === 'audio') : [];
      const byId = new Map(all.map(f => [f.id, f]));
      let curId = item.parent;
      let guard = 0;
      while (curId && guard++ < 24) {
        const fld = byId.get(curId);
        if (!fld) break;
        const nm = String(fld.name || '').trim().toLowerCase();
        if (nm === 'soundtracks') return 'music';
        if (nm === 'sfx') return 'sfx';
        curId = fld.parent || null;
      }
      return 'other';
    },

    getAudioVolumeMultiplier(assetOrId) {
      const cat = this.getAudioCategory(assetOrId);
      const vols = this.getVolumes();
      if (cat === 'music') return vols.music;
      if (cat === 'sfx') return vols.sfx;
      return 1.0;
    },

    getDeveloperControlMode() {
      const v = (typeof Level !== 'undefined' && Level.data?.player?.controlMode) || 'user';
      return (v === 'keyboard' || v === 'point-and-click' || v === 'hybrid') ? v : 'user';
    },

    getDeveloperWalkAlgorithm() {
      const v = (typeof Level !== 'undefined' && Level.data?.player?.walkAlgorithm) || 'user';
      return (v === 'advanced' || v === 'legacy') ? v : 'user';
    },

    getEffectiveControlMode() {
      const dev = this.getDeveloperControlMode();
      if (dev !== 'user') return dev;
      return this._loadPrefs().controlMode;
    },

    getEffectiveWalkAlgorithm() {
      const dev = this.getDeveloperWalkAlgorithm();
      if (dev !== 'user') return dev;
      return this._loadPrefs().walkAlgorithm;
    },

    ensureDom() {
      if (this._root) return this._root;
      const host = document.getElementById('viewport-wrap') || document.body;
      const root = document.createElement('div');
      root.id = 'gm-root';
      root.className = 'gm-root hidden';
      root.innerHTML = `
        <div class="gm-topbar">
          <button type="button" class="gm-hamburger" aria-label="Меню" title="Меню">
            <span></span><span></span><span></span>
          </button>
          <button type="button" class="gm-chat-btn gm-disabled" data-gm="chat" disabled aria-disabled="true" aria-label="Чат" title="Чат">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
            <span class="gm-chat-dot hidden" data-gm-chat-badge></span>
          </button>
          <button type="button" class="gm-inv-btn hidden" data-gm="inventory" aria-label="Инвентарь" title="Инвентарь">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M6 7h12l1 13H5L6 7z"></path>
              <path d="M9 7V5a3 3 0 0 1 6 0v2"></path>
            </svg>
            <span class="gm-inv-dot hidden" data-gm-inv-dot></span>
          </button>
        </div>
        <div class="gm-dropdown hidden" role="menu">
          <button type="button" class="gm-menu-item" data-gm="skins">
            <span class="gm-mi-dot gm-dot-blue"></span>
            <span class="gm-mi-label">Скин</span>
          </button>
          <button type="button" class="gm-menu-item" data-gm="achievements">
            <span class="gm-mi-dot gm-dot-gold"></span>
            <span class="gm-mi-label">Достижения</span>
          </button>
          <button type="button" class="gm-menu-item" data-gm="settings">
            <span class="gm-mi-dot gm-dot-gray"></span>
            <span class="gm-mi-label">Настройки</span>
          </button>
          <button type="button" class="gm-menu-item gm-exit-item hidden" data-gm="exit-menu">
            <span class="gm-mi-dot gm-dot-red"></span>
            <span class="gm-mi-label">Выйти в меню</span>
          </button>
        </div>
        <div class="gm-panel hidden" role="dialog"></div>
        <div class="gm-exit-confirm hidden" role="dialog" aria-modal="true">
          <div class="gm-ach-confirm-card">
            <div class="gm-ach-confirm-title">Выйти в главное меню?</div>
            <div class="gm-ach-confirm-text">Внимание: текущий прогресс прохождения будет <b>утерян</b>! Вы уверены, что хотите выйти?</div>
            <div class="gm-ach-confirm-actions">
              <button type="button" class="gm-ach-cbtn cancel">Остаться</button>
              <button type="button" class="gm-ach-cbtn danger">Выйти</button>
            </div>
          </div>
        </div>
      `;

      // Prevent clicks inside menu from triggering canvas point-and-click movement
      ['mousedown', 'mouseup', 'click', 'wheel', 'touchstart', 'pointerdown'].forEach(ev => {
        root.addEventListener(ev, e => e.stopPropagation());
      });

      const burger = root.querySelector('.gm-hamburger');
      burger.onclick = () => this.toggleDropdown();

      root.querySelector('[data-gm="skins"]').onclick = () => this.openPanel('skins');
      root.querySelector('[data-gm="achievements"]').onclick = () => this.openPanel('achievements');
      root.querySelector('[data-gm="settings"]').onclick = () => this.openPanel('settings');
      root.querySelector('[data-gm="chat"]').onclick = () => {
        if (typeof Coop === 'undefined' || !Coop.active) return;
        this.closeAll();
        Coop.toggleChat(!Coop._chatOpen);
        this.syncChatButton();
      };
      const invBtn = root.querySelector('[data-gm="inventory"]');
      if (invBtn) {
        invBtn.onclick = () => {
          if (this._activePanel === 'inventory') this.closeAll();
          else this.openPanel('inventory');
        };
      }
      if (!this._outsideClickBound) {
        this._outsideClickBound = true;
        document.addEventListener('pointerdown', (e) => {
          if (this._activePanel !== 'inventory') return;
          if (this._root && this._root.contains(e.target)) return;
          this.closeAll();
        }, true);
        const onViewportResize = () => {
          if (this._activePanel === 'inventory') this._fitPanelToViewport();
        };
        window.addEventListener('resize', onViewportResize);
        if (window.visualViewport) window.visualViewport.addEventListener('resize', onViewportResize);
      }
      const exitConfirm = root.querySelector('.gm-exit-confirm');
      root.querySelector('[data-gm="exit-menu"]').onclick = () => {
        this._menuOpen = false;
        this._dropdown.classList.add('hidden');
        this._root.querySelector('.gm-hamburger')?.classList.remove('active');
        const txtEl = exitConfirm.querySelector('.gm-ach-confirm-text');
        const isStandaloneSolo = document.body.classList.contains('standalone-game-mode')
          && !(typeof Coop !== 'undefined' && (Coop.active || Coop.netMode))
          && typeof window.StandaloneGame?.saveBeforeExit === 'function';
        if (txtEl) {
          if (isStandaloneSolo) {
            const safe = window.StandaloneGame?.canSaveSoloNow?.();
            txtEl.innerHTML = safe
              ? 'Прогресс в соло <b>автоматически сохранится</b> — вы сможете продолжить с этого места. Выйти в меню?'
              : 'Сейчас идёт кат-сцена, погоня или мини-игра — сохранится только <b>последняя безопасная точка</b>. Выйти в меню?';
          } else {
            txtEl.innerHTML = 'Внимание: текущий прогресс прохождения будет <b>утерян</b>! Вы уверены, что хотите выйти?';
          }
        }
        exitConfirm.classList.remove('hidden');
      };
      exitConfirm.querySelector('.cancel').onclick = () => exitConfirm.classList.add('hidden');
      exitConfirm.querySelector('.danger').onclick = () => {
        exitConfirm.classList.add('hidden');
        this.closeAll();
        try { window.StandaloneGame?.saveBeforeExit?.(); } catch (_) {}
        if (typeof window.stopPlay === 'function') window.stopPlay();
      };

      host.appendChild(root);
      this._root = root;
      this._topbar = root.querySelector('.gm-topbar');
      this._dropdown = root.querySelector('.gm-dropdown');
      this._panel = root.querySelector('.gm-panel');
      this._exitConfirm = exitConfirm;
      this._ensureToastLayer();
      this.syncSplitSide();
      this.syncChatButton();
      this.syncInventoryButton();
      return root;
    },

    _ensureToastLayer() {
      if (this._toastLayer && document.body.contains(this._toastLayer)) return this._toastLayer;
      let layer = document.getElementById('gm-ach-toast-layer');
      if (!layer) {
        layer = document.createElement('div');
        layer.id = 'gm-ach-toast-layer';
        document.body.appendChild(layer);
      }
      this._toastLayer = layer;
      this._syncToastSplitSide();
      return layer;
    },

    _syncToastSplitSide() {
      if (!this._toastLayer) return;
      if (typeof Coop !== 'undefined' && (Coop.isSplitScreen ? Coop.isSplitScreen() : Coop.active)) {
        const isRight = Coop.activePlayerId && Coop.activePlayerId !== 'host';
        this._toastLayer.classList.toggle('coop-half-left', !isRight);
        this._toastLayer.classList.toggle('coop-half-right', !!isRight);
      } else {
        this._toastLayer.classList.remove('coop-half-left', 'coop-half-right');
      }
    },

    syncSplitSide() {
      if (this._root) {
        if (typeof Coop !== 'undefined' && (Coop.isSplitScreen ? Coop.isSplitScreen() : Coop.active)) {
          const isRight = Coop.activePlayerId && Coop.activePlayerId !== 'host';
          this._root.classList.toggle('coop-half-left', !isRight);
          this._root.classList.toggle('coop-half-right', !!isRight);
        } else {
          this._root.classList.remove('coop-half-left', 'coop-half-right');
        }
      }
      this._syncToastSplitSide();
      if (this._activePanel === 'achievements') this._renderAchievementsPanel();
    },

    syncChatButton() {
      if (!this._root) return;
      const btn = this._root.querySelector('[data-gm="chat"]');
      if (!btn) return;
      const badge = btn.querySelector('[data-gm-chat-badge]');
      const coopOn = typeof Coop !== 'undefined' && Coop.active;
      if (coopOn) {
        btn.disabled = false;
        btn.removeAttribute('aria-disabled');
        btn.classList.remove('gm-disabled');
        btn.classList.toggle('active', !!Coop._chatOpen);
        btn.title = Coop._chatOpen ? 'Скрыть чат' : 'Чат';
        const unread = !Coop._chatOpen ? (Coop._chatUnread || 0) : 0;
        if (badge) {
          badge.classList.toggle('hidden', unread <= 0);
        }
      } else {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.classList.add('gm-disabled');
        btn.classList.remove('active');
        btn.title = 'Чат (только в мультиплеере)';
        if (badge) badge.classList.add('hidden');
      }
    },

    _getInventorySig() {
      if (typeof ScriptEngine === 'undefined' || !Array.isArray(ScriptEngine.inventory)) return '-1|';
      return `${ScriptEngine.activeSlotIdx}|` + ScriptEngine.inventory.map(it => `${it?.itemId || ''}:${it?.id || ''}:${it?.on ? 1 : 0}`).join(',');
    },

    syncInventoryButton() {
      if (!this._root) return;
      const btn = this._root.querySelector('[data-gm="inventory"]');
      if (!btn) return;
      const isTouch = this._isTouchScreen();
      btn.classList.toggle('hidden', !isTouch);
      btn.classList.toggle('active', this._activePanel === 'inventory');
      const dot = btn.querySelector('[data-gm-inv-dot]');
      if (dot) {
        const inv = (typeof ScriptEngine !== 'undefined' && Array.isArray(ScriptEngine.inventory)) ? ScriptEngine.inventory : [];
        const activeIdx = (typeof ScriptEngine !== 'undefined') ? ScriptEngine.activeSlotIdx : -1;
        const eq = (activeIdx >= 0 && activeIdx < inv.length) ? inv[activeIdx] : null;
        dot.classList.toggle('hidden', !eq);
        dot.classList.toggle('is-on', !!(eq && eq.on));
      }
      if (this._activePanel === 'inventory') {
        const sig = this._getInventorySig();
        if (sig !== this._lastInvPanelSig) {
          this._renderInventoryPanel();
        }
      }
    },

    _playDefaultAchievementChime(volume) {
      const vol = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.9));
      if (vol <= 0.001) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const howlerCtx = (typeof Howler !== 'undefined' && Howler.ctx && Howler.ctx.state !== 'closed') ? Howler.ctx : null;
        const ctx = howlerCtx || this._achAudioCtx || (this._achAudioCtx = new AC());
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const notes = [
          { freq: 523.25, t: 0.0, d: 0.24, g: 0.18 },
          { freq: 659.25, t: 0.08, d: 0.28, g: 0.18 },
          { freq: 783.99, t: 0.17, d: 0.48, g: 0.22 }
        ];
        notes.forEach(n => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(n.freq, now + n.t);
          gain.gain.setValueAtTime(0.0001, now + n.t);
          gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, n.g * vol), now + n.t + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + n.t);
          osc.stop(now + n.t + n.d + 0.03);
        });
      } catch (_) {}
    },

    playAchievementSound(overrideSoundId, overrideVolume, isPreview = false) {
      const cfg = (typeof Level !== 'undefined' && Level.data?.achievementsSettings) ? Level.data.achievementsSettings : {};
      const soundId = (overrideSoundId !== undefined) ? overrideSoundId : cfg.toastSoundId;
      if (soundId === '__none__') return;
      const baseVol = (overrideVolume !== undefined) ? Number(overrideVolume) : (Number.isFinite(Number(cfg.toastSoundVolume)) ? Number(cfg.toastSoundVolume) : 0.9);
      const sfxMul = isPreview ? 1.0 : this.getVolumes().sfx;
      const finalVol = Math.max(0, Math.min(1, baseVol * sfxMul));
      if (finalVol <= 0.001) return;

      if (soundId && typeof Level !== 'undefined' && Array.isArray(Level.data?.audio)) {
        const asset = Level.data.audio.find(a => a && a.id === soundId);
        if (asset && asset.dataUrl && typeof Howl !== 'undefined') {
          try {
            const h = new Howl({
              src: [asset.dataUrl],
              volume: Math.max(0, Math.min(1, (asset.volume ?? 1) * finalVol)),
              rate: asset.playbackRate ?? 1,
              onend: () => { try { h.unload(); } catch (_) {} },
              onloaderror: () => { try { h.unload(); } catch (_) {} this._playDefaultAchievementChime(finalVol); }
            });
            h.play();
            return;
          } catch (_) {}
        }
      }
      this._playDefaultAchievementChime(finalVol);
    },

    previewAchievementSound(soundId, volume) {
      this.playAchievementSound(soundId, volume, true);
    },

    _removeToastRecord(rec) {
      if (!rec) return;
      if (rec.showTimer) { clearTimeout(rec.showTimer); rec.showTimer = null; }
      if (rec.hideTimer) { clearTimeout(rec.hideTimer); rec.hideTimer = null; }
      if (rec.el && rec.el.parentNode) rec.el.parentNode.removeChild(rec.el);
      const idx = this._activeToasts.indexOf(rec);
      if (idx >= 0) this._activeToasts.splice(idx, 1);
    },

    _clearAllToasts() {
      while (this._activeToasts.length) {
        this._removeToastRecord(this._activeToasts[0]);
      }
      if (this._toastLayer) this._toastLayer.innerHTML = '';
    },

    _showAchievementToast(def, pid) {
      const layer = this._ensureToastLayer();
      if (!layer) return;
      const activePid = (typeof Coop !== 'undefined' && Coop.active) ? (Coop.activePlayerId || 'host') : 'solo';
      if (pid && pid !== 'solo' && activePid !== 'solo' && pid !== activePid) return;

      this._syncToastSplitSide();

      // Cap simultaneous visible achievement toasts at 5
      while (this._activeToasts.length >= 5) {
        this._removeToastRecord(this._activeToasts[0]);
      }

      const toastEl = document.createElement('div');
      toastEl.className = 'gm-ach-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');

      const iconWrap = document.createElement('div');
      iconWrap.className = 'gm-ach-toast-icon';
      if (def.iconDataUrl) {
        const img = document.createElement('img');
        img.src = def.iconDataUrl;
        img.alt = '';
        iconWrap.appendChild(img);
      } else {
        iconWrap.textContent = '🏆';
      }
      const textWrap = document.createElement('div');
      textWrap.className = 'gm-ach-toast-text';
      const kicker = document.createElement('div');
      kicker.className = 'gm-ach-toast-kicker';
      kicker.textContent = 'Достижение получено';
      const title = document.createElement('div');
      title.className = 'gm-ach-toast-title';
      title.textContent = def.name || def.id || 'Достижение';
      textWrap.append(kicker, title);
      toastEl.append(iconWrap, textWrap);

      layer.appendChild(toastEl);

      const now = Date.now();
      if (now - this._lastToastSoundAt >= 150) {
        this._lastToastSoundAt = now;
        this.playAchievementSound();
      }

      const rec = { el: toastEl, showTimer: null, hideTimer: null };
      this._activeToasts.push(rec);

      rec.showTimer = setTimeout(() => {
        rec.showTimer = null;
        if (!rec.el || !rec.el.parentNode) {
          this._removeToastRecord(rec);
          return;
        }
        rec.el.classList.add('is-hiding');
        rec.hideTimer = setTimeout(() => {
          this._removeToastRecord(rec);
        }, 420);
      }, 3400);
    },

    onPlayStart() {
      this._lobbyTempShow = false;
      GameAchievements._spoilersRevealed = false;
      GameAchievements._syncFromStorage();
      this.ensureDom();
      this._root.classList.remove('gm-lobby-panel');
      this._topbar?.classList.remove('hidden');
      this._root.querySelector('[data-gm="exit-menu"]')?.classList.toggle('hidden', !document.body.classList.contains('standalone-game-mode'));
      this._root.classList.remove('hidden');
      this.closeAll();
      this.syncSplitSide();
      this.syncChatButton();
      this.syncInventoryButton();
      this._applyLiveAudioVolumes();
    },

    onPlayStop() {
      this._lobbyTempShow = false;
      GameAchievements._spoilersRevealed = false;
      this._clearAllToasts();
      this.closeAll();
      if (this._topbar) this._topbar.classList.add('hidden');
      if (this._root) {
        this._root.classList.remove('gm-lobby-panel');
        this._root.classList.add('hidden');
      }
      try { window.StandaloneGame?.onSubpanelClose?.(); } catch (_) {}
    },

    isAnyPanelOpen() {
      const exitOpen = !!(this._exitConfirm && !this._exitConfirm.classList.contains('hidden'));
      return !!(this._menuOpen || this._activePanel || exitOpen);
    },

    toggleMenu() {
      this.ensureDom();
      if (this.isAnyPanelOpen()) {
        this.closeAll();
      } else {
        this.syncChatButton();
        this.syncInventoryButton();
        this._menuOpen = true;
        this._dropdown.classList.remove('hidden');
        this._root.querySelector('.gm-hamburger')?.classList.add('active');
      }
    },

    toggleDropdown() {
      this.ensureDom();
      if (this._activePanel) {
        this._activePanel = null;
        this._panel.classList.add('hidden');
        this._panel.classList.remove('gm-panel-ach', 'gm-panel-inv');
        this._panel.style.maxWidth = '';
        this._panel.style.maxHeight = '';
        this.syncChatButton();
        this.syncInventoryButton();
        this._menuOpen = true;
        this._dropdown.classList.remove('hidden');
        this._root.querySelector('.gm-hamburger')?.classList.add('active');
        return;
      }
      this._menuOpen = !this._menuOpen;
      if (this._menuOpen) {
        this.syncChatButton();
        this.syncInventoryButton();
      }
      this._dropdown.classList.toggle('hidden', !this._menuOpen);
      this._root.querySelector('.gm-hamburger')?.classList.toggle('active', this._menuOpen);
    },

    closeAll() {
      this._menuOpen = false;
      this._activePanel = null;
      if (this._dropdown) this._dropdown.classList.add('hidden');
      if (this._panel) {
        this._panel.classList.add('hidden');
        this._panel.classList.remove('gm-panel-ach', 'gm-panel-inv');
        this._panel.style.maxWidth = '';
        this._panel.style.maxHeight = '';
      }
      if (this._exitConfirm) this._exitConfirm.classList.add('hidden');
      this._root?.querySelector('.gm-hamburger')?.classList.remove('active');
      this._root?.querySelector('[data-gm="inventory"]')?.classList.remove('active');
      if (this._lobbyTempShow && typeof Viewport !== 'undefined' && Viewport.mode !== 'play') {
        this._lobbyTempShow = false;
        this._root?.classList.remove('gm-lobby-panel');
        this._topbar?.classList.add('hidden');
        this._root?.classList.add('hidden');
        try { window.StandaloneGame?.onSubpanelClose?.(); } catch (_) {}
      }
    },

    openPanel(kind) {
      this.ensureDom();
      const inLobby = document.body.classList.contains('standalone-game-mode') && !document.body.classList.contains('playing');
      if (inLobby) {
        this._lobbyTempShow = true;
        this._root.classList.add('gm-lobby-panel');
        this._root.classList.remove('hidden');
        this._topbar?.classList.add('hidden');
        try { window.StandaloneGame?.onSubpanelOpen?.(); } catch (_) {}
      } else {
        this._root.classList.remove('gm-lobby-panel');
      }
      this._menuOpen = false;
      this._dropdown.classList.add('hidden');
      this._exitConfirm?.classList.add('hidden');
      this._activePanel = kind;
      this._panel.classList.remove('gm-panel-ach', 'gm-panel-inv');
      this._panel.style.maxWidth = '';
      this._panel.style.maxHeight = '';
      this._panel.classList.remove('hidden');
      this._root.querySelector('.gm-hamburger')?.classList.toggle('active', kind !== 'inventory');
      this.syncInventoryButton();
      if (kind === 'skins') this._renderSkinsPanel();
      else if (kind === 'settings') this._renderSettingsPanel();
      else if (kind === 'achievements') this._renderAchievementsPanel();
      else if (kind === 'inventory') this._renderInventoryPanel();
    },

    _fitPanelToViewport() {
      if (!this._panel || this._activePanel !== 'inventory') return;
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      const vw = Math.max(200, Math.round(vv ? vv.width : (window.innerWidth || 360)));
      const vh = Math.max(200, Math.round(vv ? vv.height : (window.innerHeight || 640)));
      const rootRect = this._root?.getBoundingClientRect?.();
      const topbarRect = this._topbar?.getBoundingClientRect?.();
      const leftEdge = Math.max(8, Math.round(rootRect?.left ?? 12));
      const topStart = Math.max(48, Math.round((topbarRect && topbarRect.bottom > 0) ? topbarRect.bottom + 8 : ((rootRect?.top ?? 12) + 42)));
      const isSplit = typeof Coop !== 'undefined' && (Coop.isSplitScreen ? Coop.isSplitScreen() : Coop.active);
      const maxW = isSplit ? Math.max(160, Math.floor(vw * 0.5 - 24)) : Math.max(180, vw - leftEdge - 10);
      const maxH = Math.max(140, vh - topStart - 10);
      this._panel.style.maxWidth = `${maxW}px`;
      this._panel.style.maxHeight = `${maxH}px`;
    },

    _renderInventoryPanel() {
      const panel = this._panel;
      if (!panel) return;
      panel.classList.remove('gm-panel-ach');
      panel.classList.add('gm-panel-inv');
      this._lastInvPanelSig = this._getInventorySig();

      const items = (typeof ScriptEngine !== 'undefined' && Array.isArray(ScriptEngine.inventory)) ? ScriptEngine.inventory : [];
      const activeIdx = (typeof ScriptEngine !== 'undefined') ? ScriptEngine.activeSlotIdx : -1;
      const hasEquipped = activeIdx >= 0 && activeIdx < items.length && !!items[activeIdx];

      panel.innerHTML = '';

      const titlebar = document.createElement('div');
      titlebar.className = 'gm-titlebar';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = 'ИНВЕНТАРЬ';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'gm-close gm-inv-close';
      closeBtn.setAttribute('aria-label', 'Закрыть');
      closeBtn.title = 'Закрыть';
      closeBtn.textContent = '✕';
      closeBtn.onclick = () => this.closeAll();
      titlebar.append(titleSpan, closeBtn);

      const body = document.createElement('div');
      body.className = 'gm-body gm-inv-body';

      const applyEquipToggle = (targetIdx) => {
        if (typeof ScriptEngine === 'undefined') return;
        const nextIdx = (ScriptEngine.activeSlotIdx === targetIdx) ? -1 : targetIdx;
        ScriptEngine.activeSlotIdx = nextIdx;
        if (typeof Coop !== 'undefined' && Coop.active && typeof Coop.syncFromEngine === 'function') {
          Coop.syncFromEngine();
        }
        if (typeof Viewport !== 'undefined') {
          Viewport.syncTouchControls?.();
          if (Viewport.mode === 'play' && Viewport.render) Viewport.render();
        }
        this.syncInventoryButton();
        if (this._activePanel === 'inventory') {
          this._renderInventoryPanel();
        }
      };

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'gm-inv-empty';
        empty.textContent = 'Инвентарь пуст';
        body.appendChild(empty);
      } else {
        const list = document.createElement('div');
        list.className = 'gm-inv-list';
        items.forEach((item, idx) => {
          const isEq = idx === activeIdx;
          const idef = (item?.itemId && typeof Level !== 'undefined') ? Level.data?.items?.[item.itemId] : null;
          const labelText = (idef && typeof ItemDefs !== 'undefined' && ItemDefs.label)
            ? (ItemDefs.label(idef) || item.name || item.id || `Предмет ${idx + 1}`)
            : (item.displayName || item.name || item.id || `Предмет ${idx + 1}`);

          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'gm-inv-row' + (isEq ? ' is-equipped' : '');

          const iconWrap = document.createElement('span');
          iconWrap.className = 'gm-inv-icon';
          if (idef && (idef.iconImageId || idef.imageId) && typeof ItemRender !== 'undefined' && ItemRender.drawIcon) {
            const cv = document.createElement('canvas');
            cv.width = 32;
            cv.height = 32;
            const cx = cv.getContext('2d');
            if (cx) {
              cx.save();
              cx.translate(16, 16);
              ItemRender.drawIcon(cx, idef, 24);
              cx.restore();
            }
            iconWrap.appendChild(cv);
          } else {
            iconWrap.textContent = String(idx + 1);
          }

          const info = document.createElement('span');
          info.className = 'gm-inv-info';
          const nameEl = document.createElement('span');
          nameEl.className = 'gm-inv-name';
          nameEl.textContent = labelText;
          const subEl = document.createElement('span');
          subEl.className = 'gm-inv-sub';
          if (isEq) {
            if (idef?.kind === 'flashlight') {
              const bat = idef?.battery?.enabled ? ` · ${Math.round((item.charge ?? 1) * 100)}%` : '';
              subEl.textContent = `В руках · ${item.on ? 'включён' : 'выключен'}${bat}`;
            } else {
              subEl.textContent = 'В руках';
            }
          } else {
            subEl.textContent = `Слот ${idx + 1}`;
          }
          info.append(nameEl, subEl);

          const actionPill = document.createElement('span');
          actionPill.className = 'gm-inv-pill' + (isEq ? ' is-equipped' : '');
          actionPill.textContent = isEq ? 'Убрать' : 'В руки';

          row.append(iconWrap, info, actionPill);
          row.onclick = () => applyEquipToggle(idx);
          list.appendChild(row);
        });
        body.appendChild(list);
      }

      const footer = document.createElement('div');
      footer.className = 'gm-inv-footer';
      if (hasEquipped) {
        const unequipBtn = document.createElement('button');
        unequipBtn.type = 'button';
        unequipBtn.className = 'gm-inv-fbtn is-unequip';
        unequipBtn.textContent = 'Убрать из рук';
        unequipBtn.onclick = () => applyEquipToggle(activeIdx);
        footer.appendChild(unequipBtn);
      }
      const closeFootBtn = document.createElement('button');
      closeFootBtn.type = 'button';
      closeFootBtn.className = 'gm-inv-fbtn';
      closeFootBtn.textContent = 'Закрыть';
      closeFootBtn.onclick = () => this.closeAll();
      footer.appendChild(closeFootBtn);

      panel.append(titlebar, body, footer);
      this._fitPanelToViewport();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => this._fitPanelToViewport());
      }
    },

    _isTouchScreen() {
      return !!((typeof Viewport !== 'undefined' && Viewport._isTouchDevice?.())
        || (typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 || 'ontouchstart' in window)));
    },

    _renderAchievementsPanel() {
      const panel = this._panel;
      const all = GameAchievements.getAll();
      const pid = GameAchievements._resolvePlayerId(null);
      const unlocked = GameAchievements._loadSet(pid);
      const unlockedCount = all.reduce((acc, a) => acc + (unlocked.has(a.id) ? 1 : 0), 0);

      panel.innerHTML = '';
      panel.classList.add('gm-panel-ach');

      const bar = document.createElement('div');
      bar.className = 'gm-titlebar gm-ach-titlebar';
      const title = document.createElement('span');
      title.textContent = `Достижения (${unlockedCount}/${all.length})`;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'gm-close gm-ach-close';
      closeBtn.title = 'Закрыть';
      closeBtn.textContent = '✕';
      closeBtn.onclick = () => this.closeAll();
      bar.append(title, closeBtn);
      panel.appendChild(bar);

      const body = document.createElement('div');
      body.className = 'gm-body gm-ach-body';

      const lockedCount = Math.max(0, all.length - unlockedCount);
      if (lockedCount > 0) {
        const spoilerBar = document.createElement('div');
        spoilerBar.className = 'gm-ach-spoiler-bar';
        const spoilerBtn = document.createElement('button');
        spoilerBtn.type = 'button';
        spoilerBtn.className = 'gm-ach-spoiler-btn' + (GameAchievements._spoilersRevealed ? ' is-open' : '');
        spoilerBtn.textContent = GameAchievements._spoilersRevealed ? 'Скрыть спойлеры' : 'Показать спойлеры';
        spoilerBtn.onclick = () => {
          GameAchievements._spoilersRevealed = !GameAchievements._spoilersRevealed;
          this._renderAchievementsPanel();
        };
        const spoilerWarn = document.createElement('span');
        spoilerWarn.className = 'gm-ach-spoiler-warn';
        spoilerWarn.textContent = 'На свой страх и риск';
        spoilerBar.append(spoilerBtn, spoilerWarn);
        body.appendChild(spoilerBar);
      }

      const listEl = document.createElement('div');
      listEl.className = 'gm-ach-list';
      if (!all.length) {
        const empty = document.createElement('div');
        empty.className = 'gm-ach-empty';
        empty.textContent = 'В этой игре пока нет достижений.';
        listEl.appendChild(empty);
      } else {
        all.forEach((ach) => {
          const isDone = unlocked.has(ach.id);
          const isBlurred = !isDone && !GameAchievements._spoilersRevealed;
          const row = document.createElement('div');
          row.className = 'gm-ach-item' + (isDone ? ' is-unlocked' : '') + (isBlurred ? ' is-blurred' : '');

          const iconBox = document.createElement('div');
          iconBox.className = 'gm-ach-icon';
          if (ach.iconDataUrl) {
            const img = document.createElement('img');
            img.src = ach.iconDataUrl;
            img.alt = ach.name || '';
            iconBox.appendChild(img);
          } else {
            const ph = document.createElement('span');
            ph.className = 'gm-ach-icon-ph';
            ph.textContent = '★';
            iconBox.appendChild(ph);
          }
          if (isDone) {
            const chk = document.createElement('div');
            chk.className = 'gm-ach-check';
            chk.setAttribute('aria-label', 'Выполнено');
            chk.textContent = '✓';
            iconBox.appendChild(chk);
          }

          const info = document.createElement('div');
          info.className = 'gm-ach-info';
          const nm = document.createElement('div');
          nm.className = 'gm-ach-name';
          nm.textContent = ach.name || ach.id;
          const desc = document.createElement('div');
          desc.className = 'gm-ach-desc';
          desc.textContent = ach.description || '';
          info.append(nm, desc);

          row.append(iconBox, info);
          listEl.appendChild(row);
        });
      }
      body.appendChild(listEl);

      const footer = document.createElement('div');
      footer.className = 'gm-ach-footer';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'gm-ach-reset-btn';
      resetBtn.textContent = 'Удалить свой прогресс';
      resetBtn.disabled = unlockedCount === 0;
      footer.appendChild(resetBtn);
      body.appendChild(footer);

      const confirmOverlay = document.createElement('div');
      confirmOverlay.className = 'gm-ach-confirm hidden';
      confirmOverlay.innerHTML = `
        <div class="gm-ach-confirm-card">
          <div class="gm-ach-confirm-title">Сбросить прогресс достижений?</div>
          <div class="gm-ach-confirm-text">Это действие <b>необратимо</b>: весь ваш прогресс достижений будет полностью удалён. Сразу после подтверждения произойдёт выход из игры, чтобы сбросить прогресс.</div>
          <div class="gm-ach-confirm-actions">
            <button type="button" class="gm-ach-cbtn cancel">Отмена</button>
            <button type="button" class="gm-ach-cbtn danger">Удалить и выйти</button>
          </div>
        </div>
      `;
      resetBtn.onclick = () => confirmOverlay.classList.remove('hidden');
      confirmOverlay.querySelector('.cancel').onclick = () => confirmOverlay.classList.add('hidden');
      confirmOverlay.querySelector('.danger').onclick = () => {
        const activePid = GameAchievements._resolvePlayerId(null);
        GameAchievements.reset(activePid);
        confirmOverlay.classList.add('hidden');
        this.closeAll();
        setTimeout(() => {
          const isWebPlay = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('playmode') === 'web';
          if (isWebPlay) {
            try { window.location.reload(); } catch (_) {}
            return;
          }
          if (typeof stopPlay === 'function') stopPlay();
          else if (typeof Viewport !== 'undefined' && typeof Viewport.stopPlay === 'function') Viewport.stopPlay();
          else {
            try { window.location.reload(); } catch (_) {}
          }
        }, 40);
      };

      body.appendChild(confirmOverlay);
      panel.appendChild(body);
    },

    _renderSkinsPanel() {
      const panel = this._panel;
      panel.classList.remove('gm-panel-ach');
      const curSkinId = (typeof Viewport !== 'undefined' && Viewport.play?.skin?.id)
        || (() => { try { return localStorage.getItem('coal2d_skin'); } catch (_) { return null; } })()
        || (typeof SKINS !== 'undefined' ? SKINS[0]?.id : 'duck');
      const isSide = typeof Level !== 'undefined' && Level.getCurrentLevel?.()?.cameraMode === 'side';
      const viewMode = isSide ? 'side' : 'topdown';
      const isEditor = (typeof CustomSkins !== 'undefined' && typeof CustomSkins.isEditorMode === 'function')
        ? CustomSkins.isEditorMode()
        : !(typeof document !== 'undefined' && document.body?.classList?.contains('standalone-game-mode'));

      panel.innerHTML = `
        <div class="gm-titlebar">
          <span>СКИНЫ</span>
          <button type="button" class="gm-close" title="Закрыть">✕</button>
        </div>
        <div class="gm-body">
          <div class="gm-hint">Облик персонажа меняется сразу</div>
          <div class="gm-skin-grid"></div>
          ${isEditor ? `
          <details class="gm-cskin-box">
            <summary class="gm-cskin-summary">
              <span>+ Добавить свой скин</span>
              <span>▾</span>
            </summary>
            <div class="gm-cskin-form">
              <input type="text" class="gm-cskin-input" id="gm-cskin-name" maxlength="20" placeholder="Название скина (необязательно)">
              <label class="gm-cskin-check">
                <input type="checkbox" id="gm-cskin-one">
                <span>Use one texture</span>
              </label>
              <div class="gm-cskin-row">
                <div class="gm-cskin-slot" id="gm-cskin-slot-td">
                  <div class="gm-cskin-lbl" id="gm-cskin-lbl-td">Top-down view</div>
                  <canvas class="gm-cskin-preview" id="gm-cskin-prev-td" width="48" height="48"></canvas>
                  <button type="button" class="gm-cskin-btn" id="gm-cskin-up-td">Загрузить PNG/JPG</button>
                  <input type="file" id="gm-cskin-file-td" accept="image/*" style="display:none">
                  <select class="gm-cskin-select" id="gm-cskin-sp-td"></select>
                </div>
                <div class="gm-cskin-slot" id="gm-cskin-slot-sv">
                  <div class="gm-cskin-lbl">Side-view</div>
                  <canvas class="gm-cskin-preview" id="gm-cskin-prev-sv" width="48" height="48"></canvas>
                  <button type="button" class="gm-cskin-btn" id="gm-cskin-up-sv">Загрузить PNG/JPG</button>
                  <input type="file" id="gm-cskin-file-sv" accept="image/*" style="display:none">
                  <select class="gm-cskin-select" id="gm-cskin-sp-sv"></select>
                </div>
              </div>
              <div class="gm-cskin-err" id="gm-cskin-err"></div>
              <button type="button" class="gm-cskin-save" id="gm-cskin-save">Сохранить и надеть</button>
            </div>
          </details>
          ` : ''}
        </div>
      `;
      panel.querySelector('.gm-close').onclick = () => this.closeAll();

      const applySkin = (sk) => {
        if (!sk) return;
        try { localStorage.setItem('coal2d_skin', sk.id); } catch (_) {}
        try {
          if (window.electronAPI && typeof window.electronAPI.saveConfig === 'function') {
            window.electronAPI.saveConfig({ playerSkin: sk.id });
          }
        } catch (_) {}
        if (typeof Viewport !== 'undefined' && Viewport.play) {
          const prevSkin = Viewport.play.skin || null;
          Viewport.play.skin = sk;
          if (Viewport.mode === 'play' && prevSkin?.id !== sk.id && typeof Viewport.triggerSkinTransform === 'function') {
            Viewport.triggerSkinTransform(prevSkin);
          }
        }
      };

      const drawCardPreview = (cv, sk) => {
        const ctx = cv.getContext('2d');
        if (!ctx || typeof drawCustomCharacter !== 'function') return;
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.save();
        ctx.translate(cv.width * 0.5, cv.height * 0.5);
        drawCustomCharacter(ctx, 0, sk, 1.55, viewMode, 1);
        ctx.restore();
      };

      const drawTexPreview = (cv, tex) => {
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, cv.width, cv.height);
        if (!tex || !tex.src) return;
        if (tex.kind === 'sprite' && typeof Level !== 'undefined' && typeof drawSpriteContent === 'function') {
          const sp = Level.data?.sprites?.[tex.src];
          if (sp) {
            const sw = Math.max(1, sp.w || 32);
            const sh = Math.max(1, sp.h || 32);
            const s = 38 / Math.max(sw, sh);
            ctx.save();
            ctx.translate(24, 24);
            drawSpriteContent(ctx, sp, sw * s, sh * s, 1);
            ctx.restore();
          }
          return;
        }
        const img = new Image();
        img.onload = () => {
          const iw = Math.max(1, img.naturalWidth);
          const ih = Math.max(1, img.naturalHeight);
          const s = 38 / Math.max(iw, ih);
          const dw = iw * s;
          const dh = ih * s;
          ctx.clearRect(0, 0, cv.width, cv.height);
          ctx.drawImage(img, (cv.width - dw) * 0.5, (cv.height - dh) * 0.5, dw, dh);
        };
        img.src = tex.src;
      };

      const grid = panel.querySelector('.gm-skin-grid');
      const skins = (typeof CustomSkins !== 'undefined' && typeof CustomSkins.getAll === 'function')
        ? CustomSkins.getAll()
        : ((typeof SKINS !== 'undefined' && Array.isArray(SKINS)) ? SKINS : []);

      skins.forEach((sk) => {
        const wrap = document.createElement('div');
        wrap.className = 'gm-skin-card-wrap';

        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'gm-skin-card' + (sk.id === curSkinId ? ' active' : '');
        const cv = document.createElement('canvas');
        cv.width = 56;
        cv.height = 56;
        drawCardPreview(cv, sk);
        // Redraw preview once custom image finishes async decoding
        if (sk.isCustom) {
          const activeTex = (viewMode === 'side' && !sk.oneTexture && sk.sideView?.src) ? sk.sideView : (sk.topDown?.src ? sk.topDown : sk.sideView);
          if (activeTex?.kind === 'image' && activeTex.src) {
            const probe = new Image();
            probe.onload = () => drawCardPreview(cv, sk);
            probe.src = activeTex.src;
          }
        }
        const name = document.createElement('div');
        name.className = 'gm-skin-name';
        name.textContent = sk.name || sk.id;
        card.append(cv, name);
        card.onclick = () => {
          applySkin(sk);
          grid.querySelectorAll('.gm-skin-card').forEach(el => el.classList.remove('active'));
          card.classList.add('active');
        };
        wrap.appendChild(card);

        if (isEditor && sk.isCustom && typeof CustomSkins !== 'undefined') {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'gm-skin-del';
          delBtn.title = 'Удалить скин';
          delBtn.textContent = '✕';
          delBtn.onclick = (e) => {
            e.stopPropagation();
            CustomSkins.remove(sk.id);
            if (curSkinId === sk.id || (typeof Viewport !== 'undefined' && Viewport.play?.skin?.id === sk.id)) {
              const fallback = (typeof SKINS !== 'undefined' && SKINS[0]) ? SKINS[0] : null;
              if (fallback) applySkin(fallback);
            }
            this._renderSkinsPanel();
          };
          wrap.appendChild(delBtn);
        }

        grid.appendChild(wrap);
      });

      if (!isEditor) return;

      // Custom skin creator wiring (engine/editor only)
      const nameInput = panel.querySelector('#gm-cskin-name');
      const oneCheck = panel.querySelector('#gm-cskin-one');
      const lblTd = panel.querySelector('#gm-cskin-lbl-td');
      const slotSv = panel.querySelector('#gm-cskin-slot-sv');
      const prevTd = panel.querySelector('#gm-cskin-prev-td');
      const prevSv = panel.querySelector('#gm-cskin-prev-sv');
      const upTd = panel.querySelector('#gm-cskin-up-td');
      const upSv = panel.querySelector('#gm-cskin-up-sv');
      const fileTd = panel.querySelector('#gm-cskin-file-td');
      const fileSv = panel.querySelector('#gm-cskin-file-sv');
      const spTd = panel.querySelector('#gm-cskin-sp-td');
      const spSv = panel.querySelector('#gm-cskin-sp-sv');
      const errEl = panel.querySelector('#gm-cskin-err');
      const saveBtn = panel.querySelector('#gm-cskin-save');

      let texTd = null;
      let texSv = null;

      const spritesObj = (typeof Level !== 'undefined' && Level.data?.sprites && typeof Level.data.sprites === 'object')
        ? Level.data.sprites
        : {};
      const spriteEntries = Object.entries(spritesObj).filter(([, s]) => s && typeof s === 'object');
      const fillSpriteSelect = (sel) => {
        if (!sel) return;
        if (!spriteEntries.length) {
          sel.style.display = 'none';
          return;
        }
        sel.innerHTML = '<option value="">Или спрайт…</option>';
        spriteEntries.forEach(([id, sp]) => {
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = sp.name || id;
          sel.appendChild(opt);
        });
      };
      fillSpriteSelect(spTd);
      fillSpriteSelect(spSv);

      const syncOneMode = () => {
        const one = Boolean(oneCheck?.checked);
        if (slotSv) slotSv.classList.toggle('hidden', one);
        if (lblTd) lblTd.textContent = one ? 'Текстура (все уровни)' : 'Top-down view';
      };
      oneCheck?.addEventListener('change', syncOneMode);
      syncOneMode();

      const bindSlot = (btn, fileInp, spSel, prevCv, onSet) => {
        btn?.addEventListener('click', () => fileInp?.click());
        fileInp?.addEventListener('change', async () => {
          const file = fileInp.files?.[0];
          if (!file) return;
          errEl.textContent = '';
          try {
            const url = (typeof CustomSkins !== 'undefined' && CustomSkins.compressImageFile)
              ? await CustomSkins.compressImageFile(file, 128)
              : await new Promise((res, rej) => {
                const fr = new FileReader();
                fr.onload = () => res(String(fr.result || ''));
                fr.onerror = () => rej(new Error('Ошибка чтения файла'));
                fr.readAsDataURL(file);
              });
            const tex = { kind: 'image', src: url };
            onSet(tex);
            if (spSel) spSel.value = '';
            drawTexPreview(prevCv, tex);
          } catch (err) {
            errEl.textContent = err?.message || 'Не удалось загрузить картинку.';
          } finally {
            fileInp.value = '';
          }
        });
        spSel?.addEventListener('change', () => {
          const sid = spSel.value;
          errEl.textContent = '';
          if (!sid) {
            onSet(null);
            drawTexPreview(prevCv, null);
            return;
          }
          const tex = { kind: 'sprite', src: sid };
          onSet(tex);
          drawTexPreview(prevCv, tex);
        });
      };

      bindSlot(upTd, fileTd, spTd, prevTd, (t) => { texTd = t; });
      bindSlot(upSv, fileSv, spSv, prevSv, (t) => { texSv = t; });

      saveBtn?.addEventListener('click', () => {
        if (typeof CustomSkins === 'undefined') return;
        const one = Boolean(oneCheck?.checked);
        if (!texTd) {
          errEl.textContent = one ? 'Загрузите картинку или выберите спрайт.' : 'Загрузите текстуру Top-down view.';
          return;
        }
        if (!one && !texSv) {
          errEl.textContent = 'Загрузите Side-view или включите «Use one texture».';
          return;
        }
        errEl.textContent = '';
        try {
          const rec = CustomSkins.add({
            name: (nameInput?.value || '').trim() || 'CUSTOM',
            oneTexture: one,
            topDown: texTd,
            sideView: one ? texTd : texSv
          });
          applySkin(rec);
          this._renderSkinsPanel();
        } catch (err) {
          errEl.textContent = 'Недостаточно памяти для сохранения скина.';
        }
      });
    },

    _renderSettingsPanel() {
      const panel = this._panel;
      panel.classList.remove('gm-panel-ach');
      const prefs = this._loadPrefs();
      const hasSfx = this.hasAudioFolder('sfx');
      const hasMusic = this.hasAudioFolder('soundtracks');
      const devCtrl = this.getDeveloperControlMode();
      const devAlgo = this.getDeveloperWalkAlgorithm();
      const isTouch = this._isTouchScreen();

      panel.innerHTML = `
        <div class="gm-titlebar">
          <span>НАСТРОЙКИ</span>
          <button type="button" class="gm-close" title="Закрыть">✕</button>
        </div>
        <div class="gm-body gm-settings-body">
          <div class="gm-section">ЗВУК</div>

          <div class="gm-setting-row">
            <div class="gm-setting-head">
              <span>Персонаж</span>
              <b data-val="characterVol">${Math.round(prefs.characterVol * 100)}%</b>
            </div>
            <div class="gm-sub">Шаги, прыжок и приземление</div>
            <input type="range" class="gm-slider" min="0" max="100" step="1" value="${Math.round(prefs.characterVol * 100)}" data-key="characterVol">
          </div>

          <div class="gm-setting-row ${hasSfx ? '' : 'gm-row-disabled'}">
            <div class="gm-setting-head">
              <span>Эффекты</span>
              <b data-val="sfxVol">${hasSfx ? Math.round(prefs.sfxVol * 100) + '%' : '—'}</b>
            </div>
            <div class="gm-sub">${hasSfx ? 'Звуки окружения и событий' : 'Недоступно в этой игре'}</div>
            <input type="range" class="gm-slider" min="0" max="100" step="1" value="${Math.round(prefs.sfxVol * 100)}" data-key="sfxVol" ${hasSfx ? '' : 'disabled'}>
          </div>

          <div class="gm-setting-row ${hasMusic ? '' : 'gm-row-disabled'}">
            <div class="gm-setting-head">
              <span>Музыка</span>
              <b data-val="musicVol">${hasMusic ? Math.round(prefs.musicVol * 100) + '%' : '—'}</b>
            </div>
            <div class="gm-sub">${hasMusic ? 'Фоновое сопровождение' : 'Недоступно в этой игре'}</div>
            <input type="range" class="gm-slider" min="0" max="100" step="1" value="${Math.round(prefs.musicVol * 100)}" data-key="musicVol" ${hasMusic ? '' : 'disabled'}>
          </div>

          <div class="gm-section">ИЗОБРАЖЕНИЕ И FPS</div>

          <div class="gm-setting-row">
            <div class="gm-setting-head">
              <span>Гамма (яркость)</span>
              <span style="display:inline-flex;align-items:center;gap:6px;">
                <button type="button" class="gm-gamma-reset ${prefs.gamma > 100 ? '' : 'hidden'}" id="gm-gamma-reset" title="Вернуть 100%">Сброс</button>
                <b data-val="gamma">${Math.round(prefs.gamma)}%</b>
              </span>
            </div>
            <div class="gm-gamma-warn">Оригинальная яркость (100%) задумана для максимального погружения. Повышайте, только если на вашем экране плохо видно.</div>
            <input type="range" class="gm-slider" min="100" max="180" step="5" value="${Math.round(prefs.gamma)}" data-key="gamma">
          </div>

          <div class="gm-setting-row">
            <div class="gm-setting-head">
              <span>Профиль графики</span>
              <b data-val="gfxPreset">${prefs.gfxPreset === 'high' ? 'Макс.' : (prefs.gfxPreset === 'medium' ? 'Баланс' : (prefs.gfxPreset === 'low' ? 'FPS' : 'Свой'))}</b>
            </div>
            <div class="gm-sub">Уменьшите при просадках FPS или микро-лагах</div>
            <div class="gm-seg-group" id="gm-gfx-presets">
              <button type="button" class="gm-seg-btn ${prefs.gfxPreset === 'high' ? 'active' : ''}" data-preset="high">Макс.</button>
              <button type="button" class="gm-seg-btn ${prefs.gfxPreset === 'medium' ? 'active' : ''}" data-preset="medium">Баланс</button>
              <button type="button" class="gm-seg-btn ${prefs.gfxPreset === 'low' ? 'active' : ''}" data-preset="low">FPS</button>
            </div>
          </div>

          <div class="gm-setting-row">
            <div class="gm-toggle-list">
              <label class="gm-toggle-row">
                <span class="gm-toggle-meta">
                  <span class="gm-toggle-name">Тени</span>
                  <span class="gm-sub">Мягкие тени стен и объектов</span>
                </span>
                <span class="gm-switch">
                  <input type="checkbox" data-gfx-toggle="gfxShadows" ${prefs.gfxShadows !== false ? 'checked' : ''}>
                  <span class="gm-switch-track"></span>
                </span>
              </label>
              <label class="gm-toggle-row">
                <span class="gm-toggle-meta">
                  <span class="gm-toggle-name">Bloom (свечение)</span>
                  <span class="gm-sub">Размытое ореол-свечение света</span>
                </span>
                <span class="gm-switch">
                  <input type="checkbox" data-gfx-toggle="gfxBloom" ${prefs.gfxBloom !== false ? 'checked' : ''}>
                  <span class="gm-switch-track"></span>
                </span>
              </label>
              <label class="gm-toggle-row">
                <span class="gm-toggle-meta">
                  <span class="gm-toggle-name">Виньетка и зерно</span>
                  <span class="gm-sub">Плёночный шум и затемнение краёв</span>
                </span>
                <span class="gm-switch">
                  <input type="checkbox" data-gfx-toggle="gfxPostFx" ${prefs.gfxPostFx !== false ? 'checked' : ''}>
                  <span class="gm-switch-track"></span>
                </span>
              </label>
              <label class="gm-toggle-row">
                <span class="gm-toggle-meta">
                  <span class="gm-toggle-name">Цветофильтр</span>
                  <span class="gm-sub">Контраст и насыщенность сцены</span>
                </span>
                <span class="gm-switch">
                  <input type="checkbox" data-gfx-toggle="gfxColorFilter" ${prefs.gfxColorFilter !== false ? 'checked' : ''}>
                  <span class="gm-switch-track"></span>
                </span>
              </label>
            </div>
          </div>

          <div class="gm-setting-row">
            <div class="gm-setting-head">
              <span>Разрешение света</span>
              <b data-val="gfxLightingScale">${prefs.gfxLightingScale === 1 ? '100%' : (prefs.gfxLightingScale === 0.65 ? '65%' : '45%')}</b>
            </div>
            <div class="gm-seg-group" id="gm-gfx-scale">
              <button type="button" class="gm-seg-btn ${prefs.gfxLightingScale === 1 ? 'active' : ''}" data-scale="1">Высокое</button>
              <button type="button" class="gm-seg-btn ${prefs.gfxLightingScale === 0.65 ? 'active' : ''}" data-scale="0.65">Среднее</button>
              <button type="button" class="gm-seg-btn ${prefs.gfxLightingScale === 0.45 ? 'active' : ''}" data-scale="0.45">Низкое</button>
            </div>
          </div>

          <div class="gm-section">УПРАВЛЕНИЕ</div>

          <div class="gm-setting-row">
            <div class="gm-setting-head"><span>Способ управления</span></div>
            <div class="gm-ctrl-slot"></div>
          </div>

          <div class="gm-setting-row">
            <div class="gm-setting-head"><span>Алгоритм движения</span></div>
            <div class="gm-sub">«Умный» плавно обходит углы и препятствия</div>
            <div class="gm-algo-slot"></div>
          </div>
        </div>
      `;
      panel.querySelector('.gm-close').onclick = () => this.closeAll();

      // Volume & gamma sliders
      const gammaResetBtn = panel.querySelector('#gm-gamma-reset');
      panel.querySelectorAll('.gm-slider').forEach(inp => {
        inp.oninput = () => {
          const key = inp.dataset.key;
          if (key === 'gamma') {
            const pct = Math.max(100, Math.min(180, Math.round(Number(inp.value) || 100)));
            prefs.gamma = pct;
            const valEl = panel.querySelector('[data-val="gamma"]');
            if (valEl) valEl.textContent = `${pct}%`;
            if (gammaResetBtn) gammaResetBtn.classList.toggle('hidden', pct <= 100);
            this._savePrefs();
            if (typeof Viewport !== 'undefined') {
              Viewport._cachedFilter = null;
              if (Viewport.mode === 'play' && Viewport.render) Viewport.render();
            }
            return;
          }
          const pct = Math.max(0, Math.min(100, Number(inp.value) || 0));
          prefs[key] = pct / 100;
          const valEl = panel.querySelector(`[data-val="${key}"]`);
          if (valEl) valEl.textContent = `${pct}%`;
          this._savePrefs();
          this._applyLiveAudioVolumes();
        };
      });
      if (gammaResetBtn) {
        gammaResetBtn.onclick = () => {
          prefs.gamma = 100;
          const gInp = panel.querySelector('.gm-slider[data-key="gamma"]');
          if (gInp) gInp.value = '100';
          const valEl = panel.querySelector('[data-val="gamma"]');
          if (valEl) valEl.textContent = '100%';
          gammaResetBtn.classList.add('hidden');
          this._savePrefs();
          if (typeof Viewport !== 'undefined') {
            Viewport._cachedFilter = null;
            if (Viewport.mode === 'play' && Viewport.render) Viewport.render();
          }
        };
      }

      // Graphics presets & individual toggles
      const syncGfxUi = () => {
        const presetLbl = panel.querySelector('[data-val="gfxPreset"]');
        if (presetLbl) {
          presetLbl.textContent = prefs.gfxPreset === 'high' ? 'Макс.' : (prefs.gfxPreset === 'medium' ? 'Баланс' : (prefs.gfxPreset === 'low' ? 'FPS' : 'Свой'));
        }
        const scaleLbl = panel.querySelector('[data-val="gfxLightingScale"]');
        if (scaleLbl) {
          scaleLbl.textContent = prefs.gfxLightingScale === 1 ? '100%' : (prefs.gfxLightingScale === 0.65 ? '65%' : '45%');
        }
        panel.querySelectorAll('#gm-gfx-presets .gm-seg-btn').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.preset === prefs.gfxPreset);
        });
        panel.querySelectorAll('#gm-gfx-scale .gm-seg-btn').forEach(btn => {
          btn.classList.toggle('active', Number(btn.dataset.scale) === Number(prefs.gfxLightingScale));
        });
        panel.querySelectorAll('[data-gfx-toggle]').forEach(chk => {
          chk.checked = prefs[chk.dataset.gfxToggle] !== false;
        });
      };

      panel.querySelectorAll('#gm-gfx-presets .gm-seg-btn').forEach(btn => {
        btn.onclick = () => {
          const pKey = btn.dataset.preset;
          const pCfg = GFX_PRESETS[pKey];
          if (!pCfg) return;
          prefs.gfxPreset = pKey;
          prefs.gfxShadows = pCfg.shadows;
          prefs.gfxBloom = pCfg.bloom;
          prefs.gfxPostFx = pCfg.postFx;
          prefs.gfxColorFilter = pCfg.colorFilter;
          prefs.gfxLightingScale = pCfg.lightingScale;
          syncGfxUi();
          this._savePrefs();
          this._applyGraphicsChange();
        };
      });

      panel.querySelectorAll('[data-gfx-toggle]').forEach(chk => {
        chk.onchange = () => {
          const key = chk.dataset.gfxToggle;
          prefs[key] = !!chk.checked;
          prefs.gfxPreset = this._detectGfxPreset(prefs);
          syncGfxUi();
          this._savePrefs();
          this._applyGraphicsChange();
        };
      });

      panel.querySelectorAll('#gm-gfx-scale .gm-seg-btn').forEach(btn => {
        btn.onclick = () => {
          const sc = Number(btn.dataset.scale);
          if (sc !== 1 && sc !== 0.65 && sc !== 0.45) return;
          prefs.gfxLightingScale = sc;
          prefs.gfxPreset = this._detectGfxPreset(prefs);
          syncGfxUi();
          this._savePrefs();
          this._applyGraphicsChange();
        };
      });

      // Control mode (hide "Клавиатура и мышь" selector on touch/mobile screens)
      const ctrlSlot = panel.querySelector('.gm-ctrl-slot');
      if (isTouch) {
        const touchNote = document.createElement('div');
        touchNote.className = 'gm-locked-box';
        touchNote.innerHTML = `<span class="gm-locked-val">Сенсорное управление</span><span class="gm-locked-note" style="color:#94a3b8 !important;">Джойстик / стрелки, кнопка прыжка и нажатие на подсказки.</span>`;
        ctrlSlot.appendChild(touchNote);
      } else if (devCtrl !== 'user') {
        const lock = document.createElement('div');
        lock.className = 'gm-locked-box';
        lock.innerHTML = `<span class="gm-locked-val">${CONTROL_LABELS[devCtrl] || devCtrl}</span><span class="gm-locked-note">Установлено разработчиком игры. Изменить нельзя.</span>`;
        ctrlSlot.appendChild(lock);
      } else {
        const grp = document.createElement('div');
        grp.className = 'gm-seg-group gm-seg-col';
        ['keyboard', 'point-and-click', 'hybrid'].forEach(mode => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'gm-seg-btn' + (prefs.controlMode === mode ? ' active' : '');
          b.textContent = CONTROL_LABELS[mode];
          b.onclick = () => {
            prefs.controlMode = mode;
            this._savePrefs();
            if (mode === 'keyboard' && typeof Viewport !== 'undefined' && Viewport.play) {
              Viewport.play.moveTarget = null;
            }
            grp.querySelectorAll('.gm-seg-btn').forEach(x => x.classList.remove('active'));
            b.classList.add('active');
          };
          grp.appendChild(b);
        });
        ctrlSlot.appendChild(grp);
      }

      // Walk algorithm
      const algoSlot = panel.querySelector('.gm-algo-slot');
      if (devAlgo !== 'user') {
        const lock = document.createElement('div');
        lock.className = 'gm-locked-box';
        lock.innerHTML = `<span class="gm-locked-val">${ALGO_LABELS[devAlgo] || devAlgo}</span><span class="gm-locked-note">Установлено разработчиком игры. Изменить нельзя.</span>`;
        algoSlot.appendChild(lock);
      } else {
        const grp = document.createElement('div');
        grp.className = 'gm-seg-group';
        ['advanced', 'legacy'].forEach(algo => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'gm-seg-btn' + (prefs.walkAlgorithm === algo ? ' active' : '');
          b.textContent = ALGO_LABELS[algo];
          b.onclick = () => {
            prefs.walkAlgorithm = algo;
            this._savePrefs();
            grp.querySelectorAll('.gm-seg-btn').forEach(x => x.classList.remove('active'));
            b.classList.add('active');
          };
          grp.appendChild(b);
        });
        algoSlot.appendChild(grp);
      }
    },

    _applyLiveAudioVolumes() {
      const vols = this.getVolumes();
      if (typeof RetroMinigameUI !== 'undefined' && typeof RetroMinigameUI.StageMusic?.applyLiveVolume === 'function') {
        RetroMinigameUI.StageMusic.applyLiveVolume();
      }
      // Character walk loop
      if (typeof Viewport !== 'undefined' && Viewport.play?.walkSound) {
        const pCfg = (typeof Level !== 'undefined' && Level.data?.player) ? Level.data.player : {};
        const baseWalk = pCfg.walkSoundVolume ?? 0.8;
        try {
          Viewport.play.walkSound.volume(Math.max(0, Math.min(1, baseWalk * vols.character)));
        } catch (_) {}
      }
      // Active script sounds (Soundtracks & SFX folders)
      if (typeof ScriptEngine !== 'undefined' && ScriptEngine._activeScriptSounds) {
        for (const entry of ScriptEngine._activeScriptSounds) {
          if (!entry || !entry.howl || entry._fadingOut) continue;
          const mul = this.getAudioVolumeMultiplier(entry.id);
          const base = Number.isFinite(entry.baseVol) ? entry.baseVol : 1;
          try {
            entry.howl.volume(Math.max(0, Math.min(1, base * mul)));
          } catch (_) {}
        }
      }
      try { window.StandaloneGame?.syncMenuMusicVolume?.(); } catch (_) {}
    }
  };

  function clamp01(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 1;
    return Math.max(0, Math.min(1, n));
  }

  window.GameMenu = GameMenu;
})();
