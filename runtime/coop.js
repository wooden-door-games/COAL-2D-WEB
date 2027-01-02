// coop.js
// Pluggable Co-op runtime & built-in 2-screen Host + Friend test emulator.
// Uses LocalCoopTransport now; can be replaced via Coop.setTransport(...) with WSS / WebRTC later
// without rewriting game scripts.

class LocalCoopTransport {
  constructor() {
    this._listeners = new Set();
    this.localPlayerId = 'host';
    this.isHostFlag = true;
  }
  isHost() { return this.isHostFlag; }
  getLocalPlayerId() { return this.localPlayerId; }
  send(event, payload) {
    // In local 2-screen emulator, dispatch synchronously to local subscribers.
    for (const fn of this._listeners) {
      try { fn(event, payload); } catch (e) { console.warn('[CoopTransport]', e); }
    }
  }
  onMessage(fn) {
    if (typeof fn === 'function') this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
}

const Coop = {
  active: false,
  netMode: false,
  _netSyncTimer: null,
  _netUnsub: null,
  _netStatusUnsub: null,
  _netLastSentAt: 0,
  _netStatusState: 'connected',
  _recentlyLeftPeers: new Map(),
  _netPillEl: null,
  _netOnHostLeft: null,
  _netOnKicked: null,
  _netBaseTemplate: null,
  _netInterpTimer: null,
  transport: new LocalCoopTransport(),
  activePlayerId: 'host',
  _mountedPlayerId: 'host',
  _contextPlayerId: null,
  _hudBar: null,
  _toastEl: null,
  _toastTimer: 0,
  _toastText: '',

  // Map<playerId, playerRecord>
  players: new Map(),
  // Map<promptId, playerId>
  promptLocks: new Map(),
  // Set<promptId> that operate per-player (e.g. Flashlight pickup)
  perPlayerPrompts: new Set(),
  // Map<promptId, Set<playerId>>
  perPlayerDisabled: new Map(),
  // Map<itemId, { itemId, holderId, promptObj, promptId, prevEnabled, actionText, objectText, consumed }>
  keyItems: new Map(),
  // Per-player solo challenge levels (e.g. Parkour: confirmation dialog, single runner lock, and live spectator)
  soloTrials: new Map(),
  spectators: new Map(),
  _confirmByPlayer: new Map(),
  _confirmEl: null,
  _spectateBarEl: null,
  _specJustExitedAt: 0,
  // Active group level-teleport / train-crash countdown
  groupTeleport: {
    active: false,
    levelName: null,
    promptObj: null,
    promptId: null,
    promptObjs: [],
    promptIds: [],
    returnToLastPos: false,
    trainCrash: false,
    onComplete: null,
    timeout: 30,
    remaining: 30,
    confirmed: new Set(),
    disabledFor: new Map()
  },

  _leaveCbs: [],
  _joinCbs: [],
  _soundIndicators: new Set(),

  // In-game chat state (visible to all players on all levels during Co-op)
  _chatMaxLen: 160,
  _chatMessages: [],
  _chatOpen: false,
  _chatUnread: 0,
  _chatWarnedSession: false,
  _chatWrapEl: null,
  _chatToggleBtn: null,
  _chatBadgeEl: null,
  _chatPanelEl: null,
  _chatListEl: null,
  _chatInputEl: null,
  _chatCountEl: null,
  _chatTransportUnsub: null,
  _chatPalette: ['#38bdf8', '#fbbf24', '#4ade80', '#f472b6', '#a78bfa', '#fb923c', '#2dd4bf', '#f87171', '#60a5fa', '#c084fc', '#facc15', '#34d399'],

  // Optional custom networking backend swap (WSS / WebRTC)
  setTransport(tr) {
    if (tr && typeof tr.send === 'function' && typeof tr.onMessage === 'function') {
      this.transport = tr;
    }
  },

  isActive() { return !!this.active; },
  isStageMode() { return !!this.stageActive; },
  isLocalController() { return !this.stageActive || this.activeControllerId === this.stageLocalId; },
  isLocalSpectator() { return !!(this.stageActive && this.activeControllerId !== this.stageLocalId); },
  isLocalHost() { return !this.stageActive || this.stageLocalId === 'host'; },
  isSplitScreen() { return false; },
  isHost() { return this.stageActive ? (this.stageLocalId === 'host') : (this.active ? (this.getContextPlayerId() === 'host') : true); },
  getLocalPlayerId() {
    if (this.stageActive) return this.stageLocalId || 'host';
    if (!this.active) return 'host';
    return this.activePlayerId;
  },
  getContextPlayerId() {
    if (this.stageActive) return this.stageLocalId || 'host';
    if (!this.active) return 'host';
    return this._contextPlayerId || this.activePlayerId || 'host';
  },
  getPlayerCount() {
    if (!this.active && !this.stageActive) return 1;
    let count = 0;
    this.players.forEach(p => { if (p && p.connected) count++; });
    return Math.max(1, count);
  },
  getConnectedIds() {
    const out = [];
    this.players.forEach((p, id) => { if (p.connected) out.push(id); });
    return out;
  },
  getPlayer(id) {
    return this.players.get(id || this.getContextPlayerId()) || null;
  },
  getActivePlayer() {
    return this.players.get(this.activePlayerId) || null;
  },
  getOtherPlayers(exceptId) {
    const ex = exceptId || this.activePlayerId;
    const out = [];
    this.players.forEach((p, id) => {
      if (id !== ex && p.connected) out.push(p);
    });
    return out;
  },

  // Run callback with a specific player bound as the script context (UI, Inventory, Thought, Audio scope="local")
  withContextPlayer(playerId, fn) {
    if (!this.active) return fn();
    const prevCtx = this._contextPlayerId;
    const prevMounted = this._mountedPlayerId || this.activePlayerId;
    const rec = this.players.get(playerId);
    const vp = (typeof Viewport !== 'undefined') ? Viewport : null;
    const se = (typeof ScriptEngine !== 'undefined') ? ScriptEngine : null;
    const needSwap = !!(rec && playerId !== prevMounted);
    const lvlObj = (typeof Level !== 'undefined' && Level.data) ? Level.data : null;
    const prevLvlId = lvlObj ? lvlObj.currentLevelId : null;
    const targetLvlId = (rec && rec.levelId && lvlObj?.levels?.[rec.levelId]) ? rec.levelId : prevLvlId;
    const needLvlSwap = !!(lvlObj && targetLvlId && targetLvlId !== prevLvlId);

    // Flush currently mounted player's live refs before temporary swap
    if (needSwap && vp && se) {
      const mountedRec = this.players.get(prevMounted);
      if (mountedRec) this._saveRecordFromEngine(mountedRec);
      this._applyRecordToEngine(rec, false);
    }
    if (needLvlSwap) {
      lvlObj.currentLevelId = targetLvlId;
      if (typeof Level.invalidateObjectMap === 'function') Level.invalidateObjectMap();
      else { Level._objMapSrc = null; Level._objMap = null; Level._objMapLen = -1; }
    }
    this._contextPlayerId = playerId;
    try {
      return fn();
    } finally {
      this._contextPlayerId = prevCtx;
      if (needLvlSwap) {
        lvlObj.currentLevelId = prevLvlId;
        if (typeof Level.invalidateObjectMap === 'function') Level.invalidateObjectMap();
        else { Level._objMapSrc = null; Level._objMap = null; Level._objMapLen = -1; }
      }
      if (needSwap && vp && se) {
        this._saveRecordFromEngine(rec);
        const orig = this.players.get(prevMounted);
        if (orig) this._applyRecordToEngine(orig, false);
      }
    }
  },

  _inAsyncContext: false,
  _asyncResolveQueue: [],
  _asyncFlushScheduled: false,

  _drainMicrotasks(ticks, done) {
    if (ticks <= 0) { done(); return; }
    queueMicrotask(() => this._drainMicrotasks(ticks - 1, done));
  },

  flushAsyncResolutions() {
    if (!this.active || this._inAsyncContext || this._asyncFlushScheduled || this._asyncResolveQueue.length === 0) return;
    if (typeof Viewport !== 'undefined' && Viewport._inUpdate) return;
    this._asyncFlushScheduled = true;
    queueMicrotask(() => {
      this._asyncFlushScheduled = false;
      if (!this.active || this._inAsyncContext || this._asyncResolveQueue.length === 0) return;
      if (typeof Viewport !== 'undefined' && Viewport._inUpdate) {
        this.flushAsyncResolutions();
        return;
      }
      const next = this._asyncResolveQueue.shift();
      this.runAsyncResolution(next.playerId, next.fn);
    });
  },

  beginAsyncContext(playerId) {
    if (!this.active || !playerId) return null;
    this._inAsyncContext = true;
    const prevCtx = this._contextPlayerId;
    const prevMounted = this._mountedPlayerId || this.activePlayerId;
    const rec = this.players.get(playerId);
    const vp = (typeof Viewport !== 'undefined') ? Viewport : null;
    const se = (typeof ScriptEngine !== 'undefined') ? ScriptEngine : null;
    const needSwap = !!(rec && playerId !== prevMounted);
    const lvlObj = (typeof Level !== 'undefined' && Level.data) ? Level.data : null;
    const prevLvlId = lvlObj ? lvlObj.currentLevelId : null;
    const targetLvlId = (rec && rec.levelId && lvlObj?.levels?.[rec.levelId]) ? rec.levelId : prevLvlId;
    const needLvlSwap = !!(lvlObj && targetLvlId && targetLvlId !== prevLvlId);

    if (needSwap && vp && se) {
      const mountedRec = this.players.get(prevMounted);
      if (mountedRec) this._saveRecordFromEngine(mountedRec);
      this._applyRecordToEngine(rec, false);
    }
    if (needLvlSwap) {
      lvlObj.currentLevelId = targetLvlId;
      if (typeof Level.invalidateObjectMap === 'function') Level.invalidateObjectMap();
      else { Level._objMapSrc = null; Level._objMap = null; Level._objMapLen = -1; }
    }
    this._contextPlayerId = playerId;
    return { playerId, prevCtx, prevMounted, rec, needSwap, lvlObj, prevLvlId, needLvlSwap, _ended: false };
  },

  endAsyncContext(tok) {
    if (!tok || tok._ended) return;
    tok._ended = true;
    const vp = (typeof Viewport !== 'undefined') ? Viewport : null;
    const se = (typeof ScriptEngine !== 'undefined') ? ScriptEngine : null;
    this._contextPlayerId = tok.prevCtx;
    if (tok.needLvlSwap && tok.lvlObj) {
      tok.lvlObj.currentLevelId = tok.prevLvlId;
      if (typeof Level !== 'undefined' && typeof Level.invalidateObjectMap === 'function') Level.invalidateObjectMap();
      else if (typeof Level !== 'undefined') { Level._objMapSrc = null; Level._objMap = null; Level._objMapLen = -1; }
    }
    if (tok.needSwap && tok.rec && vp && se) {
      this._saveRecordFromEngine(tok.rec);
      const orig = this.players.get(tok.prevMounted);
      if (orig) this._applyRecordToEngine(orig, false);
    }
    this._inAsyncContext = false;
    if (this._asyncResolveQueue.length > 0) {
      if (typeof Viewport !== 'undefined' && Viewport._inUpdate) {
        this.flushAsyncResolutions();
      } else {
        const next = this._asyncResolveQueue.shift();
        this.runAsyncResolution(next.playerId, next.fn);
      }
    }
  },

  runAsyncResolution(playerId, fn) {
    if (!this.active || !playerId) { fn(); return; }
    if (this._inAsyncContext || (typeof Viewport !== 'undefined' && Viewport._inUpdate)) {
      this._asyncResolveQueue.push({ playerId, fn });
      if (!(typeof Viewport !== 'undefined' && Viewport._inUpdate)) this.flushAsyncResolutions();
      return;
    }
    const tok = this.beginAsyncContext(playerId);
    try { fn(); }
    finally { this._drainMicrotasks(6, () => this.endAsyncContext(tok)); }
  },

  // Lightweight Lua-safe player handle passed to onTriggered(player), onPlayerLeave(player), etc.
  makePlayerHandle(id) {
    const self = this;
    const pid = id || this.getContextPlayerId();
    const rec = this.players.get(pid);
    const label = rec ? rec.name : (pid === 'peer1' ? 'Friend' : 'Host');
    return {
      id: pid,
      name: label,
      isHost: pid === 'host',
      get isLocal() { return !self.active || pid === self.activePlayerId; },
      get x() {
        const r = self.players.get(pid);
        if (!r) return 0;
        if (pid === self.activePlayerId && typeof Viewport !== 'undefined' && Viewport.play) return Viewport.play.x;
        return r.play ? r.play.x : 0;
      },
      get y() {
        const r = self.players.get(pid);
        if (!r) return 0;
        if (pid === self.activePlayerId && typeof Viewport !== 'undefined' && Viewport.play) return Viewport.play.y;
        return r.play ? r.play.y : 0;
      },
      hasItem(itemId) {
        return self.withContextPlayer(pid, () => {
          return (typeof ScriptEngine !== 'undefined') ? ScriptEngine.inventory.some(i => i.id === itemId) : false;
        });
      },
      addItem(idOrOpts, name, invIcon, handIcon) {
        return self.withContextPlayer(pid, () => {
          return (typeof ScriptEngine !== 'undefined') ? ScriptEngine.addItem(idOrOpts, name, invIcon, handIcon) : false;
        });
      },
      removeItem(itemId) {
        return self.withContextPlayer(pid, () => {
          if (typeof ScriptEngine === 'undefined') return false;
          const idx = ScriptEngine.inventory.findIndex(i => i.id === itemId);
          if (idx === -1) return false;
          ScriptEngine.inventory.splice(idx, 1);
          if (idx === ScriptEngine.activeSlotIdx) ScriptEngine.activeSlotIdx = -1;
          else if (idx < ScriptEngine.activeSlotIdx) ScriptEngine.activeSlotIdx--;
          self.onKeyItemRemoved(itemId, pid);
          return true;
        });
      },
      showThought(text, sec = 3) {
        self.showThoughtFor(pid, text, sec);
      }
    };
  },

  _clonePlayTemplate(basePlay, overridePos) {
    const p = {
      ...basePlay,
      x: overridePos.x,
      y: overridePos.y,
      camX: overridePos.x,
      camY: overridePos.y,
      vx: 0,
      vy: 0,
      _iceVx: 0,
      _iceVy: 0,
      _onIce: false,
      _actualVx: 0,
      _moveInputX: 0,
      keys: {},
      _touchingIds: new Set(),
      activePromptObj: null,
      promptHoldTimer: 0,
      ladderId: null,
      ladderPromptInfo: null,
      sofaId: null,
      sofaPromptInfo: null,
      moveTarget: null,
      moveRing: null,
      _playPointerDown: false,
      walkSound: null,
      skinAnim: 0
    };
    return p;
  },

  _makeEmptyThought() {
    return { text: '', alpha: 0, forceText: '', forceUntil: 0, suppress: false };
  },

  _makeEmptyBattery() {
    return { alpha: 0, shown: 1, on: false };
  },

  // Start 2-screen Co-op test session
  start(basePlay) {
    this.reset(true);
    this.active = true;
    this.activePlayerId = 'host';
    this._contextPlayerId = null;

    // Resolve peer skin distinct from host skin if available
    const allSkins = (typeof SKINS !== 'undefined' && Array.isArray(SKINS)) ? SKINS : [];
    const hostSkin = basePlay.skin || allSkins[0] || null;
    const peerSkin = allSkins.find(s => s && hostSkin && s.id !== hostSkin.id) || hostSkin;

    const hostPlay = this._clonePlayTemplate(basePlay, { x: basePlay.x - 18, y: basePlay.y });
    hostPlay.skin = hostSkin;
    const peerPlay = this._clonePlayTemplate(basePlay, { x: basePlay.x + 18, y: basePlay.y });
    peerPlay.skin = peerSkin;

    // Keep slight offset safe from walls
    if (typeof Viewport !== 'undefined' && Viewport.collides) {
      if (Viewport.collides(hostPlay.x, hostPlay.y, hostPlay.r || 12)) hostPlay.x = basePlay.x;
      if (Viewport.collides(peerPlay.x, peerPlay.y, peerPlay.r || 12)) peerPlay.x = basePlay.x;
    }

    const usedColors = new Set();
    const pickChatColor = () => {
      const avail = this._chatPalette.filter(col => !usedColors.has(col));
      const pool = avail.length ? avail : this._chatPalette;
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      usedColors.add(chosen);
      return chosen;
    };

    const startLvlId = (typeof Level !== 'undefined' && Level.data?.currentLevelId) ? Level.data.currentLevelId : null;
    this.players.set('host', {
      id: 'host',
      name: 'Host',
      isHost: true,
      connected: true,
      color: '#38bdf8',
      chatColor: pickChatColor(),
      levelId: startLvlId,
      lastPosByLevel: new Map(),
      play: hostPlay,
      inventory: [],
      activeSlotIdx: -1,
      thoughtState: this._makeEmptyThought(),
      battery: this._makeEmptyBattery(),
      beam: null,
      lbl: null,
      uiWindow: null
    });

    this.players.set('peer1', {
      id: 'peer1',
      name: 'Friend',
      isHost: false,
      connected: true,
      color: '#fbbf24',
      chatColor: pickChatColor(),
      levelId: startLvlId,
      lastPosByLevel: new Map(),
      play: peerPlay,
      inventory: [],
      activeSlotIdx: -1,
      thoughtState: this._makeEmptyThought(),
      battery: this._makeEmptyBattery(),
      beam: null,
      lbl: null,
      uiWindow: null
    });

    // Bind host as initial live engine state
    this._applyRecordToEngine(this.players.get('host'));
    this.ensureHudBar();
    this.updateHudBar();
    this.initChatSession();
    if (typeof GameMenu !== 'undefined') {
      GameMenu.syncSplitSide?.();
      GameMenu.syncChatButton?.();
    }
  },

  startNetwork(basePlay, netTransport, meta = {}) {
    return this.startStage(basePlay, netTransport, meta);
  },

  _startLegacyNetwork(basePlay, netTransport, meta = {}) {
    this.reset(true);
    this.netMode = true;
    this.setTransport(netTransport);
    this._netBaseTemplate = basePlay;
    this._netOnHostLeft = meta.onHostLeft || null;
    this._netOnKicked = meta.onKicked || null;
    this.active = true;
    const localId = netTransport.getLocalPlayerId();
    this.activePlayerId = localId;
    this._mountedPlayerId = localId;
    this._contextPlayerId = null;

    const allSkins = (typeof SKINS !== 'undefined' && Array.isArray(SKINS)) ? SKINS : [];
    const chosenSkin = allSkins.find(s => s && s.id === meta.skinId) || basePlay.skin || allSkins[0] || null;
    const startLvlId = (typeof Level !== 'undefined' && Level.data?.currentLevelId) ? Level.data.currentLevelId : null;
    const localPlay = this._clonePlayTemplate(basePlay, { x: basePlay.x, y: basePlay.y });
    localPlay.skin = chosenSkin;

    const usedColors = new Set();
    const pickChatColor = (preferred) => {
      if (preferred && !usedColors.has(preferred)) { usedColors.add(preferred); return preferred; }
      const avail = this._chatPalette.filter(col => !usedColors.has(col));
      const pool = avail.length ? avail : this._chatPalette;
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      usedColors.add(chosen);
      return chosen;
    };

    const localRec = {
      id: localId,
      name: String(meta.name || (localId === 'host' ? 'Host' : 'Player')).slice(0, 24),
      isHost: localId === 'host',
      connected: true,
      color: localId === 'host' ? '#38bdf8' : (meta.color || '#fbbf24'),
      chatColor: pickChatColor(meta.color),
      levelId: startLvlId,
      lastPosByLevel: new Map(),
      play: localPlay,
      inventory: [],
      activeSlotIdx: -1,
      thoughtState: this._makeEmptyThought(),
      battery: this._makeEmptyBattery(),
      beam: null,
      lbl: null,
      uiWindow: null,
      lastSeen: Date.now()
    };
    this.players.set(localId, localRec);
    this._applyRecordToEngine(localRec);
    this._recentlyLeftPeers.clear();
    this._netLastSentAt = 0;
    this._netStatusState = 'connected';
    this.initChatSession();
    this._ensureNetPill();
    this._updateNetPill();

    if (localId !== 'host') {
      this._ensureRemotePlayer('host', { name: 'Host', isHost: true, color: '#38bdf8' });
    }

    if (this._netStatusUnsub) { try { this._netStatusUnsub(); } catch (_) {} }
    if (typeof netTransport.onStatus === 'function') {
      this._netStatusUnsub = netTransport.onStatus((info) => {
        if (!this.active || !this.netMode) return;
        this._netStatusState = info?.status || 'connected';
        this._updateNetPill();
      });
    }

    // Wire host peer admission/removal
    netTransport.onPeerEvents({
      onJoin: (profile) => {
        if (!this.active || !this.netMode) return;
        const pid = profile?.id;
        if (!pid || pid === localId) return;
        this._recentlyLeftPeers.delete(pid);
        this._ensureRemotePlayer(pid, profile);
        this._postSystemChat(`${profile.name || 'Игрок'} присоединился к комнате.`);
        this._broadcastFullSync(pid);
        this._updateNetPill();
        this._joinCbs.forEach(fn => { try { fn(this.players.get(pid)); } catch (_) {} });
      },
      onLeave: (pid) => {
        if (!this.active || !this.netMode) return;
        const rec = this.players.get(pid);
        if (rec && rec.connected) {
          this.disconnectPeer(pid, { silentKick: true });
          this._updateNetPill();
        }
      }
    });

    if (this._netUnsub) { try { this._netUnsub(); } catch (_) {} }
    this._netUnsub = netTransport.onMessage((ev, payload) => {
      if (!this.active || !this.netMode) return;
      this._handleNetEvent(ev, payload);
    });

    // Adaptive state sync loop (low rate when solo in room; ~11-15 Hz when players present)
    if (this._netSyncTimer) clearInterval(this._netSyncTimer);
    this._netSyncTimer = setInterval(() => this._sendLocalNetState(), 66);

    // Smooth remote player interpolation (~60 fps)
    if (this._netInterpTimer) clearInterval(this._netInterpTimer);
    this._netInterpTimer = setInterval(() => this._stepRemoteInterpolation(), 16);

    if (localId !== 'host') {
      netTransport._sendRaw?.({
        kind: 'game',
        from: localId,
        to: 'host',
        event: 'coop:sync_req',
        payload: { id: localId }
      });
    }

    if (typeof GameMenu !== 'undefined') {
      GameMenu.syncSplitSide?.();
      GameMenu.syncChatButton?.();
    }
  },

  _ensureRemotePlayer(pid, meta = {}) {
    const leftAt = this._recentlyLeftPeers?.get(pid);
    if (leftAt && (Date.now() - leftAt < 15000)) {
      return null;
    }
    if (this.players.has(pid)) {
      const existing = this.players.get(pid);
      existing.connected = true;
      existing.lastSeen = Date.now();
      if (meta.name) existing.name = String(meta.name).slice(0, 24);
      return existing;
    }
    const base = this._netBaseTemplate || (typeof Viewport !== 'undefined' ? Viewport.play : { x: 0, y: 0, r: 12 });
    const allSkins = (typeof SKINS !== 'undefined' && Array.isArray(SKINS)) ? SKINS : [];
    const skinObj = allSkins.find(s => s && s.id === meta.skinId) || allSkins[1] || allSkins[0] || null;
    const pPlay = this._clonePlayTemplate(base, {
      x: Number.isFinite(meta.x) ? meta.x : base.x,
      y: Number.isFinite(meta.y) ? meta.y : base.y
    });
    pPlay.skin = skinObj;
    const rec = {
      id: pid,
      name: String(meta.name || (pid === 'host' ? 'Host' : 'Player')).slice(0, 24),
      isHost: pid === 'host',
      connected: true,
      color: meta.color || (pid === 'host' ? '#38bdf8' : '#fbbf24'),
      chatColor: meta.chatColor || meta.color || '#fbbf24',
      levelId: meta.levelId || (typeof Level !== 'undefined' ? Level.data?.currentLevelId : null),
      lastPosByLevel: new Map(),
      play: pPlay,
      inventory: [],
      activeSlotIdx: -1,
      thoughtState: this._makeEmptyThought(),
      battery: this._makeEmptyBattery(),
      beam: null,
      lbl: null,
      uiWindow: null,
      lastSeen: Date.now(),
      _netTarget: null
    };
    this.players.set(pid, rec);
    return rec;
  },

  _serializePlayerSnap(rec) {
    const p = rec.play || {};
    return {
      id: rec.id,
      name: rec.name,
      isHost: rec.isHost,
      color: rec.color,
      chatColor: rec.chatColor,
      skinId: p.skin?.id || null,
      levelId: rec.levelId || null,
      x: Math.round((Number(p.x) || 0) * 10) / 10,
      y: Math.round((Number(p.y) || 0) * 10) / 10,
      vx: Math.round((Number(p.vx) || 0) * 10) / 10,
      vy: Math.round((Number(p.vy) || 0) * 10) / 10,
      dir: Number(p.facing ?? p.dir ?? 1) || 1,
      moving: !!(p.moving || Math.abs(Number(p.vx) || 0) > 4 || Math.abs(Number(p.vy) || 0) > 4),
      onLadder: !!p.onLadder,
      flashlightOn: !!(p.flashlightOn || rec.battery?.on)
    };
  },

  _sendLocalNetState() {
    if (!this.active || !this.netMode || !this.transport) return;
    const now = Date.now();

    // Ghost watchdog (12s silence): Host kicks ghost peers; Client exits if Host went dark
    if (this.activePlayerId === 'host') {
      this.players.forEach((rec, pid) => {
        if (pid === 'host' || !rec.connected) return;
        if (rec.lastSeen && now - rec.lastSeen > 12000) {
          this.disconnectPeer(pid, { silentKick: true });
          this.transport?._handlePeerGone?.(pid);
          this._updateNetPill();
        }
      });
    } else {
      const hostRec = this.players.get('host');
      if (hostRec && hostRec.lastSeen && now - hostRec.lastSeen > 12000) {
        const cb = this._netOnHostLeft;
        this.stopNetwork();
        if (typeof cb === 'function') cb('Хост отключился или потерял связь.');
        return;
      }
    }

    if (!this.transport.connected) return;
    const count = this.getPlayerCount();
    // Never spam Upstash/relay with player state when solo host is waiting in room
    if (this.activePlayerId === 'host' && count <= 1) return;
    const isRelay = this.transport.activeChannel === 'mqtt_relay' || this.transport.activeChannel === 'vercel_relay';
    const minInterval = count <= 1 ? 2500 : (isRelay ? 105 : 66);
    if (now - this._netLastSentAt < minInterval) return;

    const localRec = this.players.get(this.activePlayerId);
    if (!localRec) return;
    if (typeof Viewport !== 'undefined' && Viewport.play) {
      localRec.play = Viewport.play;
      localRec.levelId = (typeof Level !== 'undefined' ? Level.data?.currentLevelId : localRec.levelId);
    }
    const snap = this._serializePlayerSnap(localRec);
    // Top-down movement mutates p.x/p.y without writing p.vx/p.vy; infer velocity from displacement
    if (this._lastNetSnap && this._lastNetSnap.levelId === snap.levelId) {
      const prev = this._lastNetSnap;
      const dtSent = (now - (this._netLastSentAt || now)) / 1000;
      if (dtSent > 0.02 && dtSent < 0.6 && Math.abs(snap.vx) < 0.5 && Math.abs(snap.vy) < 0.5) {
        const dxPos = snap.x - prev.x;
        const dyPos = snap.y - prev.y;
        if (Math.hypot(dxPos, dyPos) > 0.5) {
          snap.vx = Math.max(-600, Math.min(600, Math.round((dxPos / dtSent) * 10) / 10));
          snap.vy = Math.max(-600, Math.min(600, Math.round((dyPos / dtSent) * 10) / 10));
          snap.moving = true;
        }
      }
      if (isRelay) {
        const unchanged = Math.abs(snap.x - prev.x) < 0.35
          && Math.abs(snap.y - prev.y) < 0.35
          && snap.moving === prev.moving
          && snap.dir === prev.dir
          && snap.skinId === prev.skinId
          && snap.levelId === prev.levelId
          && snap.flashlightOn === prev.flashlightOn
          && snap.onLadder === prev.onLadder;
        if (unchanged && (now - this._netLastSentAt) < 2500) return;
      }
    }
    this._netLastSentAt = now;
    this._lastNetSnap = snap;
    this.transport._sendRaw?.({
      kind: 'game',
      from: this.activePlayerId,
      to: '*',
      event: 'coop:pstate',
      payload: snap
    });
    this._updateNetPill();
  },

  _broadcastFullSync(targetId = '*') {
    if (!this.netMode || this.activePlayerId !== 'host') return;
    const playersArr = [];
    this.players.forEach((rec) => {
      if (rec.connected) playersArr.push(this._serializePlayerSnap(rec));
    });
    this.transport._sendRaw?.({
      kind: 'game',
      from: 'host',
      to: targetId,
      event: 'coop:sync_full',
      payload: {
        levelId: (typeof Level !== 'undefined' ? Level.data?.currentLevelId : null),
        players: playersArr,
        promptLocks: Array.from(this.promptLocks.entries()),
        chat: this._chatMessages.filter(m => !m.hostOnly && !m.onlyForPlayerId).slice(-30)
      }
    });
  },

  _handleNetEvent(ev, payload) {
    if (ev === 'coop:pstate' && payload?.id && payload.id !== this.activePlayerId) {
      const rec = this._ensureRemotePlayer(payload.id, payload);
      if (!rec) return;
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const prevT = rec._netTarget;
      const prevLvl = rec.levelId;
      rec.lastSeen = Date.now();
      rec.levelId = payload.levelId || rec.levelId;
      let vx = Number(payload.vx) || 0;
      let vy = Number(payload.vy) || 0;
      let moving = !!payload.moving;
      const nextX = Number(payload.x) || 0;
      const nextY = Number(payload.y) || 0;
      if (Math.hypot(vx, vy) < 1 && prevT && prevLvl === rec.levelId) {
        const dtRecv = (nowPerf - (prevT.recvAt || nowPerf)) / 1000;
        if (dtRecv > 0.015 && dtRecv < 0.55) {
          const dxr = nextX - prevT.x;
          const dyr = nextY - prevT.y;
          if (Math.hypot(dxr, dyr) > 1.0) {
            vx = Math.max(-600, Math.min(600, dxr / dtRecv));
            vy = Math.max(-600, Math.min(600, dyr / dtRecv));
            moving = true;
          }
        }
      }
      rec._netTarget = {
        x: nextX,
        y: nextY,
        vx,
        vy,
        dir: payload.dir,
        moving,
        onLadder: !!payload.onLadder,
        recvAt: nowPerf
      };
      if (rec.play) {
        if (payload.skinId && typeof SKINS !== 'undefined' && Array.isArray(SKINS)) {
          const sk = (typeof CustomSkins !== 'undefined' && CustomSkins.find(payload.skinId)) || SKINS.find(s => s && s.id === payload.skinId);
          if (sk) rec.play.skin = sk;
        }
        if (payload.dir !== undefined && !moving) {
          rec.play.facing = payload.dir;
          rec.play.dir = payload.dir;
        }
        rec.play.moving = moving;
        rec.play.onLadder = !!payload.onLadder;
        rec.play.flashlightOn = !!payload.flashlightOn;
      }
      if (rec.battery) rec.battery.on = !!payload.flashlightOn;
      return;
    }
    if (ev === 'coop:sync_req' && this.activePlayerId === 'host' && payload?.id) {
      this._broadcastFullSync(payload.id);
      return;
    }
    if (ev === 'coop:sync_full' && this.activePlayerId !== 'host' && payload) {
      if (Array.isArray(payload.players)) {
        payload.players.forEach(p => {
          if (p && p.id && p.id !== this.activePlayerId) {
            const rec = this._ensureRemotePlayer(p.id, p);
            if (rec.play) { rec.play.x = p.x; rec.play.y = p.y; }
          }
        });
      }
      if (Array.isArray(payload.promptLocks)) {
        this.promptLocks.clear();
        payload.promptLocks.forEach(([k, v]) => this.promptLocks.set(k, v));
      }
      if (Array.isArray(payload.chat) && this._chatMessages.length <= 1) {
        payload.chat.forEach(m => { if (m && m.kind !== 'warning') this._appendChatMessage(m); });
      }
      if (payload.levelId && typeof Level !== 'undefined' && Level.data?.currentLevelId !== payload.levelId) {
        try { Level.loadLevel?.(payload.levelId); } catch (_) {}
      }
      this._updateNetPill();
      return;
    }
    if (ev === 'coop:hb' && payload?.id && payload.id !== this.activePlayerId) {
      const rec = this.players.get(payload.id);
      if (rec) rec.lastSeen = Date.now();
      return;
    }
    if (ev === 'coop:kick' && payload?.targetId === this.activePlayerId) {
      const cb = this._netOnKicked;
      this.stopNetwork();
      if (typeof cb === 'function') cb('Хост исключил вас из комнаты.');
      return;
    }
    if (ev === 'net:host_left') {
      const cb = this._netOnHostLeft;
      this.stopNetwork();
      if (typeof cb === 'function') cb('Хост отключился.');
      return;
    }
    if (ev === 'coop:prompt_trig' && payload?.promptId && payload.playerId && payload.playerId !== this.activePlayerId) {
      const rec = this.players.get(payload.playerId);
      if (rec) {
        rec.lastSeen = Date.now();
        if (payload.levelId) rec.levelId = payload.levelId;
      }
      const lvlObj = (typeof Level !== 'undefined' && payload.levelId && Level.data?.levels?.[payload.levelId])
        ? Level.data.levels[payload.levelId]
        : (typeof Level !== 'undefined' ? Level.getCurrentLevel?.() : null);
      const prObj = lvlObj?.objects?.find(o => o && o.id === payload.promptId) || null;
      if (prObj && typeof Viewport !== 'undefined' && typeof Viewport.triggerPrompt === 'function') {
        Viewport.triggerPrompt(prObj, { id: payload.playerId, _fromNet: true });
      }
      return;
    }
    if (ev === 'coop:peer_left' && payload?.id && payload.id !== this.activePlayerId) {
      this._recentlyLeftPeers.set(payload.id, Date.now());
      const rec = this.players.get(payload.id);
      if (rec && rec.connected) {
        rec.connected = false;
        this._postSystemChat(`${rec.name || 'Игрок'} покинул игру.`);
      }
      for (const [promptId, ownerId] of Array.from(this.promptLocks.entries())) {
        if (ownerId === payload.id) this.promptLocks.delete(promptId);
      }
      this._updateNetPill();
      return;
    }
  },

  _stepRemoteInterpolation() {
    if (!this.active || !this.netMode) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = this._interpLastAt ? Math.min(0.05, Math.max(0.004, (now - this._interpLastAt) / 1000)) : 0.016;
    this._interpLastAt = now;
    const TAU = Math.PI * 2;
    const posAlpha = 1 - Math.exp(-15 * dt);
    const turnAlpha = 1 - Math.exp(-16 * dt);
    const rttSec = Math.min(0.24, Math.max(0.03, (Number(this.transport?.rttMs) || 90) / 1000));
    const maxLead = Math.min(0.14, 0.06 + rttSec * 0.35);

    this.players.forEach((rec, pid) => {
      if (pid === this.activePlayerId || !rec.connected || !rec._netTarget || !rec.play) return;
      const t = rec._netTarget;
      const prevX = Number(rec.play.x) || 0;
      const prevY = Number(rec.play.y) || 0;

      // Client-side ping smoothing: gentle velocity dead-reckoning (RTT-scaled cap) + exponential filter
      const ageSec = t.moving ? Math.min(maxLead, Math.max(0, (now - (t.recvAt || now)) / 1000)) : 0;
      const predX = t.x + (Number(t.vx) || 0) * ageSec;
      const predY = t.y + (Number(t.vy) || 0) * ageSec;

      const dx = predX - prevX;
      const dy = predY - prevY;
      if (Math.hypot(dx, dy) > 220) {
        rec.play.x = t.x;
        rec.play.y = t.y;
      } else {
        rec.play.x = prevX + dx * posAlpha;
        rec.play.y = prevY + dy * posAlpha;
      }
      rec.play.vx = t.vx;
      rec.play.vy = t.vy;

      // 0-server-cost automatic character rotation / facing from motion vector
      const stepVx = (rec.play.x - prevX) / dt;
      const stepVy = (rec.play.y - prevY) / dt;
      const dirX = Math.hypot(t.vx || 0, t.vy || 0) > 8 ? t.vx : stepVx;
      const dirY = Math.hypot(t.vx || 0, t.vy || 0) > 8 ? t.vy : stepVy;
      const speed = Math.hypot(dirX, dirY);

      if (speed > 10) {
        const targetAngle = Math.atan2(dirY, dirX);
        const curAngle = Number.isFinite(rec.play.angle) ? rec.play.angle : targetAngle;
        const da = ((targetAngle - curAngle + Math.PI) % TAU + TAU) % TAU - Math.PI;
        let nextAngle = curAngle + (Math.abs(da) < 0.004 ? da : da * turnAlpha);
        nextAngle = ((nextAngle + Math.PI) % TAU + TAU) % TAU - Math.PI;
        rec.play.angle = nextAngle;
        if (Math.abs(dirX) > 6) {
          const nextFacing = dirX < 0 ? -1 : 1;
          rec.play.facing = nextFacing;
          rec.play.dir = nextFacing;
        }
        rec.play.moving = true;
        rec.play.walkPhase = (rec.play.walkPhase || 0) + dt * Math.min(18, 6 + speed * 0.045);
      } else {
        if (!Number.isFinite(rec.play.angle)) {
          rec.play.angle = (t.dir !== undefined && Number(t.dir) < 0) ? Math.PI : 0;
        }
        if (!t.moving) rec.play.moving = false;
      }
    });
  },

  _ensureNetPill() {
    if (this._netPillEl) return this._netPillEl;
    const host = document.getElementById('viewport-wrap') || document.body;
    const el = document.createElement('button');
    el.type = 'button';
    el.id = 'coop-net-pill';
    el.className = 'coop-net-pill hidden';
    el.title = 'Нажмите, чтобы скопировать ссылку-приглашение';
    el.onclick = () => {
      const code = this.transport?.getRoomCode?.() || '';
      if (!code) return;
      const u = new URL(window.location.href);
      u.searchParams.set('room', code);
      try { navigator.clipboard?.writeText(u.toString()); } catch (_) {}
      this.showToast(`Ссылка скопирована (код: ${code})`);
    };
    host.appendChild(el);
    this._netPillEl = el;
    return el;
  },

  _updateNetPill() {
    if (!this._netPillEl) return;
    if (!this.active || !this.netMode) {
      this._netPillEl.classList.add('hidden');
      return;
    }
    this._netPillEl.classList.remove('hidden');
    const code = this.transport?.getRoomCode?.() || '------';
    const count = this.getPlayerCount();
    const rtt = this.transport?.rttMs;
    const pingTxt = Number.isFinite(rtt) ? ` · ${rtt}мс` : '';
    const chTxt = this._netStatusState === 'reconnecting'
      ? 'переподкл...'
      : (this._netStatusState === 'error'
        ? 'ошибка сети'
        : (this.transport?.activeChannel === 'webrtc_p2p' ? 'P2P' : (this.transport?.activeChannel === 'custom_ws' ? 'WS' : (this.transport?.activeChannel === 'vercel_relay' ? 'HTTPS' : 'WSS'))));
    this._netPillEl.textContent = `${code} · ${count} игр.${pingTxt} · ${chTxt}`;
  },

  stopNetwork() {
    if (this.transport && typeof this.transport.disconnect === 'function') {
      try { this.transport.disconnect(); } catch (_) {}
    }
    this.transport = new LocalCoopTransport();
    this.reset(true);
  },

  reset(hideBar = true) {
    if (this._stageReset) { try { this._stageReset(hideBar); } catch (_) {} }
    if (this._netSyncTimer) { clearInterval(this._netSyncTimer); this._netSyncTimer = null; }
    if (this._netInterpTimer) { clearInterval(this._netInterpTimer); this._netInterpTimer = null; }
    if (this._netUnsub) { try { this._netUnsub(); } catch (_) {} this._netUnsub = null; }
    if (this._netStatusUnsub) { try { this._netStatusUnsub(); } catch (_) {} this._netStatusUnsub = null; }
    this._recentlyLeftPeers.clear();
    this._lastNetSnap = null;
    this._interpLastAt = 0;
    this.netMode = false;
    if (this._netPillEl) this._netPillEl.classList.add('hidden');
    this.active = false;
    this.activePlayerId = 'host';
    this._mountedPlayerId = 'host';
    this._contextPlayerId = null;
    this._inAsyncContext = false;
    this._asyncResolveQueue = [];
    this._asyncFlushScheduled = false;
    this.players.clear();
    this.promptLocks.clear();
    this.perPlayerPrompts.clear();
    this.perPlayerDisabled.clear();
    this.keyItems.clear();
    this._clearAllSoloTrials();
    this.spectators.clear();
    for (const [pid, entry] of Array.from(this._confirmByPlayer.entries())) {
      this._confirmByPlayer.delete(pid);
      try { entry?.resolve?.(false); } catch (_) {}
    }
    this._specJustExitedAt = 0;
    if (this._confirmEl) {
      this._confirmEl.classList.add('hidden');
      this._confirmEl.classList.remove('coop-half-left', 'coop-half-right');
      this._confirmEl.innerHTML = '';
    }
    if (this._spectateBarEl) {
      this._spectateBarEl.classList.add('hidden');
      this._spectateBarEl.classList.remove('coop-half-left', 'coop-half-right');
    }
    this.groupTeleport = {
      active: false,
      levelName: null,
      promptObj: null,
      promptId: null,
      promptObjs: [],
      promptIds: [],
      returnToLastPos: false,
      trainCrash: false,
      onComplete: null,
      timeout: 30,
      remaining: 30,
      confirmed: new Set(),
      disabledFor: new Map()
    };
    this._leaveCbs = [];
    this._joinCbs = [];
    this._soundIndicators.clear();
    this._toastText = '';
    this._toastTimer = 0;
    if (hideBar && this._hudBar) {
      this._hudBar.classList.add('hidden');
    }
    this._resetChat(hideBar);
    if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.resetCoopSessions) {
      RetroMinigameUI.resetCoopSessions();
    }
    if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.resetCoopSessions) {
      GeneratorMinigameUI.resetCoopSessions();
    }
    if (typeof GameMenu !== 'undefined') {
      GameMenu.syncSplitSide?.();
      GameMenu.syncChatButton?.();
    }
  },

  _saveActiveToRecord() {
    if (this._mountedPlayerId && this._mountedPlayerId !== this.activePlayerId) {
      const mountedRec = this.players.get(this._mountedPlayerId);
      if (mountedRec) this._saveRecordFromEngine(mountedRec);
      return;
    }
    const rec = this.players.get(this.activePlayerId);
    if (rec) this._saveRecordFromEngine(rec);
  },

  _saveRecordFromEngine(rec) {
    if (!rec) return;
    if (typeof Viewport !== 'undefined') {
      rec.play = Viewport.play;
      rec.thoughtState = Viewport.thoughtState;
      rec.battery = Viewport.battery;
      rec.beam = Viewport._beam || null;
      rec.lbl = Viewport._lbl || null;
    }
    if (typeof ScriptEngine !== 'undefined') {
      rec.inventory = ScriptEngine.inventory;
      rec.activeSlotIdx = ScriptEngine.activeSlotIdx;
    }
  },

  _applyRecordToEngine(rec, domSync = true) {
    if (!rec) return;
    this._mountedPlayerId = rec.id;
    if (typeof Viewport !== 'undefined') {
      Viewport.play = rec.play;
      Viewport.thoughtState = rec.thoughtState;
      Viewport.battery = rec.battery;
      Viewport._beam = rec.beam;
      Viewport._lbl = rec.lbl;
    }
    if (typeof ScriptEngine !== 'undefined') {
      ScriptEngine.inventory = rec.inventory;
      ScriptEngine.activeSlotIdx = rec.activeSlotIdx;
    }
    if (typeof GameUI !== 'undefined' && GameUI.syncActivePlayer) {
      GameUI.syncActivePlayer(rec.id, domSync);
    }
    if (domSync && typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.syncActivePlayer) {
      RetroMinigameUI.syncActivePlayer(rec.id);
    }
    if (domSync && typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.syncActivePlayer) {
      GeneratorMinigameUI.syncActivePlayer(rec.id);
    }
    if (domSync) {
      this._renderConfirmForActive();
      this._renderSpectateBarForActive();
    }
  },

  switchActivePlayer(playerId) {
    if (!this.active) return false;
    const target = this.players.get(playerId);
    if (!target || !target.connected) return false;
    if (this.activePlayerId === playerId) return true;

    // Clear held keys on the outgoing player so they don't keep sliding forever
    const prevRec = this.players.get(this.activePlayerId);
    if (prevRec && prevRec.play && prevRec.play.keys) {
      for (const k in prevRec.play.keys) prevRec.play.keys[k] = false;
      if (prevRec.play.walkSound) {
        try { prevRec.play.walkSound.stop(); } catch (_) {}
      }
      prevRec.play.promptHoldTimer = 0;
    }
    this._saveActiveToRecord();
    this.activePlayerId = playerId;
    if (typeof Level !== 'undefined' && Level.data && target.levelId && Level.data.levels?.[target.levelId] && Level.data.currentLevelId !== target.levelId) {
      Level.data.currentLevelId = target.levelId;
      Level._objMapSrc = null; Level._objMap = null; Level._objMapLen = -1;
      if (typeof Viewport !== 'undefined') Viewport.invalidateScene?.();
      if (typeof FX !== 'undefined') { FX.clearCaches?.(); FX._segs = null; FX.invalidateBake?.(true); }
    }
    this._applyRecordToEngine(target);
    this.updateHudBar();
    this._syncChatSplitSide();
    this._renderChatList();
    if (typeof GameMenu !== 'undefined') {
      GameMenu.syncSplitSide?.();
      GameMenu.syncChatButton?.();
    }
    return true;
  },

  toggleActivePlayer() {
    if (!this.active) return false;
    const nextId = this.activePlayerId === 'host' ? 'peer1' : 'host';
    return this.switchActivePlayer(nextId);
  },

  // ---------- Disconnect / Reconnect simulation ----------
  disconnectPeer(playerId = 'peer1', opts = {}) {
    if (this.stageActive) {
      if (!playerId || playerId === 'host') return false;
      const rec = this.players.get(playerId);
      if (!rec || !rec.connected) return false;
      this._stageSend('stage:kicked', { targetId: playerId, msg: 'Хост исключил вас из трибуны.' }, playerId);
      this._handleStagePeerLeave(playerId);
      return true;
    }
    if (!this.active || playerId === 'host') return false;
    const rec = this.players.get(playerId);
    if (!rec || !rec.connected) return false;

    // Save current state if peer was active, then focus back to host
    if (this.activePlayerId === playerId) {
      this._saveActiveToRecord();
      if (rec.play?.keys) {
        for (const k in rec.play.keys) rec.play.keys[k] = false;
      }
      if (rec.play?.walkSound) {
        try { rec.play.walkSound.stop(); } catch (_) {}
      }
      this.activePlayerId = 'host';
      this._applyRecordToEngine(this.players.get('host'));
    }

    rec.connected = false;
    if (this.netMode) {
      this._recentlyLeftPeers.set(playerId, Date.now());
      this.transport?._hostPeers?.delete?.(playerId);
      this._postSystemChat(`${rec.name || 'Игрок'} отключился.`);
      if (this.activePlayerId === 'host' && this.transport?._sendRaw) {
        if (!opts.silentKick) {
          this.transport._sendRaw({ kind: 'game', from: 'host', to: playerId, event: 'coop:kick', payload: { targetId: playerId } });
        }
        this.transport._sendRaw({ kind: 'game', from: 'host', to: '*', event: 'coop:peer_left', payload: { id: playerId } });
      }
    }
    const recovered = [];

    // 1. Close peer's open UI windows & confirmations (fires onClose so Lua scripts unlock prompt cleanly)
    if (this._confirmByPlayer.has(playerId)) {
      this._resolveConfirmFor(playerId, false);
      recovered.push('confirmation cancelled');
    }
    this.spectators.delete(playerId);
    if (typeof GameUI !== 'undefined' && GameUI.closeForPlayer) {
      GameUI.closeForPlayer(playerId, false);
    }
    if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.closeForPlayer) {
      RetroMinigameUI.closeForPlayer(playerId);
    }
    if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.closeForPlayer) {
      GeneratorMinigameUI.closeForPlayer(playerId);
    }

    // 2. Release any prompt locks still held by this player
    for (const [promptId, ownerId] of Array.from(this.promptLocks.entries())) {
      if (ownerId === playerId) {
        this.promptLocks.delete(promptId);
        recovered.push('window unlocked');
      }
    }

    // 3. Handle unconsumed unique quest items held by this player (transfer OR return to prompt)
    for (const [itemId, entry] of Array.from(this.keyItems.entries())) {
      if (!entry.consumed && entry.holderId === playerId) {
        const idx = rec.inventory.findIndex(it => it && (it.id === itemId || it.itemId === itemId));
        const removedItem = idx >= 0 ? rec.inventory[idx] : null;
        if (idx >= 0) {
          rec.inventory.splice(idx, 1);
          if (idx === rec.activeSlotIdx) rec.activeSlotIdx = -1;
          else if (idx < rec.activeSlotIdx) rec.activeSlotIdx--;
        }
        if (entry.transferOnDisconnect) {
          const candidates = this.getConnectedIds().filter(id => id !== playerId);
          if (candidates.length > 0 && removedItem) {
            const recipientId = candidates[Math.floor(Math.random() * candidates.length)];
            const recipientRec = this.players.get(recipientId);
            if (recipientRec) {
              if (!Array.isArray(recipientRec.inventory)) recipientRec.inventory = [];
              const copyItem = { ...removedItem };
              recipientRec.inventory.push(copyItem);
              if (recipientId === this.activePlayerId && typeof ScriptEngine !== 'undefined' && ScriptEngine.inventory !== recipientRec.inventory) {
                ScriptEngine.inventory.push(copyItem);
              }
              entry.holderId = recipientId;
              entry.consumed = false;
              const rawMsg = typeof entry.transferMessage === 'string' && entry.transferMessage.trim()
                ? entry.transferMessage
                : 'Игрок {name} завершил зону тренировки, но отключился. Шестерёнка ваша.';
              const msg = rawMsg.replace(/\{name\}|<ник>/g, rec.name);
              this.showThoughtFor(recipientId, msg, 4.5);
              recovered.push(`"${entry.itemId}" → ${recipientRec.name}`);
              continue;
            }
          }
        }
        entry.holderId = null;
        if (entry.promptObj && entry.promptObj.prompt) {
          entry.promptObj.prompt.enabled = true;
          if (entry.promptId && this.perPlayerDisabled.has(entry.promptId)) {
            this.perPlayerDisabled.get(entry.promptId).delete(playerId);
          }
        }
        recovered.push(`"${entry.itemId}" returned`);
      }
    }

    // 4. Clean up solo challenge trials & spectators tied to this player
    this._cleanupSoloTrialForPlayer(playerId, rec.name);

    // 5. Fire script callbacks onPlayerLeave
    const handle = this.makePlayerHandle(playerId);
    const cbs = this._leaveCbs.slice();
    for (let i = 0; i < cbs.length; i++) {
      try { cbs[i](handle); } catch (e) {
        if (typeof ScriptEngine !== 'undefined') ScriptEngine.log(`onPlayerLeave: ${e.message}`, 'error', 'Coop');
      }
    }

    // 6. Update active group level teleport (if only 1 player remains and confirmed -> teleport immediately!)
    if (this.groupTeleport.active) {
      this.groupTeleport.confirmed.delete(playerId);
      if (this.groupTeleport.disabledFor) {
        this.groupTeleport.disabledFor.forEach((pidSet, promptId) => {
          if (pidSet.delete(playerId)) {
            this.setPromptDisabledForPlayer(promptId, playerId, false);
          }
        });
      }
      const remainingIds = this.getConnectedIds();
      const allConfirmed = remainingIds.length > 0 && remainingIds.every(id => this.groupTeleport.confirmed.has(id));
      if (allConfirmed || remainingIds.length <= 1) {
        if (allConfirmed) {
          recovered.push('group teleport started');
          this._executeGroupTeleport();
        }
      }
    }

    this._renderConfirmForActive();
    this._renderSpectateBarForActive();
    const msg = recovered.length
      ? `${rec.name} disconnected · ${recovered.join(', ')}`
      : `${rec.name} disconnected`;
    this.showToast(msg, 4.5);
    this.updateHudBar();
    return true;
  },

  reconnectPeer(playerId = 'peer1') {
    if (!this.active || playerId === 'host') return false;
    const rec = this.players.get(playerId);
    if (!rec || rec.connected) return false;
    rec.connected = true;

    // Place safely near host only if on the same level (avoid pulling Peer into a solo trial level)
    const hostRec = this.players.get('host');
    if (hostRec && hostRec.play && rec.play && (!rec.levelId || !hostRec.levelId || rec.levelId === hostRec.levelId)) {
      const hx = (this.activePlayerId === 'host' && typeof Viewport !== 'undefined') ? Viewport.play.x : hostRec.play.x;
      const hy = (this.activePlayerId === 'host' && typeof Viewport !== 'undefined') ? Viewport.play.y : hostRec.play.y;
      const tx = (typeof Viewport !== 'undefined' && !Viewport.collides(hx + 24, hy, rec.play.r || 12)) ? hx + 24 : hx;
      rec.play.x = tx;
      rec.play.y = hy;
      rec.play.camX = tx;
      rec.play.camY = hy;
      rec.play.vx = 0;
      rec.play.vy = 0;
    }

    const handle = this.makePlayerHandle(playerId);
    const cbs = this._joinCbs.slice();
    for (let i = 0; i < cbs.length; i++) {
      try { cbs[i](handle); } catch (e) {
        if (typeof ScriptEngine !== 'undefined') ScriptEngine.log(`onPlayerJoin: ${e.message}`, 'error', 'Coop');
      }
    }
    this.showToast(`${rec.name} connected`, 3.0);
    this.updateHudBar();
    return true;
  },

  onPlayerLeave(fn) {
    if (typeof fn === 'function') this._leaveCbs.push(fn);
  },
  onPlayerJoin(fn) {
    if (typeof fn === 'function') this._joinCbs.push(fn);
  },

  // ---------- Prompt locking & per-player state ----------
  _promptIdOf(promptOrObj) {
    if (!promptOrObj) return null;
    if (typeof promptOrObj === 'string') return promptOrObj;
    if (promptOrObj._rawObj?.id) return promptOrObj._rawObj.id;
    if (promptOrObj.id) return promptOrObj.id;
    return null;
  },

  _promptObjOf(promptOrObj) {
    if (!promptOrObj) return null;
    if (promptOrObj._rawObj) return promptOrObj._rawObj;
    if (promptOrObj.prompt) return promptOrObj;
    if (typeof Level !== 'undefined' && Level.getObject) {
      const o = Level.getObject(promptOrObj);
      if (o?.prompt) return o;
    }
    return null;
  },

  lockPrompt(promptId, playerId) {
    if (!this.active || !promptId) return;
    const pid = (playerId && typeof playerId === 'object') ? playerId.id : (playerId || this.getContextPlayerId());
    this.promptLocks.set(promptId, pid);
  },
  unlockPrompt(promptId, playerId = null) {
    if (!promptId) return;
    if (!playerId) {
      this.promptLocks.delete(promptId);
      return;
    }
    const pid = (typeof playerId === 'object') ? playerId.id : playerId;
    if (this.promptLocks.get(promptId) === pid) {
      this.promptLocks.delete(promptId);
    }
  },
  isPromptLockedByOther(promptId, viewerId) {
    if (!this.active || !promptId) return false;
    const owner = this.promptLocks.get(promptId);
    if (!owner) return false;
    const ownerRec = this.players.get(owner);
    if (!ownerRec || !ownerRec.connected) {
      this.promptLocks.delete(promptId);
      return false;
    }
    return owner !== (viewerId || this.activePlayerId);
  },
  getPromptLockOwnerName(promptId) {
    const owner = this.promptLocks.get(promptId);
    if (!owner) return '';
    return this.players.get(owner)?.name || owner;
  },

  setPromptPerPlayer(promptId, enabled = true) {
    if (!promptId) return;
    if (enabled) this.perPlayerPrompts.add(promptId);
    else {
      this.perPlayerPrompts.delete(promptId);
      this.perPlayerDisabled.delete(promptId);
    }
  },
  isPromptPerPlayer(promptId) {
    return !!promptId && this.perPlayerPrompts.has(promptId);
  },
  setPromptDisabledForPlayer(promptId, playerId, disabled) {
    if (!promptId) return;
    const pid = (playerId && typeof playerId === 'object') ? playerId.id : (playerId || this.getContextPlayerId());
    let set = this.perPlayerDisabled.get(promptId);
    if (!set) {
      set = new Set();
      this.perPlayerDisabled.set(promptId, set);
    }
    if (disabled) set.add(pid);
    else set.delete(pid);
  },
  isPromptDisabledForPlayer(promptId, playerId) {
    if (!promptId) return false;
    const set = this.perPlayerDisabled.get(promptId);
    if (!set || !set.size) return false;
    return set.has(playerId || this.activePlayerId);
  },

  // ---------- Unique quest items (auto-return OR transfer on disconnect) ----------
  registerKeyItem(itemId, promptOrOpts = null, playerOrOpts = null) {
    if (!itemId) return;
    const unwrap = (v) => (v && v.__isLuaTable) ? (v.__map || {}) : v;
    const a1 = unwrap(promptOrOpts);
    const a2 = unwrap(playerOrOpts);
    let opts = {};
    let promptArg = null;
    let playerArg = null;
    if (a1 && typeof a1 === 'object' && !a1._rawObj && !a1.prompt && !a1.id) {
      opts = a1;
      playerArg = a2;
    } else {
      promptArg = a1;
      if (a2 && typeof a2 === 'object' && ('transferOnDisconnect' in a2 || 'transferMessage' in a2 || 'onDisconnectMessage' in a2 || 'message' in a2 || 'player' in a2)) {
        opts = a2;
        playerArg = a2.player || null;
      } else {
        playerArg = a2;
      }
    }
    const pid = (playerArg && typeof playerArg === 'object') ? playerArg.id : (playerArg || this.getContextPlayerId());
    const pObj = this._promptObjOf(promptArg);
    const pId = pObj ? pObj.id : this._promptIdOf(promptArg);
    this.keyItems.set(String(itemId), {
      itemId: String(itemId),
      holderId: pid,
      promptObj: pObj,
      promptId: pId,
      consumed: false,
      transferOnDisconnect: !!opts.transferOnDisconnect,
      transferMessage: opts.transferMessage || opts.onDisconnectMessage || opts.message || null
    });
  },
  consumeKeyItem(itemId) {
    if (!itemId) return;
    const entry = this.keyItems.get(String(itemId));
    if (entry) {
      entry.consumed = true;
      entry.holderId = null;
    }
  },
  onKeyItemRemoved(itemId, playerId) {
    if (!itemId) return;
    const entry = this.keyItems.get(String(itemId));
    if (entry && entry.holderId === playerId) {
      entry.consumed = true;
      entry.holderId = null;
    }
  },

  // ---------- Thoughts per player ----------
  showThoughtFor(playerOrId, text, sec = 3, opts = null) {
    const scope = (opts && opts.scope) ? String(opts.scope).toLowerCase() : 'local';
    const s = parseFloat(sec);
    const forceUntil = s === 0 ? Infinity : performance.now() + (isNaN(s) ? 3 : s) * 1000;
    const msg = String(text ?? '');

    if (!this.active || scope === 'all') {
      if (this.active) {
        this.players.forEach(rec => {
          rec.thoughtState.forceText = msg;
          rec.thoughtState.forceUntil = forceUntil;
        });
      }
      if (typeof Viewport !== 'undefined' && Viewport.thoughtState) {
        Viewport.thoughtState.forceText = msg;
        Viewport.thoughtState.forceUntil = forceUntil;
      }
      return;
    }

    const pid = (playerOrId && typeof playerOrId === 'object') ? playerOrId.id : (playerOrId || this.getContextPlayerId());
    const rec = this.players.get(pid);
    if (rec && rec.thoughtState) {
      rec.thoughtState.forceText = msg;
      rec.thoughtState.forceUntil = forceUntil;
    }
  },

  // ---------- Audio scope indicator (split-screen speaker icon) ----------
  notifySoundPlay(howl = null, scope = 'all', playerId = null, minPulseMs = 850, levelId = null) {
    if (!this.active) return;
    const raw = String(scope || 'all').toLowerCase();
    const normScope = raw === 'local' ? 'local' : (raw === 'level' ? 'level' : 'global');
    const pid = normScope === 'local' ? (playerId || this.getContextPlayerId()) : null;
    const targetLvlId = normScope === 'level'
      ? (levelId || (typeof Level !== 'undefined' ? Level.data?.currentLevelId : null))
      : null;
    const entry = {
      howl: howl || null,
      scope: normScope,
      playerId: pid,
      levelId: targetLvlId,
      pulseUntil: performance.now() + Math.max(250, Number(minPulseMs) || 850),
      ended: false
    };
    this._soundIndicators.add(entry);
    if (howl && typeof howl.once === 'function') {
      const markEnd = () => { entry.ended = true; };
      try {
        howl.once('end', markEnd);
        howl.once('stop', markEnd);
        howl.once('loaderror', markEnd);
      } catch (_) {}
    }
  },

  getSoundIndicatorState(playerId) {
    if (!this.active || !this._soundIndicators.size) return 'idle';
    const now = performance.now();
    let hasLocal = false;
    const rec = this.players.get(playerId);
    const playerLvlId = rec?.levelId || (typeof Level !== 'undefined' ? Level.data?.currentLevelId : null);
    for (const entry of Array.from(this._soundIndicators)) {
      let playing = false;
      if (!entry.ended && entry.howl && typeof entry.howl.playing === 'function') {
        try { playing = !!entry.howl.playing(); } catch (_) { playing = false; entry.ended = true; }
      }
      if (!playing && now >= entry.pulseUntil) {
        this._soundIndicators.delete(entry);
        continue;
      }
      if (entry.scope === 'global') return 'global';
      if (entry.scope === 'level' && (!entry.levelId || entry.levelId === playerLvlId)) return 'global';
      if (entry.scope === 'local' && entry.playerId === playerId) hasLocal = true;
    }
    return hasLocal ? 'local' : 'idle';
  },

  _normalizePromptList(promptOrList, extraPrompts = null) {
    const objs = [];
    const ids = [];
    const seenIds = new Set();
    const pushOne = (entry) => {
      if (!entry) return;
      if (entry.__isLuaTable) {
        if (Array.isArray(entry.__seq)) entry.__seq.forEach(pushOne);
        if (entry.__map) Object.values(entry.__map).forEach(pushOne);
        return;
      }
      if (Array.isArray(entry)) {
        entry.forEach(pushOne);
        return;
      }
      const pObj = this._promptObjOf(entry);
      const pId = pObj ? pObj.id : this._promptIdOf(entry);
      if (!pId || seenIds.has(pId)) return;
      seenIds.add(pId);
      ids.push(pId);
      if (pObj) objs.push(pObj);
    };
    pushOne(promptOrList);
    pushOne(extraPrompts);
    return { objs, ids };
  },

  _isFlashlightItem(it) {
    if (!it) return false;
    const def = (typeof ItemDefs !== 'undefined')
      ? ((it.itemId && ItemDefs.find(it.itemId)) || (it.id && ItemDefs.find(it.id)) || (it.name && ItemDefs.find(it.name)) || null)
      : null;
    if (def && def.kind === 'flashlight') return true;
    return /flashlight|фонар/i.test(it.id || '')
      || /flashlight|фонар/i.test(it.name || '')
      || /flashlight|фонар/i.test(it.displayName || '');
  },

  _filterInventoryByPersistence(prevInv, prevActiveSlotIdx, mode = 'clear') {
    const src = Array.isArray(prevInv) ? prevInv : [];
    const kept = [];
    let nextActiveSlot = -1;
    for (let i = 0; i < src.length; i++) {
      const it = src[i];
      if (!it) continue;
      let keep = false;
      if (mode === 'keepAll') keep = true;
      else if (mode === 'keepExceptFlashlight') keep = !this._isFlashlightItem(it);
      else if (mode === 'keepOnlyFlashlight') keep = this._isFlashlightItem(it);
      if (keep) {
        if (i === prevActiveSlotIdx) nextActiveSlot = kept.length;
        kept.push({ ...it });
      }
    }
    return { inventory: kept, activeSlotIdx: nextActiveSlot };
  },

  _reconcilePlayerAfterPersistence(rec, keptItems, nextActiveSlot) {
    if (!rec) return;
    rec.inventory = keptItems;
    rec.activeSlotIdx = nextActiveSlot;
    const eqItem = (nextActiveSlot >= 0 && keptItems[nextActiveSlot]) ? keptItems[nextActiveSlot] : null;
    const eqIsFlashlight = !!(eqItem && this._isFlashlightItem(eqItem));
    if (!rec.battery) rec.battery = this._makeEmptyBattery();
    if (!eqIsFlashlight) {
      rec.battery.alpha = 0;
      rec.battery.on = false;
      rec.beam = null;
    } else {
      rec.battery.on = !!eqItem.on;
      if (typeof eqItem.charge === 'number') rec.battery.shown = eqItem.charge;
    }
    if (this.keyItems && this.keyItems.size > 0) {
      this.keyItems.forEach((entry) => {
        if (!entry.consumed && entry.holderId === rec.id) {
          const stillHas = keptItems.some(it => it && (it.id === entry.itemId || it.itemId === entry.itemId));
          if (!stillHas) {
            entry.consumed = true;
            entry.holderId = null;
          }
        }
      });
    }
  },

  // ---------- Group Level Teleport (Icons + Countdown) ----------
  requestLevelTeleport(levelName, promptOrObj = null, opts = null) {
    const o = (opts && typeof opts === 'object') ? (opts.__isLuaTable ? opts.__map : opts) : {};
    const returnToLastPos = !!o.returnToLastPos;
    const isTrainCrash = !!(o.trainCrash || o.mode === 'trainCrash' || o.type === 'trainCrash');
    const onComplete = (typeof o.onReady === 'function' ? o.onReady : (typeof o.onComplete === 'function' ? o.onComplete : null));

    const runAction = () => {
      if (isTrainCrash) {
        if (typeof Viewport !== 'undefined' && typeof Viewport.startTrainCrash === 'function') {
          Viewport.startTrainCrash({ targetedLevel: levelName });
        }
        return;
      }
      if (typeof onComplete === 'function') {
        try { onComplete(); } catch (e) {
          if (typeof ScriptEngine !== 'undefined') ScriptEngine.log(`requestLevelTeleport: ${e.message}`, 'error', 'Coop');
        }
        return;
      }
      if (typeof Viewport !== 'undefined') {
        Viewport.startLevelTransition(levelName, returnToLastPos);
      }
    };

    // Solo mode OR only 1 connected player -> execute immediately
    if (!this.active || this.getPlayerCount() <= 1) {
      runAction();
      return true;
    }

    const pid = this.getContextPlayerId();
    const { objs: promptObjs, ids: promptIds } = this._normalizePromptList(promptOrObj, o.prompts || o.prompt);
    const pObj = promptObjs[0] || null;
    const pId = promptIds[0] || null;
    const timeout = Math.max(3, Number(o.timeout) || (isTrainCrash ? 120 : 30));

    const gt = this.groupTeleport;
    const sameQueue = gt.active
      && gt.levelName === levelName
      && !!gt.trainCrash === isTrainCrash;

    if (!sameQueue) {
      this._clearGroupTeleportPromptLocks();
      gt.active = true;
      gt.levelName = levelName;
      gt.promptObj = pObj;
      gt.promptId = pId;
      gt.promptObjs = promptObjs;
      gt.promptIds = promptIds;
      gt.returnToLastPos = returnToLastPos;
      gt.trainCrash = isTrainCrash;
      gt.onComplete = onComplete;
      gt.timeout = timeout;
      gt.remaining = timeout;
      gt.confirmed = new Set();
      gt.disabledFor = new Map();
    } else {
      // Merge any newly passed prompts into the active group list
      for (let i = 0; i < promptIds.length; i++) {
        if (!gt.promptIds.includes(promptIds[i])) gt.promptIds.push(promptIds[i]);
      }
      for (let i = 0; i < promptObjs.length; i++) {
        if (promptObjs[i] && !gt.promptObjs.some(x => x && x.id === promptObjs[i].id)) gt.promptObjs.push(promptObjs[i]);
      }
      if (onComplete) gt.onComplete = onComplete;
    }
    gt.confirmed.add(pid);

    // Check if everyone connected is now ready
    const connected = this.getConnectedIds();
    const allReady = connected.every(id => gt.confirmed.has(id));
    if (allReady) {
      this._executeGroupTeleport();
      return true;
    }

    // Hide all transition prompts in this group for the player who already confirmed
    const hideIds = (gt.promptIds && gt.promptIds.length) ? gt.promptIds : (pId ? [pId] : []);
    for (let i = 0; i < hideIds.length; i++) {
      const hid = hideIds[i];
      if (!hid) continue;
      this.setPromptDisabledForPlayer(hid, pid, true);
      if (!gt.disabledFor) gt.disabledFor = new Map();
      let dset = gt.disabledFor.get(hid);
      if (!dset) { dset = new Set(); gt.disabledFor.set(hid, dset); }
      dset.add(pid);
    }

    const who = this.players.get(pid)?.name || pid;
    this.showToast(`${who} ready (${gt.confirmed.size}/${connected.length}) · ${Math.ceil(gt.remaining)}s`, 2.5);
    return true;
  },

  _clearGroupTeleportPromptLocks() {
    const gt = this.groupTeleport;
    if (!gt || !gt.disabledFor) return;
    gt.disabledFor.forEach((pidSet, promptId) => {
      pidSet.forEach(pid => {
        this.setPromptDisabledForPlayer(promptId, pid, false);
      });
    });
    gt.disabledFor.clear();
  },

  _executeGroupTeleport() {
    const gt = this.groupTeleport;
    if (!gt.active) return;
    const target = gt.levelName;
    const ret = !!gt.returnToLastPos;
    const isTrainCrash = !!gt.trainCrash;
    const onComplete = gt.onComplete;
    this._clearGroupTeleportPromptLocks();
    gt.active = false;
    gt.levelName = null;
    gt.promptObj = null;
    gt.promptId = null;
    gt.promptObjs = [];
    gt.promptIds = [];
    gt.trainCrash = false;
    gt.onComplete = null;
    gt.confirmed.clear();
    if (isTrainCrash) {
      if (typeof Viewport !== 'undefined' && typeof Viewport.startTrainCrash === 'function') {
        Viewport.startTrainCrash({ targetedLevel: target });
      }
      return;
    }
    if (typeof onComplete === 'function') {
      try { onComplete(); } catch (e) {
        if (typeof ScriptEngine !== 'undefined') ScriptEngine.log(`requestLevelTeleport: ${e.message}`, 'error', 'Coop');
      }
      return;
    }
    if (typeof Viewport !== 'undefined') {
      Viewport.startLevelTransition(target, ret);
    }
  },

  cancelGroupTeleport() {
    const gt = this.groupTeleport;
    this._clearGroupTeleportPromptLocks();
    gt.active = false;
    gt.levelName = null;
    gt.promptObj = null;
    gt.promptId = null;
    gt.promptObjs = [];
    gt.promptIds = [];
    gt.trainCrash = false;
    gt.onComplete = null;
    gt.confirmed.clear();
  },

  // ---------- Solo Challenge Confirmation + Live Spectator ----------
  isConfirmBlockingFor(playerId) {
    return !!(this.active && this._confirmByPlayer.has(playerId || this.activePlayerId));
  },

  isSpectating(playerId) {
    return !!(this.active && this.spectators.has(playerId || this.activePlayerId));
  },

  getSpectateTarget(playerId) {
    if (!this.active) return null;
    const tid = this.spectators.get(playerId || this.activePlayerId) || null;
    if (!tid) return null;
    const trec = this.players.get(tid);
    if (!trec || !trec.connected) {
      this.spectators.delete(playerId || this.activePlayerId);
      return null;
    }
    return tid;
  },

  isSoloTrialRunner(playerId) {
    if (!this.active || !this.soloTrials.size) return false;
    const pid = playerId || this.getContextPlayerId();
    for (const t of this.soloTrials.values()) {
      if (t.runnerPlayerId === pid) return true;
    }
    return false;
  },

  _escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  _ensureConfirmDom() {
    if (this._confirmEl && document.body.contains(this._confirmEl)) return this._confirmEl;
    const root = document.getElementById('viewport-wrap') || document.body;
    const el = document.createElement('div');
    el.id = 'coop-confirm-overlay';
    el.className = 'rcrt-confirm-overlay coop-confirm-overlay hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    root.appendChild(el);
    this._confirmEl = el;
    return el;
  },

  _ensureSpectateBarDom() {
    if (this._spectateBarEl && document.body.contains(this._spectateBarEl)) return this._spectateBarEl;
    const root = document.getElementById('viewport-wrap') || document.body;
    const bar = document.createElement('div');
    bar.id = 'coop-spectate-bar';
    bar.className = 'coop-spectate-bar hidden';
    bar.innerHTML = `
      <span class="coop-spectate-target"></span>
      <button type="button" class="coop-spectate-exit">Выйти [Q / Esc]</button>
    `;
    bar.querySelector('.coop-spectate-exit').onclick = (e) => {
      e.stopPropagation();
      this.stopSpectating(this.activePlayerId);
    };
    root.appendChild(bar);
    this._spectateBarEl = bar;
    return bar;
  },

  _syncOverlayHalfClasses(el, pid) {
    if (!el) return;
    const isCoop = this.isSplitScreen();
    const targetPid = pid || this.activePlayerId;
    el.classList.toggle('coop-half-left', isCoop && targetPid === 'host');
    el.classList.toggle('coop-half-right', isCoop && targetPid === 'peer1');
  },

  _renderConfirmForActive() {
    const pid = this.activePlayerId;
    const entry = this.active ? this._confirmByPlayer.get(pid) : null;
    if (!entry) {
      if (this._confirmEl) {
        this._confirmEl.classList.add('hidden');
        this._confirmEl.classList.remove('coop-half-left', 'coop-half-right');
        this._confirmEl.innerHTML = '';
      }
      return;
    }
    const el = this._ensureConfirmDom();
    this._syncOverlayHalfClasses(el, pid);
    const titleTxt = entry.title || 'Одиночное прохождение';
    const headTxt = entry.header || 'ЗОНА ТРЕНИРОВКИ · ПРЕДУПРЕЖДЕНИЕ';
    const bodyHtml = entry.bodyHtml
      || `Вы собираетесь войти в <b>2D-паркур</b> полностью в одиночку — остальные игроки останутся снаружи и не смогут помочь или зайти вместе с вами.<br><br>Если не уверены в своих силах, лучше передайте попытку другому игроку в лобби, пока проход свободен.`;
    const okTxt = entry.confirmText || 'Войти в паркур';
    const cancelTxt = entry.cancelText || 'Отмена';
    el.innerHTML = `
      <div class="rcrt-confirm-card">
        <div class="rcrt-confirm-head">${this._escHtml(headTxt)}</div>
        <div class="rcrt-confirm-body">
          <div class="rcrt-confirm-title">${this._escHtml(titleTxt)}</div>
          <div class="rcrt-confirm-sub">${bodyHtml}</div>
        </div>
        <div class="rcrt-confirm-foot">
          <button type="button" class="rcrt-confirm-btn rcrt-confirm-cancel">${this._escHtml(cancelTxt)}</button>
          <button type="button" class="rcrt-confirm-btn rcrt-confirm-ok">${this._escHtml(okTxt)}</button>
        </div>
      </div>
    `;
    el.classList.remove('hidden');
    el.querySelector('.rcrt-confirm-cancel').onclick = () => this._resolveConfirmFor(pid, false);
    el.querySelector('.rcrt-confirm-ok').onclick = () => this._resolveConfirmFor(pid, true);
  },

  _resolveConfirmFor(pid, accepted) {
    const entry = this._confirmByPlayer.get(pid);
    if (!entry) return;
    this._confirmByPlayer.delete(pid);
    if (pid === this.activePlayerId) this._renderConfirmForActive();
    entry.resolve(!!accepted);
  },

  _renderSpectateBarForActive() {
    const pid = this.activePlayerId;
    const tid = this.getSpectateTarget(pid);
    if (!tid) {
      if (this._spectateBarEl) {
        this._spectateBarEl.classList.add('hidden');
        this._spectateBarEl.classList.remove('coop-half-left', 'coop-half-right');
      }
      return;
    }
    const bar = this._ensureSpectateBarDom();
    this._syncOverlayHalfClasses(bar, pid);
    const runnerName = this.players.get(tid)?.name || tid;
    const lbl = bar.querySelector('.coop-spectate-target');
    if (lbl) lbl.textContent = `Наблюдение за ${runnerName}`;
    bar.classList.remove('hidden');
  },

  showSoloChallengeConfirm(levelName, promptId = null, playerId = null, opts = null) {
    const pid = playerId || this.getContextPlayerId();
    if (this._confirmByPlayer.has(pid)) this._resolveConfirmFor(pid, false);
    return new Promise(resolve => {
      this._confirmByPlayer.set(pid, {
        playerId: pid,
        levelName,
        promptId,
        header: opts?.header || opts?.confirmHeader || null,
        title: opts?.title || opts?.confirmTitle || null,
        bodyHtml: opts?.body || opts?.confirmTextBody || null,
        confirmText: opts?.confirmText || opts?.okText || null,
        cancelText: opts?.cancelText || null,
        resolve
      });
      if (pid === this.activePlayerId) this._renderConfirmForActive();
    });
  },

  startSpectating(spectatorId, runnerId) {
    if (!this.active || !spectatorId || !runnerId || spectatorId === runnerId) return false;
    const srec = this.players.get(spectatorId);
    const rrec = this.players.get(runnerId);
    if (!srec?.connected || !rrec?.connected) return false;
    if (srec.play) {
      if (srec.play.keys) for (const k in srec.play.keys) srec.play.keys[k] = false;
      srec.play.promptHoldTimer = 0;
      srec.play.activePromptObj = null;
      if (srec.play.walkSound) { try { srec.play.walkSound.stop(); } catch (_) {} }
    }
    this.spectators.set(spectatorId, runnerId);
    if (spectatorId === this.activePlayerId) this._renderSpectateBarForActive();
    return true;
  },

  stopSpectating(spectatorId = null, toastMsg = null) {
    const pid = spectatorId || this.activePlayerId;
    if (!this.spectators.has(pid)) return false;
    this.spectators.delete(pid);
    const srec = this.players.get(pid);
    if (srec?.play) {
      if (srec.play.keys) for (const k in srec.play.keys) srec.play.keys[k] = false;
      srec.play._prevLadderKeyDown = true;
      srec.play.promptHoldTimer = 0;
    }
    this._specJustExitedAt = performance.now();
    if (pid === this.activePlayerId) this._renderSpectateBarForActive();
    if (toastMsg) this.showToast(toastMsg, 3.0);
    return true;
  },

  handlePlayKeyDown(e) {
    if (!this.active) return false;
    const pid = this.activePlayerId;
    if (this._confirmByPlayer.has(pid)) {
      if (e.key === 'F2' || e.key === 'F5' || e.key === 'F11') return false;
      if (e.key === 'Escape') {
        e.preventDefault();
        this._resolveConfirmFor(pid, false);
        return true;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        this._resolveConfirmFor(pid, true);
        return true;
      }
      return true;
    }
    if (this.spectators.has(pid)) {
      if (e.key === 'F2' || e.key === 'F5' || e.key === 'F11' || e.code === 'Tab' || e.key === 'Tab') return false;
      const rawK = (e.key || '').toLowerCase();
      if (!e.repeat && (e.key === 'Escape' || e.code === 'KeyQ' || e.code === 'KeyE' || rawK === 'q' || rawK === 'e' || rawK === 'й' || rawK === 'у')) {
        e.preventDefault();
        this.stopSpectating(pid);
        return true;
      }
      return true;
    }
    return false;
  },

  _restoreSoloTrialPrompt(trial) {
    if (!trial || !trial.promptObj || !trial.promptObj.prompt) return;
    const pr = trial.promptObj.prompt;
    if (trial.origActionText !== undefined) pr.actionText = trial.origActionText;
    if (trial.origObjectText !== undefined) pr.objectText = trial.origObjectText;
    if (trial.entryLevelId && typeof Viewport !== 'undefined') {
      Viewport.invalidateLevelScene?.(trial.entryLevelId);
    }
  },

  _cleanupSoloTrial(levelKey, stopSpectatorMsg = null) {
    const trial = this.soloTrials.get(levelKey);
    if (!trial) return;
    const runnerId = trial.runnerPlayerId;
    if (trial.promptId && trial.readingPlayerId) {
      this.unlockPrompt(trial.promptId, trial.readingPlayerId);
    }
    this._restoreSoloTrialPrompt(trial);
    this.soloTrials.delete(levelKey);
    if (runnerId) {
      for (const [specId, targetId] of Array.from(this.spectators.entries())) {
        if (targetId === runnerId) {
          this.stopSpectating(specId, stopSpectatorMsg);
        }
      }
    }
  },

  _cleanupSoloTrialForPlayer(playerId, playerName = null) {
    for (const [k, trial] of Array.from(this.soloTrials.entries())) {
      if (trial.readingPlayerId === playerId && !trial.runnerPlayerId) {
        if (trial.promptId) this.unlockPrompt(trial.promptId, playerId);
        this.soloTrials.delete(k);
      } else if (trial.runnerPlayerId === playerId) {
        const who = playerName || this.players.get(playerId)?.name || playerId;
        this._cleanupSoloTrial(k, `${who} отключился — наблюдение завершено`);
      }
    }
  },

  _clearAllSoloTrials() {
    for (const k of Array.from(this.soloTrials.keys())) {
      this._cleanupSoloTrial(k, null);
    }
  },

  async requestSoloLevel(levelName, promptOrObj = null, opts = null) {
    const rawOpts = (opts && typeof opts === 'object') ? (opts.__isLuaTable ? opts.__map : opts) : {};
    const o = rawOpts || {};
    const levels = (typeof Level !== 'undefined' && Level.data?.levels) ? Level.data.levels : {};
    const targetLvl = levels[levelName] || Object.values(levels).find(l => String(l.name || '').toLowerCase() === String(levelName || '').toLowerCase()) || null;
    if (!targetLvl) return false;

    // Solo OR single connected player -> immediate normal transition, no confirmation / spectator
    if (!this.active || this.getPlayerCount() <= 1) {
      if (typeof Viewport !== 'undefined') {
        Viewport.startLevelTransition(targetLvl.name || levelName, !!o.returnToLastPos);
      }
      return true;
    }

    const pid = this.getContextPlayerId();
    // Guard against re-opening immediately on the same key press that exited spectating
    if (this._specJustExitedAt && performance.now() - this._specJustExitedAt < 250) {
      return false;
    }

    const trialKey = targetLvl.id;
    let trial = this.soloTrials.get(trialKey) || null;
    const pObj = this._promptObjOf(promptOrObj);
    const pId = pObj ? pObj.id : this._promptIdOf(promptOrObj);

    // If another player is already inside this solo trial, enter spectator mode!
    if (trial && trial.runnerPlayerId) {
      const rRec = this.players.get(trial.runnerPlayerId);
      if (rRec && rRec.connected && rRec.levelId === targetLvl.id) {
        if (trial.runnerPlayerId === pid) return false;
        return this.startSpectating(pid, trial.runnerPlayerId);
      }
      this._cleanupSoloTrial(trialKey, null);
      trial = null;
    }

    // If someone else is currently reading the warning dialog, block entry!
    if (trial && trial.readingPlayerId && trial.readingPlayerId !== pid) {
      const readerRec = this.players.get(trial.readingPlayerId);
      if (readerRec && readerRec.connected) {
        this.showThoughtFor(pid, `Занято (${readerRec.name})`, 1.8);
        return false;
      }
      trial.readingPlayerId = null;
    }
    if (pId && this.isPromptLockedByOther(pId, pid)) {
      const ownerName = this.getPromptLockOwnerName(pId);
      this.showThoughtFor(pid, `Занято (${ownerName})`, 1.8);
      return false;
    }

    const entryLvlId = this.players.get(pid)?.levelId || Level.data?.currentLevelId || null;
    if (!trial) {
      trial = {
        levelId: targetLvl.id,
        levelName: targetLvl.name || levelName,
        entryLevelId: entryLvlId,
        promptObj: pObj,
        promptId: pId,
        origActionText: pObj?.prompt ? (pObj.prompt.actionText || '') : undefined,
        origObjectText: pObj?.prompt ? (pObj.prompt.objectText || '') : undefined,
        readingPlayerId: pid,
        runnerPlayerId: null
      };
      this.soloTrials.set(trialKey, trial);
    } else {
      trial.readingPlayerId = pid;
      if (pObj && !trial.promptObj) {
        trial.promptObj = pObj;
        trial.promptId = pId;
        trial.origActionText = pObj.prompt?.actionText || '';
        trial.origObjectText = pObj.prompt?.objectText || '';
      }
    }

    if (pId) this.lockPrompt(pId, pid);
    const accepted = await this.showSoloChallengeConfirm(targetLvl.name || levelName, pId, pid, o);
    if (pId) this.unlockPrompt(pId, pid);

    if (trial.readingPlayerId === pid) trial.readingPlayerId = null;
    if (!this.active || !accepted) {
      if (!trial.runnerPlayerId) this.soloTrials.delete(trialKey);
      return false;
    }

    // Re-check race condition before launching
    if (trial.runnerPlayerId && trial.runnerPlayerId !== pid) {
      const rRec = this.players.get(trial.runnerPlayerId);
      if (rRec && rRec.connected) {
        this.showThoughtFor(pid, `Занято (${rRec.name})`, 1.8);
        return false;
      }
    }

    trial.runnerPlayerId = pid;
    if (pObj?.prompt) {
      const runnerName = this.players.get(pid)?.name || pid;
      pObj.prompt.actionText = o.spectateActionText || 'Наблюдать';
      pObj.prompt.objectText = o.spectateObjectText || `${targetLvl.name || levelName} (${runnerName})`;
      if (trial.entryLevelId && typeof Viewport !== 'undefined') {
        Viewport.invalidateLevelScene?.(trial.entryLevelId);
      }
    }

    return this.teleportPlayerToLevel(pid, targetLvl.name || levelName, false);
  },

  arePlayersOnDifferentLevels() {
    if (!this.active) return false;
    let first = null;
    for (const [, rec] of this.players) {
      if (!rec.connected || !rec.levelId) continue;
      if (first === null) first = rec.levelId;
      else if (rec.levelId !== first) return true;
    }
    return false;
  },

  // Independent / non-queued per-player level teleport (players can be in different levels simultaneously)
  teleportPlayerToLevel(playerId, targetLevelName, returnToLastPos = false) {
    if (!this.active) {
      if (typeof Viewport !== 'undefined') return Viewport.startLevelTransition(targetLevelName, !!returnToLastPos);
      return false;
    }
    const pid = (playerId && typeof playerId === 'object') ? playerId.id : (playerId || this.getContextPlayerId());
    const rec = this.players.get(pid);
    if (!rec || !rec.connected) return false;
    const levels = (typeof Level !== 'undefined' && Level.data?.levels) ? Level.data.levels : {};
    const targetLvl = levels[targetLevelName] || Object.values(levels).find(l => (l.name || '').toLowerCase() === String(targetLevelName || '').toLowerCase()) || null;
    if (!targetLvl) return false;

    if (typeof GameUI !== 'undefined' && GameUI.closeForPlayer) GameUI.closeForPlayer(pid, true);
    if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.closeForPlayer) RetroMinigameUI.closeForPlayer(pid);
    if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.closeForPlayer) GeneratorMinigameUI.closeForPlayer(pid);
    if (this._confirmByPlayer.has(pid)) this._resolveConfirmFor(pid, false);
    this.stopSpectating(pid);

    if (pid === (this._mountedPlayerId || this.activePlayerId)) this._saveRecordFromEngine(rec);
    const curLvlId = rec.levelId || Level.data?.currentLevelId;
    const curLvl = curLvlId ? levels[curLvlId] : null;
    if (curLvl && rec.play) {
      if (!rec.lastPosByLevel) rec.lastPosByLevel = new Map();
      const saved = { x: rec.play.x, y: rec.play.y, angle: rec.play.angle };
      if (curLvl.name) rec.lastPosByLevel.set(curLvl.name, saved);
      rec.lastPosByLevel.set(curLvl.id, saved);
    }

    // Stop local script sounds owned by this player on the departing level (e.g., Parkour music/SFX)
    if (curLvlId && typeof ScriptEngine !== 'undefined' && ScriptEngine.stopPlayerLocalSounds) {
      ScriptEngine.stopPlayerLocalSounds(pid, curLvlId, 0.25);
    }

    // If runner leaves a solo trial level, end trial & return any spectators cleanly
    for (const [trialKey, trial] of Array.from(this.soloTrials.entries())) {
      if (trial.runnerPlayerId === pid && trial.levelId !== targetLvl.id) {
        this._cleanupSoloTrial(trialKey, `${rec.name} завершил(а) испытание`);
      }
    }

    // Apply target level's itemPersistence to this player only
    const mode = targetLvl.itemPersistence || 'clear';
    const filtered = this._filterInventoryByPersistence(rec.inventory, rec.activeSlotIdx, mode);
    this._reconcilePlayerAfterPersistence(rec, filtered.inventory, filtered.activeSlotIdx);

    const lastPos = (returnToLastPos && rec.lastPosByLevel)
      ? (rec.lastPosByLevel.get(targetLvl.name) || rec.lastPosByLevel.get(targetLvl.id) || null)
      : null;
    const spawn = (targetLvl.objects || []).find(o => o.type === 'playerSpawn') || null;
    const dest = lastPos || {
      x: spawn?.x ?? rec.play.x ?? 0,
      y: spawn?.y ?? rec.play.y ?? 0,
      angle: spawn ? ((spawn.rotation || 0) * Math.PI / 180) : 0
    };

    const rp = rec.play;
    if (rp) {
      if (rp.walkSound) { try { rp.walkSound.stop(); } catch (_) {} }
      rp.x = dest.x; rp.y = dest.y;
      rp.camX = dest.x; rp.camY = dest.y;
      rp.angle = typeof dest.angle === 'number' ? dest.angle : 0;
      rp.targetAngle = rp.angle;
      rp.facing = Math.cos(rp.angle) < -0.01 ? -1 : 1;
      rp.vx = 0; rp.vy = 0;
      rp._iceVx = 0; rp._iceVy = 0; rp._onIce = false; rp._actualVx = 0; rp._moveInputX = 0;
      rp.grounded = false; rp.coyoteTimer = 0; rp.jumpBufferTimer = 0; rp._prevJumpDown = false;
      rp.jumpMultiplier = 1;
      rp.activePromptObj = null; rp.promptHoldTimer = 0;
      rp.ladderId = null; rp._prevLadderKeyDown = false; rp.ladderPromptInfo = null;
      rp.sofaId = null; rp.sofaPromptInfo = null; rp._prevStandKeyDown = false; rp._sofaSitElapsed = 0;
      rp.stuckToId = null; rp.stuckLockControls = false; rp.stuckOffsetX = 0; rp.stuckOffsetY = 0;
      rp.camFollow = true; rp.camMode = 'normal'; rp.camLockX = null; rp.camLockY = null;
      rp.camOffsetX = 0; rp.camOffsetY = 0; rp.camBounds = null;
      rp.moveTarget = null; rp.moveRing = null;
      rp._touchingIds = new Set();
      rp.keys = {};
    }
    rec.levelId = targetLvl.id;

    if (typeof ScriptEngine !== 'undefined' && ScriptEngine.ensureLevelScriptsRunning) {
      ScriptEngine.ensureLevelScriptsRunning(targetLvl.id);
    }

    if (pid === this.activePlayerId) {
      if (typeof Level !== 'undefined' && Level.data) {
        Level.data.currentLevelId = targetLvl.id;
        Level._objMapSrc = null; Level._objMap = null; Level._objMapLen = -1;
      }
      this._applyRecordToEngine(rec, true);
      if (typeof Viewport !== 'undefined') {
        Viewport.invalidateScene?.();
        if (!targetLvl.instantTransition) {
          Viewport.showLevelBanner?.(targetLvl.header || targetLvl.name, targetLvl.subtext || '');
        }
      }
      if (typeof FX !== 'undefined') {
        FX.clearCaches?.();
        FX.invalidateBake?.(true);
      }
    }
    this.showToast(`${rec.name} → ${targetLvl.name}`, 2.0);
    return true;
  },

  // Called once after Viewport._performLevelSwitch loads the new level
  onLevelSwitched(switchedLvl, lastPosFn) {
    if (!this.active) return;
    this.cancelGroupTeleport();
    this._clearAllSoloTrials();
    this.spectators.clear();
    for (const [pid, entry] of Array.from(this._confirmByPlayer.entries())) {
      this._confirmByPlayer.delete(pid);
      try { entry?.resolve?.(false); } catch (_) {}
    }
    this._renderConfirmForActive();
    this._renderSpectateBarForActive();
    this.promptLocks.clear();
    const mode = switchedLvl?.itemPersistence || 'clear';
    const spawn = (typeof Level !== 'undefined') ? Level.data?.objects?.find(o => o.type === 'playerSpawn') : null;
    const basePos = (typeof lastPosFn === 'function' ? lastPosFn() : null) || {
      x: spawn?.x || 0,
      y: spawn?.y || 0,
      angle: spawn ? ((spawn.rotation || 0) * Math.PI / 180) : 0
    };

    // Persist active player's latest refs first
    this._saveActiveToRecord();

    let offsetIdx = 0;
    this.players.forEach((rec) => {
      const filtered = this._filterInventoryByPersistence(rec.inventory, rec.activeSlotIdx, mode);
      this._reconcilePlayerAfterPersistence(rec, filtered.inventory, filtered.activeSlotIdx);
      rec.levelId = switchedLvl?.id || rec.levelId;

      const ox = (offsetIdx === 0 ? -18 : 18);
      offsetIdx++;
      let px = basePos.x + ox, py = basePos.y;
      if (typeof Viewport !== 'undefined' && Viewport.collides && Viewport.collides(px, py, rec.play?.r || 12)) {
        px = basePos.x;
      }
      if (rec.play) {
        if (rec.play.walkSound) { try { rec.play.walkSound.stop(); } catch (_) {} }
        rec.play.x = px; rec.play.y = py;
        rec.play.camX = px; rec.play.camY = py;
        rec.play.angle = basePos.angle || 0;
        rec.play.targetAngle = rec.play.angle;
        rec.play.vx = 0; rec.play.vy = 0;
        rec.play._iceVx = 0; rec.play._iceVy = 0; rec.play._onIce = false; rec.play._actualVx = 0; rec.play._moveInputX = 0;
        rec.play.facing = Math.cos(rec.play.angle) < -0.01 ? -1 : 1;
        rec.play.grounded = false; rec.play.coyoteTimer = 0; rec.play.jumpBufferTimer = 0; rec.play._prevJumpDown = false;
        rec.play.activePromptObj = null; rec.play.promptHoldTimer = 0;
        rec.play.ladderId = null; rec.play.ladderPromptInfo = null;
        rec.play.sofaId = null; rec.play.sofaPromptInfo = null;
        rec.play.stuckToId = null; rec.play.stuckLockControls = false; rec.play.stuckOffsetX = 0; rec.play.stuckOffsetY = 0;
        rec.play.controlsEnabled = true; rec.play.visible = true;
        rec.play.camFollow = true; rec.play.camMode = 'normal';
        rec.play.camLockX = null; rec.play.camLockY = null;
        rec.play.camOffsetX = 0; rec.play.camOffsetY = 0; rec.play.camBounds = null;
        rec.play._touchingIds = new Set();
        rec.play.keys = {};
      }
      rec.thoughtState.alpha = 0;
      rec.thoughtState.forceUntil = 0;
      rec.thoughtState.suppress = false;
    });

    // Re-apply active player back to Viewport / ScriptEngine
    const active = this.players.get(this.activePlayerId);
    if (active) this._applyRecordToEngine(active);
  },

  update(dt) {
    if (!this.active) return;

    // Toast timer
    if (this._toastTimer > 0) {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0 && this._toastEl) {
        this._toastEl.classList.add('hidden');
      }
    }

    // Group teleport countdown
    const gt = this.groupTeleport;
    if (gt.active) {
      gt.remaining -= dt;
      if (gt.remaining <= 0) {
        this._executeGroupTeleport();
      }
    }
  },

  // ---------- Rendering helpers ----------
  drawRemotePlayers(c, zoom, isSide, viewingPlayerId) {
    if (!this.active) return;
    const viewMode = isSide ? 'side' : 'topdown';
    const viewerRec = this.players.get(viewingPlayerId);
    const viewerLvlId = viewerRec?.levelId || (typeof Level !== 'undefined' ? Level.data?.currentLevelId : null);
    this.players.forEach((rec, id) => {
      if (!rec.connected || id === viewingPlayerId) return;
      if (viewerLvlId && rec.levelId && rec.levelId !== viewerLvlId) return;
      const p = rec.play;
      if (!p || p.visible === false) return;

      const facing = p.facing || 1;
      const onLadder = !!p.ladderId;
      const bobY = (!onLadder && isSide && (p._bobAmp || 0) > 0.01) ? -(0.5 - 0.5 * Math.cos(p._bobPhase || 0)) * 0.4 * p._bobAmp : 0;

      c.save();
      c.translate(p.x, p.y + bobY);

      // Subtle ring under feet so both players are unmistakable even with same skin
      c.save();
      c.strokeStyle = rec.color || '#fbbf24';
      c.globalAlpha = 0.55;
      c.lineWidth = Math.max(1.5, 1.8 / Math.max(0.5, zoom));
      c.beginPath();
      c.ellipse(0, isSide ? (p.r || 12) * 0.72 : 0, (p.r || 12) * 1.15, isSide ? 4.5 : (p.r || 12) * 1.15, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();

      if (!onLadder && isSide) {
        if (p._lean) c.rotate(p._lean);
        const sqX = p._squashX || 1, sqY = p._squashY || 1;
        if (Math.abs(sqX - 1) > 0.002 || Math.abs(sqY - 1) > 0.002) {
          c.translate(0, (p.r || 12) * 0.9);
          c.scale(sqX, sqY);
          c.translate(0, -(p.r || 12) * 0.9);
        }
      }
      if (typeof drawCustomCharacter === 'function') {
        const allSkins = (typeof SKINS !== 'undefined') ? SKINS : [];
        drawCustomCharacter(c, p.angle, p.skin || allSkins[0], 1.25, viewMode, facing);
      }

      // Draw remote player's held item
      const it = rec.inventory && rec.activeSlotIdx >= 0 ? rec.inventory[rec.activeSlotIdx] : null;
      if (it && typeof HAND !== 'undefined') {
        const def = (it.itemId && typeof Level !== 'undefined') ? Level.data?.items?.[it.itemId] : null;
        c.save();
        if (isSide) c.scale(facing < 0 ? -1 : 1, 1);
        else c.rotate(p.angle);
        c.translate(HAND.x, HAND.y);
        const handColor = (p.skin && (p.skin.skin || p.skin.skinColor || p.skin.hand)) || '#e8c4a0';
        if (!(def && typeof ItemRender !== 'undefined' && ItemRender.drawHeld(c, def, handColor, isSide))) {
          const handSpr = (it.inHandsIcon && typeof Level !== 'undefined') ? Level.data?.sprites?.[it.inHandsIcon] : null;
          if (handSpr && typeof drawSpriteContent === 'function') drawSpriteContent(c, handSpr, handSpr.w, handSpr.h, zoom);
        }
        c.restore();
      }
      c.restore();

      // Clean white name label with shadow above remote player (no background)
      c.save();
      const labelY = p.y - (p.r || 12) - 10;
      const fs = Math.max(8, Math.min(12, 10.5 / Math.max(0.6, zoom * 0.85)));
      c.font = `600 ${fs}px Inter, "Segoe UI", sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'bottom';
      c.shadowColor = 'rgba(0, 0, 0, 0.92)';
      c.shadowBlur = Math.max(2.5, 4 / Math.max(0.6, zoom));
      c.shadowOffsetX = 0;
      c.shadowOffsetY = Math.max(0.8, 1.1 / Math.max(0.6, zoom));
      c.fillStyle = '#ffffff';
      c.fillText(rec.name, p.x, labelY);
      c.restore();
    });
  },

  // User silhouette icons + countdown drawn beside the group teleport / train prompt
  drawGroupTeleportOverlay(c, cv, zoom, cx, cy) {
    const gt = this.groupTeleport;
    if (!this.active || !gt.active) return;

    const candObjs = (gt.promptObjs && gt.promptObjs.length)
      ? gt.promptObjs
      : (gt.promptObj ? [gt.promptObj] : []);
    let tx = null, ty = null, bestDist = Infinity;
    for (let i = 0; i < candObjs.length; i++) {
      const po = candObjs[i];
      if (!po) continue;
      let rawX = po.x, rawY = po.y;
      if (po.type === 'prompt' && po.parent && typeof Level !== 'undefined') {
        const par = Level.getObject(po.parent);
        if (par && par.type !== 'folder' && par.type !== 'tweakGroup' && par.type !== 'teleportTrigger') {
          rawX = par.x + (po.prompt?.offsetX ?? 0);
          rawY = par.y + (po.prompt?.offsetY ?? -30);
        }
      }
      const sx = (rawX - cx) * zoom + cv.width / 2;
      const sy = (rawY - cy) * zoom + cv.height / 2;
      const d = Math.hypot(rawX - cx, rawY - cy);
      const onScreen = sx > -40 && sx < cv.width + 40 && sy > -40 && sy < cv.height + 40;
      if (onScreen && d < bestDist) {
        bestDist = d;
        tx = sx;
        ty = sy;
      }
    }

    const ids = this.getConnectedIds();
    const iconW = 18;
    const gap = 4;
    const secText = `${Math.max(0, Math.ceil(gt.remaining))}s`;

    // Position right of the prompt, or top-center of half screen if prompt is off-screen
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.font = '700 11px "JetBrains Mono", monospace';
    const secW = c.measureText(secText).width;
    const boxW = ids.length * iconW + Math.max(0, ids.length - 1) * gap + 12 + secW + 10;
    const boxH = 26;

    let bx, by;
    if (tx !== null && ty !== null && tx > -40 && tx < cv.width + 40 && ty > -40 && ty < cv.height + 40) {
      bx = Math.max(8, Math.min(cv.width - boxW - 8, tx + 24));
      by = Math.max(36, Math.min(cv.height - boxH - 8, ty - boxH * 0.5));
    } else {
      bx = (cv.width - boxW) * 0.5;
      by = 44;
    }

    c.fillStyle = 'rgba(13, 16, 23, 0.92)';
    c.strokeStyle = '#334155';
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(bx, by, boxW, boxH, 6);
    c.fill();
    c.stroke();

    // Draw crisp user silhouette icon per connected player
    ids.forEach((id, i) => {
      const ok = gt.confirmed.has(id);
      const ix = bx + 8 + i * (iconW + gap) + iconW * 0.5;
      const iy = by + boxH * 0.5;
      c.save();
      c.fillStyle = ok ? '#4ade80' : '#475569';
      // Head
      c.beginPath();
      c.arc(ix, iy - 4, 3.6, 0, Math.PI * 2);
      c.fill();
      // Shoulders
      c.beginPath();
      c.arc(ix, iy + 6.5, 6.2, Math.PI, 0, false);
      c.lineTo(ix + 6.2, iy + 7.5);
      c.lineTo(ix - 6.2, iy + 7.5);
      c.closePath();
      c.fill();
      c.restore();
    });

    // Countdown timer
    c.fillStyle = gt.remaining <= 5 ? '#f87171' : '#e2e8f0';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(secText, bx + 8 + ids.length * (iconW + gap) + 4, by + boxH * 0.5 + 0.5);
    c.restore();
  },

  drawDisconnectedPanel(c, x, y, w, h) {
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#090b10';
    c.fillRect(x, y, w, h);

    // Subtle grid lines
    c.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    c.lineWidth = 1;
    for (let gx = x; gx < x + w; gx += 32) {
      c.beginPath(); c.moveTo(gx, y); c.lineTo(gx, y + h); c.stroke();
    }
    for (let gy = y; gy < y + h; gy += 32) {
      c.beginPath(); c.moveTo(x, gy); c.lineTo(x + w, gy); c.stroke();
    }

    const cx = x + w * 0.5, cy = y + h * 0.5;
    c.fillStyle = '#64748b';
    c.font = '700 13px "JetBrains Mono", monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('FRIEND DISCONNECTED', cx, cy - 10);
    c.fillStyle = '#475569';
    c.font = '500 11px Inter, sans-serif';
    c.fillText('Click "Connect Friend" above', cx, cy + 12);
    c.restore();
  },

  // ---------- HUD Bar ----------
  ensureHudBar() {
    if (this._hudBar) return this._hudBar;
    const host = document.getElementById('viewport-wrap') || document.body;
    const bar = document.createElement('div');
    bar.id = 'coop-hud-bar';
    bar.className = 'coop-hud-bar hidden';
    bar.innerHTML = `
      <span class="coop-hud-tag">CO-OP 2P</span>
      <button type="button" class="coop-hud-btn" data-coop-pick="host">Host</button>
      <button type="button" class="coop-hud-btn" data-coop-pick="peer1">Friend</button>
      <span class="coop-hud-sep"></span>
      <button type="button" class="coop-hud-btn coop-hud-disc" id="coop-btn-toggle-peer">Disconnect Friend</button>
      <span class="coop-hud-hint">F2 / click</span>
      <div class="coop-hud-toast hidden" id="coop-hud-toast"></div>
    `;
    host.appendChild(bar);

    bar.querySelectorAll('[data-coop-pick]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.switchActivePlayer(btn.dataset.coopPick);
      });
    });
    const togBtn = bar.querySelector('#coop-btn-toggle-peer');
    if (togBtn) {
      togBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const peer = this.players.get('peer1');
        if (peer && peer.connected) this.disconnectPeer('peer1');
        else this.reconnectPeer('peer1');
      });
    }
    this._hudBar = bar;
    this._toastEl = bar.querySelector('#coop-hud-toast');
    return bar;
  },

  showToast(text, sec = 3.5) {
    this._toastText = String(text || '');
    this._toastTimer = sec;
    this.ensureHudBar();
    if (this._toastEl) {
      this._toastEl.textContent = this._toastText;
      this._toastEl.classList.remove('hidden');
    }
  },

  updateHudBar() {
    const bar = this._hudBar;
    if (!bar) return;
    if (!this.active || this.netMode) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const peer = this.players.get('peer1');
    const peerConnected = !!(peer && peer.connected);

    bar.querySelectorAll('[data-coop-pick]').forEach(btn => {
      const id = btn.dataset.coopPick;
      btn.classList.toggle('active', id === this.activePlayerId);
      if (id === 'peer1') btn.disabled = !peerConnected;
    });
    const togBtn = bar.querySelector('#coop-btn-toggle-peer');
    if (togBtn) {
      togBtn.textContent = peerConnected ? 'Disconnect Friend' : 'Connect Friend';
      togBtn.classList.toggle('is-offline', !peerConnected);
    }
    this._syncChatVisibility();
  },

  // ---------- In-game Co-op Chat ----------
  _resetChat(hideUi = true) {
    this._chatMessages = [];
    this._chatOpen = false;
    this._chatUnread = 0;
    this._chatWarnedSession = false;
    if (this._chatTransportUnsub) {
      try { this._chatTransportUnsub(); } catch (_) {}
      this._chatTransportUnsub = null;
    }
    if (this._chatListEl) this._chatListEl.innerHTML = '';
    if (this._chatInputEl) this._chatInputEl.value = '';
    this._updateChatCounter();
    this._updateChatBadge();
    if (this._chatPanelEl) this._chatPanelEl.classList.add('hidden');
    if (this._chatToggleBtn) this._chatToggleBtn.classList.remove('active');
    if (hideUi && this._chatWrapEl) this._chatWrapEl.classList.add('hidden');
  },

  initChatSession() {
    this.ensureChatDom();
    this._chatMessages = [];
    this._chatUnread = 0;
    this._chatOpen = false;
    this._chatWarnedSession = false;
    if (this._chatListEl) this._chatListEl.innerHTML = '';
    if (this._chatTransportUnsub) {
      try { this._chatTransportUnsub(); } catch (_) {}
    }
    if (this.transport && typeof this.transport.onMessage === 'function') {
      this._chatTransportUnsub = this.transport.onMessage((ev, payload) => {
        if (ev === 'chat:msg' && payload) {
          this._appendChatMessage(payload);
        } else if (ev === 'chat:clear' && payload) {
          this._clearLastUserMessages(payload.count);
        }
      });
    }
    // Show unmoderated-chat warning once per new game session (NOT on every open/close)
    if (!this._chatWarnedSession) {
      this._chatWarnedSession = true;
      this._appendChatMessage({
        kind: 'warning',
        text: 'Сообщения в чате не модерируются. За безопасность отвечает хост игры.'
      });
    }
    this._syncChatVisibility();
    this._syncChatSplitSide();
    if (typeof GameMenu !== 'undefined') GameMenu.syncChatButton?.();
  },

  ensureChatDom() {
    if (this._chatWrapEl) return this._chatWrapEl;
    const host = document.getElementById('viewport-wrap') || document.body;
    const wrap = document.createElement('div');
    wrap.id = 'coop-chat-wrap';
    wrap.className = 'coop-chat-wrap hidden';
    wrap.innerHTML = `
      <button type="button" class="coop-chat-toggle" id="coop-chat-toggle" title="Чат">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
        </svg>
        <span class="coop-chat-toggle-lbl">Чат</span>
        <span class="coop-chat-badge hidden" id="coop-chat-badge">0</span>
      </button>
      <div class="coop-chat-panel hidden" id="coop-chat-panel" role="region" aria-label="Чат">
        <div class="coop-chat-head">
          <span class="coop-chat-title">ЧАТ</span>
          <button type="button" class="coop-chat-min" id="coop-chat-min" title="Свернуть" aria-label="Свернуть">−</button>
        </div>
        <div class="coop-chat-list" id="coop-chat-list"></div>
        <form class="coop-chat-form" id="coop-chat-form" autocomplete="off">
          <input type="text" class="coop-chat-input" id="coop-chat-input" maxlength="${this._chatMaxLen}" placeholder="Сообщение..." enterkeyhint="send" />
          <span class="coop-chat-count hidden" id="coop-chat-count">0/${this._chatMaxLen}</span>
          <button type="submit" class="coop-chat-send" title="Отправить" aria-label="Отправить">↵</button>
        </form>
      </div>
    `;
    host.appendChild(wrap);

    // Prevent clicks/touches inside chat from triggering canvas movement or prompts
    ['mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'wheel'].forEach(ev => {
      wrap.addEventListener(ev, (e) => { e.stopPropagation(); }, { passive: true });
    });

    const toggleBtn = wrap.querySelector('#coop-chat-toggle');
    const minBtn = wrap.querySelector('#coop-chat-min');
    const form = wrap.querySelector('#coop-chat-form');
    const input = wrap.querySelector('#coop-chat-input');

    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      this.toggleChat(!this._chatOpen);
    });
    minBtn.addEventListener('click', (e) => {
      e.preventDefault();
      this.toggleChat(false);
    });
    input.addEventListener('input', () => this._updateChatCounter());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.toggleChat(false);
      }
    });
    input.addEventListener('keyup', (e) => { e.stopPropagation(); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = input.value;
      input.value = '';
      this._updateChatCounter();
      this.sendChatMessage(raw);
    });

    this._chatWrapEl = wrap;
    this._chatToggleBtn = toggleBtn;
    this._chatBadgeEl = wrap.querySelector('#coop-chat-badge');
    this._chatPanelEl = wrap.querySelector('#coop-chat-panel');
    this._chatListEl = wrap.querySelector('#coop-chat-list');
    this._chatInputEl = input;
    this._chatCountEl = wrap.querySelector('#coop-chat-count');
    return wrap;
  },

  _syncChatVisibility() {
    if (!this._chatWrapEl) return;
    if (!this.active && !this.stageActive) {
      this._chatWrapEl.classList.add('hidden');
      return;
    }
    this._chatWrapEl.classList.remove('hidden');
  },

  _syncChatSplitSide() {
    if (!this._chatWrapEl) return;
    if (!this.isSplitScreen()) {
      this._chatWrapEl.classList.remove('coop-half-left', 'coop-half-right');
      return;
    }
    const isRight = this.activePlayerId && this.activePlayerId !== 'host';
    this._chatWrapEl.classList.toggle('coop-half-left', !isRight);
    this._chatWrapEl.classList.toggle('coop-half-right', !!isRight);
  },

  toggleChat(open) {
    this.ensureChatDom();
    const nextOpen = (open === undefined) ? !this._chatOpen : !!open;
    this._chatOpen = nextOpen;
    this._syncChatSplitSide();
    if (this._chatPanelEl) this._chatPanelEl.classList.toggle('hidden', !this._chatOpen);
    if (this._chatToggleBtn) this._chatToggleBtn.classList.toggle('active', this._chatOpen);
    if (this._chatOpen) {
      this._chatUnread = 0;
      this._updateChatBadge();
      if (this._chatListEl) this._chatListEl.scrollTop = this._chatListEl.scrollHeight;
      if (this._chatInputEl && !(typeof Viewport !== 'undefined' && Viewport._isTouchDevice?.())) {
        try { this._chatInputEl.focus(); } catch (_) {}
      }
    } else if (this._chatInputEl) {
      try { this._chatInputEl.blur(); } catch (_) {}
    }
    if (typeof GameMenu !== 'undefined') GameMenu.syncChatButton?.();
  },

  _clearLastUserMessages(rawCount) {
    const count = Math.max(1, Math.min(100, Math.floor(Number(rawCount) || 0)));
    if (!count || !Array.isArray(this._chatMessages)) return 0;
    let removed = 0;
    for (let i = this._chatMessages.length - 1; i >= 0 && removed < count; i--) {
      const m = this._chatMessages[i];
      if (m && m.kind === 'user') {
        this._chatMessages.splice(i, 1);
        removed++;
      }
    }
    if (this._chatListEl) {
      this._chatListEl.innerHTML = '';
      for (const m of this._chatMessages) {
        const row = document.createElement('div');
        row.className = 'coop-chat-msg' + (m.kind === 'warning' ? ' is-warning' : (m.kind === 'system' ? ' is-system' : ''));
        if (m.kind === 'user') {
          const nick = document.createElement('span');
          nick.className = 'coop-chat-nick';
          nick.style.color = m.color || '#38bdf8';
          nick.textContent = (m.name || '') + ': ';
          const body = document.createElement('span');
          body.className = 'coop-chat-text';
          body.textContent = m.text || '';
          row.appendChild(nick);
          row.appendChild(body);
        } else {
          row.textContent = m.text || '';
        }
        this._chatListEl.appendChild(row);
      }
      this._chatListEl.scrollTop = this._chatListEl.scrollHeight;
    }
    if (this._chatUnread > 0 && removed > 0) {
      this._chatUnread = Math.max(0, this._chatUnread - removed);
      this._updateChatBadge();
    }
    return removed;
  },

  _isChatMsgVisibleFor(m, viewerId) {
    if (!m) return false;
    if (m.hostOnly && viewerId !== 'host') return false;
    if (m.onlyForPlayerId && m.onlyForPlayerId !== viewerId) return false;
    return true;
  },

  _renderChatList() {
    if (!this._chatListEl) return;
    const viewerId = this.getLocalPlayerId() || 'host';
    this._chatListEl.innerHTML = '';
    const msgs = Array.isArray(this._chatMessages) ? this._chatMessages : [];
    for (const m of msgs) {
      if (!this._isChatMsgVisibleFor(m, viewerId)) continue;
      const row = document.createElement('div');
      row.className = 'coop-chat-msg' + (m.kind === 'warning' ? ' is-warning' : (m.kind === 'system' ? ' is-system' : ''));
      if (m.kind === 'user') {
        const nick = document.createElement('span');
        nick.className = 'coop-chat-nick';
        nick.style.color = m.color || '#38bdf8';
        nick.textContent = (m.name || '') + ': ';
        const body = document.createElement('span');
        body.className = 'coop-chat-text';
        body.textContent = m.text || '';
        row.appendChild(nick);
        row.appendChild(body);
      } else {
        row.textContent = m.text || '';
      }
      this._chatListEl.appendChild(row);
    }
    this._chatListEl.scrollTop = this._chatListEl.scrollHeight;
  },

  _updateChatBadge() {
    if (!this._chatBadgeEl) return;
    const show = !this._chatOpen && this._chatUnread > 0;
    this._chatBadgeEl.classList.toggle('hidden', !show);
    if (show) this._chatBadgeEl.textContent = this._chatUnread > 9 ? '9+' : String(this._chatUnread);
    if (typeof GameMenu !== 'undefined') GameMenu.syncChatButton?.();
    if (this.stageActive && this.renderStageOverlay) this.renderStageOverlay(false);
  },

  _updateChatCounter() {
    if (!this._chatCountEl || !this._chatInputEl) return;
    const len = this._chatInputEl.value.length;
    const show = len >= Math.floor(this._chatMaxLen * 0.7);
    this._chatCountEl.classList.toggle('hidden', !show);
    if (show) this._chatCountEl.textContent = `${len}/${this._chatMaxLen}`;
  },

  _appendChatMessage(msg) {
    if (!msg) return;
    this.ensureChatDom();
    const safeMsg = {
      kind: msg.kind || 'user',
      name: msg.name ? String(msg.name) : '',
      color: msg.color || '#38bdf8',
      text: String(msg.text || '').slice(0, this._chatMaxLen + 80),
      hostOnly: !!msg.hostOnly,
      onlyForPlayerId: msg.onlyForPlayerId ? String(msg.onlyForPlayerId) : null
    };
    this._chatMessages.push(safeMsg);
    if (this._chatMessages.length > 100) this._chatMessages.shift();

    const viewerId = this.getLocalPlayerId() || 'host';
    if (this._chatListEl && this._isChatMsgVisibleFor(safeMsg, viewerId)) {
      const row = document.createElement('div');
      row.className = 'coop-chat-msg' + (safeMsg.kind === 'warning' ? ' is-warning' : (safeMsg.kind === 'system' ? ' is-system' : ''));
      if (safeMsg.kind === 'user') {
        const nick = document.createElement('span');
        nick.className = 'coop-chat-nick';
        nick.style.color = safeMsg.color;
        nick.textContent = safeMsg.name + ': ';
        const body = document.createElement('span');
        body.className = 'coop-chat-text';
        body.textContent = safeMsg.text;
        row.appendChild(nick);
        row.appendChild(body);
      } else {
        row.textContent = safeMsg.text;
      }
      this._chatListEl.appendChild(row);
      while (this._chatListEl.children.length > 100) {
        this._chatListEl.removeChild(this._chatListEl.firstChild);
      }
      this._chatListEl.scrollTop = this._chatListEl.scrollHeight;
    }

    if (!this._chatOpen && safeMsg.kind === 'user') {
      this._chatUnread += 1;
      this._updateChatBadge();
    }
  },

  _postHostOnlyChat(text) {
    // Never broadcast technical messages to peers; visible only to host
    this._appendChatMessage({ kind: 'system', text: String(text || ''), hostOnly: true });
  },

  _postPrivateChat(playerId, text) {
    this._appendChatMessage({ kind: 'system', text: String(text || ''), onlyForPlayerId: String(playerId || 'host') });
  },

  _postSystemChat(text) {
    const payload = { kind: 'system', text: String(text || '') };
    if (this.transport && typeof this.transport.send === 'function') {
      this.transport.send('chat:msg', payload);
    } else {
      this._appendChatMessage(payload);
    }
  },

  sendChatMessage(rawText) {
    if (!this.active && !this.stageActive) return false;
    const text = String(rawText ?? '').trim().slice(0, this._chatMaxLen);
    if (!text) return false;
    const senderId = this.getLocalPlayerId();
    const sender = this.players.get(senderId);
    if (!sender || !sender.connected) return false;
    const isSenderHost = !!(sender.isHost || senderId === 'host');

    // Host-only slash commands (technical responses are strictly hidden from friend)
    if (text.startsWith('/')) {
      const spaceIdx = text.indexOf(' ');
      const cmd = (spaceIdx >= 0 ? text.slice(0, spaceIdx) : text).toLowerCase();
      const arg = spaceIdx >= 0 ? text.slice(spaceIdx + 1).trim() : '';

      if (cmd === '/kick') {
        if (!isSenderHost) {
          this._postPrivateChat(senderId, 'Команда /kick доступна только хосту.');
          return false;
        }
        if (!arg) {
          this._postHostOnlyChat('Использование: /kick <ник>');
          return false;
        }
        const needle = arg.toLowerCase();
        let targetId = null;
        let targetRec = null;
        this.players.forEach((rec, id) => {
          if (targetId || !rec || !rec.connected) return;
          if ((rec.name || '').trim().toLowerCase() === needle) {
            targetId = id;
            targetRec = rec;
          }
        });
        if (!targetId) {
          this._postHostOnlyChat(`Игрок «${arg}» не найден в лобби.`);
          return false;
        }
        if (targetId === 'host' || targetRec.isHost) {
          this._postHostOnlyChat('Хост не может кикнуть сам себя.');
          return false;
        }
        const kickedName = targetRec.name || targetId;
        this.disconnectPeer(targetId);
        this._postHostOnlyChat(`Игрок ${kickedName} кикнут из лобби.`);
        return true;
      }

      if (cmd === '/clear') {
        if (!isSenderHost) {
          this._postPrivateChat(senderId, 'Команда /clear доступна только хосту.');
          return false;
        }
        const n = Number(arg);
        if (!arg || !Number.isInteger(n) || n < 1 || n > 100) {
          this._postHostOnlyChat('Использование: /clear <1-100>');
          return false;
        }
        if (this.transport && typeof this.transport.send === 'function') {
          this.transport.send('chat:clear', { count: n });
        } else {
          this._clearLastUserMessages(n);
        }
        this._postHostOnlyChat(`Очищены последние сообщения (до ${n}).`);
        return true;
      }

      if (cmd === '/close') {
        if (!isSenderHost) {
          this._postPrivateChat(senderId, 'Команда /close доступна только хосту.');
          return false;
        }
        this._postHostOnlyChat('Сервер закрывается...');
        setTimeout(() => {
          if (typeof stopPlay === 'function') stopPlay();
          else if (typeof Viewport !== 'undefined' && typeof Viewport.stopPlay === 'function') Viewport.stopPlay();
        }, 60);
        return true;
      }

      if (isSenderHost) this._postHostOnlyChat(`Неизвестная команда: ${cmd}`);
      else this._postPrivateChat(senderId, `Неизвестная команда: ${cmd}`);
      return false;
    }

    if (!sender.chatColor) {
      sender.chatColor = this._chatPalette[Math.floor(Math.random() * this._chatPalette.length)];
    }
    const payload = {
      kind: 'user',
      playerId: senderId,
      name: sender.name || senderId,
      color: sender.chatColor,
      text
    };
    if (this.transport && typeof this.transport.send === 'function') {
      this.transport.send('chat:msg', payload);
    } else {
      this._appendChatMessage(payload);
    }
    return true;
  }
};

// ---------- Stage Broadcast Mode (1 Active Controller + Host + Spectators) ----------
Object.assign(Coop, {
  stageActive: false,
  stageLocalId: 'host',
  activeControllerId: 'host',
  stageHands: new Set(),
  _stageOpen: false,
  _stageOverlayEl: null,
  _stageSnapTimer: null,
  _stageHbTimer: null,
  _stageUnsub: null,
  _stageStatusUnsub: null,
  _stageSeq: 0,
  _stageLastSentHash: '',
  _stageLastSnapSentAt: 0,
  _stageLastObjFullAt: 0,
  _stageLastObjHashes: new Map(),
  _stageSnapBuf: [],
  _stageBlockReason: '',
  _stageLastCtrlAt: 0,
  _stageHandoffBusy: false,
  _stageHandoffGraceUntil: 0,
  _stageLastAudioSentAt: 0,
  _stageCloseConfirm: false,
  _stageLocalBlockCheckTimer: null,

  _stageSend(event, payload = {}, to = '*') {
    if (!this.transport) return;
    if (typeof this.transport._sendRaw === 'function') {
      this.transport._sendRaw({
        kind: 'game',
        from: this.stageLocalId,
        to: to || '*',
        event,
        payload
      });
    } else if (typeof this.transport.send === 'function') {
      this.transport.send(event, payload);
    }
  },

  startStage(basePlay, netTransport, meta = {}) {
    this.reset(true);
    this.stageActive = true;
    this.active = false; // Keep engine in pure solo mode for zero legacy coop conflicts!
    this.netMode = true;
    this.setTransport(netTransport);
    this._netBaseTemplate = basePlay;
    this._netOnHostLeft = meta.onHostLeft || null;
    this._netOnKicked = meta.onKicked || null;
    this.stageLocalId = netTransport.getLocalPlayerId() || 'host';
    this.activeControllerId = 'host';
    this.stageHands = new Set();
    this._stageSeq = 0;
    this._stageLastSentHash = '';
    this._stageLastSnapSentAt = 0;
    this._stageLastObjFullAt = 0;
    this._stageLastObjHashes = new Map();
    this._stageSnapBuf = [];
    this._stageBlockReason = '';
    this._stageLastCtrlAt = Date.now();
    this._stageHandoffBusy = false;
    this._stageCloseConfirm = false;
    this._stageCopiedKind = '';
    this._stageCopiedTimer = null;
    this._stageLastOverlaySig = '';
    this._stageLocalSkin = basePlay?.skin || null;
    this._netStatusState = 'connected';
    this._recentlyLeftPeers.clear();

    const pickColor = (pref) => {
      if (pref) return pref;
      return this._chatPalette[Math.floor(Math.random() * this._chatPalette.length)];
    };
    const localRec = {
      id: this.stageLocalId,
      name: String(meta.name || (this.stageLocalId === 'host' ? 'Host' : 'Player')).slice(0, 24),
      isHost: this.stageLocalId === 'host',
      connected: true,
      color: this.stageLocalId === 'host' ? '#38bdf8' : (meta.color || '#fbbf24'),
      chatColor: pickColor(meta.color || (this.stageLocalId === 'host' ? '#38bdf8' : '#fbbf24')),
      skinId: meta.skinId || null,
      lastSeen: Date.now()
    };
    this.players.set(this.stageLocalId, localRec);
    if (this.stageLocalId !== 'host') {
      this.players.set('host', {
        id: 'host',
        name: 'Host',
        isHost: true,
        connected: true,
        color: '#38bdf8',
        chatColor: '#38bdf8',
        skinId: null,
        lastSeen: Date.now()
      });
    }

    // Dynamic role-based poll interval to drastically cut Upstash commands
    if (typeof netTransport === 'object') {
      netTransport._rolePollFn = () => {
        if (!this.stageActive) return 1800;
        if (this.isLocalController()) return 220;
        return 165;
      };
    }

    if (this._stageStatusUnsub) { try { this._stageStatusUnsub(); } catch (_) {} }
    if (typeof netTransport.onStatus === 'function') {
      this._stageStatusUnsub = netTransport.onStatus((info) => {
        if (!this.stageActive) return;
        this._netStatusState = info?.status || 'connected';
        this.renderStageOverlay();
      });
    }

    netTransport.onPeerEvents({
      onJoin: (profile) => {
        if (!this.stageActive) return;
        const pid = profile?.id;
        if (!pid || pid === this.stageLocalId) return;
        this._recentlyLeftPeers.delete(pid);
        this._ensureStagePeer(pid, profile);
        this._postSystemChat(`${profile.name || 'Зритель'} подключился к трибуне.`);
        this._stageBroadcastRoster(pid);
        // Send a full snapshot promptly if we are the active controller
        if (this.isLocalController()) {
          this._stageLastObjFullAt = 0;
          this._stageLastSentHash = '';
          this._sendStageSnapshot(true, pid);
        }
        this.renderStageOverlay();
      },
      onLeave: (pid) => {
        if (!this.stageActive) return;
        this._handleStagePeerLeave(pid);
      }
    });

    if (this._stageUnsub) { try { this._stageUnsub(); } catch (_) {} }
    this._stageUnsub = netTransport.onMessage((ev, payload, rawMsg) => {
      if (!this.stageActive) return;
      this._handleStageEvent(ev, payload, rawMsg);
    });

    this.initChatSession();
    this._syncChatVisibility();
    this.ensureStageOverlay();
    this.renderStageOverlay();
    this._syncSpectatorBodyClass();

    // Adaptive broadcast loop: ONLY active controller sends snapshots!
    if (this._stageSnapTimer) clearInterval(this._stageSnapTimer);
    this._stageSnapTimer = setInterval(() => {
      if (!this.stageActive) return;
      if (this.isLocalController()) this._sendStageSnapshot(false);
    }, 135);

    // Low-frequency heartbeat & stale-controller safety check
    if (this._stageHbTimer) clearInterval(this._stageHbTimer);
    this._stageHbTimer = setInterval(() => {
      if (!this.stageActive) return;
      if (this.isLocalSpectator()) {
        this._stageSend('stage:hb', { id: this.stageLocalId }, this.isLocalHost() ? '*' : 'host');
      }
      if (this.isLocalController()) {
        const nextBlock = this.getHandoffBlockReason();
        if (nextBlock !== this._stageBlockReason) {
          this._stageBlockReason = nextBlock;
          this.renderStageOverlay();
        }
      }
    }, 4500);

    // Periodically refresh local block reason label on the active controller / host
    if (this._stageLocalBlockCheckTimer) clearInterval(this._stageLocalBlockCheckTimer);
    this._stageLocalBlockCheckTimer = setInterval(() => {
      if (!this.stageActive) return;
      if (this.isLocalController()) {
        const r = this.getHandoffBlockReason();
        if (r !== this._stageBlockReason) {
          this._stageBlockReason = r;
        }
      }
      this.renderStageOverlay(false);
    }, 900);

    if (this.stageLocalId !== 'host') {
      this._stageSend('stage:hello', {
        id: this.stageLocalId,
        name: localRec.name,
        color: localRec.color,
        skinId: localRec.skinId
      }, '*');
    }

    if (typeof GameMenu !== 'undefined') {
      GameMenu.syncSplitSide?.();
      GameMenu.syncChatButton?.();
    }
    if (typeof Viewport !== 'undefined' && Viewport.syncTouchControls) {
      Viewport.syncTouchControls(true);
    }
  },

  _stageReset(hideUi = true) {
    if (this._stageSnapTimer) { clearInterval(this._stageSnapTimer); this._stageSnapTimer = null; }
    if (this._stageHbTimer) { clearInterval(this._stageHbTimer); this._stageHbTimer = null; }
    if (this._stageLocalBlockCheckTimer) { clearInterval(this._stageLocalBlockCheckTimer); this._stageLocalBlockCheckTimer = null; }
    if (this._stageUnsub) { try { this._stageUnsub(); } catch (_) {} this._stageUnsub = null; }
    if (this._stageStatusUnsub) { try { this._stageStatusUnsub(); } catch (_) {} this._stageStatusUnsub = null; }
    const wasStage = this.stageActive;
    this.stageActive = false;
    this.stageLocalId = 'host';
    this.activeControllerId = 'host';
    if (this.stageHands) this.stageHands.clear();
    this._stageSnapBuf = [];
    this._stageLastObjHashes = new Map();
    this._stageBlockReason = '';
    this._stageHandoffBusy = false;
    this._stageOpen = false;
    this._stageCloseConfirm = false;
    this._stageCopiedKind = '';
    this._stageLastOverlaySig = '';
    if (this._stageCopiedTimer) { clearTimeout(this._stageCopiedTimer); this._stageCopiedTimer = null; }
    if (hideUi && this._stageOverlayEl) {
      this._stageOverlayEl.classList.add('hidden');
    }
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('stage-spectator', 'stage-active');
    }
    if (wasStage) {
      if (typeof ScriptEngine !== 'undefined' && ScriptEngine.clearMirroredAudio) ScriptEngine.clearMirroredAudio(0);
      if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.clearMirror) RetroMinigameUI.clearMirror();
      if (typeof CoalEvents !== 'undefined' && CoalEvents.clearMirrorEnding) CoalEvents.clearMirrorEnding();
    }
  },

  _syncSpectatorBodyClass() {
    if (typeof document === 'undefined' || !document.body) return;
    if (!this.stageActive) {
      document.body.classList.remove('stage-spectator', 'stage-active');
      return;
    }
    const spec = this.isLocalSpectator();
    document.body.classList.toggle('stage-spectator', spec);
    document.body.classList.toggle('stage-active', this.stageActive);
    if (spec && typeof Viewport !== 'undefined') {
      if (Viewport.play?.keys) {
        for (const k in Viewport.play.keys) Viewport.play.keys[k] = false;
      }
      if (Viewport.thoughtState) {
        Viewport.thoughtState.alpha = 0;
        Viewport.thoughtState.suppress = true;
      }
      if (typeof GameUI !== 'undefined' && GameUI.isOpen?.()) {
        try { GameUI.close(true); } catch (_) {}
      }
      if (typeof GeneratorMinigameUI !== 'undefined' && GeneratorMinigameUI.forceStop) {
        try { GeneratorMinigameUI.forceStop(); } catch (_) {}
      }
    } else if (!spec && typeof Viewport !== 'undefined' && Viewport.thoughtState) {
      Viewport.thoughtState.suppress = false;
    }
    if (typeof Viewport !== 'undefined' && Viewport.syncTouchControls) {
      Viewport.syncTouchControls(true);
    }
    if (typeof GameMenu !== 'undefined') {
      GameMenu.syncInventoryButton?.();
      GameMenu.syncChatButton?.();
    }
  },

  _ensureStagePeer(pid, meta = {}) {
    if (!pid) return null;
    if (this.players.has(pid)) {
      const ex = this.players.get(pid);
      ex.connected = true;
      ex.lastSeen = Date.now();
      if (meta.name) ex.name = String(meta.name).slice(0, 24);
      if (meta.color) { ex.color = meta.color; ex.chatColor = meta.chatColor || meta.color; }
      if (meta.skinId) ex.skinId = meta.skinId;
      return ex;
    }
    const rec = {
      id: pid,
      name: String(meta.name || (pid === 'host' ? 'Host' : 'Зритель')).slice(0, 24),
      isHost: pid === 'host',
      connected: true,
      color: meta.color || (pid === 'host' ? '#38bdf8' : this._chatPalette[Math.floor(Math.random() * this._chatPalette.length)]),
      chatColor: meta.chatColor || meta.color || (pid === 'host' ? '#38bdf8' : '#fbbf24'),
      skinId: meta.skinId || null,
      lastSeen: Date.now()
    };
    this.players.set(pid, rec);
    return rec;
  },

  _handleStagePeerLeave(pid) {
    const rec = this.players.get(pid);
    if (!rec) return;
    if (rec.connected) {
      rec.connected = false;
      this.stageHands.delete(pid);
      this._postSystemChat(`${rec.name || 'Участник'} покинул трибуну.`);
    }
    // If the active controller disconnected, host immediately reclaims control safely
    if (this.activeControllerId === pid) {
      if (this.stageLocalId === 'host') {
        this._promoteLocalToController(null, { fromDisconnect: true });
      } else {
        this.activeControllerId = 'host';
      }
      this._stageBroadcastRoster('*');
    }
    this.renderStageOverlay();
  },

  _stageBroadcastRoster(targetId = '*') {
    const list = [];
    this.players.forEach(p => {
      if (!p || !p.connected) return;
      list.push({ id: p.id, name: p.name, color: p.color, chatColor: p.chatColor, skinId: p.skinId, isHost: !!p.isHost });
    });
    this._stageSend('stage:roster', {
      activeControllerId: this.activeControllerId,
      players: list,
      hands: Array.from(this.stageHands)
    }, targetId);
  },

  getHandoffBlockReason() {
    if (typeof Viewport !== 'undefined') {
      if (Viewport.transition?.active) return 'переход между уровнями';
      if (Viewport.trainCrash?.active) return 'катсцена поезда';
      if (Viewport.camCutscene?.active) return 'катсцена';
      if (Viewport.play?.sofaId) return 'игрок сидит на диване';
      if (Viewport.play?.promptHoldTimer > 0) return 'выполняется действие';
      if (Viewport.play?.wrapBounds) return 'активен паркур';
    }
    if (typeof CoalEvents !== 'undefined') {
      if (CoalEvents.isBossActive?.()) return 'бой с Углём';
      if (CoalEvents.isChoiceOrEndingOpen?.()) return 'экран концовки или выбора';
    }
    if (typeof Level !== 'undefined') {
      const curLvl = Level.getCurrentLevel?.();
      if (curLvl && /parkour|паркур/i.test(curLvl.name || '')) return 'активен паркур';
    }
    return '';
  },

  broadcastAchievementAll(achId) {
    if (!this.stageActive || !achId) return;
    this._stageSend('stage:ach_all', { id: String(achId) }, '*');
  },

  toggleRaiseHand() {
    if (!this.stageActive || this.isLocalController()) return;
    const raised = !this.stageHands.has(this.stageLocalId);
    if (raised) this.stageHands.add(this.stageLocalId);
    else this.stageHands.delete(this.stageLocalId);
    this._stageSend('stage:hand', { id: this.stageLocalId, raised }, '*');
    this.renderStageOverlay();
  },

  acceptRaisedHand(targetId) {
    if (!this.stageActive || !this.isLocalController()) return false;
    if (!targetId || targetId === this.stageLocalId) return false;
    if (!this.stageHands.has(targetId)) return false;
    const targetRec = this.players.get(targetId);
    if (!targetRec || !targetRec.connected) return false;
    const reason = this.getHandoffBlockReason();
    if (reason) {
      this.showToast(`Нельзя передать сейчас: ${reason}`);
      return false;
    }
    return this._initiateHandoffTo(targetId);
  },

  hostForceTakeControl() {
    if (!this.stageActive || !this.isLocalHost()) return false;
    if (this.isLocalController()) return false;
    // Host force-take also respects critical blockers (rule #2)
    if (this._stageBlockReason) {
      this.showToast(`Нельзя забрать управление сейчас: ${this._stageBlockReason}`);
      return false;
    }
    const curCtrl = this.activeControllerId;
    const curRec = this.players.get(curCtrl);
    // If active controller hasn't sent a packet in > 8s, reclaim directly
    if (!curRec || !curRec.connected || (Date.now() - this._stageLastCtrlAt > 8000)) {
      this._promoteLocalToController(null, { fromDisconnect: true });
      this._stageBroadcastRoster('*');
      return true;
    }
    this._stageSend('stage:takeover_req', { by: this.stageLocalId }, curCtrl);
    this.showToast('Запрос на перехват управления...');
    return true;
  },

  closeLobbyAsHost() {
    if (!this.stageActive || !this.isLocalHost()) return;
    this._stageSend('stage:lobby_closed', { msg: 'Хост закрыл лобби.' }, '*');
    setTimeout(() => {
      const cb = this._netOnHostLeft;
      this.stopNetwork();
      if (typeof cb === 'function') cb('Лобби закрыто.');
      else if (typeof window.stopPlay === 'function') window.stopPlay('Лобби закрыто.', false);
    }, 90);
  },

  _collectDynamicObjectsDiff(forceFull = false) {
    if (typeof Level === 'undefined' || !Level.data?.objects) return [];
    const objs = Level.data.objects;
    const diff = [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o || !o.id) continue;
      if (o.type === 'script' || o.type === 'playerSpawn' || o.type === 'folder') continue;
      const entry = {
        id: o.id,
        v: o.visible === false ? 0 : 1,
        x: Math.round((o.x || 0) * 10) / 10,
        y: Math.round((o.y || 0) * 10) / 10,
        r: Math.round((o.rotation || 0) * 10) / 10,
        op: o.opacity !== undefined ? Math.round(o.opacity * 100) / 100 : 1
      };
      if (o.type === 'fragilePlank') entry.br = o._broken ? 1 : 0;
      if (o.type === 'fragilePlank' && o._breakProgress > 0) entry.bp = Math.round(o._breakProgress * 100) / 100;
      if (o.type === 'door' && o._open !== undefined) entry.opn = o._open ? 1 : 0;
      if (o.type === 'prompt') entry.pe = o.enabled === false ? 0 : 1;
      const hash = JSON.stringify(entry);
      if (forceFull || this._stageLastObjHashes.get(o.id) !== hash) {
        this._stageLastObjHashes.set(o.id, hash);
        diff.push(entry);
      }
    }
    return diff;
  },

  _applyDynamicObjectsDiff(diff) {
    if (!Array.isArray(diff) || !diff.length || typeof Level === 'undefined' || !Level.data?.objects) return;
    let changed = false;
    const sc = (typeof Viewport !== 'undefined' && Viewport.scene) ? Viewport.scene() : null;
    for (let i = 0; i < diff.length; i++) {
      const d = diff[i];
      const o = (sc && sc.byId?.get(d.id)) || Level.data.objects.find(x => x && x.id === d.id);
      if (!o) continue;
      o.visible = d.v !== 0;
      if (Number.isFinite(d.x)) o.x = d.x;
      if (Number.isFinite(d.y)) o.y = d.y;
      if (Number.isFinite(d.r)) o.rotation = d.r;
      if (Number.isFinite(d.op)) o.opacity = d.op;
      if (o.type === 'fragilePlank') {
        o._broken = !!d.br;
        if (d.bp !== undefined) o._breakProgress = d.bp;
      }
      if (o.type === 'door' && d.opn !== undefined) o._open = !!d.opn;
      if (o.type === 'prompt' && d.pe !== undefined) o.enabled = !!d.pe;
      if (typeof Viewport !== 'undefined' && Viewport.markDynamic) Viewport.markDynamic(o.id);
      changed = true;
    }
    if (changed && typeof Viewport !== 'undefined' && Viewport.invalidateScene) Viewport.invalidateScene();
  },

  _sendStageSnapshot(force = false, directTo = '*') {
    if (!this.stageActive || !this.isLocalController() || this._stageHandoffBusy) return;
    const now = Date.now();
    const p = typeof Viewport !== 'undefined' ? Viewport.play : null;
    if (!p) return;
    const lvlId = (typeof Level !== 'undefined' && Level.data?.currentLevelId) || null;
    const termSt = (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.exportMirrorState) ? RetroMinigameUI.exportMirrorState() : null;
    const endSt = (typeof CoalEvents !== 'undefined' && CoalEvents.exportEndingState) ? CoalEvents.exportEndingState() : null;
    const blockReason = this.getHandoffBlockReason();
    this._stageBlockReason = blockReason;

    const sendFullObjs = force || (now - this._stageLastObjFullAt > 5000);
    const objsDiff = this._collectDynamicObjectsDiff(sendFullObjs);
    if (sendFullObjs) this._stageLastObjFullAt = now;

    const sendAudio = force || (now - this._stageLastAudioSentAt > 1200);
    const audioList = (sendAudio && typeof ScriptEngine !== 'undefined' && ScriptEngine.exportPlayingAudioState)
      ? ScriptEngine.exportPlayingAudioState()
      : null;
    if (sendAudio) this._stageLastAudioSentAt = now;

    const hashBase = `${lvlId}|${Math.round(p.x)}|${Math.round(p.y)}|${Math.round((p.angle || 0) * 20)}|${Math.round(p.camX)}|${Math.round(p.camY)}|${Math.round((p.zoom || 1) * 100)}|${Viewport.battery?.on ? 1 : 0}|${blockReason}|${objsDiff.length}|${termSt ? 1 : 0}|${endSt ? endSt.kind : ''}`;
    const idleLongEnough = (now - this._stageLastSnapSentAt) >= 1500;
    if (!force && !idleLongEnough && !termSt && objsDiff.length === 0 && !sendAudio && hashBase === this._stageLastSentHash) {
      return; // Idle controller: save Upstash commands!
    }
    this._stageLastSentHash = hashBase;
    this._stageLastSnapSentAt = now;
    this._stageSeq += 1;

    const snap = {
      seq: this._stageSeq,
      t: now,
      lvlId,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      vx: Math.round((p.vx || 0) * 10) / 10,
      vy: Math.round((p.vy || 0) * 10) / 10,
      a: Math.round((p.angle || 0) * 100) / 100,
      f: p.facing < 0 ? -1 : 1,
      m: (Math.hypot(p.vx || 0, p.vy || 0) > 6 || !!p._movingSide) ? 1 : 0,
      lad: p.ladderId ? 1 : 0,
      sofa: p.sofaId || null,
      fl: Viewport.battery?.on ? 1 : 0,
      cx: Math.round((p.camX ?? p.x) * 10) / 10,
      cy: Math.round((p.camY ?? p.y) * 10) / 10,
      z: Math.round((p.zoom || 1) * 100) / 100,
      bp: Math.round((Viewport.camCutscene?.barProgress || 0) * 100) / 100,
      br: blockReason,
      objs: objsDiff.length ? objsDiff : undefined,
      fullObj: sendFullObjs ? 1 : undefined,
      aud: audioList !== null ? audioList : undefined,
      term: termSt || undefined,
      end: endSt || undefined
    };
    this._stageSend('stage:snap', snap, directTo);
  },

  _captureFullHandoffState() {
    const p = typeof Viewport !== 'undefined' ? Viewport.play : null;
    const lvlId = (typeof Level !== 'undefined' && Level.data?.currentLevelId) || null;
    const inv = (typeof ScriptEngine !== 'undefined' && Array.isArray(ScriptEngine.inventory))
      ? ScriptEngine.inventory.map(it => it ? { ...it } : null)
      : [];
    const activeSlotIdx = (typeof ScriptEngine !== 'undefined') ? ScriptEngine.activeSlotIdx : -1;
    const termSnap = (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.active && RetroMinigameUI.suspendForHandoff)
      ? RetroMinigameUI.suspendForHandoff()
      : null;
    const objsFull = this._collectDynamicObjectsDiff(true);
    const audioList = (typeof ScriptEngine !== 'undefined' && ScriptEngine.exportPlayingAudioState)
      ? ScriptEngine.exportPlayingAudioState()
      : [];
    let tweakFlags = null;
    if (typeof ScriptEngine !== 'undefined' && ScriptEngine._tweakStateFlags instanceof Map) {
      tweakFlags = [];
      try {
        ScriptEngine._tweakStateFlags.forEach((lvlMap, lvlId) => {
          if (!(lvlMap instanceof Map)) return;
          const entries = [];
          lvlMap.forEach((st, gid) => entries.push([gid, st]));
          tweakFlags.push([lvlId, entries]);
        });
      } catch (_) {}
    }
    return {
      lvlId,
      objs: objsFull,
      inv,
      activeSlotIdx,
      battery: (typeof Viewport !== 'undefined' && Viewport.battery) ? {
        on: !!Viewport.battery.on,
        shown: Viewport.battery.shown,
        alpha: Viewport.battery.alpha
      } : null,
      player: p ? {
        x: p.x, y: p.y, vx: 0, vy: 0, angle: p.angle, targetAngle: p.targetAngle,
        facing: p.facing, speed: p.speed, gravity: p.gravity, jumpForce: p.jumpForce,
        jumpMultiplier: p.jumpMultiplier, controlsEnabled: p.controlsEnabled,
        visible: p.visible, camX: p.camX, camY: p.camY, zoom: p.zoom,
        camFollow: p.camFollow, camMode: p.camMode, camLockX: p.camLockX, camLockY: p.camLockY,
        camOffsetX: p.camOffsetX, camOffsetY: p.camOffsetY, camBounds: p.camBounds
      } : null,
      audio: audioList,
      term: termSnap,
      tweakFlags,
      runStats: (typeof ScriptEngine !== 'undefined' && ScriptEngine.runStats) ? { ...ScriptEngine.runStats } : null,
      hands: Array.from(this.stageHands)
    };
  },

  _initiateHandoffTo(targetId) {
    if (this._stageHandoffBusy) return false;
    this._stageHandoffBusy = true;
    const state = this._captureFullHandoffState();
    // Move active script sounds seamlessly into mirror map BEFORE stopping local scripts
    if (typeof ScriptEngine !== 'undefined') {
      ScriptEngine.demoteActiveToMirror?.();
      ScriptEngine.stop?.();
    }
    this.activeControllerId = targetId;
    this.stageHands.delete(targetId); // Clear only the newly accepted player's hand!
    this._stageSnapBuf = [];
    this._stageLastCtrlAt = Date.now();
    this._syncSpectatorBodyClass();
    this._stageSend('stage:handoff', { targetId, state, hands: Array.from(this.stageHands) }, targetId);
    this._stageBroadcastRoster('*');
    const targetName = this.players.get(targetId)?.name || targetId;
    this._postSystemChat(`Управление передано: ${targetName}.`);
    this._stageHandoffBusy = false;
    this.renderStageOverlay();
    return true;
  },

  _promoteLocalToController(state, opts = {}) {
    this.activeControllerId = this.stageLocalId;
    this.stageHands.delete(this.stageLocalId);
    this._stageSnapBuf = [];
    this._stageHandoffGraceUntil = Date.now() + 2000;
    this._stageLastObjHashes = new Map();
    this._stageLastObjFullAt = 0;
    this._stageLastSentHash = '';
    this._stageLastCtrlAt = Date.now();

    if (typeof CoalEvents !== 'undefined' && CoalEvents.clearMirrorEnding) CoalEvents.clearMirrorEnding();

    if (state) {
      if (state.lvlId && typeof Level !== 'undefined' && Level.data?.levels?.[state.lvlId] && Level.data.currentLevelId !== state.lvlId) {
        Level.switchLevel(state.lvlId, { savePrev: false, restoreCam: false });
        Viewport.invalidateScene?.();
      }
      if (Array.isArray(state.objs)) this._applyDynamicObjectsDiff(state.objs);
      if (state.player && typeof Viewport !== 'undefined' && Viewport.play) {
        const ownSkin = this._resolveLocalOwnSkin();
        Object.assign(Viewport.play, state.player);
        Viewport.play.skin = ownSkin;
        Viewport.play.keys = {};
      }
      if (typeof ScriptEngine !== 'undefined') {
        if (Array.isArray(state.inv)) ScriptEngine.inventory = state.inv.map(it => it ? { ...it } : null);
        if (Number.isFinite(state.activeSlotIdx)) ScriptEngine.activeSlotIdx = state.activeSlotIdx;
        if (state.runStats) ScriptEngine.runStats = { ...state.runStats };
        if (Array.isArray(state.tweakFlags) && ScriptEngine._tweakStateFlags instanceof Map) {
          ScriptEngine._tweakStateFlags.clear();
          state.tweakFlags.forEach(([lvlId, entries]) => {
            if (!lvlId || !Array.isArray(entries)) return;
            const m = new Map();
            entries.forEach(([gid, st]) => { if (gid) m.set(gid, st); });
            ScriptEngine._tweakStateFlags.set(lvlId, m);
          });
        }
      }
      if (state.battery && typeof Viewport !== 'undefined' && Viewport.battery) {
        Viewport.battery.on = !!state.battery.on;
        if (typeof state.battery.shown === 'number') Viewport.battery.shown = state.battery.shown;
        if (typeof state.battery.alpha === 'number') Viewport.battery.alpha = state.battery.alpha;
      }
      if (Array.isArray(state.hands)) {
        this.stageHands = new Set(state.hands.filter(id => id !== this.stageLocalId));
      }
    }

    // Promote ALREADY PLAYING mirrored music directly into active sounds (ZERO restart!)
    if (typeof ScriptEngine !== 'undefined') {
      ScriptEngine.promoteMirrorToActive?.();
      if (typeof ScriptEngine.start === 'function' && !ScriptEngine.running) {
        ScriptEngine.start();
      }
    }

    if (state?.term && typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI.importHandoffState) {
      RetroMinigameUI.importHandoffState(state.term);
    } else if (typeof RetroMinigameUI !== 'undefined' && RetroMinigameUI._spectatorMode) {
      RetroMinigameUI.clearMirror();
    }

    this._syncSpectatorBodyClass();
    this._stageBroadcastRoster('*');
    this._sendStageSnapshot(true);
    this.showToast(opts.fromDisconnect ? 'Вы приняли управление (игрок отключился).' : 'Теперь вы активный игрок!');
    this.renderStageOverlay();
  },

  _handleStageEvent(ev, payload) {
    if (!payload) return;
    if (ev === 'stage:hello' && payload.id && payload.id !== this.stageLocalId) {
      this._ensureStagePeer(payload.id, payload);
      if (this.isLocalHost()) this._stageBroadcastRoster(payload.id);
      if (this.isLocalController()) this._sendStageSnapshot(true, payload.id);
      this.renderStageOverlay();
      return;
    }
    if (ev === 'stage:roster') {
      if (Array.isArray(payload.players)) {
        const alive = new Set();
        payload.players.forEach(p => {
          if (!p || !p.id) return;
          alive.add(p.id);
          this._ensureStagePeer(p.id, p);
        });
        this.players.forEach((rec, id) => {
          if (id !== this.stageLocalId && !alive.has(id)) rec.connected = false;
        });
      }
      if (Array.isArray(payload.hands)) {
        this.stageHands = new Set(payload.hands);
      }
      if (payload.activeControllerId && payload.activeControllerId !== this.activeControllerId) {
        this.activeControllerId = payload.activeControllerId;
        this._stageSnapBuf = [];
        this._syncSpectatorBodyClass();
      }
      this.renderStageOverlay();
      return;
    }
    if (ev === 'stage:hand' && payload.id) {
      if (payload.raised) this.stageHands.add(payload.id);
      else this.stageHands.delete(payload.id);
      this.renderStageOverlay();
      return;
    }
    if (ev === 'stage:ach_all' && payload.id) {
      if (typeof GameAchievements !== 'undefined' && typeof GameAchievements.award === 'function') {
        GameAchievements.award(payload.id, 'solo');
      }
      return;
    }
    if (ev === 'stage:lobby_closed') {
      const cb = this._netOnHostLeft;
      this.stopNetwork();
      if (typeof cb === 'function') cb(payload.msg || 'Хост закрыл лобби.');
      else if (typeof window.stopPlay === 'function') window.stopPlay(payload.msg || 'Хост закрыл лобби.', false);
      return;
    }
    if (ev === 'stage:kicked' && (!payload.targetId || payload.targetId === this.stageLocalId)) {
      const cb = this._netOnHostLeft;
      this.stopNetwork();
      if (typeof cb === 'function') cb(payload.msg || 'Вы были исключены из трибуны.');
      else if (typeof window.stopPlay === 'function') window.stopPlay(payload.msg || 'Вы были исключены из трибуны.', false);
      return;
    }
    if (ev === 'stage:takeover_req') {
      if (!this.isLocalController()) return;
      const reason = this.getHandoffBlockReason();
      if (reason) {
        this._stageSend('stage:takeover_denied', { reason }, payload.by || 'host');
        return;
      }
      this._initiateHandoffTo(payload.by || 'host');
      return;
    }
    if (ev === 'stage:takeover_denied') {
      if (this.isLocalHost()) {
        this.showToast(`Нельзя забрать управление сейчас: ${payload.reason || 'заблокировано'}`);
      }
      return;
    }
    if (ev === 'stage:handoff' && payload.targetId === this.stageLocalId) {
      this._promoteLocalToController(payload.state || null);
      return;
    }
    if (ev === 'stage:hb' && payload.id) {
      const rec = this.players.get(payload.id);
      if (rec) rec.lastSeen = Date.now();
      return;
    }
    if (ev === 'stage:snap' && this.isLocalSpectator()) {
      this._stageLastCtrlAt = Date.now();
      this._stageBlockReason = payload.br || '';
      if (payload.lvlId && typeof Level !== 'undefined' && Level.data?.levels?.[payload.lvlId] && Level.data.currentLevelId !== payload.lvlId) {
        Level.switchLevel(payload.lvlId, { savePrev: false, restoreCam: false });
        if (typeof Viewport !== 'undefined') {
          Viewport.invalidateScene?.();
          if (Viewport.play) {
            Viewport.play.x = payload.x; Viewport.play.y = payload.y;
            Viewport.play.camX = payload.cx ?? payload.x; Viewport.play.camY = payload.cy ?? payload.y;
          }
        }
        this._stageSnapBuf = [];
      }
      if (Array.isArray(payload.objs)) this._applyDynamicObjectsDiff(payload.objs);
      if (Array.isArray(payload.aud) && typeof ScriptEngine !== 'undefined' && ScriptEngine.applyMirroredAudioState) {
        ScriptEngine.applyMirroredAudioState(payload.aud);
      }
      if (typeof RetroMinigameUI !== 'undefined') {
        if (payload.term) RetroMinigameUI.applyMirrorState?.(payload.term);
        else if (RetroMinigameUI._spectatorMode) RetroMinigameUI.clearMirror?.();
      }
      if (typeof CoalEvents !== 'undefined') {
        if (payload.end) CoalEvents.applyMirrorEnding?.(payload.end);
        else if (CoalEvents._mirrorEndingActive) CoalEvents.clearMirrorEnding?.();
      }

      // Push snapshot into interpolation ring buffer (eliminates teleporting!)
      const recvNow = (typeof performance !== 'undefined') ? performance.now() : Date.now();
      const last = this._stageSnapBuf[this._stageSnapBuf.length - 1];
      if (!last || payload.seq > last.seq) {
        this._stageSnapBuf.push({
          seq: payload.seq,
          recvAt: recvNow,
          x: Number(payload.x) || 0,
          y: Number(payload.y) || 0,
          vx: Number(payload.vx) || 0,
          vy: Number(payload.vy) || 0,
          a: Number(payload.a) || 0,
          f: payload.f < 0 ? -1 : 1,
          m: !!payload.m,
          lad: !!payload.lad,
          sofa: payload.sofa || null,
          sk: payload.sk || null,
          fl: !!payload.fl,
          cx: Number.isFinite(payload.cx) ? payload.cx : (Number(payload.x) || 0),
          cy: Number.isFinite(payload.cy) ? payload.cy : (Number(payload.y) || 0),
          z: Number.isFinite(payload.z) ? payload.z : 1,
          bp: Number(payload.bp) || 0
        });
        if (this._stageSnapBuf.length > 10) this._stageSnapBuf.shift();
      }
    }
  },

  stepStageMirror() {
    if (!this.stageActive || !this.isLocalSpectator() || typeof Viewport === 'undefined' || !Viewport.play) return;
    const buf = this._stageSnapBuf;
    if (!buf.length) return;
    const isP2P = this.transport?.activeChannel === 'webrtc_p2p' || this.transport?.activeChannel === 'custom_ws';
    const delayMs = isP2P ? 80 : 185;
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    const renderT = now - delayMs;

    let a = buf[0], b = buf[buf.length - 1];
    if (buf.length >= 2) {
      if (renderT <= buf[0].recvAt) {
        a = b = buf[0];
      } else if (renderT >= buf[buf.length - 1].recvAt) {
        a = b = buf[buf.length - 1];
      } else {
        for (let i = 0; i < buf.length - 1; i++) {
          if (buf[i].recvAt <= renderT && renderT <= buf[i + 1].recvAt) {
            a = buf[i]; b = buf[i + 1];
            break;
          }
        }
      }
    }
    const span = Math.max(1, b.recvAt - a.recvAt);
    const t = a === b ? 1 : Math.max(0, Math.min(1, (renderT - a.recvAt) / span));
    const lerp = (u, v) => u + (v - u) * t;
    const lerpAngle = (u, v) => {
      const TAU = Math.PI * 2;
      const d = ((v - u + Math.PI) % TAU + TAU) % TAU - Math.PI;
      return u + d * t;
    };

    const p = Viewport.play;
    p.x = lerp(a.x, b.x);
    p.y = lerp(a.y, b.y);
    p.camX = lerp(a.cx, b.cx);
    p.camY = lerp(a.cy, b.cy);
    p.zoom = lerp(a.z, b.z);
    p.angle = lerpAngle(a.a, b.a);
    p.facing = b.f;
    p.vx = b.vx;
    p.vy = b.vy;
    p._movingSide = b.m;
    p.moving = b.m;
    p.ladderId = b.lad ? '__mirror__' : null;
    p.sofaId = b.sofa || null;
    if (Viewport.battery) {
      Viewport.battery.on = !!b.fl;
      Viewport.battery.alpha = b.fl ? 1 : 0;
    }
    if (Viewport.camCutscene) {
      Viewport.camCutscene.barProgress = lerp(a.bp, b.bp);
      Viewport.camCutscene.barsEnabled = Viewport.camCutscene.barProgress > 0.02;
    }
  },

  _resolveLocalOwnSkin() {
    try {
      const savedId = localStorage.getItem('coal2d_skin');
      if (savedId) {
        const found = (typeof CustomSkins !== 'undefined' ? CustomSkins.find(savedId) : null)
          || (typeof SKINS !== 'undefined' && Array.isArray(SKINS) ? SKINS.find(s => s && s.id === savedId) : null);
        if (found) return found;
      }
    } catch (_) {}
    if (this._stageLocalSkin) return this._stageLocalSkin;
    return (typeof SKINS !== 'undefined' && Array.isArray(SKINS)) ? SKINS[0] : null;
  },

  drawStageNameLabel(c, zoom, isSide) {
    if (!this.stageActive || typeof Viewport === 'undefined' || !Viewport.play) return;
    const p = Viewport.play;
    if (p.visible === false) return;
    const rec = this.players.get(this.activeControllerId);
    const label = (rec && rec.name) ? String(rec.name).trim() : '';
    if (!label) return;
    const onLadder = !!p.ladderId;
    const bobY = (!onLadder && isSide && (p._bobAmp || 0) > 0.01) ? -(0.5 - 0.5 * Math.cos(p._bobPhase || 0)) * 0.4 * p._bobAmp : 0;
    const labelY = p.y + bobY - (p.r || 12) - 10;
    const fs = Math.max(8, Math.min(12.5, 10.5 / Math.max(0.6, zoom * 0.85)));

    c.save();
    c.font = `600 ${fs}px Inter, "Segoe UI", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.shadowColor = 'rgba(0, 0, 0, 0.92)';
    c.shadowBlur = Math.max(2.5, 4 / Math.max(0.6, zoom));
    c.shadowOffsetX = 0;
    c.shadowOffsetY = Math.max(0.8, 1.1 / Math.max(0.6, zoom));
    c.fillStyle = this.isLocalController() ? '#dcfce7' : '#ffffff';
    c.fillText(label, p.x, labelY);
    c.restore();
  },

  _copyStageText(text, kind, toastMsg) {
    const val = String(text || '');
    const done = () => {
      this._stageCopiedKind = kind;
      if (this._stageCopiedTimer) clearTimeout(this._stageCopiedTimer);
      this._stageCopiedTimer = setTimeout(() => {
        this._stageCopiedKind = '';
        this.renderStageOverlay(true);
      }, 1500);
      this.showToast(toastMsg);
      this.renderStageOverlay(true);
    };
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {}
      done();
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(val).then(done).catch(fallback);
    } else {
      fallback();
    }
  },

  _leaveStageAsGuest() {
    const cb = this._netOnHostLeft;
    this.stopNetwork();
    if (typeof cb === 'function') cb('');
    else if (typeof window.stopPlay === 'function') window.stopPlay('', false);
  },

  ensureStageOverlay() {
    if (this._stageOverlayEl && document.body.contains(this._stageOverlayEl)) return this._stageOverlayEl;
    const host = document.getElementById('viewport-wrap') || document.body;
    const el = document.createElement('div');
    el.id = 'stage-overlay';
    el.className = 'stage-overlay hidden';
    host.appendChild(el);
    ['mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'wheel'].forEach(ev => {
      el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    });
    this._stageOverlayEl = el;
    return el;
  },

  renderStageOverlay(force = true) {
    if (!this.stageActive) {
      if (this._stageOverlayEl) this._stageOverlayEl.classList.add('hidden');
      this._stageLastOverlaySig = '';
      return;
    }
    const code = this.transport?.getRoomCode?.() || '------';
    const count = this.getPlayerCount();
    const rtt = this.transport?.rttMs;
    const pingTxt = Number.isFinite(rtt) ? `${rtt} мс` : '';
    const chTxt = this._netStatusState === 'reconnecting'
      ? 'переподкл...'
      : (this._netStatusState === 'error'
        ? 'ошибка'
        : (this.transport?.activeChannel === 'webrtc_p2p' ? 'P2P' : (this.transport?.activeChannel === 'custom_ws' ? 'WS' : (this.transport?.activeChannel === 'vercel_relay' ? 'HTTPS' : 'WSS'))));
    const activeRec = this.players.get(this.activeControllerId);
    const activeName = activeRec?.name || (this.activeControllerId === 'host' ? 'Host' : this.activeControllerId);
    const isCtrl = this.isLocalController();
    const isHost = this.isLocalHost();
    const handRaised = this.stageHands.has(this.stageLocalId);
    const raisedCount = Array.from(this.stageHands).filter(id => this.players.get(id)?.connected).length;
    const unread = !this._chatOpen ? (this._chatUnread || 0) : 0;

    const rosterList = [];
    this.players.forEach(p => {
      if (!p || !p.connected) return;
      rosterList.push(p);
    });
    rosterList.sort((a, b) => {
      const rank = (p) => (p.id === this.activeControllerId ? 0 : (this.stageHands.has(p.id) ? 1 : (p.isHost ? 2 : 3)));
      const d = rank(a) - rank(b);
      return d !== 0 ? d : String(a.name || '').localeCompare(String(b.name || ''));
    });

    const sig = JSON.stringify([
      code, count, chTxt, pingTxt, this.activeControllerId, activeName, isCtrl ? 1 : 0,
      handRaised ? 1 : 0, raisedCount, unread, this._chatOpen ? 1 : 0,
      this._stageOpen ? 1 : 0, this._stageCloseConfirm ? 1 : 0, this._stageCopiedKind || '',
      this._stageBlockReason || '',
      rosterList.map(p => `${p.id}:${p.name}:${p.color}:${this.stageHands.has(p.id) ? 1 : 0}`).join('|')
    ]);
    if (!force && sig === this._stageLastOverlaySig) return;
    this._stageLastOverlaySig = sig;

    const el = this.ensureStageOverlay();
    el.classList.remove('hidden');
    el.innerHTML = '';

    const copyLinkUrl = () => {
      const u = new URL(window.location.href);
      u.searchParams.set('room', code);
      return u.toString();
    };

    const topRow = document.createElement('div');
    topRow.className = 'stage-top-row';

    // One-tap room code copy button
    const codeBtn = document.createElement('button');
    codeBtn.type = 'button';
    codeBtn.className = 'stage-pill stage-code-pill' + (this._stageCopiedKind === 'code' ? ' is-copied' : '');
    codeBtn.title = 'Скопировать код комнаты';
    const codeLbl = document.createElement('span');
    codeLbl.className = 'stage-code-txt';
    codeLbl.textContent = this._stageCopiedKind === 'code' ? '✓ Скопировано' : code;
    codeBtn.appendChild(codeLbl);
    codeBtn.onclick = () => this._copyStageText(code, 'code', `Код комнаты скопирован: ${code}`);

    // Role / Drawer toggle pill
    const rolePill = document.createElement('button');
    rolePill.type = 'button';
    rolePill.className = 'stage-pill stage-role-pill' + (isCtrl ? ' is-ctrl' : '') + (this._stageOpen ? ' is-open' : '');
    rolePill.title = 'Открыть панель трибуны';
    rolePill.textContent = isCtrl
      ? `Вы · ${count}${raisedCount > 0 ? ` · ✋ ${raisedCount}` : ''}`
      : `${activeName} · ${count}${raisedCount > 0 ? ` · ✋ ${raisedCount}` : ''}`;
    rolePill.onclick = () => { this._stageOpen = !this._stageOpen; this._stageCloseConfirm = false; this.renderStageOverlay(true); };

    topRow.append(codeBtn, rolePill);

    // One-tap Hand toggle for spectators
    if (!isCtrl) {
      const handBtn = document.createElement('button');
      handBtn.type = 'button';
      handBtn.className = 'stage-btn' + (handRaised ? ' is-hand-on' : '');
      handBtn.textContent = handRaised ? '✋ Опустить' : '✋ Рука';
      handBtn.title = handRaised ? 'Опустить руку' : 'Поднять руку и попросить управление';
      handBtn.onclick = () => this.toggleRaiseHand();
      topRow.appendChild(handBtn);
    }

    // One-tap Chat toggle
    const chatBtn = document.createElement('button');
    chatBtn.type = 'button';
    chatBtn.className = 'stage-btn stage-chat-btn' + (this._chatOpen ? ' is-open' : '');
    chatBtn.title = this._chatOpen ? 'Скрыть чат' : 'Открыть чат';
    chatBtn.textContent = unread > 0 ? `Чат (${unread})` : 'Чат';
    chatBtn.onclick = () => { this.toggleChat(!this._chatOpen); this.renderStageOverlay(true); };
    topRow.appendChild(chatBtn);

    el.appendChild(topRow);

    if (this._stageOpen) {
      const panel = document.createElement('div');
      panel.className = 'stage-panel';

      const head = document.createElement('div');
      head.className = 'stage-panel-head';
      const titleWrap = document.createElement('div');
      titleWrap.className = 'stage-head-left';
      const title = document.createElement('span');
      title.textContent = `ТРИБУНА · ${count}`;
      const netBadge = document.createElement('span');
      netBadge.className = 'stage-net-badge' + (this._netStatusState === 'error' ? ' is-err' : '');
      netBadge.textContent = pingTxt ? `${chTxt} · ${pingTxt}` : chTxt;
      titleWrap.append(title, netBadge);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'stage-mini-btn';
      closeBtn.textContent = '✕';
      closeBtn.setAttribute('aria-label', 'Закрыть панель');
      closeBtn.onclick = () => { this._stageOpen = false; this._stageCloseConfirm = false; this.renderStageOverlay(true); };
      head.append(titleWrap, closeBtn);
      panel.appendChild(head);

      // Room invite card with separate copy code & copy link buttons
      const roomCard = document.createElement('div');
      roomCard.className = 'stage-room-card';
      const bigCode = document.createElement('div');
      bigCode.className = 'stage-room-code';
      bigCode.textContent = code;
      const roomBtns = document.createElement('div');
      roomBtns.className = 'stage-room-btns';
      const btnCopyCode = document.createElement('button');
      btnCopyCode.type = 'button';
      btnCopyCode.className = 'stage-mini-btn' + (this._stageCopiedKind === 'code' ? ' is-copied' : '');
      btnCopyCode.textContent = this._stageCopiedKind === 'code' ? '✓ Код' : 'Копировать код';
      btnCopyCode.onclick = () => this._copyStageText(code, 'code', `Код скопирован: ${code}`);
      const btnCopyLink = document.createElement('button');
      btnCopyLink.type = 'button';
      btnCopyLink.className = 'stage-mini-btn is-primary' + (this._stageCopiedKind === 'link' ? ' is-copied' : '');
      btnCopyLink.textContent = this._stageCopiedKind === 'link' ? '✓ Ссылка' : 'Ссылка';
      btnCopyLink.onclick = () => this._copyStageText(copyLinkUrl(), 'link', 'Ссылка на трибуну скопирована');
      roomBtns.append(btnCopyCode, btnCopyLink);
      roomCard.append(bigCode, roomBtns);
      panel.appendChild(roomCard);

      if (this._stageBlockReason) {
        const lockNote = document.createElement('div');
        lockNote.className = 'stage-lock-note';
        lockNote.textContent = `Передача временно недоступна: ${this._stageBlockReason}`;
        panel.appendChild(lockNote);
      }

      const listLbl = document.createElement('div');
      listLbl.className = 'stage-section-lbl';
      listLbl.textContent = raisedCount > 0 ? `УЧАСТНИКИ (✋ ${raisedCount})` : 'УЧАСТНИКИ';
      panel.appendChild(listLbl);

      const list = document.createElement('div');
      list.className = 'stage-list';
      rosterList.forEach(p => {
        const row = document.createElement('div');
        row.className = 'stage-row' + (p.id === this.activeControllerId ? ' is-active-row' : (this.stageHands.has(p.id) ? ' is-hand-row' : ''));

        const left = document.createElement('div');
        left.className = 'stage-row-left';
        const dot = document.createElement('span');
        dot.className = 'stage-dot';
        dot.style.background = p.color || '#38bdf8';
        const nm = document.createElement('span');
        nm.className = 'stage-name';
        nm.textContent = p.name + (p.id === this.stageLocalId ? ' (вы)' : '');
        left.append(dot, nm);

        const right = document.createElement('div');
        right.className = 'stage-row-right';
        if (p.id === this.activeControllerId) {
          const badge = document.createElement('span');
          badge.className = 'stage-tag is-active';
          badge.textContent = 'ИГРАЕТ';
          right.appendChild(badge);
        } else if (this.stageHands.has(p.id)) {
          const badge = document.createElement('span');
          badge.className = 'stage-tag is-hand';
          badge.textContent = '✋';
          right.appendChild(badge);
          if (isCtrl) {
            const acc = document.createElement('button');
            acc.type = 'button';
            acc.className = 'stage-mini-btn is-primary';
            acc.textContent = 'Принять';
            acc.disabled = !!this._stageBlockReason;
            acc.title = this._stageBlockReason ? `Нельзя сейчас: ${this._stageBlockReason}` : 'Передать управление этому зрителю';
            acc.onclick = () => this.acceptRaisedHand(p.id);
            right.appendChild(acc);
          }
        } else if (p.isHost) {
          const badge = document.createElement('span');
          badge.className = 'stage-tag';
          badge.textContent = 'ХОСТ';
          right.appendChild(badge);
        }

        row.append(left, right);
        list.appendChild(row);
      });
      panel.appendChild(list);

      const acts = document.createElement('div');
      acts.className = 'stage-actions';
      if (isHost && !isCtrl) {
        const takeBtn = document.createElement('button');
        takeBtn.type = 'button';
        takeBtn.className = 'stage-btn is-primary';
        takeBtn.textContent = 'Забрать управление';
        takeBtn.disabled = !!this._stageBlockReason;
        takeBtn.title = this._stageBlockReason ? `Нельзя сейчас: ${this._stageBlockReason}` : 'Принудительно стать активным игроком';
        takeBtn.onclick = () => this.hostForceTakeControl();
        acts.appendChild(takeBtn);
      }
      if (isHost) {
        const closeLobbyBtn = document.createElement('button');
        closeLobbyBtn.type = 'button';
        closeLobbyBtn.className = 'stage-btn is-danger';
        closeLobbyBtn.textContent = this._stageCloseConfirm ? 'Точно закрыть?' : 'Закрыть лобби';
        closeLobbyBtn.onclick = () => {
          if (!this._stageCloseConfirm) {
            this._stageCloseConfirm = true;
            this.renderStageOverlay(true);
            return;
          }
          this.closeLobbyAsHost();
        };
        acts.appendChild(closeLobbyBtn);
      } else {
        const leaveBtn = document.createElement('button');
        leaveBtn.type = 'button';
        leaveBtn.className = 'stage-btn is-danger';
        leaveBtn.textContent = 'Выйти из трибуны';
        leaveBtn.onclick = () => this._leaveStageAsGuest();
        acts.appendChild(leaveBtn);
      }
      if (acts.children.length > 0) panel.appendChild(acts);
      el.appendChild(panel);
    }
  }
});

window.Coop = Coop;
window.LocalCoopTransport = LocalCoopTransport;

