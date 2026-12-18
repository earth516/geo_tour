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
 *                  pitch, yaw  (360° 장면)  또는  x, y (평면 장면, 0~1),
 *                  label, ...종류별 값 }]
 *   }]
 * }
 */
(function (global) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl2br = (s) => esc(s).replace(/\n/g, '<br>');
  const r2 = (n) => Math.round(n * 100) / 100;
  const r4 = (n) => Math.round(n * 10000) / 10000;

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  const ICONS = {
    scene: '<svg viewBox="0 0 24 24"><path d="M12 4l-1.4 1.4 5.6 5.6H4v2h12.2l-5.6 5.6L12 20l8-8z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><path d="M11 10h2v8h-2zm0-4h2v2h-2z"/></svg>',
    quiz: '<span>?</span>',
    link: '<svg viewBox="0 0 24 24"><path d="M14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3zM5 5h5V3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-5h-2v5H5z"/></svg>'
  };

  function buildHotspotEl(h, resolve) {
    if (h.type === 'panel') {
      const box = el('div', 'tp-panel' + (h.image ? ' tp-panel-img' : ' tp-panel-txt'));
      box.style.width = (h.width || 320) + 'px';
      if (h.image) {
        const img = el('img');
        img.src = resolve(h.image);
        img.alt = h.label || '';
        img.draggable = false;
        box.appendChild(img);
      } else {
        box.innerHTML = nl2br(h.text || '');
      }
      return box;
    }
    const wrap = el('div', 'tp-marker tp-marker-' + h.type);
    wrap.appendChild(el('div', 'tp-marker-icon', ICONS[h.type] || ''));
    if (h.label) wrap.appendChild(el('div', 'tp-marker-label', nl2br(h.label)));
    return wrap;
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
      else this._renderPano(holder, s, Object.assign({}, s.view || {}, view || {}));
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
        maxHfov: 120,
        showFullscreenCtrl: false,
        showZoomCtrl: true,
        compass: false,
        crossOrigin: 'anonymous',
        strings: PANNELLUM_STRINGS,
        hotSpots: this._panoHotspots(s)
      });
      this.viewer.on('error', (msg) => console.warn('[TourPlayer]', msg));
    }

    _panoHotspots(s) {
      return (s.hotspots || []).filter((h) => h.pitch != null && h.yaw != null).map((h) => ({
        id: h.id,
        pitch: h.pitch,
        yaw: h.yaw,
        scale: h.type === 'panel',
        cssClass: 'tp-hs tp-hs-' + h.type + (this.selectedId === h.id ? ' tp-selected' : ''),
        createTooltipFunc: (div) => { div.appendChild(buildHotspotEl(h, this.resolve)); },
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
      (s.hotspots || []).filter((h) => h.x != null && h.y != null).forEach((h) => {
        const d = el('div', 'tp-hs tp-hs-' + h.type + ' tp-flat-hs' + (this.selectedId === h.id ? ' tp-selected' : ''));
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
        (this.opts.homeUrl ? '<a class="tp-btn tp-b-home" title="가상 투어 목록으로">⌂ 목록</a>' : '') +
        '<div class="tp-titles"><div class="tp-tour-title"></div><div class="tp-scene-title"></div></div>' +
        '<div class="tp-tools">' +
        '<span class="tp-quiz-score" hidden></span>' +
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
      top.querySelector('.tp-b-thumbs').onclick = () => this.root.classList.toggle('tp-hide-thumbs');
      if (window.innerWidth < 700) this.root.classList.add('tp-hide-thumbs');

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
        if (window.innerWidth < 700) this.root.classList.add('tp-hide-map');
      }

      // 퀴즈 점수
      this.quizTotal = (t.scenes || []).reduce((n, s) => n + (s.hotspots || []).filter((h) => h.type === 'quiz').length, 0);
      this._updateScore();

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
    _closeModal() { if (this.ui && this.ui.modal) this.ui.modal.hidden = true; }

    _openInfo(h) {
      const body = this._openModal(
        (h.image ? '<img class="tp-card-img" src="' + esc(this.resolve(h.image)) + '" alt="">' : '') +
        (h.title ? '<h2>' + esc(h.title) + '</h2>' : '') +
        (h.text ? '<div class="tp-card-text">' + nl2br(h.text) + '</div>' : ''));
      const img = body.querySelector('.tp-card-img');
      if (img) img.onclick = () => this._openModal('<img class="tp-lightbox" src="' + esc(img.src) + '" alt="">', 'tp-modal-wide');
    }

    _openQuiz(h) {
      const st = this.quiz[h.id];
      const choices = (h.choices || []).map((c, i) => ({ c, i })).filter((o) => String(o.c).trim() !== '');
      const body = this._openModal(
        '<div class="tp-quiz-tag">퀴즈</div><h2>' + nl2br(h.question || '') + '</h2>' +
        '<div class="tp-choices">' + choices.map((o, k) =>
          '<button class="tp-choice" data-i="' + o.i + '"><b>' + (k + 1) + '</b> ' + esc(o.c) + '</button>').join('') + '</div>' +
        '<div class="tp-quiz-result" hidden></div>');
      const show = (picked) => {
        const ok = picked === Number(h.answer);
        body.querySelectorAll('.tp-choice').forEach((b) => {
          const i = Number(b.dataset.i);
          b.disabled = true;
          if (i === Number(h.answer)) b.classList.add('tp-correct');
          else if (i === picked) b.classList.add('tp-wrong');
        });
        const res = body.querySelector('.tp-quiz-result');
        res.hidden = false;
        res.innerHTML = '<b>' + (ok ? '정답이에요!' : '아쉬워요. 정답을 확인해 보세요.') + '</b>' +
          (h.explanation ? '<div>' + nl2br(h.explanation) + '</div>' : '');
        res.className = 'tp-quiz-result ' + (ok ? 'tp-ok' : 'tp-no');
      };
      if (st) show(st.picked);
      body.querySelectorAll('.tp-choice').forEach((b) => {
        b.onclick = () => {
          const picked = Number(b.dataset.i);
          this.quiz[h.id] = { picked, ok: picked === Number(h.answer) };
          show(picked);
          this._updateScore();
        };
      });
    }

    _updateScore() {
      if (!this.ui || !this.ui.score) return;
      if (!this.quizTotal) { this.ui.score.hidden = true; return; }
      const done = Object.keys(this.quiz).length;
      const ok = Object.values(this.quiz).filter((q) => q.ok).length;
      this.ui.score.hidden = false;
      this.ui.score.textContent = '퀴즈 정답 ' + ok + '/' + this.quizTotal + (done < this.quizTotal ? '' : ' ✓');
    }
  }

  TourPlayer.esc = esc;
  TourPlayer.nl2br = nl2br;
  TourPlayer.buildHotspotEl = buildHotspotEl;
  global.TourPlayer = TourPlayer;
})(window);
