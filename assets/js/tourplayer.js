/*
 * TourPlayer — 360° 가상 답사 플레이어 (Pannellum 기반)
 * 뷰어(viewer.html)와 편집기(editor.html)가 함께 사용합니다.
 *
 * tour.json 구조 요약
 * {
 *   id, title, description, firstScene, bgm, map: { image },
 *   scenes: [{
 *     id, type: "pano" | "flat", title, panorama, panoramaSmall(휴대폰용 가벼운 사진, 선택), thumb, audio,
 *     view: { pitch, yaw, hfov }, mapPos: { x, y },
 *     hotspots: [{ id, type: "scene"|"info"|"quiz"|"link"|"panel",
 *   (tour.json) showThumbs: true면 처음부터 아래 장면 목록을 펼침 — 기본은 숨김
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
  // 줄바꿈마다 문단으로 나눠 문단 사이에 간격을 줌 (설명 카드·퀴즈 해설)
  const paras = (s) => String(s || '').split(/\n+/).filter((x) => x.trim()).map((x) => '<p>' + esc(x) + '</p>').join('');
  const SIZE_MODES = ['zoom', 'fixed', 'perspective'];
  const HS_DEFAULT = 70; // 버튼 기본 크기(%) — 대부도 답사 크기
  // 휴대폰(터치 화면이고 짧은 변이 820px 미만)에서는 가벼운 사진(panoramaSmall)을 씀
  const SMALL_DEVICE = (() => {
    try {
      const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      return coarse && Math.min(screen.width, screen.height) < 820 && !/[?&]hq=1/.test(location.search);
    } catch (e) { return false; }
  })();
  const WIDE_HFOV = 120; // 가장 넓게 볼 수 있는 시야(축소 한계)
  // 세로로 긴 화면(휴대폰 세로)에서는 가로 120°로 시작하면 위아래가 심하게 휘어 보이므로
  // 세로 시야가 약 115°를 넘지 않도록 시작 시야를 줄임
  const wideHfov = (box) => {
    const w = (box && box.clientWidth) || window.innerWidth, h = (box && box.clientHeight) || window.innerHeight;
    if (!w || !h || h <= w) return WIDE_HFOV;
    const deg = 2 * Math.atan(Math.tan(57.5 * Math.PI / 180) * w / h) * 180 / Math.PI;
    return Math.max(60, Math.min(WIDE_HFOV, Math.round(deg)));
  };
  // 안내판 글씨체 (예전 'pen'(나눔손펜)은 없앴으므로 기본값으로 바꿔 보여 줌)
  const PANEL_FONTS = ['pretendard', 'gwedu', 'system'];
  const panelFont = (h) => PANEL_FONTS.indexOf(h.font) >= 0 ? h.font : 'pretendard'; // 기본: 프리텐다드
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
      // sizeMode: zoom(기본, Kuula처럼 사진과 함께 확대·축소) | fixed(항상 같은 크기) | perspective(원근: 장면에 붙은 판처럼)
      const mode = SIZE_MODES.indexOf(h.sizeMode) >= 0 ? h.sizeMode : 'zoom';
      const box = el('div', 'tp-panel tp-size-' + mode + (h.image ? ' tp-panel-img' : ' tp-panel-txt'));
      if (mode === 'perspective') { box.dataset.yaw = h.yaw; box.dataset.pitch = h.pitch; }
      // 이미지 판은 정한 너비, 글 안내판은 글 길이에 맞게 (정한 너비는 최대 너비) → 오른쪽 빈 여백 없음
      if (h.image) box.style.width = (h.width || 320) + 'px';
      else box.style.setProperty('--tp-w', (h.width || 320) + 'px');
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
        // font: pretendard(프리텐다드, 기본) | gwedu(강원교육모두) | system(기본 글씨)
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
      case 'quiz': {
        if (lab && lab !== '퀴즈') return '퀴즈 풀기: ' + lab;
        // 미션 이름이 있으면 그걸로 짧게 (앞의 장소 이름과 끝의 '퀴즈'는 빼서 보여 줌)
        let ml = String(h.missionLabel || '').replace(/\s+/g, ' ').trim().replace(/\s*퀴즈$/, '');
        const w = ml.split(' ');
        const ttl = String((tour && tour.title) || '');
        if (w.length > 1 && (ttl.indexOf(w[0]) >= 0 || (w[0].length >= 3 && ttl.indexOf(w[0].slice(0, 2)) >= 0))) ml = w.slice(1).join(' ');
        if (ml) return '퀴즈: ' + ml;
        const q = String(h.question || '').replace(/\s+/g, ' ').trim();
        return q ? '퀴즈: ' + (q.length > 26 ? q.slice(0, 25) + '…' : q) : '퀴즈 풀기';
      }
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

  /* ---------- SJ's EarthScience 허브 배지 연동 ----------
   * 허브(earth516.github.io/earthscience)에서 로그인하면 localStorage 'sj_hub_user'에
   * { id, name, role, earth, token } 이 저장됨 (예전 방식은 pw). 같은 주소라서 답사 사이트에서도 읽을 수 있음.
   * 미션을 성공할 때마다 허브 서버로 보내고, 그 장소의 미션을 다 끝내면 done: true.
   * 비밀번호는 화면에 보여 주지 않고 보낼 때만 씀.
   * token 이 있으면 { token } 만 보냄. 만료되면 허브가 code:'auth' 를 돌려줌 → 다시 로그인 안내.
   */
  const HUB = {
    api: 'https://script.google.com/macros/s/AKfycbzCrCbuo4H1CHfCxgkQcD2WdlTvdyIz7TbX-ypP_0MtV5urRvPQGSj_ELE78_K-MDYL/exec',
    home: 'https://earth516.github.io/earthscience/'
  };
  function hubUser() {
    try {
      const u = JSON.parse(localStorage.getItem('sj_hub_user') || 'null');
      return u && u.id && (u.token || u.pw) ? u : null;
    } catch (e) { return null; }
  }
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null') || {}; } catch (e) { return {}; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  // 미션의 허브용 id (tour.json의 missionId — 없으면 장면·핫스팟 id로 만듦)
  function missionKey(h, scene) { return String(h.missionId || ((scene && scene.id ? scene.id + '-' : '') + h.id)); }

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

    // 화살표로 걸어 들어왔을 때 바라볼 방향: 새 장면에서 '왔던 장면으로 돌아가는 화살표'의 반대쪽 (= 걸어온 방향 그대로 앞)
    _walkYaw(s, fromId) {
      if (this.edit || !fromId || fromId === s.id || this.tour.walkView === false) return null;
      const back = (s.hotspots || []).find((h) => h.type === 'scene' && h.target === fromId && h.yaw != null);
      if (!back) return null;
      let y = Number(back.yaw) + 180;
      if (y > 180) y -= 360;
      return y;
    }

    // 화살표(장면 이동 버튼)로 이동 — 걸어가는 시야로 시작
    _walkTo(targetId) {
      const t = this.getScene(targetId);
      if (!t) return;
      const y = this._walkYaw(t, this.sceneId);
      this.loadScene(targetId, null, y);
    }

    loadScene(id, view, walkYaw) {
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
        // 좁은 화면(휴대폰 세로)에서는 안내판이 잘리지 않게 정해 둔 방향(mobileYaw)이 있으면 그걸로 시작
        if (!this.edit && sv.mobileYaw != null && window.innerWidth < 700) sv.yaw = sv.mobileYaw;
        delete sv.mobileYaw;
        if (walkYaw != null) sv.yaw = walkYaw;   // 걸어온 방향 그대로 (미션은 둘러보며 찾기)
        if (!this.edit && (this.tour.startView || 'wide') === 'wide') sv = { yaw: sv.yaw || 0, pitch: 0, hfov: wideHfov(this.root) };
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
        panorama: this.resolve(!this.edit && s.panoramaSmall && SMALL_DEVICE ? s.panoramaSmall : s.panorama),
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
      if (this._vr) this.viewer.on('load', () => this._vrSetupViewer());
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
          // 사진이 실제로 커지는 비율(tan)만큼 판도 같이 커짐 — Kuula 스티커와 같은 방식
          this.root.style.setProperty('--tp-zoom', (Math.tan(baseHfov * Math.PI / 360) / Math.tan(hfov * Math.PI / 360)).toFixed(4));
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
      const v = Number(this.tour && this.tour.hotspotSize) || HS_DEFAULT; // 기본 70%
      this.root.style.setProperty('--hs-scale', v / 100);
    }

    _hsState(h) {
      const txt = h.type === 'panel' && !h.image ? ' tp-hs-txt' : ''; // 글 안내판(누를 일 없음)
      if (this.edit) return (h.mission ? ' tp-mission-hs' : '') + txt;
      return (h.mission ? ' tp-mission-hs' : '') + (this.done[h.id] ? ' tp-done' : '') + txt;
    }

    // 글 안내판 너비 맞추기: 정한 너비에서의 줄 수는 그대로 두고, 가장 좁은 너비로 줄여서
    // 줄 길이를 고르게 함 → 왼쪽 정렬에서도 오른쪽 빈 곳이 생기지 않음
    _fitSoon() {
      if (this._fitT) return;
      this._fitT = requestAnimationFrame(() => {
        this._fitT = null;
        this._fitPanels();
        if (!this._fitFonts && document.fonts && document.fonts.ready) {
          this._fitFonts = true;
          document.fonts.ready.then(() => this._fitPanels());
        }
      });
    }
    _fitPanels() {
      this.root.querySelectorAll('.tp-panel-txt').forEach((box) => {
        box.style.width = '';
        const max = box.getBoundingClientRect().width ? parseFloat(getComputedStyle(box).maxWidth) : 0;
        if (!max || !isFinite(max)) return;
        box.style.width = max + 'px';
        const h0 = box.offsetHeight;
        if (!h0) { box.style.width = ''; return; }
        let lo = Math.round(max * 0.35), hi = Math.round(max);
        while (hi - lo > 2) {
          const mid = (lo + hi) >> 1;
          box.style.width = mid + 'px';
          if (box.offsetHeight > h0) lo = mid; else hi = mid;
        }
        box.style.width = hi + 'px';
      });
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
        createTooltipFunc: (div) => { div.appendChild(buildHotspotEl(h, this.resolve)); this._hsEls[h.id] = div; if (this.edit) this._bindDrag(div, h, 'pano'); if (h.type === 'panel' && !h.image) this._fitSoon(); },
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
        if (this.edit) this._bindDrag(d, h, 'flat');
        this.flatLayer.appendChild(d);
      });
    }

    /* ---------- 편집기: 버튼을 끌어서 옮기기 ---------- */
    _bindDrag(div, h, kind) {
      const start = (e) => {
        if (e.button != null && e.button !== 0) return;
        e.stopPropagation(); // 사진이 같이 돌아가지 않게
        const pt = e.touches ? e.touches[0] : e;
        const sx = pt.clientX, sy = pt.clientY;
        let moved = false, last = null;
        const cfgHs = kind === 'pano' && this.viewer ? (this.viewer.getConfig().hotSpots || []).find((x) => x.id === h.id) : null;
        const move = (ev) => {
          const p = ev.touches ? ev.touches[0] : ev;
          if (!moved && Math.hypot(p.clientX - sx, p.clientY - sy) < 5) return;
          if (!moved) { moved = true; div.classList.add('tp-dragging'); }
          ev.preventDefault();
          if (kind === 'pano' && this.viewer) {
            const c = this.viewer.mouseEventToCoords({ clientX: p.clientX, clientY: p.clientY });
            last = { pitch: Math.round(c[0] * 100) / 100, yaw: Math.round((((c[1] + 540) % 360) - 180) * 100) / 100 };
            if (cfgHs) { cfgHs.pitch = last.pitch; cfgHs.yaw = last.yaw; this.viewer.setPitch(this.viewer.getPitch(), false); }
          } else if (kind === 'flat' && this.flatBox) {
            const r = this.flatBox.getBoundingClientRect();
            last = { x: Math.min(1, Math.max(0, (p.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (p.clientY - r.top) / r.height)) };
            last.x = Math.round(last.x * 1000) / 1000; last.y = Math.round(last.y * 1000) / 1000;
            div.style.left = last.x * 100 + '%'; div.style.top = last.y * 100 + '%';
          }
        };
        const end = () => {
          window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', end);
          window.removeEventListener('touchmove', move); window.removeEventListener('touchend', end);
          div.classList.remove('tp-dragging');
          if (moved && last && this.opts.onHotspotMove) {
            this._suppressClick = Date.now();
            this.opts.onHotspotMove(h, last);
          }
        };
        window.addEventListener('mousemove', move); window.addEventListener('mouseup', end);
        window.addEventListener('touchmove', move, { passive: false }); window.addEventListener('touchend', end);
      };
      div.addEventListener('mousedown', start);
      div.addEventListener('touchstart', start, { passive: true });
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
      if (this.edit) {
        if (this._suppressClick && Date.now() - this._suppressClick < 400) return; // 끌기 직후 클릭은 무시
        if (this.opts.onHotspotClick) this.opts.onHotspotClick(h);
        return;
      }
      if (h.type !== 'quiz') this._markDone(h);
      switch (h.type) {
        case 'scene':
          if (this.getScene(h.target)) this._walkTo(h.target);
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
        '<button class="tp-btn tp-b-set" title="설정 (VR · 소리)">⚙</button>' +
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
      if (t.noThumbs) this.root.classList.add('tp-no-thumbs'); // 탐험형: 장면 목록 없이 버튼으로만 이동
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
      setThumbs(this.edit ? false : !t.showThumbs); // 기본: 처음엔 숨김 (showThumbs: true면 펼친 채로 시작)

      // ⚙ 설정: VR · 휴대폰 움직여 보기 · 소리 크기
      const setBox = el('div', 'tp-settings');
      setBox.hidden = true;
      this.root.appendChild(setBox);
      this.ui.settings = setBox;
      const closeSet = () => {
        if (setBox.hidden) return;
        setBox.hidden = true;
        if (this._msRestore) this.root.classList.remove('tp-hide-mission');
        this._msRestore = false;
      };
      this._closeSettings = closeSet;
      top.querySelector('.tp-b-set').onclick = (e) => {
        e.stopPropagation();
        if (!setBox.hidden) { closeSet(); return; }
        this._renderSettings();
        setBox.hidden = false;
        // 미션 목록이 펼쳐져 있으면 잠시 접었다가 설정을 닫을 때 다시 펼침
        this._msRestore = !!this.ui.mission && !this.root.classList.contains('tp-hide-mission');
        if (this._msRestore) this.root.classList.add('tp-hide-mission');
      };
      this.root.addEventListener('click', (e) => {
        if (!setBox.hidden && !e.target.closest('.tp-settings, .tp-b-set')) closeSet();
      });
      this.vol = { bgm: 0.15, narr: 1 };   // 배경음악은 아주 잔잔하게 (설정에서 조절)
      try { this.sfxOn = localStorage.getItem('tp-sfx') !== '0'; } catch (e) { this.sfxOn = true; }
      try {
        const v = JSON.parse(localStorage.getItem('tp-volume') || 'null');
        if (v) this.vol = Object.assign(this.vol, v);
      } catch (e) { /* ignore */ }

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
        this.ui.bMission.onclick = (e) => {
          if (e) e.stopPropagation();
          if (this.ui.settings && !this.ui.settings.hidden) { this.ui.settings.hidden = true; this._msRestore = false; }
          this.root.classList.toggle('tp-hide-mission');
        };
        this.root.classList.add('tp-hide-mission'); // 처음엔 접어 둠 — [미션] 버튼으로 펼침
        this._renderMissions();
        this._hubInit();
      }

      // 오디오
      this.narr = new Audio();
      this.narr.preload = 'none';
      this.narr.volume = this.vol.narr;
      this.narr.onplay = () => { this.ui.bNarr.textContent = '❚❚ 음성 설명'; if (this.bgm) this.bgm.volume = this.vol.bgm * 0.25; };
      const narrStop = () => { this.ui.bNarr.textContent = '▶ 음성 설명'; if (this.bgm) this.bgm.volume = this.vol.bgm; };
      this.narr.onpause = narrStop;
      this.narr.onended = narrStop;
      this.ui.bNarr.onclick = () => { if (this.narr.paused) this.narr.play().catch(() => {}); else this.narr.pause(); };
      // 배경음악: 학생이 설정에서 고른 곡(모든 답사 공통) → 없으면 이 답사에 정해 둔 곡
      this._bgmTourSrc = t.bgm ? this.resolve(t.bgm) : '';
      let choice = '';
      if (!this.edit) { try { choice = localStorage.getItem('tp-bgm-choice') || ''; } catch (e) { /* ignore */ } }
      if (choice || this._bgmTourSrc) this._makeBgm(choice || this._bgmTourSrc);
      this.musicList = [];
      if (!this.edit) {
        fetch('assets/music/music.json').then((r) => (r.ok ? r.json() : [])).then((l) => { this.musicList = Array.isArray(l) ? l : []; }).catch(() => {});
      }

      if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) top.querySelector('.tp-b-full').hidden = true;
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

    _makeBgm(src) {
      if (!this.bgm) {
        this.bgm = new Audio();
        this.bgm.loop = true;
        this.bgm.volume = this.vol.bgm;
        // 고른 곡을 못 불러오면 이 답사의 기본 곡으로
        this.bgm.onerror = () => { if (this._bgmTourSrc && this.bgm.src.indexOf(this._bgmTourSrc.replace(/^(\.\.\/)+/, '')) < 0) this.bgm.src = this._bgmTourSrc; };
        this.ui.bBgm.hidden = false;
        this.ui.bBgm.onclick = () => this._setBgm(this.bgm.paused);
      }
      this.bgm.src = src;
    }

    _setBgm(on) {
      if (!this.bgm) return;
      clearInterval(this._bgmFade);
      if (on) {
        // 소리 없이 시작해서 4초 동안 천천히 커짐
        const target = this.narr && !this.narr.paused ? this.vol.bgm * 0.25 : this.vol.bgm;
        this.bgm.volume = 0;
        this.bgm.play().catch(() => {});
        const t0 = Date.now();
        this._bgmFade = setInterval(() => {
          const k = Math.min(1, (Date.now() - t0) / 4000);
          this.bgm.volume = target * k * k;
          if (k >= 1) clearInterval(this._bgmFade);
        }, 80);
      } else this.bgm.pause();
      this.ui.bBgm.classList.toggle('tp-off', !on);
    }

    _showIntro() {
      const t = this.tour;
      const o = el('div', 'tp-intro');
      const nScene = (t.scenes || []).length;
      const nMis = (this.missions || []).length;
      const nDone = (this.missions || []).filter((m) => this.done[m.h.id]).length;
      const learn = (t.learn || []).filter((x) => String(x).trim());
      let goal = '';
      if (nMis || learn.length) {
        goal = '<div class="tp-goal">' +
          (nMis ? '<div class="tp-goal-badge" hidden></div>' +
            '<ul class="tp-goal-nums"><li><b>' + nMis + '</b>미션</li>' +
            (this.quizTotal ? '<li><b>' + this.quizTotal + '</b>퀴즈</li>' : '') +
            '<li><b>' + nScene + '</b>장소</li></ul>' : '') +
          (learn.length ? '<div class="tp-goal-learn"><small>이번 답사에서 배울 개념</small><div>' +
            learn.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div></div>' : '') +
          '</div>';
      }
      o.innerHTML = '<div class="tp-intro-card"><h1>' + esc(t.title || '가상 답사') + '</h1>' +
        (t.description ? '<p>' + nl2br(t.description) + '</p>' : '') + goal +
        '<button class="tp-intro-go">' + (nDone && nDone < nMis ? '이어서 답사하기 (' + nDone + '/' + nMis + ')' : '답사 시작') + '</button>' +
        (nMis && this._hubOn() && !hubUser() ? '<p class="tp-intro-tip">허브에 로그인하고 시작하면 배지가 기록되고, 다음에 이 기기에서 이어서 할 수 있어요. <a href="' + HUB.home + '" target="_blank" rel="noopener">허브로 가기</a></p>' : '') +
        '</div>';
      if (nMis) this._loadBadge().then((b) => {
        const box = o.querySelector('.tp-goal-badge');
        if (!b || !box) return;
        box.innerHTML = this._medalHtml(b, 'tp-goal-medal') +
          '<span><small>미션 ' + nMis + '개를 모두 끝내면</small><b>' + esc(b.name || '') + '</b> 배지를 받아요</span>';
        box.hidden = false;
      });
      o.querySelector('.tp-intro-go').onclick = () => {
        o.remove();
        this._sfx('tap');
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
        (h.text ? '<div class="tp-card-text">' + paras(h.text) + '</div>' : ''));
      const img = body.querySelector('.tp-card-img');
      if (img) img.onclick = () => this._openModal('<img class="tp-lightbox" src="' + esc(img.src) + '" alt="">', 'tp-modal-wide');
    }

    _openQuiz(h) {
      // 틀리면 고른 보기만 막고 다시 풀게 함. 맞히면 정답·해설을 보여 주고 미션 완료.
      // 이미 맞힌 퀴즈는 '다시 풀어 보기'로 연습할 수 있음 (점수·미션 기록은 그대로).
      const st = this.quiz[h.id] || (this.quiz[h.id] = { tries: 0, wrong: [], ok: false, firstOk: false });
      if (!st.wrong) st.wrong = [];
      const ans = Number(h.answer);
      let choices = (h.choices || []).map((c, i) => ({ c, i })).filter((o) => String(o.c).trim() !== '');
      // 보기 순서를 섞어서 보여 줌 (편집 화면에서는 원래 순서)
      const shuffle = () => {
        if (this.edit) return;
        for (let k = choices.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [choices[k], choices[j]] = [choices[j], choices[k]]; }
      };
      shuffle();
      let prac = null; // 다시 풀기 상태 { tries, wrong, ok }
      const body = this._openModal(
        '<div class="tp-quiz-tag">퀴즈</div><h2>' + nl2br(h.question || '') + '</h2>' +
        '<div class="tp-choices"></div>' +
        '<div class="tp-quiz-result" hidden></div>');
      const box = body.querySelector('.tp-choices');
      const res = body.querySelector('.tp-quiz-result');
      const draw = () => {
        box.innerHTML = choices.map((o, k) =>
          '<button class="tp-choice" data-i="' + o.i + '"><b>' + (k + 1) + '</b> <span>' + esc(o.c) + '</span></button>').join('');
        box.querySelectorAll('.tp-choice').forEach((b) => { b.onclick = () => pick(Number(b.dataset.i)); });
      };
      const cur = () => prac || st;
      const explain = () => (h.explanation ? '<div class="tp-card-text">' + paras(h.explanation) + '</div>' : '');
      const paint = (justWrong) => {
        const s2 = cur();
        box.querySelectorAll('.tp-choice').forEach((b) => {
          const i = Number(b.dataset.i);
          const wrong = s2.wrong.indexOf(i) >= 0;
          b.classList.toggle('tp-wrong', wrong);
          b.classList.toggle('tp-correct', s2.ok && i === ans);
          b.disabled = s2.ok || wrong;
        });
        if (s2.ok) {
          res.hidden = false;
          res.className = 'tp-quiz-result tp-ok';
          const head = prac
            ? (prac.tries === 1 ? '이번엔 한 번에 맞혔어요!' : '다시 맞혔어요! (' + prac.tries + '번 만에)')
            : (st.firstOk ? '정답이에요!' : '정답이에요! (' + st.tries + '번 만에 맞혔어요)');
          res.innerHTML = '<b>' + head + '</b>' + explain() +
            (this.edit ? '' : '<button type="button" class="tp-btn tp-retry">↻ 다시 풀어 보기</button>');
          const rb = res.querySelector('.tp-retry');
          if (rb) rb.onclick = () => {
            prac = { tries: 0, wrong: [], ok: false };
            shuffle(); draw(); paint(false);
            const f = box.querySelector('.tp-choice'); if (f) f.focus();
          };
        } else if (justWrong) {
          res.hidden = false;
          res.className = 'tp-quiz-result tp-no';
          res.innerHTML = '<b>아쉬워요. 사진을 다시 살펴보고 다른 답을 골라 보세요.</b>';
        } else {
          res.hidden = true;
        }
      };
      const pick = (picked) => {
        const s2 = cur();
        if (s2.ok) return;
        s2.tries = (s2.tries || 0) + 1;
        if (picked === ans) s2.ok = true;
        else if (s2.wrong.indexOf(picked) < 0) s2.wrong.push(picked);
        this._quizFx = { picked, ok: picked === ans };
        this._sfx(picked === ans ? 'ok' : 'no');
        if (s2 === st) {
          if (st.ok) st.firstOk = st.tries === 1;
          this._updateScore();
          this._save();
          if (st.ok) this._markDone(h);
        }
        paint(!s2.ok);
        const fx = this._quizFx; this._quizFx = null;
        const btn = fx && box.querySelector('.tp-choice[data-i="' + fx.picked + '"]');
        if (btn && !this._calm()) {
          btn.classList.remove('tp-pop', 'tp-shake'); void btn.offsetWidth;
          btn.classList.add(fx.ok ? 'tp-pop' : 'tp-shake');
          if (fx.ok) this._burst(btn);
        }
      };
      draw();
      paint(false);
    }

    /* ---------- ⚙ 설정 ---------- */
    _renderSettings() {
      const box = this.ui.settings;
      const v = this.viewer;
      const oriOk = !!(v && v.isOrientationSupported && v.isOrientationSupported());
      const oriOn = !!(v && v.isOrientationActive && v.isOrientationActive());
      const hasNarr = (this.tour.scenes || []).some((s) => s.audio);
      let html = '<div class="tp-set-head"><b>설정</b><button class="tp-set-x" title="닫기">✕</button></div>' +
        '<button class="tp-set-row tp-set-vr"><span class="tp-set-ic">🥽</span><span><b>VR로 보기</b><small>휴대폰을 카드보드 같은 VR 안경에 끼워서 봐요. 장면 이동 버튼을 2초 바라보면 이동해요.</small></span></button>' +
        '<label class="tp-set-row' + (oriOk ? '' : ' tp-set-off') + '"><span class="tp-set-ic">📱</span><span><b>휴대폰을 움직여 둘러보기</b><small>' +
          (oriOk ? '휴대폰을 돌리는 방향으로 화면이 따라 움직여요.' : '휴대폰·태블릿에서 쓸 수 있어요.') + '</small></span>' +
          '<input type="checkbox" class="tp-set-ori"' + (oriOn ? ' checked' : '') + (oriOk ? '' : ' disabled') + '></label>';
      const ml = this.musicList || [];
      if (this.bgm || ml.length) {
        let cur = '';
        try { cur = localStorage.getItem('tp-bgm-choice') || ''; } catch (e) { /* ignore */ }
        html += '<div class="tp-set-row"><span class="tp-set-ic">🎵</span><span><b>배경음악</b>' +
          (ml.length ? '<select class="tp-set-song" aria-label="배경음악 고르기">' +
            (this._bgmTourSrc ? '<option value="">이 답사 기본 곡</option>' : (cur ? '' : '<option value="">고르기…</option>')) +
            ml.map((m) => '<option value="' + esc(m.file) + '"' + (cur === m.file ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') +
            '</select>' : '') +
          '<input type="range" class="tp-set-bgm" min="0" max="100" value="' + Math.round(this.vol.bgm * 100) + '" aria-label="배경음악 크기"></span>' +
          '<input type="checkbox" class="tp-set-bgmon"' + (this.bgm && !this.bgm.paused ? ' checked' : '') + ' title="켜기/끄기" aria-label="배경음악 켜기"></div>';
      }
      if (hasNarr) html += '<div class="tp-set-row"><span class="tp-set-ic">🎙</span><span><b>음성 설명 소리</b>' +
        '<input type="range" class="tp-set-narr" min="0" max="100" value="' + Math.round(this.vol.narr * 100) + '"></span></div>';
      html += '<label class="tp-set-row"><span class="tp-set-ic">🔔</span><span><b>효과음</b><small>정답을 맞히거나 미션을 끝낼 때 소리가 나요.</small></span>' +
        '<input type="checkbox" class="tp-set-sfx"' + (this.sfxOn ? ' checked' : '') + '></label>';
      box.innerHTML = html;
      box.querySelector('.tp-set-x').onclick = () => { box.hidden = true; };
      box.querySelector('.tp-set-vr').onclick = () => { box.hidden = true; this.enterVR(); };
      const ori = box.querySelector('.tp-set-ori');
      if (ori) ori.onchange = () => { if (!this.viewer) return; if (ori.checked) this.viewer.startOrientation(); else this.viewer.stopOrientation(); };
      const saveVol = () => { try { localStorage.setItem('tp-volume', JSON.stringify(this.vol)); } catch (e) { /* ignore */ } };
      const sb = box.querySelector('.tp-set-bgm');
      if (sb) sb.oninput = () => { this.vol.bgm = sb.value / 100; if (this.bgm && this.narr.paused) this.bgm.volume = this.vol.bgm; saveVol(); };
      const ss = box.querySelector('.tp-set-song');
      if (ss) ss.onchange = () => {
        try { localStorage.setItem('tp-bgm-choice', ss.value); } catch (e) { /* ignore */ }
        const src = ss.value || this._bgmTourSrc;
        if (!src) return;
        this._makeBgm(src);
        this._setBgm(true);
        const on = box.querySelector('.tp-set-bgmon'); if (on) on.checked = true;
      };
      const sbo = box.querySelector('.tp-set-bgmon');
      if (sbo) sbo.onchange = () => { if (this.bgm) this._setBgm(sbo.checked); else sbo.checked = false; };
      const sf = box.querySelector('.tp-set-sfx');
      if (sf) sf.onchange = () => {
        this.sfxOn = sf.checked;
        try { localStorage.setItem('tp-sfx', sf.checked ? '1' : '0'); } catch (e) { /* ignore */ }
        if (sf.checked) this._sfx('ok');
      };
      const sn = box.querySelector('.tp-set-narr');
      if (sn) sn.oninput = () => { this.vol.narr = sn.value / 100; this.narr.volume = this.vol.narr; saveVol(); };
    }

    /* ---------- 효과음 (파일 없이 소리를 만들어 냄) ---------- */
    _sfx(kind) {
      if (this.edit || !this.sfxOn) return;
      const NOTES = {
        tap: [[660, 0, 0.08]],
        ok: [[784, 0, 0.13], [1175, 0.1, 0.28]],
        no: [[196, 0, 0.16, 'triangle'], [165, 0.1, 0.2, 'triangle']],
        mission: [[880, 0, 0.09], [1109, 0.07, 0.09], [1319, 0.14, 0.22]],
        half: [[659, 0, 0.1], [880, 0.09, 0.1], [1047, 0.18, 0.1], [1319, 0.27, 0.3]],
        finish: [[523, 0, 0.16], [659, 0.14, 0.16], [784, 0.28, 0.16], [1047, 0.42, 0.55], [784, 0.42, 0.55]]
      }[kind];
      if (!NOTES) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = this._ac || (this._ac = new AC());
        if (ctx.state === 'suspended') ctx.resume();
        NOTES.forEach(([f, at, dur, type]) => {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = type || 'sine';
          o.frequency.value = f;
          const t0 = ctx.currentTime + at;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
          o.connect(g); g.connect(ctx.destination);
          o.start(t0); o.stop(t0 + dur + 0.03);
        });
      } catch (e) { /* 소리를 못 내도 답사는 그대로 */ }
    }

    _calm() {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    // 미션 완료 알림 (위쪽 가운데, 창이 열려 있어도 보임)
    _cheer(html, big) {
      let c = this.root.querySelector('.tp-cheer');
      if (!c) { c = el('div', 'tp-cheer'); c.setAttribute('role', 'status'); this.root.appendChild(c); }
      c.innerHTML = html;
      c.classList.toggle('tp-cheer-big', !!big);
      c.classList.remove('tp-show'); void c.offsetWidth; c.classList.add('tp-show');
      clearTimeout(this._cheerT);
      this._cheerT = setTimeout(() => c.classList.remove('tp-show'), big ? 3000 : 2200);
    }

    // 버튼 둘레로 별가루가 튀는 효과
    _burst(target) {
      if (!target || this._calm()) return;
      const b = el('span', 'tp-burst');
      for (let i = 0; i < 10; i++) {
        const p = el('i');
        const a = (i / 10) * Math.PI * 2, r = 34 + (i % 3) * 10;
        p.style.setProperty('--dx', Math.cos(a) * r + 'px');
        p.style.setProperty('--dy', Math.sin(a) * r + 'px');
        p.style.background = ['#ffb020', '#18a058', '#9b59ff', '#3b82f6', '#ff5e7a'][i % 5];
        b.appendChild(p);
      }
      target.appendChild(b);
      setTimeout(() => b.remove(), 800);
    }

    // 답사를 모두 끝냈을 때 꽃가루
    _confetti() {
      if (this._calm()) return;
      const cv = el('canvas', 'tp-confetti');
      this.root.appendChild(cv);
      const W = cv.width = this.root.clientWidth, H = cv.height = this.root.clientHeight;
      const g = cv.getContext('2d');
      const cols = ['#ffb020', '#18a058', '#9b59ff', '#3b82f6', '#ff5e7a', '#ffffff'];
      const ps = Array.from({ length: Math.min(160, Math.round(W / 6)) }, () => ({
        x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.35,
        vx: (Math.random() - 0.5) * 14, vy: -6 - Math.random() * 10,
        w: 6 + Math.random() * 6, h: 4 + Math.random() * 4, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        c: cols[Math.floor(Math.random() * cols.length)]
      }));
      const t0 = performance.now();
      const step = (now) => {
        const k = (now - t0) / 1000;
        g.clearRect(0, 0, W, H);
        ps.forEach((p) => {
          p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
          g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.globalAlpha = Math.max(0, 1 - Math.max(0, k - 2) / 1);
          g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
        });
        if (k < 3) requestAnimationFrame(step); else cv.remove();
      };
      requestAnimationFrame(step);
    }

    _toast(msg) {
      let t = this.root.querySelector('.tp-toast');
      if (!t) { t = el('div', 'tp-toast'); this.root.appendChild(t); }
      t.textContent = msg;
      t.classList.add('tp-show');
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => t.classList.remove('tp-show'), 2600);
    }

    /* ---------- VR (카드보드식 좌우 화면) ---------- */
    enterVR() {
      if (this._vr) return;
      if (!this.viewer) { this._toast('VR은 360° 장면에서만 볼 수 있어요.'); return; }
      const vr = this._vr = { startedOri: false, dwell: null };
      this.root.classList.add('tp-vr');
      this._closeModal && this._closeModal();
      const layer = el('div', 'tp-vr-layer');
      layer.innerHTML = '<canvas class="tp-vr-right"></canvas><canvas class="tp-vr-over"></canvas>' +
        '<button class="tp-vr-exit">✕ VR 끝내기</button><div class="tp-vr-tip">휴대폰을 가로로 돌려 VR 안경에 끼워 주세요</div>';
      this.root.appendChild(layer);
      vr.layer = layer;
      vr.right = layer.querySelector('.tp-vr-right');
      vr.over = layer.querySelector('.tp-vr-over');
      layer.querySelector('.tp-vr-exit').onclick = () => this.exitVR();
      setTimeout(() => { const tip = layer.querySelector('.tp-vr-tip'); if (tip) tip.remove(); }, 4000);
      const fs = this.root.requestFullscreen || this.root.webkitRequestFullscreen;
      if (fs) { try { const p = fs.call(this.root); if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {}); } catch (e) { /* ignore */ } }
      vr.onFs = () => { if (this._vr && !(document.fullscreenElement || document.webkitFullscreenElement) && vr.wasFs) this.exitVR(); if (document.fullscreenElement || document.webkitFullscreenElement) vr.wasFs = true; };
      document.addEventListener('fullscreenchange', vr.onFs);
      document.addEventListener('webkitfullscreenchange', vr.onFs);
      this._vrSetupViewer();
      const loop = () => { if (this._vr !== vr) return; this._vrFrame(vr); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    }

    _vrSetupViewer() {
      const vr = this._vr, v = this.viewer;
      if (!vr || !v) return;
      setTimeout(() => { try { v.resize(); } catch (e) { /* ignore */ } }, 50);
      try { v.setHfov(90, false); } catch (e) { /* ignore */ }
      if (v.isOrientationSupported && v.isOrientationSupported() && !v.isOrientationActive()) { v.startOrientation(); vr.startedOri = true; }
    }

    exitVR() {
      const vr = this._vr;
      if (!vr) return;
      this._vr = null;
      document.removeEventListener('fullscreenchange', vr.onFs);
      document.removeEventListener('webkitfullscreenchange', vr.onFs);
      vr.layer.remove();
      this.root.classList.remove('tp-vr');
      if (this.viewer) {
        if (vr.startedOri) { try { this.viewer.stopOrientation(); } catch (e) { /* ignore */ } }
        try { this.viewer.setHfov(wideHfov(this.root), false); } catch (e) { /* ignore */ }
        setTimeout(() => { try { this.viewer.resize(); } catch (e) { /* ignore */ } }, 50);
      }
      try { screen.orientation.unlock(); } catch (e) { /* ignore */ }
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const ex = document.exitFullscreen || document.webkitExitFullscreen;
        try { ex && ex.call(document); } catch (e) { /* ignore */ }
      }
    }

    _vrFrame(vr) {
      const v = this.viewer;
      const W = this.root.clientWidth, H = this.root.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      const ew = W / 2;
      for (const c of [vr.right, vr.over]) {
        const cw = Math.round((c === vr.right ? ew : W) * dpr), ch = Math.round(H * dpr);
        if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      }
      const oc = vr.over.getContext('2d');
      oc.setTransform(dpr, 0, 0, dpr, 0, 0);
      oc.clearRect(0, 0, W, H);
      if (!v) return;
      // 왼쪽 눈(실제 화면)을 오른쪽 눈 캔버스에 그대로 복사
      const src = this.stage.querySelector('.pnlm-render-container canvas');
      if (src && src.width) { try { const rc = vr.right.getContext('2d'); rc.drawImage(src, 0, 0, vr.right.width, vr.right.height); } catch (e) { /* ignore */ } }
      let yaw, pitch, hfov, roll = 0;
      try { yaw = v.getYaw(); pitch = v.getPitch(); hfov = v.getHfov(); roll = (v.getConfig().roll || 0); } catch (e) { return; }
      const f = (ew / 2) / Math.tan(hfov * Math.PI / 360);
      const R = Math.PI / 180;
      const dir = (yy, pp) => [Math.cos(pp * R) * Math.sin(yy * R), Math.sin(pp * R), Math.cos(pp * R) * Math.cos(yy * R)];
      const proj = (yy, pp) => {
        const p = dir(yy, pp);
        const cy = Math.cos(-yaw * R), sy = Math.sin(-yaw * R);
        const x1 = p[0] * cy + p[2] * sy, z1 = -p[0] * sy + p[2] * cy, y1 = p[1];
        const cp = Math.cos(pitch * R), sp = Math.sin(pitch * R);
        const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp;
        if (z2 <= 0.05) return null;
        return [f * x1 / z2, -f * y2 / z2];
      };
      const center = dir(yaw, pitch);
      const s = this.scene();
      const targets = (s && s.hotspots || []).filter((h) => h.type === 'scene' && h.pitch != null && this.getScene(h.target));
      let gaze = null;
      targets.forEach((h) => {
        const d = dir(h.yaw, h.pitch);
        const ang = Math.acos(Math.max(-1, Math.min(1, d[0] * center[0] + d[1] * center[1] + d[2] * center[2]))) / R;
        if (ang < 7 && (!gaze || ang < gaze.ang)) gaze = { h, ang };
      });
      const now = performance.now();
      if (gaze) { if (!vr.dwell || vr.dwell.id !== gaze.h.id) vr.dwell = { id: gaze.h.id, t0: now }; }
      else vr.dwell = null;
      const prog = vr.dwell ? Math.min(1, (now - vr.dwell.t0) / 1800) : 0;
      // 두 눈에 같은 표시(장면 이동 버튼 + 가운데 조준점)
      for (let eye = 0; eye < 2; eye++) {
        const ox = eye * ew + ew / 2, oy = H / 2;
        oc.save();
        oc.beginPath(); oc.rect(eye * ew, 0, ew, H); oc.clip();
        oc.translate(ox, oy); oc.rotate(-roll * R);
        targets.forEach((h) => {
          const q = proj(h.yaw, h.pitch);
          if (!q) return;
          const on = vr.dwell && vr.dwell.id === h.id;
          oc.beginPath(); oc.arc(q[0], q[1], on ? 26 : 22, 0, Math.PI * 2);
          oc.fillStyle = on ? 'rgba(255,176,32,.95)' : 'rgba(255,176,32,.8)'; oc.fill();
          oc.lineWidth = 3; oc.strokeStyle = '#fff'; oc.stroke();
          oc.fillStyle = '#fff'; oc.beginPath(); oc.moveTo(q[0], q[1] - 11); oc.lineTo(q[0] - 9, q[1] + 2); oc.lineTo(q[0] - 3, q[1] + 2); oc.lineTo(q[0] - 3, q[1] + 11); oc.lineTo(q[0] + 3, q[1] + 11); oc.lineTo(q[0] + 3, q[1] + 2); oc.lineTo(q[0] + 9, q[1] + 2); oc.closePath(); oc.fill();
          const label = String(h.label || (this.getScene(h.target) || {}).title || '').split('\n')[0];
          if (label) {
            oc.font = '600 15px ' + getComputedStyle(this.root).fontFamily;
            const tw = oc.measureText(label).width + 14;
            oc.fillStyle = 'rgba(0,0,0,.65)'; oc.fillRect(q[0] - tw / 2, q[1] + 32, tw, 24);
            oc.fillStyle = '#fff'; oc.textAlign = 'center'; oc.textBaseline = 'middle'; oc.fillText(label, q[0], q[1] + 44);
          }
        });
        oc.restore();
        // 조준점과 진행 고리
        oc.beginPath(); oc.arc(ox, oy, 5, 0, Math.PI * 2); oc.fillStyle = 'rgba(255,255,255,.9)'; oc.fill();
        oc.lineWidth = 2; oc.strokeStyle = 'rgba(0,0,0,.5)'; oc.stroke();
        if (prog > 0) { oc.beginPath(); oc.arc(ox, oy, 16, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); oc.lineWidth = 4; oc.strokeStyle = '#ffb020'; oc.stroke(); }
      }
      if (prog >= 1 && vr.dwell) {
        const h = targets.find((x) => x.id === vr.dwell.id);
        vr.dwell = null;
        if (h) { if (!this.edit) this._markDone(h); this._walkTo(h.target); }
      }
    }


    /* ---------- 허브 배지 연동 ---------- */
    _hubOn() { return !this.edit && !!this.opts.hub && !!this._hubTour(); }
    _hubTour() { return this.opts.tourId || this.tour.id || ''; }
    _hubLabel(m) {
      const t = m.h.missionLabel || m.text || '';
      return String(t).replace(/\s+/g, ' ').trim().slice(0, 80);
    }
    _hubInit() {
      if (!this._hubOn()) return;
      // 로그인 전에 이 탭에서 끝낸 미션도 기록 대기열에 넣어 둠
      this.missions.forEach((m) => { if (this.done[m.h.id]) this._hubQueue(m); });
      this._hubFlush();
      // 다른 탭에서 허브에 로그인하고 돌아오면 다시 보내기
      const again = () => {
        if (this._progressUserChanged()) this.missions.forEach((m) => { if (this.done[m.h.id]) this._hubQueue(m); });
        this._renderMissions(); this._hubFlush();
      };
      window.addEventListener('focus', again);
      window.addEventListener('storage', (e) => { if (e.key === 'sj_hub_user') again(); });
    }
    _hubQueue(m) {
      const tid = this._hubTour();
      const pend = lsGet('tp-hub-pending');
      pend[tid] = pend[tid] || {};
      pend[tid][missionKey(m.h, m.scene)] = this._hubLabel(m);
      lsSet('tp-hub-pending', pend);
    }
    _hubRecord(h) {
      if (!this._hubOn()) return;
      const m = this.missions.find((x) => x.h === h);
      if (!m) return;
      this._hubQueue(m);
      this._hubFlush();
    }
    _hubPost(body) {
      return fetch(HUB.api, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body)
      }).then((r) => r.json());
    }
    async _hubFlush() {
      if (!this._hubOn()) return;
      if (this._hubBusy) { this._hubAgain = true; return; }
      const u = hubUser();
      if (!u) return;
      if (this._hubExpired && this._hubExpired === (u.token || u.pw || '')) return; // 같은 만료 토큰으로는 다시 안 보냄
      this._hubExpired = null;
      this._hubBusy = true;
      try {
        const tid = this._hubTour();
        const keys = this.missions.map((m) => missionKey(m.h, m.scene));
        for (;;) {
          const pendAll = lsGet('tp-hub-pending');
          const pend = pendAll[tid] || {};
          const sentAll = lsGet('tp-hub-sent');
          const mine = (sentAll[u.id] = sentAll[u.id] || {});
          const sent = (mine[tid] = mine[tid] || {});
          const todo = Object.keys(pend).filter((k) => !sent[k]);
          // 이미 보낸 것만 대기열에 남아 있으면 정리
          Object.keys(pend).forEach((k) => { if (sent[k]) delete pend[k]; });
          pendAll[tid] = pend; lsSet('tp-hub-pending', pendAll);
          if (!todo.length) break;
          const k = todo[0];
          const have = new Set(Object.keys(sent).concat(Object.keys(pend)));
          const allDone = keys.length > 0 && keys.every((x) => have.has(x));
          let res = null;
          try {
            res = await this._hubPost(Object.assign({ action: 'mission' }, u.token ? { token: u.token } : { id: u.id, pw: u.pw }, { tour: tid, mission: k, label: pend[k] || k, done: allDone && todo.length === 1 }));
          } catch (e) { res = null; }
          if (res && !res.ok && res.code === 'auth') {
            // 토큰 만료·오류 → 기록은 남겨 두고 허브 로그인 안내 (다시 로그인하면 이어서 보냄)
            this._hubExpired = u.token || u.pw || '';
            this._renderMissions();
            this._toast(res.error || '로그인이 만료됐어요. 허브에서 다시 로그인해 주세요.');
            break;
          }
          if (!res || !res.ok) {
            this._toast(res && res.error ? '허브 기록 실패: ' + res.error : '허브에 미션 기록을 보내지 못했어요. 다음에 답사를 열면 다시 보낼게요.');
            break;
          }
          const s2 = lsGet('tp-hub-sent');
          s2[u.id] = s2[u.id] || {}; s2[u.id][tid] = s2[u.id][tid] || {}; s2[u.id][tid][k] = 1;
          lsSet('tp-hub-sent', s2);
          const p2 = lsGet('tp-hub-pending');
          if (p2[tid]) { delete p2[tid][k]; lsSet('tp-hub-pending', p2); }
          if (allDone && todo.length === 1) this._toast('🏅 허브 배지함에 이 장소의 배지가 기록됐어요!');
        }
      } finally {
        this._hubBusy = false;
        if (this._hubAgain) { this._hubAgain = false; this._hubFlush(); }
      }
    }
    _hubLine(finish) {
      if (!this._hubOn()) return '';
      const u = hubUser();
      if (u && this._hubExpired && this._hubExpired === (u.token || u.pw || '')) {
        return '<div class="tp-hub' + (finish ? ' tp-hub-fin' : '') + '">🏅 로그인이 만료됐어요. 허브에서 다시 로그인하면 배지 기록을 이어서 보내요. ' +
          '<a href="' + HUB.home + '" target="_blank" rel="noopener">허브로 가기</a></div>';
      }
      if (!u) {
        return '<div class="tp-hub' + (finish ? ' tp-hub-fin' : '') + '">🏅 허브에서 로그인하면 배지를 받을 수 있어요. ' +
          '<a href="' + HUB.home + '" target="_blank" rel="noopener">허브로 가기</a></div>';
      }
      return '<div class="tp-hub tp-hub-in' + (finish ? ' tp-hub-fin' : '') + '">🏅 <b>' + esc(u.name || u.id) + '</b>님, ' +
        (finish ? '허브 배지함을 확인해 보세요!' : '미션을 끝내면 허브 배지함에 기록돼요.') + '</div>';
    }

    /* ---------- 답사 미션 ---------- */
    _markDone(h) {
      if (!h.mission || this.done[h.id]) return;
      this.done[h.id] = true;
      const d = this._hsEls && this._hsEls[h.id];
      if (d) d.classList.add('tp-done');
      this._save();
      this._hubRecord(h);
      this._renderMissions();
      const total = this.missions.length, n = this.missions.filter((m) => this.done[m.h.id]).length;
      if (n < total) {
        const half = n === Math.ceil(total / 2) && total >= 6;
        if (h.type !== 'quiz') this._sfx(half ? 'half' : 'mission');
        else if (half) setTimeout(() => this._sfx('half'), 350);
        this._cheer(half
          ? '🎉 <b>절반 왔어요!</b> 미션 <b class="tp-num">' + n + ' / ' + total + '</b>'
          : '✓ <b>미션 완료</b> <b class="tp-num">' + n + ' / ' + total + '</b><small>' + (total - n) + '개 남았어요</small>', half);
        const bm = this.ui && this.ui.bMission;
        if (bm && !this._calm()) { bm.classList.remove('tp-bump'); void bm.offsetWidth; bm.classList.add('tp-bump'); }
      }
      if (n === total) {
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
      this.ui.bMission.innerHTML = '미션 <b class="tp-num">' + n + '/' + total + (all ? ' ✓' : '') + '</b>';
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
      html += '</div>' + this._hubLine() + (all ? '<button class="tp-ms-finish">답사 완료 화면 보기</button>' : '') +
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
      if (this.tour.noThumbs && this.sceneId !== m.scene.id) {
        this._toast("이 미션은 '" + (m.scene.title || '다른 장소') + "'에서 할 수 있어요. 직접 찾아가 보세요!");
        return;
      }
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
      const fresh = this._pendingFinish; // 마지막 미션을 막 끝낸 경우에만 축하 효과
      this._pendingFinish = false;
      const total = this.missions.length;
      const first = Object.values(this.quiz).filter((q) => q.ok && q.firstOk).length;
      const now = new Date();
      const pad = (x) => String(x).padStart(2, '0');
      const when = now.getFullYear() + '. ' + (now.getMonth() + 1) + '. ' + now.getDate() + '. ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
      let name = '';
      try { name = sessionStorage.getItem('tp-name') || ''; } catch (e) { /* ignore */ }
      const hu = hubUser();
      if (!name && hu && !this.edit) name = (hu.id ? hu.id + ' ' : '') + (hu.name || '');
      const rec = { total, first, quizTotal: this.quizTotal, when };
      const body = this._openModal(
        '<div class="tp-finish"><div class="tp-finish-badge">✓</div><h2>답사 완료!</h2>' +
        '<div class="tp-finish-tour">' + esc(this.tour.title || '') + '</div>' +
        '<div class="tp-finish-place" hidden></div>' +
        '<input class="tp-finish-name" type="text" placeholder="학번과 이름을 적어 주세요" value="' + esc(name) + '">' +
        '<dl><dt>미션</dt><dd>' + total + ' / ' + total + '</dd>' +
        (this.quizTotal ? '<dt>퀴즈 한 번에 정답</dt><dd>' + first + ' / ' + this.quizTotal + '</dd>' : '') +
        '<dt>완료 시각</dt><dd>' + when + '</dd></dl>' +
        '<button type="button" class="tp-finish-save">🖼️ 이미지로 저장</button>' +
        '<p class="tp-finish-note">학번과 이름을 적고 [이미지로 저장]을 누르면 답사 기록이 사진으로 저장돼요.</p>' +
        '<div class="tp-finish-preview" hidden></div>' + this._hubLine(true) + '</div>');
      const inp = body.querySelector('.tp-finish-name');
      inp.oninput = () => {
        inp.classList.remove('tp-need');
        try { sessionStorage.setItem('tp-name', inp.value); } catch (e) { /* ignore */ }
      };
      // 처음 완료했을 때만 축하 (완료 화면을 다시 열 때는 조용히)
      if (fresh && !this.edit) {
        this._sfx('finish');
        this._confetti();
        body.querySelector('.tp-finish').classList.add('tp-finish-new');
      }
      // 장소 배지 (tours/index.json 의 badge)
      this._loadBadge().then((b) => {
        const el = body.querySelector('.tp-finish-place');
        if (!b || !el) return;
        el.innerHTML = this._medalHtml(b, 'tp-finish-medal') +
          '<span><small>장소 배지 획득</small><b>' + esc(b.name || '') + '</b></span>';
        el.hidden = false;
      });
      const btn = body.querySelector('.tp-finish-save');
      btn.onclick = async () => {
        const who = inp.value.trim();
        if (!who) { inp.classList.add('tp-need'); inp.focus(); this._toast('학번과 이름을 먼저 적어 주세요.'); return; }
        btn.disabled = true; btn.textContent = '만드는 중…';
        try {
          const badge = await this._loadBadge();
          const blob = await this._finishImage(who, rec, badge);
          const file = ('답사완료_' + (this.tour.title || '답사') + '_' + who).replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_') + '.png';
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
          // 휴대폰에서는 다운로드가 안 보일 수 있어 미리보기도 함께 보여 줌 (길게 눌러 저장)
          const pv = body.querySelector('.tp-finish-preview');
          pv.innerHTML = '<img alt="답사 완료 기록 이미지" src="' + url + '"><small>저장이 안 되면 사진을 길게 눌러 저장하세요.</small>';
          pv.hidden = false;
          this._toast('답사 기록 이미지를 저장했어요.');
        } catch (e) {
          this._toast('이미지를 만들지 못했어요. 화면을 캡처해 주세요.');
        }
        btn.disabled = false; btn.textContent = '🖼️ 이미지로 저장';
      };
    }

    // 배지 그림 (badge.img 가 있으면 그림, 없으면 색 동그라미 + 이모지)
    // 그림 파일: badge.img, 없으면 assets/badges/투어폴더이름.webp — 그림을 못 불러오면 이모지로 바뀜
    _badgeImg(b) { return b.img || ('assets/badges/' + (this.opts.tourId || this.tour.id) + '.webp'); }
    _medalHtml(b, cls) {
      const emoji = '<span class="' + cls + '" style="background:' + esc(b.color || '#22c07a') + '">' + esc(b.icon || '🏅') + '</span>';
      return '<span class="' + cls + ' tp-medal-img"><img src="' + esc(this._badgeImg(b)) + '" alt="" draggable="false"' +
        ' onerror="this.parentNode.outerHTML=this.dataset.fb" data-fb="' + esc(emoji) + '"></span>';
    }

    _loadBadge() {
      if (this._badgeP) return this._badgeP;
      const id = this.opts.tourId || this.tour.id;
      const base = this.opts.indexUrl || 'tours/index.json';
      this._badgeP = (this.tour.badge ? Promise.resolve(this.tour.badge) : fetch(base, { cache: 'no-cache' })
        .then((r) => r.json())
        .then((L) => { const x = (L || []).find((t) => t.id === id); return x && x.badge ? x.badge : null; }))
        .catch(() => null);
      return this._badgeP;
    }

    _thumbUrl() {
      const sc = this.tour.scenes.find((x) => x.id === this.tour.firstScene) || this.tour.scenes[0];
      if (!sc) return '';
      const p = sc.thumb || sc.panoramaSmall || '';
      return this.opts.resolve ? this.opts.resolve(p) : p;
    }

    // 완료 카드를 PNG로 그리기 (1080×1350)
    async _finishImage(who, rec, badge) {
      const W = 1080, H = 1350;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d');
      const F = "'GeoPretendard', 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
      try { await Promise.all([document.fonts.load('700 40px GeoPretendard'), document.fonts.load('400 40px GeoPretendard')]); } catch (e) { /* ignore */ }
      const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
      const fit = (txt, max, size, weight) => { let s = size; do { g.font = weight + ' ' + s + 'px ' + F; s -= 2; } while (g.measureText(txt).width > max && s > 20); };
      // 배경
      g.fillStyle = '#0f1a20'; g.fillRect(0, 0, W, H);
      // 위쪽 사진
      const img = await new Promise((res) => { const u = this._thumbUrl(); if (!u) return res(null); const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = u; });
      const top = 430;
      if (img) {
        const s = Math.max(W / img.width, top / img.height), iw = img.width * s, ih = img.height * s;
        g.drawImage(img, (W - iw) / 2, (top - ih) / 2, iw, ih);
      } else { g.fillStyle = '#23414d'; g.fillRect(0, 0, W, top); }
      const gr = g.createLinearGradient(0, top - 220, 0, top); gr.addColorStop(0, 'rgba(15,26,32,0)'); gr.addColorStop(1, 'rgba(15,26,32,1)');
      g.fillStyle = gr; g.fillRect(0, top - 220, W, 220);
      // 카드
      const cx = 70, cy = 300, cw = W - 140, ch = 960;
      g.fillStyle = '#ffffff'; rr(cx, cy, cw, ch, 36); g.fill();
      // 체크 표시
      g.fillStyle = '#22c07a'; g.beginPath(); g.arc(W / 2, cy, 70, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#ffffff'; g.lineWidth = 18; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(W / 2 - 30, cy + 2); g.lineTo(W / 2 - 6, cy + 26); g.lineTo(W / 2 + 34, cy - 22); g.stroke();
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.fillStyle = '#16202a'; g.font = '700 64px ' + F; g.fillText('답사 완료!', W / 2, cy + 150);
      g.fillStyle = '#5b6672'; fit(this.tour.title || '', cw - 80, 38, '700'); g.fillText(this.tour.title || '', W / 2, cy + 210);
      // 학번·이름
      g.fillStyle = '#eefaf4'; rr(cx + 60, cy + 250, cw - 120, 120, 24); g.fill();
      g.strokeStyle = '#22c07a'; g.lineWidth = 4; rr(cx + 60, cy + 250, cw - 120, 120, 24); g.stroke();
      g.fillStyle = '#0f3b28'; fit(who, cw - 180, 56, '700'); g.fillText(who, W / 2, cy + 330);
      // 배지
      let y = cy + 430;
      if (badge) {
        const bimg = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = this._badgeImg(badge); });
        if (bimg) {
          const bh = 160, bw = bimg.width * bh / bimg.height;
          g.drawImage(bimg, W / 2 - bw / 2, y - 14, bw, bh);
        } else {
          g.fillStyle = badge.color || '#22c07a'; g.beginPath(); g.arc(W / 2, y + 70, 70, 0, Math.PI * 2); g.fill();
          g.font = '72px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
          g.fillText(badge.icon || '🏅', W / 2, y + 74); g.textBaseline = 'alphabetic';
        }
        g.fillStyle = '#7a8591'; g.font = '400 30px ' + F; g.fillText('장소 배지 획득', W / 2, y + 190);
        g.fillStyle = '#16202a'; fit(badge.name || '', cw - 120, 44, '700'); g.fillText(badge.name || '', W / 2, y + 245);
        y += 300;
      } else y += 40;
      // 기록
      const rows = [['미션', rec.total + ' / ' + rec.total]];
      if (rec.quizTotal) rows.push(['퀴즈 한 번에 정답', rec.first + ' / ' + rec.quizTotal]);
      rows.push(['완료 시각', rec.when]);
      g.strokeStyle = '#e6eaee'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx + 80, y); g.lineTo(cx + cw - 80, y); g.stroke();
      y += 60;
      rows.forEach(([k, v]) => {
        g.textAlign = 'right'; g.fillStyle = '#5b6672'; g.font = '400 34px ' + F; g.fillText(k, W / 2 - 20, y);
        g.textAlign = 'left'; g.fillStyle = '#16202a'; g.font = '700 34px ' + F; g.fillText(v, W / 2 + 20, y);
        y += 56;
      });
      g.textAlign = 'center'; g.fillStyle = '#9aa4ae'; g.font = '400 26px ' + F;
      g.fillText("SJ's EarthScience · 360° 가상 지질 답사", W / 2, H - 40);
      return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('blob'))), 'image/png'));
    }

    /* ---------- 진행 기록 저장 ----------
       - 허브에 로그인한 학생: 이 기기에 학번별로 저장(localStorage) → 탭을 닫거나 다음 날 열어도 이어서 해요.
       - 로그인하지 않았을 때: 지금 탭에만 저장(sessionStorage) → 공용 컴퓨터에서 다음 학생에게 남지 않아요. */
    _storeKey() { return this.opts.persist && !this.edit ? 'tp-progress-' + (this.tour.id || 'tour') : null; }
    _userKey() {
      const k = this._storeKey(), u = hubUser();
      return k && u ? k + '@' + u.id : null;
    }
    _readStore(st, key) {
      try { const d = JSON.parse(st.getItem(key) || 'null'); return d && typeof d === 'object' ? d : null; } catch (e) { return null; }
    }
    // 두 기록 합치기: 끝낸 미션은 모두, 퀴즈는 맞힌 쪽(둘 다 맞혔으면 한 번에 맞힌 쪽)을 남김
    _mergeProgress(list) {
      const done = {}, quiz = {};
      list.forEach((d) => {
        if (!d) return;
        Object.keys(d.done || {}).forEach((k) => { if (d.done[k]) done[k] = true; });
        Object.keys(d.quiz || {}).forEach((k) => {
          const a = quiz[k], b = d.quiz[k];
          if (!b) return;
          if (!a || (b.ok && !a.ok) || (b.ok && a.ok && b.firstOk && !a.firstOk)) quiz[k] = b;
        });
      });
      return { done, quiz };
    }
    _restore() {
      const k = this._storeKey();
      if (!k) return;
      const uk = this._userKey();
      this._progUser = uk;
      const m = this._mergeProgress([uk ? this._readStore(localStorage, uk) : null, this._readStore(sessionStorage, k)]);
      this.done = m.done; this.quiz = m.quiz;
    }
    // 이 탭에서 허브 로그인 상태가 바뀌었을 때 (다른 탭에서 로그인·로그아웃하고 돌아옴)
    _progressUserChanged() {
      const k = this._storeKey();
      if (!k) return false;
      const uk = this._userKey();
      if (uk === this._progUser) return false;
      const wasGuest = !this._progUser;
      this._progUser = uk;
      if (uk) {
        // 로그인 전(손님)으로 한 기록은 그 학생 기록에 합치고, 다른 학생 기록은 섞지 않음
        const m = this._mergeProgress([this._readStore(localStorage, uk), wasGuest ? { done: this.done, quiz: this.quiz } : null]);
        this.done = m.done; this.quiz = m.quiz;
      } else {
        this.done = {}; this.quiz = {};   // 로그아웃: 앞 학생 기록을 화면에서 지움
      }
      this._save();
      this._updateScore();
      this._renderMissions();
      this.refreshHotspots();
      return true;
    }
    _save() {
      const k = this._storeKey();
      if (!k) return;
      const data = JSON.stringify({ done: this.done, quiz: this.quiz, at: Date.now() });
      try { sessionStorage.setItem(k, data); } catch (e) { /* ignore */ }
      const uk = this._userKey();
      if (uk && uk === this._progUser) { try { localStorage.setItem(uk, data); } catch (e) { /* ignore */ } }
    }

    _updateScore() {
      if (!this.ui || !this.ui.score) return;
      if (!this.quizTotal) { this.ui.score.hidden = true; return; }
      const ok = Object.values(this.quiz).filter((q) => q.ok).length;
      this.ui.score.hidden = false;
      this.ui.score.innerHTML = '퀴즈<span class="tp-sm-hide"> 정답</span> <b class="tp-num">' + ok + '/' + this.quizTotal + (ok < this.quizTotal ? '' : ' ✓') + '</b>';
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
