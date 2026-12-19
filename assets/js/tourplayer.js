/*
 * TourPlayer — 360° 가상 답사 플레이어 (Pannellum 기반)
 * 뷰어(viewer.html)와 편집기(editor.html)가 함께 사용합니다.
 *
 * tour.json 구조 요약
 * {
 *   id, title, description, firstScene, bgm, map: { image },
 *   scenes: [{
 *     id, type: "pano" | "flat", title, panorama, thumb, audio,
 *     view: { pitch, yaw, hfov }, mapPos: { x, y },
 *     hotspots: [{ id, type: "scene"|"info"|"quiz"|"link"|"panel",
 *   hideThumbs: true면 처음에 아래 장면 목록을 숨김
 *   startView: "wide"(기본: 가장 넓게, 눈높이에서 시작) | "saved"(장면마다 정한 시작 시점)
 *   hotspotSize: 버튼(장면 이동·정보·퀴즈·링크) 기본 크기 %, 핫스팟마다 size(%)로 따로 정할 수도 있음
 *                  (글 패널: text, style "sign"|"note"|"dark", font "pretendard"|"gwedu"|"system",
 *                   icon, fontSize, width; **강조**)
 *                  pitch, yaw  (360° 장면)  또는  x, y (평면 장면, 0~1),
 *                  label, mission: true(필수 미션), missionText(미션 문구, 선택),
 *                  ...종류별 값 }]
 *   }]
 * }
 */
