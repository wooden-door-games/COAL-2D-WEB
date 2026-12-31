// ============================================================
// СКИНЫ. Персонаж рисуется в (0,0), "лицо" смотрит в +X.
// ============================================================
const SKINS = [
  { id: 'duck',   name: 'DUCK',    type: 'duck' },
  { id: 'cat',    name: 'CAT',     type: 'cat' },
  { id: 'frog',   name: 'FROG',    type: 'frog' },
  { id: 'ghost',  name: 'GHOST',   type: 'ghost' },
  { id: 'pacman', name: 'PAC-MAN', type: 'pacman' },
  { id: 'fridge', name: 'FRIDGE',  type: 'fridge' },
  { id: 'stool',  name: 'STOOL',   type: 'stool' }
];

const SKIN_DRAWERS = {
  duck(c) {
    c.fillStyle = '#facc15';
    c.beginPath();
    c.arc(0, 0, 8.5, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#eab308';
    c.fillRect(-4, -10, 8, 3);
    c.fillRect(-4, 7, 8, 3);

    c.fillStyle = '#f97316';
    c.fillRect(4, -3, 6, 6);

    c.fillStyle = '#111827';
    c.fillRect(2, -4, 2, 2);
    c.fillRect(2, 2, 2, 2);
  },

  cat(c) {
    c.fillStyle = '#1e293b';
    c.beginPath();
    c.arc(0, 0, 8, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#0f172a';
    c.beginPath();
    c.moveTo(-2, -8); c.lineTo(2, -11); c.lineTo(3, -6); c.fill();
    c.beginPath();
    c.moveTo(-2, 8); c.lineTo(2, 11); c.lineTo(3, 6); c.fill();

    c.fillStyle = '#22c55e';
    c.fillRect(3, -3, 2, 2);
    c.fillRect(3, 1, 2, 2);
    c.fillStyle = '#fb7185';
    c.fillRect(5, -1, 2, 2);
  },

  frog(c) {
    c.fillStyle = '#4ade80';
    c.beginPath();
    c.ellipse(0, 0, 8, 7.5, 0, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#16a34a';
    c.beginPath();
    c.arc(2, -6, 3, 0, Math.PI * 2);
    c.arc(2, 6, 3, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#000000';
    c.fillRect(2, -7, 2, 2);
    c.fillRect(2, 5, 2, 2);
  },

  ghost(c) {
    c.fillStyle = '#e0f2fe';
    c.beginPath();
    c.arc(1, 0, 8, -Math.PI / 2, Math.PI / 2);
    c.lineTo(-8, 8);
    c.lineTo(-5, 5);
    c.lineTo(-8, 2);
    c.lineTo(-5, -1);
    c.lineTo(-8, -4);
    c.lineTo(-5, -6);
    c.lineTo(-8, -8);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(125, 211, 252, 0.6)';
    c.lineWidth = 1;
    c.stroke();
    c.fillStyle = '#0f172a';
    c.fillRect(3, -5, 3, 3);
    c.fillRect(3, 2, 3, 3);
    c.fillRect(6, -1, 2, 2);
  },

  pacman(c) {
    c.fillStyle = '#facc15';
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, 9, 0.6, Math.PI * 2 - 0.6);
    c.closePath();
    c.fill();
    c.fillStyle = '#111827';
    c.beginPath();
    c.arc(1, -4.5, 1.4, 0, Math.PI * 2);
    c.fill();
  },

  fridge(c) {
    // Вид сверху: белый прямоугольник-корпус, дверца спереди (+X) с серыми ручками
    c.fillStyle = '#f1f5f9';
    c.fillRect(-9, -9, 18, 18);
    // Тень/грань задней стенки
    c.fillStyle = '#cbd5e1';
    c.fillRect(-9, -9, 4, 18);
    // Линия дверцы
    c.fillStyle = '#94a3b8';
    c.fillRect(3, -9, 1, 18);
    // Серые ручки (верхняя и нижняя дверца)
    c.fillStyle = '#6b7280';
    c.fillRect(5, -6, 2, 5);
    c.fillRect(5, 1, 2, 5);
    // Контур
    c.strokeStyle = '#94a3b8';
    c.lineWidth = 1;
    c.strokeRect(-9, -9, 18, 18);
  },

  stool(c) {
    // Светлая табуретка: круглое сиденье + 4 ножки по углам
    c.fillStyle = '#c9a877';
    c.fillRect(-9, -9, 3, 3);
    c.fillRect(6, -9, 3, 3);
    c.fillRect(-9, 6, 3, 3);
    c.fillRect(6, 6, 3, 3);
    // Сиденье
    c.fillStyle = '#f5e6c8';
    c.beginPath();
    c.arc(0, 0, 8, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#d6bd8f';
    c.lineWidth = 1;
    c.stroke();
    // Волокна дерева
    c.strokeStyle = '#e2cfa3';
    c.beginPath();
    c.moveTo(-5, -3); c.lineTo(5, -3);
    c.moveTo(-6, 0);  c.lineTo(6, 0);
    c.moveTo(-5, 3);  c.lineTo(5, 3);
    c.stroke();
    // Метка направления (чтобы было видно, куда "смотрит")
    c.fillStyle = '#d6bd8f';
    c.fillRect(5, -1, 3, 2);
  }
};

const SKIN_DRAWERS_SIDE = {
  duck(c) {
    // Лапки — уходят глубоко внутрь корпуса (без прорезей)
    c.fillStyle = '#ea580c';
    c.fillRect(-3.6, 4.5, 2.6, 5.5);
    c.fillRect(0.6, 4.5, 2.6, 5.5);
    c.fillRect(-3.6, 9.0, 4.4, 2.0);
    c.fillRect(0.6, 9.0, 4.4, 2.0);
    // Тело и хвост (основание хвоста заведено в корпус)
    c.fillStyle = '#facc15';
    c.beginPath();
    c.ellipse(-1, 2.5, 7.5, 5.5, 0, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(-4.5, 1.5); c.lineTo(-10.5, -2.5); c.lineTo(-6.2, 5.0); c.closePath();
    c.fill();
    // Шея + Голова (плавно соединены с телом)
    c.beginPath();
    c.ellipse(1.6, 0.0, 3.8, 3.6, -0.2, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.arc(2.5, -3.8, 5, 0, Math.PI * 2);
    c.fill();
    // Крыло
    c.fillStyle = '#eab308';
    c.beginPath();
    c.ellipse(-1.5, 2.8, 4.5, 2.6, -0.15, 0, Math.PI * 2);
    c.fill();
    // Клюв (+X) — основание перекрывает край головы
    c.fillStyle = '#f97316';
    c.fillRect(5.8, -4.8, 5.7, 3);
    // Глаз
    c.fillStyle = '#111827';
    c.fillRect(3.5, -5.8, 2, 2);
  },

  cat(c) {
    // Хвост (-X) — основание уходит в корпус
    c.strokeStyle = '#1e293b';
    c.lineWidth = 2.8;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-3.2, 4.0);
    c.quadraticCurveTo(-11, 2, -9, -5);
    c.stroke();
    // Лапы — верхняя часть заведена глубоко в тело (без щелей)
    c.fillStyle = '#0f172a';
    c.fillRect(-4.6, 3.8, 3.0, 7.2);
    c.fillRect(0.6, 3.8, 3.0, 7.2);
    // Тело
    c.fillStyle = '#1e293b';
    c.beginPath();
    c.ellipse(-1, 2.5, 6.8, 5.5, 0, 0, Math.PI * 2);
    c.fill();
    // Шея + Голова (без перешейка/разрыва)
    c.beginPath();
    c.ellipse(1.6, -0.4, 3.8, 3.5, -0.15, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.arc(2.8, -3.9, 5, 0, Math.PI * 2);
    c.fill();
    // Ухо — основание заведено внутрь головы
    c.fillStyle = '#0f172a';
    c.beginPath();
    c.moveTo(-0.3, -5.8); c.lineTo(2.4, -11.5); c.lineTo(5.2, -5.8); c.closePath(); c.fill();
    // Глаз и нос
    c.fillStyle = '#22c55e';
    c.fillRect(4.3, -5.4, 2.2, 2.2);
    c.fillStyle = '#fb7185';
    c.fillRect(6.8, -3.2, 1.9, 1.8);
  },

  frog(c) {
    // Задняя лапа
    c.fillStyle = '#16a34a';
    c.beginPath();
    c.ellipse(-3, 5.5, 5, 3.2, 0.25, 0, Math.PI * 2);
    c.fill();
    c.fillRect(-7, 8, 5, 2.2);
    // Тело
    c.fillStyle = '#4ade80';
    c.beginPath();
    c.ellipse(0, 1.5, 7.5, 6.2, -0.15, 0, Math.PI * 2);
    c.fill();
    // Передняя лапа
    c.fillStyle = '#16a34a';
    c.fillRect(3.5, 5, 2.5, 5);
    c.fillRect(3.5, 8.5, 4, 2);
    // Выпуклый глаз
    c.fillStyle = '#16a34a';
    c.beginPath();
    c.arc(3, -5, 3.2, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(3.4, -5, 1.8, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#000000';
    c.fillRect(3.8, -5.7, 1.5, 1.6);
    // Рот
    c.strokeStyle = '#14532d';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(3, 0.5); c.lineTo(7.2, 0);
    c.stroke();
  },

  ghost(c) {
    c.fillStyle = '#e0f2fe';
    c.beginPath();
    c.arc(0, -3, 7.5, Math.PI, 0);
    c.lineTo(7.5, 8.5);
    c.lineTo(4.5, 6);
    c.lineTo(1.5, 9.5);
    c.lineTo(-1.5, 6);
    c.lineTo(-4.5, 9.5);
    c.lineTo(-7.5, 7);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(125, 211, 252, 0.7)';
    c.lineWidth = 1;
    c.stroke();
    // Глаз и рот смотрят вправо (+X)
    c.fillStyle = '#0f172a';
    c.fillRect(2.2, -5, 2.8, 3);
    c.fillRect(4.5, -0.5, 2, 2.5);
  },

  pacman(c) {
    c.fillStyle = '#facc15';
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, 9.5, 0.52, Math.PI * 2 - 0.52);
    c.closePath();
    c.fill();
    c.fillStyle = '#111827';
    c.beginPath();
    c.arc(2, -4.8, 1.5, 0, Math.PI * 2);
    c.fill();
  },

  fridge(c) {
    // Ножки
    c.fillStyle = '#475569';
    c.fillRect(-5.5, 9.5, 2.5, 1.5);
    c.fillRect(3, 9.5, 2.5, 1.5);
    // Корпус холодильника сбоку
    c.fillStyle = '#f1f5f9';
    c.fillRect(-6.5, -10.5, 13, 20.5);
    // Задняя тень (-X)
    c.fillStyle = '#cbd5e1';
    c.fillRect(-6.5, -10.5, 3, 20.5);
    // Передняя кромка дверцы (+X)
    c.fillStyle = '#e2e8f0';
    c.fillRect(4.5, -10.5, 2, 20.5);
    // Разделение морозилки и основной камеры
    c.fillStyle = '#94a3b8';
    c.fillRect(-6.5, -3.5, 13, 1);
    // Серые ручки справа (+X)
    c.fillStyle = '#64748b';
    c.fillRect(6.5, -8, 1.8, 3.5);
    c.fillRect(6.5, -1.5, 1.8, 6);
    c.strokeStyle = '#94a3b8';
    c.lineWidth = 1;
    c.strokeRect(-6.5, -10.5, 13, 20.5);
  },

  stool(c) {
    // Ножки сбоку
    c.strokeStyle = '#c9a877';
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(-4.5, -3); c.lineTo(-6.5, 10.5);
    c.moveTo(4.5, -3); c.lineTo(6.5, 10.5);
    c.stroke();
    // Поперечина
    c.strokeStyle = '#b08d57';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(-5.5, 4); c.lineTo(5.5, 4);
    c.stroke();
    // Сиденье сверху
    c.fillStyle = '#f5e6c8';
    c.fillRect(-8.5, -7, 17, 4.5);
    c.strokeStyle = '#d6bd8f';
    c.lineWidth = 1;
    c.strokeRect(-8.5, -7, 17, 4.5);
    // Метка направления (+X)
    c.fillStyle = '#b08d57';
    c.fillRect(5.5, -6, 3, 2.5);
  }
};

// ============================================================
// КАСТОМНЫЕ СКИНЫ (изображения или спрайты проекта, localStorage)
// ============================================================
const CUSTOM_SKINS_KEY = 'coal2d_custom_skins';
const _customSkinImgCache = new Map();

const CustomSkins = {
  isEditorMode() {
    try {
      return typeof document !== 'undefined' && !document.body?.classList?.contains('standalone-game-mode');
    } catch (_) {
      return false;
    }
  },

  load() {
    const fromProject = (typeof Level !== 'undefined' && Array.isArray(Level.data?.customSkins))
      ? Level.data.customSkins.filter(s => s && s.id && s.isCustom)
      : [];
    if (!this.isEditorMode()) {
      return fromProject;
    }
    if (fromProject.length > 0) return fromProject;
    try {
      const raw = localStorage.getItem(CUSTOM_SKINS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(s => s && s.id && s.isCustom) : [];
    } catch (_) {
      return [];
    }
  },

  saveAll(list) {
    if (!this.isEditorMode()) return;
    const clean = Array.isArray(list) ? list : [];
    if (typeof Level !== 'undefined' && Level.data && typeof Level.data === 'object') {
      Level.data.customSkins = clean;
      try { if (typeof window.scheduleAutosave === 'function') window.scheduleAutosave(); } catch (_) {}
    }
    try { localStorage.setItem(CUSTOM_SKINS_KEY, JSON.stringify(clean)); } catch (_) {}
  },

  add(skinDef) {
    if (!this.isEditorMode()) return null;
    const list = this.load().slice();
    const rec = {
      id: skinDef.id || `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: String(skinDef.name || 'CUSTOM').trim().slice(0, 20) || 'CUSTOM',
      type: 'custom',
      isCustom: true,
      oneTexture: Boolean(skinDef.oneTexture),
      topDown: skinDef.topDown || null,
      sideView: skinDef.oneTexture ? (skinDef.topDown || null) : (skinDef.sideView || skinDef.topDown || null)
    };
    list.push(rec);
    this.saveAll(list);
    return rec;
  },

  remove(id) {
    if (!this.isEditorMode()) return this.load();
    const list = this.load().filter(s => s.id !== id);
    this.saveAll(list);
    return list;
  },

  getAll() {
    return SKINS.concat(this.load());
  },

  find(id) {
    if (!id) return null;
    return SKINS.find(s => s.id === id) || this.load().find(s => s.id === id) || null;
  },

  getImage(dataUrl) {
    if (!dataUrl || typeof Image === 'undefined') return null;
    let img = _customSkinImgCache.get(dataUrl);
    if (!img) {
      img = new Image();
      img.src = dataUrl;
      _customSkinImgCache.set(dataUrl, img);
    }
    return (img.complete && img.naturalWidth > 0) ? img : null;
  },

  compressImageFile(file, maxDim = 128) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
      reader.onload = () => {
        const rawUrl = String(reader.result || '');
        if (!rawUrl.startsWith('data:image/')) return reject(new Error('Выберите изображение (PNG/JPG/WebP/GIF).'));
        const img = new Image();
        img.onerror = () => reject(new Error('Повреждённый файл изображения.'));
        img.onload = () => {
          try {
            const w = img.naturalWidth || 64;
            const h = img.naturalHeight || 64;
            const s = Math.min(1, maxDim / Math.max(w, h));
            const tw = Math.max(1, Math.round(w * s));
            const th = Math.max(1, Math.round(h * s));
            const cv = document.createElement('canvas');
            cv.width = tw;
            cv.height = th;
            const cx = cv.getContext('2d');
            if (!cx) return resolve(rawUrl);
            cx.clearRect(0, 0, tw, th);
            cx.drawImage(img, 0, 0, tw, th);
            resolve(cv.toDataURL('image/png'));
          } catch (_) {
            resolve(rawUrl);
          }
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    });
  }
};

if (typeof window !== 'undefined') window.CustomSkins = CustomSkins;

const _customSkinMetaCache = new Map();

function _measureCanvasAlpha(cv, dw, dh, key) {
  const fallback = {
    cx: 0, cy: 0,
    minX: -dw * 0.42, maxX: dw * 0.42,
    minY: -dh * 0.42, maxY: dh * 0.46,
    visW: dw * 0.84, visH: dh * 0.88,
    dw, dh, sil: null
  };
  try {
    const cx = cv.getContext('2d');
    if (!cx) return fallback;
    const w = cv.width, h = cv.height;
    const data = cx.getImageData(0, 0, w, h).data;
    let minPx = w, maxPx = -1, minPy = h, maxPy = -1;
    let botSumX = 0, botCount = 0;
    for (let y = 0; y < h; y++) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (data[rowOff + x * 4 + 3] > 28) {
          if (x < minPx) minPx = x;
          if (x > maxPx) maxPx = x;
          if (y < minPy) minPy = y;
          if (y > maxPy) maxPy = y;
        }
      }
    }
    if (maxPx < minPx || maxPy < minPy) {
      return fallback;
    }
    // Average horizontal center near the bottom 25% for natural foot contact shadow
    const footStart = Math.max(minPy, Math.floor(maxPy - (maxPy - minPy) * 0.25));
    let footMinX = w, footMaxX = -1;
    for (let y = footStart; y <= maxPy; y++) {
      const rowOff = y * w * 4;
      for (let x = minPx; x <= maxPx; x++) {
        if (data[rowOff + x * 4 + 3] > 28) {
          botSumX += x;
          botCount += 1;
          if (x < footMinX) footMinX = x;
          if (x > footMaxX) footMaxX = x;
        }
      }
    }
    const sx = dw / w;
    const sy = dh / h;
    const minX = -dw * 0.5 + minPx * sx;
    const maxX = -dw * 0.5 + (maxPx + 1) * sx;
    const minY = -dh * 0.5 + minPy * sy;
    const maxY = -dh * 0.5 + (maxPy + 1) * sy;
    const footCx = botCount > 0 ? (-dw * 0.5 + (botSumX / botCount + 0.5) * sx) : (minX + maxX) * 0.5;
    const footW = (footMaxX >= footMinX) ? (footMaxX - footMinX + 1) * sx : (maxX - minX);

    // Build tinted silhouette canvas once for exact top-down alpha shadow
    let sil = null;
    try {
      const scv = document.createElement('canvas');
      scv.width = w;
      scv.height = h;
      const sctx = scv.getContext('2d');
      if (sctx) {
        sctx.drawImage(cv, 0, 0);
        sctx.globalCompositeOperation = 'source-in';
        sctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
        sctx.fillRect(0, 0, w, h);
        sctx.globalCompositeOperation = 'source-over';
        sil = scv;
      }
    } catch (_) { sil = null; }

    const res = {
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      minX, maxX, minY, maxY,
      visW: Math.max(1, maxX - minX),
      visH: Math.max(1, maxY - minY),
      footCx,
      footW: Math.max(1, footW),
      dw, dh, sil
    };
    if (key) _customSkinMetaCache.set(key, res);
    return res;
  } catch (_) {
    return fallback;
  }
}

function _getCustomTexMetrics(tex) {
  if (!tex || !tex.src) return null;
  const maxBox = 22;
  if (tex.kind === 'sprite' && typeof Level !== 'undefined' && typeof drawSpriteContent === 'function') {
    const sp = Level.data?.sprites?.[tex.src];
    if (!sp) return null;
    const sw = Math.max(1, sp.w || 32);
    const sh = Math.max(1, sp.h || 32);
    const s = maxBox / Math.max(sw, sh);
    const dw = sw * s, dh = sh * s;
    const key = `sp:${tex.src}:${sp.w || 0}x${sp.h || 0}:${sp.rev || sp.updatedAt || ''}`;
    if (_customSkinMetaCache.has(key)) return _customSkinMetaCache.get(key);
    if (typeof document === 'undefined') {
      return { cx: 0, cy: 0, minX: -dw * 0.42, maxX: dw * 0.42, minY: -dh * 0.42, maxY: dh * 0.46, visW: dw * 0.84, visH: dh * 0.88, footCx: 0, footW: dw * 0.7, dw, dh, sil: null };
    }
    try {
      const pScale = Math.min(1, 48 / Math.max(sw, sh));
      const pw = Math.max(8, Math.round(sw * pScale));
      const ph = Math.max(8, Math.round(sh * pScale));
      const cv = document.createElement('canvas');
      cv.width = pw;
      cv.height = ph;
      const cx = cv.getContext('2d');
      if (cx) {
        cx.translate(pw * 0.5, ph * 0.5);
        drawSpriteContent(cx, sp, pw, ph, 1);
        return _measureCanvasAlpha(cv, dw, dh, key);
      }
    } catch (_) {}
    return { cx: 0, cy: 0, minX: -dw * 0.42, maxX: dw * 0.42, minY: -dh * 0.42, maxY: dh * 0.46, visW: dw * 0.84, visH: dh * 0.88, footCx: 0, footW: dw * 0.7, dw, dh, sil: null };
  }

  const img = CustomSkins.getImage(tex.src);
  if (!img) return null;
  const iw = Math.max(1, img.naturalWidth);
  const ih = Math.max(1, img.naturalHeight);
  const s = maxBox / Math.max(iw, ih);
  const dw = iw * s, dh = ih * s;
  const key = `img:${tex.src}`;
  if (_customSkinMetaCache.has(key)) return _customSkinMetaCache.get(key);
  if (typeof document === 'undefined') {
    return { cx: 0, cy: 0, minX: -dw * 0.42, maxX: dw * 0.42, minY: -dh * 0.42, maxY: dh * 0.46, visW: dw * 0.84, visH: dh * 0.88, footCx: 0, footW: dw * 0.7, dw, dh, sil: null };
  }
  try {
    const pScale = Math.min(1, 56 / Math.max(iw, ih));
    const pw = Math.max(8, Math.round(iw * pScale));
    const ph = Math.max(8, Math.round(ih * pScale));
    const cv = document.createElement('canvas');
    cv.width = pw;
    cv.height = ph;
    const cx = cv.getContext('2d');
    if (cx) {
      cx.drawImage(img, 0, 0, pw, ph);
      return _measureCanvasAlpha(cv, dw, dh, key);
    }
  } catch (_) {}
  return { cx: 0, cy: 0, minX: -dw * 0.42, maxX: dw * 0.42, minY: -dh * 0.42, maxY: dh * 0.46, visW: dw * 0.84, visH: dh * 0.88, footCx: 0, footW: dw * 0.7, dw, dh, sil: null };
}

function _drawCustomTex(targetCtx, tex) {
  if (!tex || !tex.src) return false;
  const maxBox = 22;
  if (tex.kind === 'sprite' && typeof Level !== 'undefined' && typeof drawSpriteContent === 'function') {
    const sp = Level.data?.sprites?.[tex.src];
    if (sp) {
      const sw = Math.max(1, sp.w || 32);
      const sh = Math.max(1, sp.h || 32);
      const s = maxBox / Math.max(sw, sh);
      drawSpriteContent(targetCtx, sp, sw * s, sh * s, 1);
      return true;
    }
    return false;
  }
  const img = CustomSkins.getImage(tex.src);
  if (img) {
    const iw = Math.max(1, img.naturalWidth);
    const ih = Math.max(1, img.naturalHeight);
    const s = maxBox / Math.max(iw, ih);
    const dw = iw * s;
    const dh = ih * s;
    targetCtx.drawImage(img, -dw * 0.5, -dh * 0.5, dw, dh);
    return true;
  }
  return false;
}

function drawCustomCharacter(targetCtx, angle, skin, scale = 1.0, viewMode = 'topdown', facing = 1) {
  if (!skin) return;
  targetCtx.save();
  if (viewMode === 'side') {
    const dir = facing < 0 ? -1 : 1;
    targetCtx.scale(dir * scale, scale);
    if (skin.isCustom) {
      const tex = (!skin.oneTexture && skin.sideView?.src) ? skin.sideView : (skin.topDown?.src ? skin.topDown : skin.sideView);
      const m = _getCustomTexMetrics(tex);
      if (m) {
        const footW = Math.min(m.visW, Math.max(m.visW * 0.65, m.footW * 1.1));
        const rx = Math.max(2.6, Math.min(8.8, footW * 0.45));
        const ry = Math.max(1.0, Math.min(1.9, rx * 0.24));
        const sx = Number.isFinite(m.footCx) ? m.footCx : m.cx;
        const sy = Math.max(-2, Math.min(11.2, m.maxY - 0.35));
        targetCtx.fillStyle = 'rgba(0, 0, 0, 0.26)';
        targetCtx.beginPath();
        targetCtx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
        targetCtx.fill();
      } else {
        targetCtx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        targetCtx.beginPath();
        targetCtx.ellipse(0, 10.5, 6.8, 1.9, 0, 0, Math.PI * 2);
        targetCtx.fill();
      }
      if (!_drawCustomTex(targetCtx, tex)) {
        const fb = SKIN_DRAWERS_SIDE.duck;
        if (fb) fb(targetCtx);
      }
    } else {
      targetCtx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      targetCtx.beginPath();
      targetCtx.ellipse(0, 10.5, 7.5, 2.2, 0, 0, Math.PI * 2);
      targetCtx.fill();
      const drawer = SKIN_DRAWERS_SIDE[skin.type] || SKIN_DRAWERS[skin.type];
      if (drawer) drawer(targetCtx);
    }
  } else {
    targetCtx.rotate(angle);
    targetCtx.scale(scale, scale);

    if (skin.isCustom) {
      const tex = skin.topDown?.src ? skin.topDown : skin.sideView;
      const m = _getCustomTexMetrics(tex);
      if (m && m.sil) {
        // Exact alpha silhouette shadow offset slightly away from light
        targetCtx.drawImage(m.sil, -m.dw * 0.5, -m.dh * 0.5 + 1.35, m.dw, m.dh);
      } else if (m) {
        const rx = Math.max(2.8, Math.min(9.2, m.visW * 0.44));
        const ry = Math.max(2.6, Math.min(8.8, m.visH * 0.42));
        targetCtx.fillStyle = 'rgba(0, 0, 0, 0.25)';
        targetCtx.beginPath();
        targetCtx.ellipse(m.cx, m.cy + 1.0, rx, ry, 0, 0, Math.PI * 2);
        targetCtx.fill();
      } else {
        targetCtx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        targetCtx.beginPath();
        targetCtx.ellipse(0, 1, 7.5, 6.8, 0, 0, Math.PI * 2);
        targetCtx.fill();
      }
      if (!_drawCustomTex(targetCtx, tex)) {
        const fb = SKIN_DRAWERS.duck;
        if (fb) fb(targetCtx);
      }
    } else {
      // Тень
      targetCtx.fillStyle = 'rgba(0, 0, 0, 0.4)';
      targetCtx.beginPath();
      targetCtx.ellipse(0, 1, 9, 8, 0, 0, Math.PI * 2);
      targetCtx.fill();
      const drawer = SKIN_DRAWERS[skin.type];
      if (drawer) drawer(targetCtx);
    }
  }
  targetCtx.restore();
}