(function (global) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl2br = (s) => esc(s).replace(/\n/g, '<br>');
  const SIZE_MODES = ['fixed', 'zoom', 'perspective'];
  const WIDE_HFOV = 120; // 가장 넓게 볼 수 있는 시야(축소 한계)
  // 안내판 글씨체 (예전 'pen'(나눔손펜)은 없앴으므로 기본값으로 바꿔 보여 줌)
  const PANEL_FONTS = ['pretendard', 'gwedu', 'system'];
  const panelFont = (h) => PANEL_FONTS.indexOf(h.font) >= 0 ? h.font : 'gwedu'; // 기본: 강원교육모두
  // 안내판 글: 줄바꿈 + **강조** → 빨간 글씨
  const signText = (s) => nl2br(s).replace(/\*\*(.+?)\*\*/g, '<b class="tp-hl">$1</b>');
  const r2 = (n) => Math.round(n * 100) / 100;
  const r4 = (n) => Math.round(n * 10000) / 10000;

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  const ICONS = {
    scene: '<svg viewBox="0 0 24 24"><path d="M12 4l-8 8 1.4 1.4L11 7.8V20h2V7.8l5.6 5.6L20 12z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><path d="M11 10h2v8h-2zm0-4h2v2h-2z"/></svg>',
    quiz: '<span>?</span>',
    link: '<svg viewBox="0 0 24 24"><path d="M14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3zM5 5h5V3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-5h-2v5H5z"/></svg>'
  };

  // 버튼 모양 (모두 위쪽을 가리키는 방향으로 그림 → rotate로 방향을 바꿈)
  const svg = (d) => '<svg viewBox="0 0 24 24"><path d="' + d + '"/></svg>';
  const SHAPES = {
    arrow: { name: '화살표', html: ICONS.scene },
    bigArrow: { name: '굵은 화살표', html: svg('M12 1.5L2.5 11.5H8V22h8V11.5h5.5z') },
    chevron: { name: '이중 화살표', html: svg('M12 4.6l-7 7 1.6 1.6 5.4-5.4 5.4 5.4 1.6-1.6zM12 10.8l-7 7 1.6 1.6 5.4-5.4 5.4 5.4 1.6-1.6z') },
    turnLeft: { name: '왼쪽으로 꺾기', html: svg('M6.83 11l1.59 1.59L7 14 3 10l4-4 1.41 1.41L6.83 9H15c1.1 0 2 .9 2 2v9h-2v-9H6.83z') },
    turnRight: { name: '오른쪽으로 꺾기', html: svg('M17.17 11l-1.59 1.59L17 14l4-4-4-4-1.41 1.41L17.17 9H9c-1.1 0-2 .9-2 2v9h2v-9h8.17z') },
    walk: { name: '걷기', html: svg('M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM9.8 8.9L7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6l1.8-.7') },
    pin: { name: '위치 핀', html: svg('M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7zm0 9.5a2.5 2.5 0 110-5 2.5 2.5 0 010 5z') },
    info: { name: '정보 i', html: ICONS.info },
    bulb: { name: '전구', html: svg('M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z') },
    quiz: { name: '물음표', html: ICONS.quiz },
    search: { name: '돋보기', html: svg('M15.5 14h-.79l-.28-.27A6.47 6.47 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z') },
    eye: { name: '눈(관찰)', html: svg('M12 4.5C7 4.5 2.7 7.6 1 12c1.7 4.4 6 7.5 11 7.5s9.3-3.1 11-7.5c-1.7-4.4-6-7.5-11-7.5zM12 17a5 5 0 110-10 5 5 0 010 10zm0-8a3 3 0 100 6 3 3 0 000-6z') },
    camera: { name: '카메라', html: svg('M9 2L7.2 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V6a2 2 0 00-2-2h-3.2L15 2H9zm3 15a5 5 0 110-10 5 5 0 010 10zm0-8.2a3.2 3.2 0 100 6.4 3.2 3.2 0 000-6.4z') },
    star: { name: '별', html: svg('M12 17.3l6.2 3.7-1.6-7 5.4-4.7-7.1-.6L12 2 9.1 8.7 2 9.3l5.4 4.7-1.6 7z') },
    link: { name: '링크', html: ICONS.link }
  };

  function buildHotspotEl(h, resolve) {
    if (h.type === 'panel') {
      // sizeMode: fixed(기본, 항상 같은 크기) | zoom(돌릴 땐 그대로, 확대·축소에 따라 커짐) | perspective(원근: 장면에 붙은 판처럼)
      const mode = SIZE_MODES.indexOf(h.sizeMode) >= 0 ? h.sizeMode : 'fixed';
      const box = el('div', 'tp-panel tp-size-' + mode + (h.image ? ' tp-panel-img' : ' tp-panel-txt'));
      if (mode === 'perspective') { box.dataset.yaw = h.yaw; box.dataset.pitch = h.pitch; }
      box.style.width = (h.width || 320) + 'px';
      if (h.image) {
        const img = el('img');
        img.src = resolve(h.image);
        img.alt = h.label || '';
        img.draggable = false;
        box.appendChild(img);
      } else {
        // style: sign(흰 종이 안내판) | note(노란 메모지) | dark(어두운 판, 예전 기본값)
        const st = h.style || 'dark';
        box.classList.add('tp-style-' + st);
        // font: gwedu(강원교육모두, 기본) | pretendard(프리텐다드) | system(기본 글씨)
        box.classList.add('tp-font-' + panelFont(h));
        if (h.fontSize) box.style.fontSize = h.fontSize + 'px';
        box.innerHTML = (h.icon ? '<span class="tp-sign-icon">' + esc(h.icon) + '</span>' : '') +
          '<div class="tp-sign-text">' + signText(h.text || '') + '</div>';
      }
      return box;
    }
    // 버튼 꾸미기: shape(모양) · bg(circle|ring|square|none) · color · rotate(도) · floor(바닥에 눕히기) · iconImage(내 이미지)
    const wrap = el('div', 'tp-marker tp-marker-' + h.type + ' tp-bg-' + (h.bg || 'circle') + (h.floor ? ' tp-floor' : ''));
    if (h.size) wrap.style.setProperty('--hs-scale', h.size / 100); // 버튼 크기(%)
    if (h.color) wrap.style.setProperty('--hs-color', h.color);
    if (h.rotate) wrap.style.setProperty('--hs-rot', h.rotate + 'deg');
    let glyph = ICONS[h.type] || '';
    if (h.shape === 'image' && h.iconImage) glyph = '<img src="' + esc(resolve(h.iconImage)) + '" alt="" draggable="false">';
    else if (h.shape && SHAPES[h.shape]) glyph = SHAPES[h.shape].html;
    if (h.shape === 'image' && h.iconImage) wrap.classList.add('tp-has-img');
    wrap.appendChild(el('div', 'tp-marker-icon', glyph));
    if (h.label) wrap.appendChild(el('div', 'tp-marker-label', nl2br(h.label)));
    return wrap;
  }

  // 필수 미션 문구 (missionText가 비어 있으면 핫스팟 내용으로 자동으로 만듦)
  function missionText(h, tour) {
    if (h.missionText && String(h.missionText).trim()) return String(h.missionText).trim();
    const lab = String(h.label || '').replace(/\s+/g, ' ').trim();
    switch (h.type) {
      case 'info': return "'" + (h.title || lab || '정보') + "' 설명 읽기";
      case 'quiz': return '퀴즈 풀기' + (lab && lab !== '퀴즈' ? ': ' + lab : '');
      case 'scene': {
        const t = ((tour && tour.scenes) || []).find((x) => x.id === h.target);
        return lab ? lab + ' 이동하기' : "'" + ((t && t.title) || '다음 장면') + "' 장면으로 이동하기";
      }
      case 'link': return "'" + (lab || '링크') + "' 열어 보기";
      case 'panel': return "'" + (lab || '그림') + "' 크게 보기";
    }
    return lab || '미션';
  }

  const PANNELLUM_STRINGS = {
    loadButtonLabel: '눌러서 불러오기',
    loadingLabel: '불러오는 중…',
    bylineLabel: '',
    noPanoramaError: '사진이 지정되지 않았어요.',
    fileAccessError: '사진 파일(%s)을 불러올 수 없어요.',
    malformedURLError: '사진 주소가 잘못되었어요.',
    iOS8WebGLError: '이 기기에서는 360° 사진을 볼 수 없어요.',
    genericWebGLError: '이 브라우저는 WebGL을 지원하지 않아요.',
    textureSizeError: '사진이 이 기기에서 보기엔 너무 커요. (가로 최대 %spx)',
    unknownError: '사진을 불러오지 못했어요.'
  };

  class TourPlayer {
    constructor(container, tour, opts) {
      this.root = container;
      this.tour = tour;
      this.opts = opts || {};
      this.resolve = this.opts.resolve || ((p) => p);
      this.edit = !!this.opts.editMode;
      this.selectedId = null;
      this.sceneId = null;
      this.viewer = null;
      this.quiz = {};
      this.done = {};
      this._restore();
      this.root.classList.add('tp-root');
      if (this.edit) this.root.classList.add('tp-edit');
      this.root.innerHTML = '';
      this.stage = el('div', 'tp-stage');
      this.root.appendChild(this.stage);
      if (!this.edit) this._buildUI();
      this._bindPick();
    }

    /* ---------- 공통 ---------- */
    getScene(id) {
      return (this.tour.scenes || []).find((s) => s.id === id) || null;
    }
    scene() { return this.getScene(this.sceneId); }

    start(sceneId) {
      const first = this.getScene(sceneId) ? sceneId
        : (this.getScene(this.tour.firstScene) ? this.tour.firstScene
          : ((this.tour.scenes || [])[0] || {}).id);
      if (!first) {
        this.stage.innerHTML = '<div class="tp-empty">장면이 없어요.</div>';
        return;
      }
      this.loadScene(first);
      if (!this.edit && !this.opts.skipIntro) this._showIntro();
    }

    loadScene(id, view) {
      const s = this.getScene(id);
      if (!s) return;
      const prev = this.sceneId;
      this.sceneId = id;
      this._destroyRenderer();
      this.stage.innerHTML = '';
      const holder = el('div', 'tp-render');
      this.stage.appendChild(holder);
      if (s.type === 'flat') this._renderFlat(holder, s);
      else {
        // 시작 시점: wide(기본) = 가장 넓게 축소하고 눈높이(수평)에서 시작, 방향만 장면 설정을 따름
        //            saved = 편집기에서 정한 시작 시점 그대로
        let sv = Object.assign({}, s.view || {});
        if (!this.edit && (this.tour.startView || 'wide') === 'wide') sv = { yaw: sv.yaw || 0, pitch: 0, hfov: WIDE_HFOV };
        this._renderPano(holder, s, Object.assign(sv, view || {}));
      }
      if (!this.edit) this._sceneUI(s, prev);
      if (this.opts.onSceneChange) this.opts.onSceneChange(id);
    }

    refreshHotspots() {
      const s = this.scene();
      if (!s) return;
      if (s.type === 'flat') { this._renderFlatHotspots(s); return; }
      if (!this.viewer) return;
      const cfg = this.viewer.getConfig();
      if (!this.viewer.isLoaded()) {
        // 아직 사진을 불러오는 중이면 설정만 바꿔 두면 불러온 뒤 그려집니다.
        cfg.hotSpots = this._panoHotspots(s);
        return;
      }
      (cfg.hotSpots || []).slice().forEach((h) => {
        try { this.viewer.removeHotSpot(h.id); } catch (e) { /* ignore */ }
      });
      this._panoHotspots(s).forEach((h) => this.viewer.addHotSpot(h));
    }

    getView() {
      if (!this.viewer) return null;
      return { pitch: r2(this.viewer.getPitch()), yaw: r2(this.viewer.getYaw()), hfov: r2(this.viewer.getHfov()) };
    }

    lookAt(pitch, yaw) {
      if (this.viewer) this.viewer.lookAt(pitch, yaw, this.viewer.getHfov(), 400);
    }

    destroy() {
      this._destroyRenderer();
      if (this.bgm) { this.bgm.pause(); this.bgm.src = ''; }
      if (this.narr) { this.narr.pause(); this.narr.src = ''; }
      document.removeEventListener('keydown', this._onKey);
      this.root.innerHTML = '';
    }

    _destroyRenderer() {
      if (this.viewer) { try { this.viewer.destroy(); } catch (e) { /* ignore */ } this.viewer = null; }
      if (this._ro) { this._ro.disconnect(); this._ro = null; }
      this.flatBox = this.flatLayer = null;
    }

    /* ---------- 360° 장면 ---------- */
    _renderPano(holder, s, v) {
      this.viewer = pannellum.viewer(holder, {
        type: 'equirectangular',
        panorama: this.resolve(s.panorama),
        autoLoad: true,
        pitch: v.pitch || 0,
        yaw: v.yaw || 0,
        hfov: v.hfov || 100,
        minHfov: 30,
        maxHfov: WIDE_HFOV,
        showFullscreenCtrl: false,
        showZoomCtrl: true,
        compass: false,
        crossOrigin: 'anonymous',
        strings: PANNELLUM_STRINGS,
        hotSpots: this._panoHotspots(s)
      });
      this.viewer.on('error', (msg) => console.warn('[TourPlayer]', msg));
      this._startViewLoop(this.viewer, v.hfov || 100);
    }

    // 안내판 크기 방식(zoom·perspective)을 위해 보는 방향·확대 정도를 매 프레임 확인
    _startViewLoop(viewer, baseHfov) {
      let last = '';
      const tick = () => {
        if (this.viewer !== viewer) return; // 장면이 바뀌면 멈춤
        let yaw, pitch, hfov;
        try { yaw = viewer.getYaw(); pitch = viewer.getPitch(); hfov = viewer.getHfov(); } catch (e) { requestAnimationFrame(tick); return; }
        const key = yaw.toFixed(2) + ',' + pitch.toFixed(2) + ',' + hfov.toFixed(2);
        if (key !== last) {
          last = key;
          this.root.style.setProperty('--tp-zoom', (baseHfov / hfov).toFixed(4));
          const ps = this.root.querySelectorAll('.tp-size-perspective');
          if (ps.length) {
            const canvas = viewer.getRenderer && viewer.getRenderer() && viewer.getRenderer().getCanvas ? viewer.getRenderer().getCanvas() : null;
            const w = canvas ? canvas.clientWidth : this.root.clientWidth;
            const f = (w / 2) / Math.tan(hfov * Math.PI / 360); // 화면의 초점 거리(px)
            ps.forEach((p) => {
              let dy = Number(p.dataset.yaw) - yaw;
              dy = ((dy + 540) % 360) - 180;
              const dp = Number(p.dataset.pitch) - pitch;
              p.style.setProperty('--tp-persp', 'perspective(' + f.toFixed(0) + 'px) rotateY(' + (-dy).toFixed(2) + 'deg) rotateX(' + (-dp).toFixed(2) + 'deg)');
            });
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    // 투어 전체 버튼 기본 크기(%)
    _applyHsSize() {
      const v = Number(this.tour && this.tour.hotspotSize);
      if (v && v !== 100) this.root.style.setProperty('--hs-scale', v / 100);
      else this.root.style.removeProperty('--hs-scale');
    }

    _hsState(h) {
      const txt = h.type === 'panel' && !h.image ? ' tp-hs-txt' : ''; // 글 안내판(누를 일 없음)
      if (this.edit) return (h.mission ? ' tp-mission-hs' : '') + txt;
      return (h.mission ? ' tp-mission-hs' : '') + (this.done[h.id] ? ' tp-done' : '') + txt;
    }

    _panoHotspots(s) {
      this._hsEls = {};
      this._applyHsSize();
      return (s.hotspots || []).filter((h) => h.pitch != null && h.yaw != null).map((h) => ({
        id: h.id,
        pitch: h.pitch,
        yaw: h.yaw,
        scale: h.type === 'panel' && h.sizeMode === 'perspective', // 원근 모드만 Pannellum이 거리에 따라 크기 조절
        cssClass: 'tp-hs tp-hs-' + h.type + (this.selectedId === h.id ? ' tp-selected' : '') + this._hsState(h),
        createTooltipFunc: (div) => { div.appendChild(buildHotspotEl(h, this.resolve)); this._hsEls[h.id] = div; },
        clickHandlerFunc: (ev) => this._hsClick(h, ev)
      }));
    }

    /* ---------- 평면 이미지 장면 (지도 등) ---------- */
    _renderFlat(holder, s) {
      holder.classList.add('tp-flat');
      const box = el('div', 'tp-flat-box');
      const img = el('img', 'tp-flat-img');
      img.draggable = false;
      img.alt = s.title || '';
      const layer = el('div', 'tp-flat-layer');
      box.append(img, layer);
      holder.appendChild(box);
      this.flatBox = box;
      this.flatLayer = layer;
      const fit = () => {
        if (!img.naturalWidth) return;
        const W = holder.clientWidth, H = holder.clientHeight;
        const r = Math.min(W / img.naturalWidth, H / img.naturalHeight);
        box.style.width = img.naturalWidth * r + 'px';
        box.style.height = img.naturalHeight * r + 'px';
      };
      img.onload = fit;
      img.src = this.resolve(s.panorama);
      this._ro = new ResizeObserver(fit);
      this._ro.observe(holder);
      this._renderFlatHotspots(s);
    }

    _renderFlatHotspots(s) {
      if (!this.flatLayer) return;
      this.flatLayer.innerHTML = '';
      this._hsEls = {};
      this._applyHsSize();
      (s.hotspots || []).filter((h) => h.x != null && h.y != null).forEach((h) => {
        const d = el('div', 'tp-hs tp-hs-' + h.type + ' tp-flat-hs' + (this.selectedId === h.id ? ' tp-selected' : '') + this._hsState(h));
        this._hsEls[h.id] = d;
        d.style.left = h.x * 100 + '%';
        d.style.top = h.y * 100 + '%';
        d.appendChild(buildHotspotEl(h, this.resolve));
        d.addEventListener('click', (ev) => { ev.stopPropagation(); this._hsClick(h, ev); });
        this.flatLayer.appendChild(d);
      });
    }

    /* ---------- 클릭으로 위치 고르기 (편집기) ---------- */
    _bindPick() {
      let down = null;
      this.stage.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; }, true);
      this.stage.addEventListener('pointerup', (e) => {
        if (!down) return;
        const d = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        down = null;
        if (d > 5 || !this.opts.onPick) return;
        if (e.target.closest('.tp-hs, .pnlm-controls-container, .pnlm-control')) return;
        const c = this.eventToCoords(e);
        if (c) this.opts.onPick(c, e);
      }, true);
    }

    eventToCoords(e) {
      const s = this.scene();
      if (!s) return null;
      if (s.type === 'flat') {
        if (!this.flatBox) return null;
        const r = this.flatBox.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        if (x < 0 || x > 1 || y < 0 || y > 1) return null;
        return { x: r4(x), y: r4(y) };
      }
      if (!this.viewer || !this.viewer.isLoaded()) return null;
      const c = this.viewer.mouseEventToCoords(e);
      return { pitch: r2(c[0]), yaw: r2(c[1]) };
    }

    /* ---------- 핫스팟 동작 ---------- */
    _hsClick(h, ev) {
      if (ev) ev.stopPropagation();
      if (this.edit) { if (this.opts.onHotspotClick) this.opts.onHotspotClick(h); return; }
      if (h.type !== 'quiz') this._markDone(h);
      switch (h.type) {
        case 'scene':
          if (this.getScene(h.target)) this.loadScene(h.target);
          break;
        case 'info': this._openInfo(h); break;
        case 'quiz': this._openQuiz(h); break;
        case 'link':
          if (h.url) window.open(h.url, '_blank', 'noopener');
          break;
        case 'panel':
          if (h.image) this._openModal('<img class="tp-lightbox" src="' + esc(this.resolve(h.image)) + '" alt="">', 'tp-modal-wide');
          break;
      }
    }

    /* ---------- 뷰어 UI ---------- */
    _buildUI() {
      const t = this.tour;
      this.ui = {};
      const top = el('div', 'tp-top');
      top.innerHTML =
        (this.opts.homeUrl ? '<a class="tp-btn tp-b-home" title="가상 투어 목록으로">⌂<span class="tp-sm-hide">&nbsp;목록</span></a>' : '') +
        '<div class="tp-titles"><div class="tp-tour-title"></div><div class="tp-scene-title"></div></div>' +
        '<div class="tp-tools">' +
        '<span class="tp-quiz-score" hidden></span>' +
        '<button class="tp-btn tp-b-mission" hidden title="답사 미션">미션</button>' +
        '<button class="tp-btn tp-b-narr" hidden title="음성 설명">▶ 음성 설명</button>' +
        '<button class="tp-btn tp-b-bgm" hidden title="배경음악">♪</button>' +
        '<button class="tp-btn tp-b-map" hidden title="지도">지도</button>' +
        '<button class="tp-btn tp-b-thumbs" title="장면 목록">장면</button>' +
        '<button class="tp-btn tp-b-full" title="전체 화면">⛶</button>' +
        '</div>';
      this.root.appendChild(top);
      top.querySelector('.tp-tour-title').textContent = t.title || '';
      const bHome = top.querySelector('.tp-b-home');
      if (bHome) bHome.href = this.opts.homeUrl;
      this.ui.sceneTitle = top.querySelector('.tp-scene-title');
      this.ui.score = top.querySelector('.tp-quiz-score');
      this.ui.bNarr = top.querySelector('.tp-b-narr');
      this.ui.bBgm = top.querySelector('.tp-b-bgm');
      this.ui.bMap = top.querySelector('.tp-b-map');

      // 장면 썸네일 줄
      const thumbs = el('div', 'tp-thumbs');
      (t.scenes || []).forEach((s) => {
        const b = el('button', 'tp-thumb');
        b.dataset.id = s.id;
        b.title = s.title || '';
        b.innerHTML = (s.thumb ? '<img loading="lazy" src="' + esc(this.resolve(s.thumb)) + '" alt="">' : '<div class="tp-thumb-blank"></div>') +
          '<span>' + esc(s.title || '') + '</span>';
        b.onclick = () => this.loadScene(s.id);
        thumbs.appendChild(b);
      });
      this.root.appendChild(thumbs);
      this.ui.thumbs = thumbs;
      // 장면 목록 숨기기/보이기: 위쪽 [장면] 버튼, 또는 목록 위 손잡이
      const handle = el('button', 'tp-thumbs-handle');
      this.root.appendChild(handle);
      const bThumbs = top.querySelector('.tp-b-thumbs');
      const setThumbs = (hide) => {
        this.root.classList.toggle('tp-hide-thumbs', hide);
        bThumbs.classList.toggle('tp-on', !hide);
        handle.innerHTML = hide ? '<span class="tp-chev">⌃</span> 장면 목록' : '<span class="tp-chev">⌄</span>';
        handle.title = hide ? '장면 목록 보이기' : '장면 목록 숨기기';
      };
      bThumbs.onclick = handle.onclick = () => setThumbs(!this.root.classList.contains('tp-hide-thumbs'));
      setThumbs(!!t.hideThumbs || (window.innerWidth < 700 || window.innerHeight < 500));

      // 미니맵
      if (t.map && t.map.image) {
        const mm = el('div', 'tp-minimap');
        mm.innerHTML = '<div class="tp-mm-box"><img src="' + esc(this.resolve(t.map.image)) + '" alt="지도"><div class="tp-mm-dots"></div></div>';
        const dots = mm.querySelector('.tp-mm-dots');
        (t.scenes || []).filter((s) => s.mapPos).forEach((s) => {
          const d = el('button', 'tp-mm-dot');
          d.dataset.id = s.id;
          d.title = s.title || '';
          d.style.left = s.mapPos.x * 100 + '%';
          d.style.top = s.mapPos.y * 100 + '%';
          d.onclick = () => this.loadScene(s.id);
          dots.appendChild(d);
        });
        this.root.appendChild(mm);
        this.ui.minimap = mm;
        this.ui.bMap.hidden = false;
        this.ui.bMap.onclick = () => this.root.classList.toggle('tp-hide-map');
        if ((window.innerWidth < 700 || window.innerHeight < 500)) this.root.classList.add('tp-hide-map');
      }

      // 퀴즈 점수
      this.quizTotal = (t.scenes || []).reduce((n, s) => n + (s.hotspots || []).filter((h) => h.type === 'quiz').length, 0);
      this._updateScore();

      // 답사 미션 (핫스팟에 mission: true 로 표시한 것)
      this.missions = [];
      (t.scenes || []).forEach((s) => (s.hotspots || []).forEach((h) => {
        if (h.mission) this.missions.push({ scene: s, h, text: missionText(h, t) });
      }));
      if (this.missions.length) {
        const mp = el('div', 'tp-mission');
        this.root.appendChild(mp);
        this.ui.mission = mp;
        this.ui.bMission = top.querySelector('.tp-b-mission');
        this.ui.bMission.hidden = false;
        this.ui.bMission.onclick = () => this.root.classList.toggle('tp-hide-mission');
        if ((window.innerWidth < 700 || window.innerHeight < 500)) this.root.classList.add('tp-hide-mission');
        this._renderMissions();
      }

      // 오디오
      this.narr = new Audio();
      this.narr.preload = 'none';
      this.narr.onplay = () => { this.ui.bNarr.textContent = '❚❚ 음성 설명'; if (this.bgm) this.bgm.volume = 0.08; };
      const narrStop = () => { this.ui.bNarr.textContent = '▶ 음성 설명'; if (this.bgm) this.bgm.volume = 0.35; };
      this.narr.onpause = narrStop;
      this.narr.onended = narrStop;
      this.ui.bNarr.onclick = () => { if (this.narr.paused) this.narr.play().catch(() => {}); else this.narr.pause(); };
      if (t.bgm) {
        this.bgm = new Audio(this.resolve(t.bgm));
        this.bgm.loop = true;
        this.bgm.volume = 0.35;
        this.ui.bBgm.hidden = false;
        this.ui.bBgm.onclick = () => this._setBgm(this.bgm.paused);
      }

      top.querySelector('.tp-b-full').onclick = () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (this.root.requestFullscreen) this.root.requestFullscreen().catch(() => {});
      };

      // 모달
      this.ui.modal = el('div', 'tp-modal');
      this.ui.modal.hidden = true;
      this.ui.modal.innerHTML = '<div class="tp-modal-card"><button class="tp-modal-x" title="닫기">✕</button><div class="tp-modal-body"></div></div>';
      this.ui.modal.addEventListener('click', (e) => {
        if (e.target === this.ui.modal || e.target.classList.contains('tp-modal-x')) this._closeModal();
      });
      this.root.appendChild(this.ui.modal);
      this._onKey = (e) => { if (e.key === 'Escape') this._closeModal(); };
      document.addEventListener('keydown', this._onKey);
    }

    _setBgm(on) {
      if (!this.bgm) return;
      if (on) this.bgm.play().catch(() => {}); else this.bgm.pause();
      this.ui.bBgm.classList.toggle('tp-off', !on);
    }

    _showIntro() {
      const t = this.tour;
      const o = el('div', 'tp-intro');
      o.innerHTML = '<div class="tp-intro-card"><h1>' + esc(t.title || '가상 답사') + '</h1>' +
        (t.description ? '<p>' + nl2br(t.description) + '</p>' : '') +
        '<button class="tp-intro-go">답사 시작</button></div>';
      o.querySelector('.tp-intro-go').onclick = () => {
        o.remove();
        if (this.bgm) this._setBgm(true);
      };
      this.root.appendChild(o);
    }

    _sceneUI(s) {
      this.ui.sceneTitle.textContent = s.title || '';
      this.ui.thumbs.querySelectorAll('.tp-thumb').forEach((b) => b.classList.toggle('tp-active', b.dataset.id === s.id));
      const act = this.ui.thumbs.querySelector('.tp-active');
      if (act) { // 썸네일 줄만 가로로 스크롤 (scrollIntoView는 화면 전체를 밀어 올릴 수 있음)
        const box = this.ui.thumbs;
        box.scrollTo({ left: act.offsetLeft - (box.clientWidth - act.offsetWidth) / 2, behavior: 'smooth' });
      }
      if (this.ui.minimap) {
        this.ui.minimap.querySelectorAll('.tp-mm-dot').forEach((d) => d.classList.toggle('tp-active', d.dataset.id === s.id));
      }
      this.narr.pause();
      if (s.audio) {
        this.narr.src = this.resolve(s.audio);
        this.ui.bNarr.hidden = false;
      } else {
        this.narr.removeAttribute('src');
        this.ui.bNarr.hidden = true;
      }
      this._closeModal();
    }

    _openModal(html, cls) {
      const m = this.ui.modal;
      m.className = 'tp-modal' + (cls ? ' ' + cls : '');
      m.querySelector('.tp-modal-body').innerHTML = html;
      m.hidden = false;
      return m.querySelector('.tp-modal-body');
    }
    _closeModal() {
      if (!this.ui || !this.ui.modal || this.ui.modal.hidden) return;
      this.ui.modal.hidden = true;
      if (this._pendingFinish) setTimeout(() => this._showFinish(), 250);
    }

    _openInfo(h) {
      const body = this._openModal(
        (h.image ? '<img class="tp-card-img" src="' + esc(this.resolve(h.image)) + '" alt="">' : '') +
        (h.title ? '<h2>' + esc(h.title) + '</h2>' : '') +
        (h.text ? '<div class="tp-card-text">' + nl2br(h.text) + '</div>' : ''));
      const img = body.querySelector('.tp-card-img');
      if (img) img.onclick = () => this._openModal('<img class="tp-lightbox" src="' + esc(img.src) + '" alt="">', 'tp-modal-wide');
    }

    _openQuiz(h) {
      // 틀리면 고른 보기만 막고 다시 풀게 함. 맞히면 정답·해설을 보여 주고 미션 완료.
      const st = this.quiz[h.id] || (this.quiz[h.id] = { tries: 0, wrong: [], ok: false, firstOk: false });
      if (!st.wrong) st.wrong = [];
      const ans = Number(h.answer);
      const choices = (h.choices || []).map((c, i) => ({ c, i })).filter((o) => String(o.c).trim() !== '');
      const body = this._openModal(
        '<div class="tp-quiz-tag">퀴즈</div><h2>' + nl2br(h.question || '') + '</h2>' +
        '<div class="tp-choices">' + choices.map((o, k) =>
          '<button class="tp-choice" data-i="' + o.i + '"><b>' + (k + 1) + '</b> ' + esc(o.c) + '</button>').join('') + '</div>' +
        '<div class="tp-quiz-result" hidden></div>');
      const res = body.querySelector('.tp-quiz-result');
      const paint = (justWrong) => {
        body.querySelectorAll('.tp-choice').forEach((b) => {
          const i = Number(b.dataset.i);
          const wrong = st.wrong.indexOf(i) >= 0;
          b.classList.toggle('tp-wrong', wrong);
          b.classList.toggle('tp-correct', st.ok && i === ans);
          b.disabled = st.ok || wrong;
        });
        if (st.ok) {
          res.hidden = false;
          res.className = 'tp-quiz-result tp-ok';
          res.innerHTML = '<b>' + (st.firstOk ? '정답이에요!' : '정답이에요! (' + st.tries + '번 만에 맞혔어요)') + '</b>' +
            (h.explanation ? '<div>' + nl2br(h.explanation) + '</div>' : '');
        } else if (justWrong) {
          res.hidden = false;
          res.className = 'tp-quiz-result tp-no';
          res.innerHTML = '<b>아쉬워요. 다른 답을 골라 보세요.</b>';
        } else {
          res.hidden = true;
        }
      };
      paint(false);
      body.querySelectorAll('.tp-choice').forEach((b) => {
        b.onclick = () => {
          if (st.ok) return;
          const picked = Number(b.dataset.i);
          st.tries = (st.tries || 0) + 1;
          if (picked === ans) {
            st.ok = true;
            st.firstOk = st.tries === 1;
          } else if (st.wrong.indexOf(picked) < 0) {
            st.wrong.push(picked);
          }
          paint(!st.ok);
          this._updateScore();
          this._save();
          if (st.ok) this._markDone(h);
        };
      });
    }

    /* ---------- 답사 미션 ---------- */
    _markDone(h) {
      if (!h.mission || this.done[h.id]) return;
      this.done[h.id] = true;
      const d = this._hsEls && this._hsEls[h.id];
      if (d) d.classList.add('tp-done');
      this._save();
      this._renderMissions();
      if (this.missions.every((m) => this.done[m.h.id])) {
        // 마지막 카드·퀴즈 해설을 읽을 시간을 준 뒤, 그 창을 닫으면 완료 화면을 보여 줌
        this._pendingFinish = true;
        setTimeout(() => { if (this._pendingFinish && this.ui.modal.hidden) this._showFinish(); }, 400);
      }
    }

    _renderMissions() {
      const mp = this.ui && this.ui.mission;
      if (!mp) return;
      const total = this.missions.length;
      const n = this.missions.filter((m) => this.done[m.h.id]).length;
      const all = n === total;
      this.ui.bMission.textContent = '미션 ' + n + '/' + total + (all ? ' ✓' : '');
      this.ui.bMission.classList.toggle('tp-b-mission-done', all);
      let html = '<div class="tp-ms-head"><b>답사 미션</b><span>' + n + ' / ' + total + '</span>' +
        '<button class="tp-ms-x" title="접기">✕</button></div>' +
        '<div class="tp-ms-bar"><i style="width:' + (n / total * 100) + '%"></i></div><div class="tp-ms-list">';
      let last = null;
      this.missions.forEach((m, i) => {
        if (m.scene !== last) { html += '<div class="tp-ms-scene">' + esc(m.scene.title || '장면') + '</div>'; last = m.scene; }
        const ok = !!this.done[m.h.id];
        html += '<button class="tp-ms-item' + (ok ? ' tp-ok' : '') + '" data-i="' + i + '"><span class="tp-ms-box">' + (ok ? '✓' : '') + '</span>' + esc(m.text) + '</button>';
      });
      html += '</div>' + (all ? '<button class="tp-ms-finish">답사 완료 화면 보기</button>' : '') +
        '<button class="tp-ms-reset">처음부터 다시 하기</button>';
      mp.innerHTML = html;
      mp.querySelector('.tp-ms-x').onclick = () => this.root.classList.add('tp-hide-mission');
      mp.querySelectorAll('.tp-ms-item').forEach((b) => b.onclick = () => this._goMission(this.missions[Number(b.dataset.i)]));
      const f = mp.querySelector('.tp-ms-finish');
      if (f) f.onclick = () => this._showFinish();
      mp.querySelector('.tp-ms-reset').onclick = () => {
        if (!confirm('미션과 퀴즈 기록을 모두 지우고 처음부터 할까요?')) return;
        this.done = {};
        this.quiz = {};
        this._save();
        this._updateScore();
        this._renderMissions();
        this.refreshHotspots();
      };
    }

    _goMission(m) {
      const h = m.h;
      if ((window.innerWidth < 700 || window.innerHeight < 500)) this.root.classList.add('tp-hide-mission');
      if (this.sceneId !== m.scene.id) {
        this.loadScene(m.scene.id, h.pitch != null ? { pitch: h.pitch, yaw: h.yaw } : null);
      } else if (h.pitch != null) {
        this.lookAt(h.pitch, h.yaw);
      }
      const d = this._hsEls && this._hsEls[h.id];
      if (d) { d.classList.remove('tp-flash'); void d.offsetWidth; d.classList.add('tp-flash'); }
      else setTimeout(() => { const e = this._hsEls && this._hsEls[h.id]; if (e) e.classList.add('tp-flash'); }, 1200);
    }

    _showFinish() {
      this._pendingFinish = false;
      const total = this.missions.length;
      const first = Object.values(this.quiz).filter((q) => q.ok && q.firstOk).length;
      const now = new Date();
      const pad = (x) => String(x).padStart(2, '0');
      const when = now.getFullYear() + '. ' + (now.getMonth() + 1) + '. ' + now.getDate() + '. ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
      let name = '';
      try { name = sessionStorage.getItem('tp-name') || ''; } catch (e) { /* ignore */ }
      const body = this._openModal(
        '<div class="tp-finish"><div class="tp-finish-badge">✓</div><h2>답사 완료!</h2>' +
        '<div class="tp-finish-tour">' + esc(this.tour.title || '') + '</div>' +
        '<input class="tp-finish-name" type="text" placeholder="학번과 이름을 적어 주세요" value="' + esc(name) + '">' +
        '<dl><dt>미션</dt><dd>' + total + ' / ' + total + '</dd>' +
        (this.quizTotal ? '<dt>퀴즈 한 번에 정답</dt><dd>' + first + ' / ' + this.quizTotal + '</dd>' : '') +
        '<dt>완료 시각</dt><dd>' + when + '</dd></dl>' +
        '<p class="tp-finish-note">이 화면을 캡처해 두면 답사 기록이 돼요.</p></div>');
      const inp = body.querySelector('.tp-finish-name');
      inp.oninput = () => { try { sessionStorage.setItem('tp-name', inp.value); } catch (e) { /* ignore */ } };
    }

    // 같은 탭에서 새로고침해도 진행 상황 유지 (탭을 닫으면 지워짐 → 공용 컴퓨터에서도 다음 학생에게 안 남음)
    _storeKey() { return this.opts.persist && !this.edit ? 'tp-progress-' + (this.tour.id || 'tour') : null; }
    _restore() {
      const k = this._storeKey();
      if (!k) return;
      try {
        const d = JSON.parse(sessionStorage.getItem(k) || 'null');
        if (d) { this.done = d.done || {}; this.quiz = d.quiz || {}; }
      } catch (e) { /* ignore */ }
    }
    _save() {
      const k = this._storeKey();
      if (!k) return;
      try { sessionStorage.setItem(k, JSON.stringify({ done: this.done, quiz: this.quiz })); } catch (e) { /* ignore */ }
    }

    _updateScore() {
      if (!this.ui || !this.ui.score) return;
      if (!this.quizTotal) { this.ui.score.hidden = true; return; }
      const ok = Object.values(this.quiz).filter((q) => q.ok).length;
      this.ui.score.hidden = false;
      this.ui.score.innerHTML = '퀴즈<span class="tp-sm-hide"> 정답</span> ' + ok + '/' + this.quizTotal + (ok < this.quizTotal ? '' : ' ✓');
    }
  }

  TourPlayer.esc = esc;
  TourPlayer.nl2br = nl2br;
  TourPlayer.buildHotspotEl = buildHotspotEl;
  TourPlayer.missionText = missionText;
  TourPlayer.SHAPES = SHAPES;
  TourPlayer.ICONS = ICONS;
  TourPlayer.panelFont = panelFont;
  TourPlayer.SIZE_MODES = SIZE_MODES;
  global.TourPlayer = TourPlayer;
})(window);
