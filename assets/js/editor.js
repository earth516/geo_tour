/* 가상 답사 편집기 */
(function () {
  'use strict';
  if (window.EDITOR_LOCKED) return; // 교사 계정이 아니면 편집기를 열지 않음 (editor.html 참고)

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = TourPlayer.esc;
  const uid = () => Math.random().toString(36).slice(2, 8);

  const TYPE_NAME = { scene: '장면 이동', info: '정보 카드', quiz: '퀴즈', link: '링크', panel: '패널' };
  const TYPE_ICON = { scene: '➜', info: 'i', quiz: '?', link: '↗', panel: '▣' };

  const S = {
    tour: null,
    files: new Map(),   // 경로 → Blob (편집기에서 새로 올린 파일)
    urls: new Map(),    // 경로 → objectURL
    baseUrl: '',        // 사이트에서 불러온 투어의 폴더 주소
    sceneId: null,
    hsId: null,
    addMode: null,      // { type, preset }
    repickId: null,
    player: null,
    dirty: new Set()    // PC 폴더에 아직 안 쓴(새로 올리거나 바꾼) 파일 경로
  };

  /* ============ 저장소 (IndexedDB: 작업 자동 저장) ============ */
  const DB = {
    _db: null,
    open() {
      if (this._db) return Promise.resolve(this._db);
      return new Promise((res, rej) => {
        const r = indexedDB.open('vtour-editor', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { this._db = r.result; res(r.result); };
        r.onerror = () => rej(r.error);
      });
    },
    async tx(mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', mode);
        const out = fn(t.objectStore('kv'));
        t.oncomplete = () => res(out && out.result);
        t.onerror = () => rej(t.error);
      });
    },
    put(k, v) { return this.tx('readwrite', (s) => s.put(v, k)); },
    get(k) { return this.tx('readonly', (s) => s.get(k)); },
    clear() { return this.tx('readwrite', (s) => s.clear()); }
  };

  let saveTimer = null;
  async function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!S.tour) return;
    try {
      await DB.put('draft', { tour: S.tour, baseUrl: S.baseUrl, paths: Array.from(S.files.keys()), dirty: Array.from(S.dirty), sceneId: S.sceneId, savedAt: Date.now() });
      setStatus('자동 저장됨 ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }));
    } catch (e) {
      setStatus('자동 저장 실패: ' + e.message);
    }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 600);
  }

  /* ============ 파일 경로 ============ */
  function resolve(p) {
    if (!p) return '';
    if (/^(https?:|data:|blob:)/.test(p)) return p;
    if (S.files.has(p)) {
      if (!S.urls.has(p)) S.urls.set(p, URL.createObjectURL(S.files.get(p)));
      return S.urls.get(p);
    }
    return S.baseUrl + p;
  }
  function putFile(path, blob) {
    if (S.urls.has(path)) { URL.revokeObjectURL(S.urls.get(path)); S.urls.delete(path); }
    S.files.set(path, blob);
    S.dirty.add(path);
    DB.put('file:' + path, blob).catch(() => {});
  }
  function resetFiles() {
    S.urls.forEach((u) => URL.revokeObjectURL(u));
    S.urls.clear();
    S.files.clear();
    S.dirty.clear();
  }
  function extOf(blob, fallback) {
    const t = (blob.type || '').toLowerCase();
    if (t.includes('png')) return 'png';
    if (t.includes('jpeg') || t.includes('jpg')) return 'jpg';
    if (t.includes('webp')) return 'webp';
    if (t.includes('mpeg') || t.includes('mp3')) return 'mp3';
    if (t.includes('ogg')) return 'ogg';
    if (t.includes('wav')) return 'wav';
    if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
    return fallback;
  }
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', json: 'application/json' };

  /* ============ 이미지 처리 ============ */
  function maxWidth() { return Number(localStorage.getItem('vtour-maxw') || 8192); }

  async function processImage(file, maxW, keepPng) {
    const bmp = await createImageBitmap(file);
    const w = bmp.width, h = bmp.height;
    const isJpg = /jpe?g/i.test(file.type);
    const isPng = /png/i.test(file.type);
    if (w <= maxW && (isJpg || (keepPng && isPng))) { bmp.close(); return { blob: file, w, h }; }
    const s = Math.min(1, maxW / w);
    const W = Math.round(w * s), H = Math.round(h * s);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, W, H);
    bmp.close();
    const type = keepPng && isPng ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((r) => c.toBlob(r, type, 0.88));
    return { blob, w: W, h: H };
  }

  // 휴대폰용 가벼운 360° 사진 (가로 6144px). 휴대폰에서는 이 사진을, PC에서는 원래 사진을 보여 줘요.
  const SMALL_W = 6144;
  async function makeSmall(file, path) {
    setStatus('휴대폰용 가벼운 사진 만드는 중…');
    const { blob } = await processImage(file, SMALL_W, false);
    putFile(path, blob);
    return path;
  }

  async function makeThumb(blob, type) {
    const bmp = await createImageBitmap(blob);
    const W = 400, H = 240;
    let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
    if (type === 'pano') { sx = bmp.width * 0.25; sw = bmp.width * 0.5; sy = bmp.height * 0.2; sh = bmp.height * 0.6; }
    const r = Math.max(W / sw, H / sh);
    const cw = W / r, ch = H / r;
    sx += (sw - cw) / 2; sy += (sh - ch) / 2;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, sx, sy, cw, ch, 0, 0, W, H);
    bmp.close();
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.8));
  }

  /* ============ 상태 표시 ============ */
  function setStatus(t) { $('#status').textContent = t || ''; }

  /* ============ 투어 만들기/불러오기 ============ */
  function blankTour() {
    return { version: 1, id: 'new-tour', title: '새 가상 답사', description: '', firstScene: null, bgm: '', map: { image: '' }, scenes: [] };
  }

  function normalize(t) {
    t.scenes = t.scenes || [];
    t.map = t.map || { image: '' };
    t.scenes.forEach((s) => { s.type = s.type || 'pano'; s.hotspots = s.hotspots || []; });
    return t;
  }

  async function setTour(tour, baseUrl, keepFiles) {
    if (!keepFiles) resetFiles();
    S.tour = normalize(tour);
    S.baseUrl = baseUrl || '';
    S.hsId = null;
    S.addMode = null;
    S.repickId = null;
    S.sceneId = null;
    if (S.player) S.player.sceneId = null;
    renderAll();
    const first = S.tour.scenes.find((s) => s.id === S.tour.firstScene) || S.tour.scenes[0];
    selectScene(first ? first.id : null);
  }

  async function newTour() {
    if (S.tour && S.tour.scenes.length && !confirm('지금 작업 중인 투어를 닫고 새로 만들까요?\n(내보내지 않은 내용은 사라져요)')) return;
    await DB.clear();
    await setTour(blankTour(), '');
    $('#secTour').open = true;
    scheduleSave();
  }

  async function restoreDraft(d) {
    resetFiles();
    for (const p of d.paths || []) {
      const b = await DB.get('file:' + p);
      if (b) S.files.set(p, b);
    }
    await setTour(d.tour, d.baseUrl, true);
    S.dirty = new Set(d.dirty || []);
    if (d.sceneId && getScene(d.sceneId)) selectScene(d.sceneId);
    setStatus('저장된 작업을 불러왔어요.');
  }

  function openDialog() {
    modal('<h2>투어 불러오기</h2>' +
      '<div class="ed-choicebox">' +
      (HAS_FS ? '<button id="oRepo"><b>💻 PC 폴더(저장소)에서 열기 — 추천</b><span>내 컴퓨터의 geo_tour 폴더에 있는 최신 투어를 엽니다. 처음 한 번만 폴더를 골라요.</span></button>' : '') +
      '<button id="oSite"><b>이 사이트에 올라가 있는 투어 고치기</b><span>tours 폴더에 있는 투어 목록에서 고릅니다.</span></button>' +
      '<label class="ed-filebtn ed-ghost" style="padding:12px 14px"><b style="display:block;font-size:15px">내보낸 zip 파일 열기</b><span class="ed-muted">편집기에서 내보낸 zip을 다시 엽니다.</span><input type="file" id="oZip" accept=".zip" hidden></label>' +
      '</div><div id="siteList" style="margin-top:12px"></div>');
    $('#oSite').onclick = async () => {
      const box = $('#siteList');
      box.innerHTML = '<span class="ed-muted">목록을 불러오는 중…</span>';
      try {
        const list = await (await fetch('tours/index.json', { cache: 'no-cache' })).json();
        box.innerHTML = '<div class="ed-choicebox">' + list.map((t) =>
          '<button data-id="' + esc(t.id) + '"><b>' + esc(t.title) + '</b><span>tours/' + esc(t.id) + '</span></button>').join('') + '</div>';
        $$('button[data-id]', box).forEach((b) => b.onclick = () => loadFromSite(b.dataset.id));
      } catch (e) {
        box.innerHTML = '<span class="ed-muted">tours/index.json을 불러오지 못했어요. (내 컴퓨터에서 파일을 바로 열면 안 되고, 웹 서버나 GitHub Pages에서 열어야 해요)</span>';
      }
    };
    $('#oZip').onchange = (e) => { if (e.target.files[0]) loadZip(e.target.files[0]); };
    if ($('#oRepo')) $('#oRepo').onclick = () => openFromRepo(false);
  }

  async function loadFromSite(id) {
    if (S.tour && S.tour.scenes.length && !confirm('지금 작업 중인 투어를 닫고 불러올까요?')) return;
    try {
      const base = 'tours/' + id + '/';
      const tour = await (await fetch(base + 'tour.json', { cache: 'no-cache' })).json();
      tour.id = tour.id || id;
      await DB.clear();
      await setTour(tour, base);
      closeModal();
      scheduleSave();
      setStatus('"' + tour.title + '"을(를) 불러왔어요.');
    } catch (e) {
      alert('투어를 불러오지 못했어요: ' + e.message);
    }
  }

  async function loadZip(file) {
    if (S.tour && S.tour.scenes.length && !confirm('지금 작업 중인 투어를 닫고 zip을 열까요?')) return;
    try {
      setStatus('zip 여는 중…');
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter((f) => !f.dir);
      const tj = entries.filter((f) => /(^|\/)tour\.json$/.test(f.name)).sort((a, b) => a.name.length - b.name.length)[0];
      if (!tj) throw new Error('zip 안에 tour.json이 없어요.');
      const prefix = tj.name.slice(0, tj.name.length - 'tour.json'.length);
      const tour = JSON.parse(await tj.async('string'));
      await DB.clear();
      resetFiles();
      for (const f of entries) {
        if (f === tj || !f.name.startsWith(prefix)) continue;
        const p = f.name.slice(prefix.length);
        const ext = (p.split('.').pop() || '').toLowerCase();
        const blob = new Blob([await f.async('arraybuffer')], { type: MIME[ext] || '' });
        putFile(p, blob);
      }
      await setTour(tour, '', true);
      closeModal();
      scheduleSave();
      setStatus('zip을 열었어요.');
    } catch (e) {
      alert('zip을 열지 못했어요: ' + e.message);
      setStatus('');
    }
  }

  /* ============ 장면 ============ */
  function getScene(id) { return S.tour ? S.tour.scenes.find((s) => s.id === id) || null : null; }
  function curScene() { return getScene(S.sceneId); }
  function curHs() { const s = curScene(); return s ? s.hotspots.find((h) => h.id === S.hsId) || null : null; }
  function newId(prefix, exists) { let id; do { id = prefix + uid(); } while (exists(id)); return id; }

  async function addScenes(files, type) {
    if (!S.tour) return;
    let last = null;
    const list = Array.from(files);
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      setStatus('사진 처리 중… (' + (i + 1) + '/' + list.length + ') ' + f.name);
      try {
        const id = newId('s', getScene);
        const { blob, w, h } = await processImage(f, type === 'flat' ? 4096 : maxWidth(), type === 'flat');
        const path = 'images/' + id + '.' + extOf(blob, 'jpg');
        putFile(path, blob);
        const tpath = 'thumbs/' + id + '.jpg';
        putFile(tpath, await makeThumb(blob, type));
        const sc = { id, type, title: f.name.replace(/\.[^.]+$/, ''), panorama: path, thumb: tpath, hotspots: [] };
        if (type === 'pano' && w > SMALL_W) sc.panoramaSmall = await makeSmall(f, 'images/m/' + id + '.jpg');
        if (type === 'pano') sc.view = { pitch: 0, yaw: 0, hfov: 100 };
        S.tour.scenes.push(sc);
        if (!getScene(S.tour.firstScene)) S.tour.firstScene = id;
        if (type === 'pano' && Math.abs(w / h - 2) > 0.05) {
          alert('"' + f.name + '"은(는) 가로:세로가 2:1이 아니에요 (' + w + '×' + h + ').\n360° 사진(정방형 파노라마)이 맞는지 확인해 주세요.');
        }
        last = id;
      } catch (e) {
        alert('"' + f.name + '"을(를) 처리하지 못했어요: ' + e.message);
      }
    }
    setStatus('');
    changed();
    if (last) selectScene(last);
  }

  async function replaceSceneImage(sc, file) {
    setStatus('사진 처리 중…');
    const { blob } = await processImage(file, sc.type === 'flat' ? 4096 : maxWidth(), sc.type === 'flat');
    const v = uid();
    sc.panorama = 'images/' + sc.id + '-' + v + '.' + extOf(blob, 'jpg');
    putFile(sc.panorama, blob);
    sc.thumb = 'thumbs/' + sc.id + '-' + v + '.jpg';
    putFile(sc.thumb, await makeThumb(blob, sc.type));
    delete sc.panoramaSmall;
    if (sc.type === 'pano') {
      const bm = await createImageBitmap(blob); const bmpW = bm.width; bm.close();
      if (bmpW > SMALL_W) sc.panoramaSmall = await makeSmall(file, 'images/m/' + sc.id + '-' + v + '.jpg');
    }
    setStatus('');
    changed();
    selectScene(sc.id, true);
  }

  function deleteScene(sc) {
    const refs = S.tour.scenes.reduce((n, s) => n + s.hotspots.filter((h) => h.type === 'scene' && h.target === sc.id).length, 0);
    if (!confirm('"' + sc.title + '" 장면을 삭제할까요?' + (refs ? '\n이 장면으로 가는 이동 핫스팟 ' + refs + '개는 목적지가 비게 돼요.' : ''))) return;
    const i = S.tour.scenes.indexOf(sc);
    S.tour.scenes.splice(i, 1);
    if (S.tour.firstScene === sc.id) S.tour.firstScene = (S.tour.scenes[0] || {}).id || null;
    changed();
    const next = S.tour.scenes[Math.min(i, S.tour.scenes.length - 1)];
    selectScene(next ? next.id : null);
  }

  function moveScene(sc, d) {
    const a = S.tour.scenes, i = a.indexOf(sc), j = i + d;
    if (j < 0 || j >= a.length) return;
    a.splice(i, 1);
    a.splice(j, 0, sc);
    changed();
    renderSceneList();
  }

  function selectScene(id, force) {
    const same = id === S.sceneId;
    S.sceneId = id;
    S.hsId = null;
    cancelAdd();
    renderSceneList();
    renderInspector();
    if (!S.player) return;
    S.player.selectedId = null;
    if (!id) { S.player.stage.innerHTML = '<div class="tp-empty"><p>왼쪽 <b>장면</b> 칸의 <b>+ 360° 사진</b>을 눌러 장면을 추가하세요.</p></div>'; S.player.sceneId = null; return; }
    if (!same || force || !S.player.sceneId) S.player.loadScene(id);
    else S.player.refreshHotspots();
  }

  /* ============ 핫스팟 ============ */
  function startAdd(kind) {
    const s = curScene();
    if (!s) { alert('먼저 장면을 추가하세요.'); return; }
    if (kind === 'panel-image') {
      pickFile('image/*', async (f) => {
        setStatus('이미지 처리 중…');
        const { blob } = await processImage(f, 2048, true);
        const path = 'media/' + uid() + '.' + extOf(blob, 'jpg');
        putFile(path, blob);
        setStatus('');
        beginPick({ type: 'panel', preset: { image: path, width: 360, label: f.name.replace(/\.[^.]+$/, '') } }, '이미지 패널');
      });
      return;
    }
    if (kind === 'panel-text') return beginPick({ type: 'panel', preset: { style: 'sign', icon: '💡', text: '여기에 안내 글을 쓰세요.\n**강조할 말**은 별표 두 개로 감싸요.', width: 420 } }, '안내판');
    beginPick({ type: kind, preset: {} }, TYPE_NAME[kind]);
  }

  function beginPick(mode, name) {
    S.addMode = mode;
    S.repickId = null;
    $$('.ed-tb').forEach((b) => b.classList.remove('ed-on'));
    const btn = $('.ed-tb[data-add="' + (mode.type === 'panel' ? (mode.preset.image ? 'panel-image' : 'panel-text') : mode.type) + '"]');
    if (btn) btn.classList.add('ed-on');
    showHint('사진에서 [' + name + ']을(를) 놓을 곳을 클릭하세요. (Esc: 취소)');
  }

  function showHint(t) {
    $('#hint').hidden = !t;
    $('#hint').textContent = t || '';
    $('#stage').classList.toggle('ed-picking', !!t);
  }

  function cancelAdd() {
    S.addMode = null;
    S.repickId = null;
    $$('.ed-tb').forEach((b) => b.classList.remove('ed-on'));
    showHint('');
  }

  function defaults(type) {
    const others = S.tour.scenes.filter((s) => s.id !== S.sceneId);
    switch (type) {
      case 'scene': return { label: '', target: others[0] ? others[0].id : '' };
      case 'info': return { label: '', title: '', text: '', image: '' };
      case 'quiz': return { label: '', question: '', choices: ['', '', '', ''], answer: 0, explanation: '', mission: true };
      case 'link': return { label: '', url: '' };
      default: return {};
    }
  }

  function onPick(coords) {
    const s = curScene();
    if (!s) return;
    if (S.repickId) {
      const h = s.hotspots.find((x) => x.id === S.repickId);
      if (h) Object.assign(h, coords);
      cancelAdd();
      changed();
      S.player.refreshHotspots();
      return;
    }
    if (!S.addMode) return;
    const h = Object.assign({ id: newId('h', (id) => S.tour.scenes.some((sc) => sc.hotspots.some((x) => x.id === id))), type: S.addMode.type },
      coords, defaults(S.addMode.type), S.addMode.preset);
    if (h.type === 'scene' && h.target) h.label = (getScene(h.target) || {}).title || '';
    s.hotspots.push(h);
    if (h.mission && !h.missionId) h.missionId = autoMid(s, h);   // 새 퀴즈는 처음부터 미션 (허브 배지용 id도 자동)
    cancelAdd();
    changed();
    selectHs(h.id);
  }

  function selectHs(id) {
    S.hsId = id;
    S.player.selectedId = id;
    S.player.refreshHotspots();
    renderInspector();
  }

  function deleteHs(h) {
    const s = curScene();
    s.hotspots.splice(s.hotspots.indexOf(h), 1);
    S.hsId = null;
    S.player.selectedId = null;
    S.player.refreshHotspots();
    changed();
    renderInspector();
  }

  /* ============ 변경 처리 ============ */
  let refreshTimer = null;
  function changed(opts) {
    renderIssues();
    scheduleSave();
    if (opts && opts.hotspots) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => S.player && S.player.refreshHotspots(), 250);
    }
    if (opts && opts.list) renderSceneList();
  }

  /* ============ 점검 ============ */
  function validate() {
    const t = S.tour, out = [];
    if (!t) return out;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(t.id || '')) out.push({ level: 'error', msg: '투어 폴더 이름은 영어 소문자·숫자·하이픈(-)만 쓸 수 있어요.', tour: true });
    if (!t.title) out.push({ level: 'warn', msg: '투어 제목이 없어요.', tour: true });
    if (!t.badge && t.scenes.some((s) => s.hotspots.some((h) => h.mission))) out.push({ level: 'warn', msg: '장소 배지 이름이 없어요. 투어 정보의 [장소 배지]를 채우면 미션을 다 끝낸 학생이 배지를 받아요.', tour: true });
    if (!t.scenes.length) { out.push({ level: 'warn', msg: '장면이 없어요.' }); return out; }
    if (!getScene(t.firstScene)) out.push({ level: 'error', msg: '첫 장면이 지정되지 않았어요.' });
    const ids = new Set(t.scenes.map((s) => s.id));
    // 핫스팟 id는 투어 전체에서 겹치면 안 됨 (미션·퀴즈 기록이 id로 저장되기 때문)
    const hsSeen = {};
    t.scenes.forEach((s) => s.hotspots.forEach((h) => {
      if (hsSeen[h.id]) out.push({ level: 'error', sceneId: s.id, hsId: h.id, msg: '<b>' + esc(s.title || '(제목 없음)') + '</b>: 핫스팟 id "' + esc(h.id) + '"가 다른 장면과 겹쳐요. 미션·퀴즈 기록이 섞이니 id를 바꿔 주세요.' });
      hsSeen[h.id] = true;
    }));
    t.scenes.forEach((s) => {
      const name = '<b>' + esc(s.title || '(제목 없음)') + '</b>: ';
      if (!s.title) out.push({ level: 'warn', sceneId: s.id, msg: name + '장면 제목이 없어요.' });
      s.hotspots.forEach((h) => {
        const where = { sceneId: s.id, hsId: h.id };
        if (h.type === 'scene' && (!h.target || !ids.has(h.target))) out.push(Object.assign({ level: 'error', msg: name + '이동 핫스팟 "' + esc(h.label || '') + '"의 목적지 장면이 없어요.' }, where));
        if (h.type === 'scene' && h.target === s.id) out.push(Object.assign({ level: 'warn', msg: name + '이동 핫스팟이 자기 자신을 가리켜요.' }, where));
        if (h.type === 'quiz') {
          const filled = (h.choices || []).filter((c) => String(c).trim());
          if (!String(h.question || '').trim()) out.push(Object.assign({ level: 'error', msg: name + '퀴즈 질문이 비어 있어요.' }, where));
          if (filled.length < 2) out.push(Object.assign({ level: 'error', msg: name + '퀴즈 보기가 2개보다 적어요.' }, where));
          if (!String((h.choices || [])[h.answer] || '').trim()) out.push(Object.assign({ level: 'error', msg: name + '퀴즈 정답이 비어 있는 보기로 지정돼 있어요.' }, where));
        }
        if (h.type === 'link' && !/^https?:\/\//.test(h.url || '')) out.push(Object.assign({ level: 'error', msg: name + '링크 주소가 없거나 http로 시작하지 않아요.' }, where));
        if (h.type === 'info' && !h.title && !h.text && !h.image) out.push(Object.assign({ level: 'warn', msg: name + '정보 카드 내용이 비어 있어요.' }, where));
      });
      if (t.scenes.length > 1 && !s.hotspots.some((h) => h.type === 'scene' && ids.has(h.target) && h.target !== s.id)) {
        out.push({ level: 'warn', sceneId: s.id, msg: name + '다른 장면으로 나가는 핫스팟이 없어요 (막다른 장면).' });
      }
      if (t.map && t.map.image && !s.mapPos && s.type === 'pano') {
        out.push({ level: 'info', sceneId: s.id, msg: name + '미니맵 위치가 없어요.' });
      }
    });
    // 첫 장면에서 이동 핫스팟으로 갈 수 있는지
    if (getScene(t.firstScene)) {
      const seen = new Set([t.firstScene]), q = [t.firstScene];
      while (q.length) {
        const s = getScene(q.shift());
        s.hotspots.forEach((h) => { if (h.type === 'scene' && ids.has(h.target) && !seen.has(h.target)) { seen.add(h.target); q.push(h.target); } });
      }
      t.scenes.filter((s) => !seen.has(s.id)).forEach((s) => out.push({
        level: 'warn', sceneId: s.id, msg: '<b>' + esc(s.title || '(제목 없음)') + '</b>: 첫 장면에서 이동 핫스팟으로 갈 수 없어요 (장면 목록으로만 들어갈 수 있음).'
      }));
    }
    return out;
  }

  function renderIssues() {
    const list = validate().filter((i) => i.level !== 'info' || true);
    const order = { error: 0, warn: 1, info: 2 };
    list.sort((a, b) => order[a.level] - order[b.level]);
    const errs = list.filter((i) => i.level === 'error').length;
    const warns = list.filter((i) => i.level === 'warn').length;
    $('#issueCount').textContent = errs + warns ? '(오류 ' + errs + ' · 주의 ' + warns + ')' : '';
    const ul = $('#issueList');
    if (!list.length) { ul.innerHTML = '<li class="ed-issue ok">문제가 없어요.</li>'; return; }
    ul.innerHTML = list.map((i, k) => '<li class="ed-issue ' + (i.level === 'info' ? 'warn' : i.level) + '" data-k="' + k + '">' + i.msg + '</li>').join('');
    $$('.ed-issue', ul).forEach((li) => li.onclick = () => {
      const i = list[Number(li.dataset.k)];
      if (i.tour) { $('#secTour').open = true; return; }
      if (i.sceneId) {
        if (i.sceneId !== S.sceneId) selectScene(i.sceneId);
        if (i.hsId) selectHs(i.hsId);
      }
    });
    renderSceneList();
  }

  /* ============ 화면 그리기 ============ */
  function renderAll() {
    renderTourForm();
    renderSceneList();
    renderIssues();
    renderInspector();
  }

  function field(label, inner, help) {
    return '<label class="ed-field"><span>' + label + '</span>' + inner + (help ? '<small>' + help + '</small>' : '') + '</label>';
  }

  function renderTourForm() {
    const t = S.tour;
    const box = $('#tourForm');
    box.innerHTML =
      field('투어 제목', '<input type="text" data-k="title" value="' + esc(t.title) + '">') +
      field('폴더 이름 (영어)', '<input type="text" data-k="id" value="' + esc(t.id) + '">', '주소에 쓰여요: viewer.html?tour=<b id="idPrev">' + esc(t.id) + '</b>') +
      field('소개 글', '<textarea data-k="description" rows="3">' + esc(t.description) + '</textarea>', '시작 화면에 나와요.') +
      field('이번 답사에서 배울 개념', '<input type="text" id="learnIn" placeholder="예: 석회암, 용식, 종유석·석순·석주" value="' + esc((t.learn || []).join(', ')) + '">',
        '쉼표(,)로 나눠 적으면 시작 화면에 개념 이름표로 나와요. 미션 수와 받을 배지도 함께 보여 줘요.') +
      field('장소 배지', '<div class="ed-badge-edit"><input type="text" id="bdIcon" maxlength="4" placeholder="🏅" value="' + esc((t.badge && t.badge.icon) || '') + '" aria-label="배지 아이콘">' +
        '<input type="text" id="bdName" placeholder="예: 고수동굴 종유석 탐험가" value="' + esc((t.badge && t.badge.name) || '') + '" aria-label="배지 이름">' +
        '<input type="color" id="bdColor" value="' + esc((t.badge && t.badge.color) || '#16a34a') + '" aria-label="배지 색"></div>',
        '미션을 모두 끝내면 받는 배지예요. 시작 화면·완료 화면·허브 배지함에 나와요. 아이콘은 이모지 하나를 넣어요. 배지 그림을 assets/badges 폴더에 <b>폴더이름.webp</b>(예: gosu.webp)로 넣어 두면 이모지 대신 그림이 나와요.') +
      '<div class="ed-field"><span>배경음악 (반복 재생)</span><div class="ed-media" id="bgmBox"></div></div>' +
      field('목록 지도에 표시할 위치', '<div class="ed-loc">' +
          '<input type="text" id="locPlace" placeholder="지도 이름표 (예: 단양)" value="' + esc((t.location && t.location.place) || '') + '">' +
          '<input type="text" id="locRegion" placeholder="지역 (예: 충청북도 단양군)" value="' + esc((t.location && t.location.region) || '') + '">' +
          '<input type="text" id="locLL" placeholder="위도, 경도 (예: 36.987, 128.380)" value="' + esc(t.location && t.location.lat != null ? t.location.lat + ', ' + t.location.lon : '') + '"></div>',
        '메인 화면의 우리나라 지도에 점으로 나와요. 구글 지도에서 장소를 오른쪽 클릭하면 나오는 위도, 경도를 붙여 넣으세요.') +
      field('버튼 기본 크기 <b id="tsVal">' + (t.hotspotSize || 70) + '%</b>', '<input type="range" id="hsSize" min="40" max="250" step="10" value="' + (t.hotspotSize || 70) + '">',
        '장면 이동·정보 카드·퀴즈·링크 버튼 전체 크기예요. 핫스팟마다 따로 바꿀 수도 있어요.') +
      field('장면 시작 화면', '<select id="startView">' +
          [['wide', '가장 넓게 축소해서 시작 (기본)'], ['saved', '장면마다 정한 시작 시점으로']]
            .map(([v, x]) => '<option value="' + v + '"' + ((t.startView || 'wide') === v ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>',
        '기본은 학생이 넓은 화면에서 스스로 둘러보며 찾게 해요. (방향은 장면의 시작 시점 방향을 따라요)') +
      '<label class="ed-field ed-check-row"><input type="checkbox" id="walkView"' + (t.walkView === false ? '' : ' checked') + '> 화살표로 이동하면 걸어온 방향 그대로 보기 (추천)</label>' +
      '<small class="ed-muted" style="display:block;margin:-6px 0 12px">새 장면에서 되돌아가는 화살표의 반대쪽을 보며 시작해요. 첫 장면, 장면 목록·미션 목록으로 이동할 때는 장면의 시작 시점을 따라요.</small>' +
      field('아래 장면 목록', '<select id="thumbsMode">' +
          [['hidden', '처음엔 숨기기 (기본, 학생이 펼칠 수 있음)'], ['show', '처음부터 보이기'], ['none', '쓰지 않기 — 탐험형 (버튼으로만 이동)']]
            .map(([v, x]) => '<option value="' + v + '"' + ((t.noThumbs ? 'none' : t.showThumbs ? 'show' : 'hidden') === v ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>',
        '탐험형은 장면 목록과 [장면] 버튼이 없어서, 학생이 장면 이동 버튼을 찾아가며 둘러봐요. 미션 목록에서 다른 장소로 바로 이동하는 것도 막아요.') +
      '<div class="ed-field"><span>미니맵 지도 이미지</span><div class="ed-media" id="mapBox"></div><small>360° 장면 구석에 작은 지도로 나와요. 장면마다 지도 위치를 지정할 수 있어요.</small></div>' +
      field('업로드할 때 360° 사진 최대 가로 크기',
        '<select id="maxW"><option value="4096">4096px (가볍게, 휴대폰 위주)</option><option value="6144">6144px</option><option value="8192">8192px (권장)</option><option value="99999">줄이지 않음</option></select>',
        '카메라 원본(약 12000px)은 휴대폰에서 안 열릴 수 있어서 줄여서 넣어요.');
    $('#thumbsMode').onchange = (e) => {
      delete t.hideThumbs; delete t.showThumbs; delete t.noThumbs;
      if (e.target.value === 'show') t.showThumbs = true;
      if (e.target.value === 'none') t.noThumbs = true;
      changed();
    };
    const locSave = () => {
      const place = $('#locPlace').value.trim(), region = $('#locRegion').value.trim();
      const m = $('#locLL').value.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
      const loc = {};
      if (place) loc.place = place;
      if (region) loc.region = region;
      if (m) { loc.lat = Number(m[1]); loc.lon = Number(m[2]); }
      $('#locLL').classList.toggle('ed-bad', !!$('#locLL').value.trim() && !m);
      if (Object.keys(loc).length) t.location = loc; else delete t.location;
      changed();
    };
    ['#locPlace', '#locRegion', '#locLL'].forEach((q) => { $(q).oninput = locSave; });
    const badgeSave = () => {
      const name = $('#bdName').value.trim();
      if (name) t.badge = Object.assign({}, t.badge, { name, icon: $('#bdIcon').value.trim() || '🏅', color: $('#bdColor').value });   // 배지 그림(img)은 그대로 둠
      else delete t.badge;
      changed();
    };
    ['#bdIcon', '#bdName', '#bdColor'].forEach((q) => { $(q).oninput = badgeSave; });
    $('#learnIn').oninput = (e) => {
      const arr = e.target.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
      if (arr.length) t.learn = arr; else delete t.learn;
      changed();
    };
    $('#walkView').onchange = (e) => { if (e.target.checked) delete t.walkView; else t.walkView = false; changed(); };
    $('#startView').onchange = (e) => { if (e.target.value === 'saved') t.startView = 'saved'; else delete t.startView; changed(); };
    $('#hsSize').oninput = (e) => {
      const v = Number(e.target.value);
      if (v === 70) delete t.hotspotSize; else t.hotspotSize = v;
      $('#tsVal').textContent = v + '%';
      changed({ hotspots: true });
    };
    $('#maxW').value = String(maxWidth());
    $('#maxW').onchange = (e) => localStorage.setItem('vtour-maxw', e.target.value);
    $$('[data-k]', box).forEach((inp) => inp.oninput = () => {
      let v = inp.value;
      if (inp.dataset.k === 'id') { v = v.toLowerCase().replace(/[^a-z0-9-]/g, '-'); }
      t[inp.dataset.k] = v;
      if (inp.dataset.k === 'id') $('#idPrev').textContent = v;
      changed();
    });
    // 배경음악
    const bgm = $('#bgmBox');
    bgm.innerHTML = (t.bgm ? '<audio controls src="' + esc(resolve(t.bgm)) + '"></audio><button class="ed-danger" id="bgmDel">삭제</button>' : '<span class="ed-muted">없음</span>') +
      '<label class="ed-filebtn ed-ghost">' + (t.bgm ? '바꾸기' : '파일 선택') + '<input type="file" accept="audio/*" hidden></label>' +
      '<select id="bgmShared" aria-label="공용 배경음악 고르기"><option value="">공용 음악 고르기…</option>' +
      SHARED_BGM.map((m) => '<option value="' + m.path + '"' + (t.bgm === m.path ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select>';
    $('#bgmShared').onchange = (e) => { if (e.target.value) { t.bgm = e.target.value; changed(); renderTourForm(); } };
    $('input[type=file]', bgm).onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      t.bgm = 'audio/bgm-' + uid() + '.' + extOf(f, 'mp3');
      putFile(t.bgm, f);
      changed();
      renderTourForm();
    };
    if ($('#bgmDel')) $('#bgmDel').onclick = () => { t.bgm = ''; changed(); renderTourForm(); };
    // 미니맵
    const mb = $('#mapBox');
    mb.innerHTML = (t.map.image ? '<img src="' + esc(resolve(t.map.image)) + '" alt=""><button class="ed-danger" id="mapDel">삭제</button>' : '<span class="ed-muted">없음</span>') +
      '<label class="ed-filebtn ed-ghost">' + (t.map.image ? '바꾸기' : '파일 선택') + '<input type="file" accept="image/*" hidden></label>';
    $('input', mb).onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const { blob } = await processImage(f, 1600, true);
      t.map.image = 'media/map-' + uid() + '.' + extOf(blob, 'jpg');
      putFile(t.map.image, blob);
      changed();
      renderTourForm();
      renderInspector();
    };
    if ($('#mapDel')) $('#mapDel').onclick = () => {
      if (!confirm('미니맵을 삭제할까요? (장면별 지도 위치도 지워져요)')) return;
      t.map.image = '';
      t.scenes.forEach((s) => delete s.mapPos);
      changed();
      renderTourForm();
      renderInspector();
    };
  }

  function renderSceneList() {
    if (!S.tour) return;
    const issues = validate();
    const ul = $('#sceneList');
    $('#sceneCount').textContent = S.tour.scenes.length ? '(' + S.tour.scenes.length + ')' : '';
    ul.innerHTML = S.tour.scenes.map((s, i) => {
      const bad = issues.some((x) => x.sceneId === s.id && (x.level === 'error' || x.level === 'warn'));
      return '<li class="ed-scene-item' + (s.id === S.sceneId ? ' ed-active' : '') + '" data-id="' + s.id + '">' +
        (s.thumb ? '<img src="' + esc(resolve(s.thumb)) + '" alt="">' : '<div class="ed-noimg"></div>') +
        '<div style="min-width:0"><div class="ed-scene-name">' + esc(s.title || '(제목 없음)') + '</div><div class="ed-badges">' +
        (s.id === S.tour.firstScene ? '<span class="ed-badge first">첫 장면</span>' : '') +
        (s.type === 'flat' ? '<span class="ed-badge">평면</span>' : '') +
        '<span class="ed-badge">핫스팟 ' + s.hotspots.length + '</span>' +
        (bad ? '<span class="ed-badge warn">확인</span>' : '') +
        '</div></div>' +
        '<div class="ed-move"><button data-mv="-1" ' + (i === 0 ? 'disabled' : '') + ' title="위로">▲</button><button data-mv="1" ' + (i === S.tour.scenes.length - 1 ? 'disabled' : '') + ' title="아래로">▼</button></div></li>';
    }).join('');
    $$('.ed-scene-item', ul).forEach((li) => {
      li.onclick = (e) => {
        const mv = e.target.closest('[data-mv]');
        const sc = getScene(li.dataset.id);
        if (mv) { e.stopPropagation(); moveScene(sc, Number(mv.dataset.mv)); return; }
        if (li.dataset.id !== S.sceneId || S.hsId) selectScene(li.dataset.id);
      };
    });
  }

  function renderInspector() {
    const box = $('#inspector');
    const s = curScene();
    if (!S.tour) { box.innerHTML = ''; return; }
    if (!s) { box.innerHTML = '<p class="ed-muted">장면을 추가하거나 고르면 여기에서 설정할 수 있어요.</p>'; return; }
    const h = curHs();
    if (h) renderHsForm(box, s, h);
    else renderSceneForm(box, s);
  }

  // 허브 배지용 미션 id 자동 만들기 (투어 안에서 겹치지 않게)
  function autoMid(scene, h) {
    const base = ((scene && scene.id ? scene.id + '-' : '') + h.id).toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const used = new Set();
    S.tour.scenes.forEach((sc) => sc.hotspots.forEach((x) => { if (x !== h && x.missionId) used.add(x.missionId); }));
    let id = base, n = 2;
    while (used.has(id)) id = base + '-' + n++;
    return id;
  }

  function hsSummary(h) {
    if (h.type === 'scene') return (h.label || '') + ' → ' + ((getScene(h.target) || {}).title || '목적지 없음');
    if (h.type === 'quiz') return h.question || h.label || '(질문 없음)';
    if (h.type === 'info') return h.title || h.label || '(제목 없음)';
    if (h.type === 'link') return h.label || h.url || '(주소 없음)';
    if (h.type === 'panel') return h.image ? '이미지 패널 ' + (h.label || '') : (h.icon ? h.icon + ' ' : '') + (h.text || '').replace(/\*\*/g, '').slice(0, 30);
    return '';
  }

  function renderSceneForm(box, s) {
    const t = S.tour;
    const v = s.view || {};
    box.innerHTML =
      '<h3 class="ed-insp-title">장면 설정 <span class="ed-type">' + (s.type === 'flat' ? '평면 이미지' : '360°') + '</span></h3>' +
      '<div class="ed-form">' +
      field('장면 제목', '<input type="text" id="scTitle" value="' + esc(s.title) + '">') +
      (s.type === 'pano' ? '<div class="ed-field"><span>시작 시점</span><div class="ed-muted">좌우 ' + Math.round(v.yaw || 0) + '° · 위아래 ' + Math.round(v.pitch || 0) + '° · 확대 ' + Math.round(v.hfov || 100) + '</div><small>사진을 돌려 원하는 방향을 보고, 위쪽 [◎ 현재 시점을 시작 시점으로]를 누르세요.</small></div>' : '') +
      '<div class="ed-field"><span>음성 설명 (선택)</span><div class="ed-media" id="audBox"></div><small>장면에 들어오면 [▶ 음성 설명] 버튼이 나와요.</small></div>' +
      (t.map.image && s.type === 'pano' ? '<div class="ed-field"><span>미니맵 위치</span><div class="ed-row"><span class="ed-muted">' + (s.mapPos ? '지정됨' : '없음') + '</span><button id="scMap">지도에서 지정</button>' + (s.mapPos ? '<button id="scMapDel">지우기</button>' : '') + '</div></div>' : '') +
      '<div class="ed-row">' +
      (t.firstScene !== s.id ? '<button id="scFirst">첫 장면으로 지정</button>' : '<span class="ed-badge first">첫 장면</span>') +
      '<label class="ed-filebtn ed-ghost">사진 바꾸기<input type="file" id="scReplace" accept="image/*" hidden></label>' +
      '<button class="ed-danger" id="scDel">장면 삭제</button></div>' +
      '</div><hr class="ed-divider">' +
      '<h3 class="ed-insp-title">핫스팟 <span class="ed-type">' + s.hotspots.length + '</span></h3>' +
      (s.hotspots.length ? '<ul class="ed-hs-list">' + s.hotspots.map((h) =>
        '<li class="ed-hs-item" data-id="' + h.id + '"><span class="ed-hs-dot ed-c-' + h.type + '">' + TYPE_ICON[h.type] + '</span><span class="ed-hs-text">' + esc(hsSummary(h)) + '</span>' + (h.mission ? '<span class="ed-badge mission">미션</span>' : '') + '</li>').join('') + '</ul>'
        : '<p class="ed-muted">위쪽 [핫스팟 추가] 버튼을 누른 뒤 사진에서 위치를 클릭하세요.</p>');

    $('#scTitle').oninput = (e) => { s.title = e.target.value; changed({ list: true }); };
    $('#scDel').onclick = () => deleteScene(s);
    $('#scReplace').onchange = (e) => { if (e.target.files[0]) replaceSceneImage(s, e.target.files[0]); };
    if ($('#scFirst')) $('#scFirst').onclick = () => { t.firstScene = s.id; changed({ list: true }); renderInspector(); };
    if ($('#scMap')) $('#scMap').onclick = () => mapPicker(s);
    if ($('#scMapDel')) $('#scMapDel').onclick = () => { delete s.mapPos; changed(); renderInspector(); };
    const aud = $('#audBox');
    aud.innerHTML = (s.audio ? '<audio controls src="' + esc(resolve(s.audio)) + '"></audio><button class="ed-danger" id="audDel">삭제</button>' : '<span class="ed-muted">없음</span>') +
      '<label class="ed-filebtn ed-ghost">' + (s.audio ? '바꾸기' : '파일 선택') + '<input type="file" accept="audio/*" hidden></label>';
    $('input', aud).onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      s.audio = 'audio/' + s.id + '-' + uid() + '.' + extOf(f, 'mp3');
      putFile(s.audio, f);
      changed();
      renderInspector();
    };
    if ($('#audDel')) $('#audDel').onclick = () => { delete s.audio; changed(); renderInspector(); };
    $$('.ed-hs-item', box).forEach((li) => li.onclick = () => {
      const h = s.hotspots.find((x) => x.id === li.dataset.id);
      selectHs(h.id);
      if (h.pitch != null) S.player.lookAt(h.pitch, h.yaw);
    });
  }

  function renderHsForm(box, s, h) {
    const sceneOpts = S.tour.scenes.map((sc) => '<option value="' + sc.id + '"' + (sc.id === h.target ? ' selected' : '') + '>' + esc(sc.title || sc.id) + (sc.id === s.id ? ' (현재 장면)' : '') + '</option>').join('');
    let body = '';
    if (h.type !== 'panel') {
      body += field('사진에 보이는 글자', '<textarea data-k="label" rows="2">' + esc(h.label) + '</textarea>', '아이콘 아래에 나와요. 줄바꿈 가능.');
      const szNow = h.size || S.tour.hotspotSize || 70;
      body += '<div class="ed-field"><span>버튼 크기 <b id="szVal">' + szNow + '%</b> <span id="szNote">' + (h.size ? '<button type="button" id="szReset" class="ed-mini">기본값으로</button>' : '<small>(투어 기본값)</small>') + '</span></span>' +
        '<input type="range" data-k="size" data-num="1" min="50" max="250" step="10" value="' + szNow + '">' +
        '<small>아이콘과 글자가 함께 커지고 작아져요. 기본값은 투어 설정에서 바꿔요.</small></div>';
      // 버튼 꾸미기
      const shapeBtn = (key, html, title) => '<button type="button" class="ed-shape' + ((h.shape || 'default') === key ? ' on' : '') + '" data-shape="' + key + '" title="' + title + '">' + html + '</button>';
      const SH = TourPlayer.SHAPES;
      const colors = ['#ffb020', '#2584ff', '#9b59ff', '#16aa78', '#e8202a', '#ffffff', '#1d2330'];
      const rot = Number(h.rotate || 0);
      body += '<div class="ed-field ed-btnstyle"><span>버튼 모양</span><div class="ed-shapes">' +
          shapeBtn('default', TourPlayer.ICONS[h.type] || '', '기본') +
          Object.keys(SH).map((k) => shapeBtn(k, SH[k].html, SH[k].name)).join('') +
          '<label class="ed-shape ed-shape-img' + (h.shape === 'image' ? ' on' : '') + '" title="내 이미지(PNG) 올리기">' +
            (h.iconImage ? '<img src="' + esc(resolve(h.iconImage)) + '" alt="">' : '<b>+</b>') + '<input type="file" accept="image/*" hidden id="iconImgFile"></label>' +
        '</div><small>마지막 칸(+)에 직접 만든 그림(PNG, 배경 투명 추천)을 올릴 수 있어요.</small></div>' +
        field('배경', '<select data-k="bg">' + [['circle', '동그라미 (색 채움)'], ['ring', '테두리만'], ['square', '네모'], ['none', '배경 없음 (아이콘만)']]
          .map(([v, t]) => '<option value="' + v + '"' + ((h.bg || 'circle') === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>') +
        '<div class="ed-field"><span>색</span><div class="ed-colors">' +
          '<button type="button" class="ed-color ed-color-def' + (h.color ? '' : ' on') + '" data-color="" title="종류별 기본색">기본</button>' +
          colors.map((c) => '<button type="button" class="ed-color' + (h.color === c ? ' on' : '') + '" data-color="' + c + '" style="background:' + c + '" title="' + c + '"></button>').join('') +
          '<input type="color" id="hsColorPick" value="' + (h.color || '#ffb020') + '" title="다른 색 고르기">' +
        '</div><small>배경 없음·테두리만일 때는 아이콘 색이 돼요.</small></div>' +
        '<div class="ed-field"><span>방향(회전) <b id="rotVal">' + rot + '°</b></span>' +
          '<div class="ed-rot">' + [['↑', 0], ['→', 90], ['↓', 180], ['←', 270]].map(([a, v]) => '<button type="button" data-rot="' + v + '">' + a + '</button>').join('') +
          '<input type="range" data-k="rotate" data-num="1" min="0" max="355" step="5" value="' + rot + '"></div></div>' +
        '<label class="ed-field ed-check-row"><input type="checkbox" id="hsFloor"' + (h.floor ? ' checked' : '') + '> 바닥에 눕히기 (땅 위에 그려진 화살표처럼)</label>';
    }
    if (h.type === 'scene') {
      body += field('이동할 장면', '<select data-k="target"><option value="">— 고르세요 —</option>' + sceneOpts + '</select>');
    } else if (h.type === 'info') {
      body += field('카드 제목', '<input type="text" data-k="title" value="' + esc(h.title) + '">') +
        field('카드 내용', '<textarea data-k="text" rows="6">' + esc(h.text) + '</textarea>') +
        '<div class="ed-field"><span>카드 사진 (선택)</span><div class="ed-media" id="hsImg"></div></div>';
    } else if (h.type === 'quiz') {
      body += field('질문', '<textarea data-k="question" rows="3">' + esc(h.question) + '</textarea>') +
        '<div class="ed-field"><span>보기 (동그라미 = 정답)</span><div id="choices" style="display:grid;gap:6px"></div><div><button id="addChoice">+ 보기 추가</button></div></div>' +
        field('해설', '<textarea data-k="explanation" rows="3">' + esc(h.explanation) + '</textarea>', '정답을 맞히면 함께 보여요.');
    } else if (h.type === 'link') {
      body += field('주소 (URL)', '<input type="url" data-k="url" value="' + esc(h.url) + '" placeholder="https://">', '새 창으로 열려요. 예: javalab 시뮬레이션');
    } else if (h.type === 'panel') {
      if (h.image) body += '<div class="ed-field"><span>패널 이미지</span><div class="ed-media" id="hsImg"></div></div>';
      else {
        const st = h.style || 'dark';
        const fontNow = TourPlayer.panelFont(h);
        const fsNow = h.fontSize || ({ pretendard: 19, gwedu: 20, system: 16 })[fontNow];
        body += field('모양', '<select data-k="style">' +
            [['sign', '안내판 (흰 종이)'], ['note', '메모지 (노란 종이)'], ['dark', '어두운 판']]
              .map(([v, t]) => '<option value="' + v + '"' + (st === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>') +
          field('글씨체', '<select data-k="font">' +
            [['pretendard', '프리텐다드 (기본)'], ['gwedu', '강원교육모두 (손글씨)'], ['system', '기본 글씨']]
              .map(([v, t]) => '<option value="' + v + '"' + (fontNow === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>',
            '프리텐다드·강원교육모두는 강조(**글자**)가 굵은 빨간 글씨로 나와요.') +
          field('앞 아이콘 (선택)', '<div class="ed-icons"><input type="text" data-k="icon" value="' + esc(h.icon || '') + '" placeholder="없음" maxlength="4">' +
            ['💡', '🔍', '❓', '📍', '⚠️', '👀', '🪨', '🌊'].map((e) => '<button type="button" data-icon="' + e + '">' + e + '</button>').join('') +
            '<button type="button" data-icon="">✕</button></div>') +
          field('안내판 글', '<textarea data-k="text" rows="6">' + esc(h.text) + '</textarea>', '<b>**글자**</b>처럼 별표 두 개로 감싸면 빨간 글씨로 강조돼요. 줄바꿈도 그대로 나와요.') +
          field('글자 크기 <b id="fsVal">' + fsNow + 'px</b>', '<input type="range" data-k="fontSize" data-num="1" min="12" max="48" step="1" value="' + fsNow + '">');
      }
      const smNow = TourPlayer.SIZE_MODES.indexOf(h.sizeMode) >= 0 ? h.sizeMode : 'zoom';
      body += field('크기 <b id="wVal">' + (h.width || 320) + 'px</b>', '<input type="range" data-k="width" data-num="1" min="120" max="1400" step="10" value="' + (h.width || 320) + '">', h.image ? '학생이 누르면 크게 볼 수 있어요.' : '');
      body += field('크기 방식', '<select data-k="sizeMode">' +
          [['zoom', '사진과 함께 확대·축소 (기본, Kuula 방식)'], ['fixed', '항상 같은 크기'], ['perspective', '원근 (장면에 붙은 판처럼 기울어짐)']]
            .map(([v, t]) => '<option value="' + v + '"' + (smNow === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>',
        '사진을 돌리거나 확대할 때 판 크기가 어떻게 보일지 정해요. 원근은 실감 나지만 화면 가장자리에서 글자가 비스듬해져요.');
    }
    const autoMission = TourPlayer.missionText(Object.assign({}, h, { missionText: '' }), S.tour);
    body += '<div class="ed-field ed-mission"><label class="ed-check"><input type="checkbox" id="hsMission"' + (h.mission ? ' checked' : '') + '> 필수 미션으로 지정</label>' +
      '<div id="hsMissionMore"' + (h.mission ? '' : ' hidden') + '><input type="text" data-k="missionText" value="' + esc(h.missionText || '') + '" placeholder="' + esc(autoMission) + '">' +
      '<label class="ed-sub">허브 배지용 미션 id (영문·숫자·-)</label><input type="text" id="hsMid" value="' + esc(h.missionId || '') + '" placeholder="예: fold-find">' +
      '<label class="ed-sub">허브에 보낼 미션 이름</label><input type="text" data-k="missionLabel" value="' + esc(h.missionLabel || '') + '" placeholder="예: 대부도 습곡 찾기"></div>' +
      '<small>학생 화면의 [미션] 목록에 나오고, 핫스팟을 열면(퀴즈는 정답을 맞히면) 체크돼요. 문구를 비워 두면 흐린 글자처럼 자동으로 정해져요.<br>미션 id는 허브 배지 기록에 쓰여요. 학생들이 쓰기 시작한 뒤에는 바꾸지 마세요.</small></div>';
    box.innerHTML =
      '<h3 class="ed-insp-title"><button id="hsBack" title="장면 설정으로">←</button> ' + (h.type === 'panel' ? (h.image ? '이미지 패널' : '안내판') : TYPE_NAME[h.type]) + ' <span class="ed-hs-dot ed-c-' + h.type + '">' + TYPE_ICON[h.type] + '</span></h3>' +
      '<div class="ed-form">' + body +
      '<div class="ed-row"><button id="hsRepick">위치 다시 지정</button><button id="hsDup">복제</button><button class="ed-danger" id="hsDel">삭제</button></div>' +
      '<p class="ed-muted" style="margin:6px 0 0;font-size:12px">💡 사진 위의 버튼을 마우스로 끌어서 옮길 수도 있어요.</p></div>';

    $('#hsBack').onclick = () => { S.hsId = null; S.player.selectedId = null; S.player.refreshHotspots(); renderInspector(); };
    $('#hsDel').onclick = () => deleteHs(h);
    $('#hsMission').onchange = (e) => {
      if (e.target.checked) {
        h.mission = true;
        if (!h.missionId) { h.missionId = autoMid(s, h); $('#hsMid', box).value = h.missionId; }
      } else { delete h.mission; delete h.missionText; $('[data-k=missionText]', box).value = ''; }
      $('#hsMissionMore').hidden = !e.target.checked;
      changed({ hotspots: true });
    };
    $('#hsMid').oninput = (e) => {
      const v = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      if (v !== e.target.value) e.target.value = v;
      if (v) h.missionId = v; else delete h.missionId;
      changed({ hotspots: true });
    };
    $('#hsRepick').onclick = () => {
      S.addMode = null;
      S.repickId = h.id;
      showHint('사진에서 새 위치를 클릭하세요. (Esc: 취소)');
    };
    $('#hsDup').onclick = () => {
      const c = JSON.parse(JSON.stringify(h));
      c.id = newId('h', (id) => S.tour.scenes.some((sc) => sc.hotspots.some((x) => x.id === id)));
      if (c.missionId) c.missionId = autoMid(s, c);
      if (c.yaw != null) c.yaw = Math.round(((c.yaw + 8 + 540) % 360 - 180) * 100) / 100;
      if (c.x != null) c.x = Math.min(0.98, c.x + 0.03);
      s.hotspots.push(c);
      changed();
      selectHs(c.id);
    };
    $$('[data-k]', box).forEach((inp) => {
      const ev = inp.tagName === 'SELECT' ? 'onchange' : 'oninput';
      inp[ev] = () => {
        const k = inp.dataset.k;
        h[k] = inp.dataset.num ? Number(inp.value) : inp.value;
        if (k === 'missionText' && !h.missionText) delete h.missionText;
        if (k === 'missionLabel' && !h.missionLabel) delete h.missionLabel;
        if (k === 'width') $('#wVal').textContent = inp.value + 'px';
        if (k === 'fontSize') $('#fsVal').textContent = inp.value + 'px';
        if (k === 'rotate') { $('#rotVal').textContent = inp.value + '°'; if (!h.rotate) delete h.rotate; }
        if (k === 'bg' && h.bg === 'circle') delete h.bg;
        if (k === 'sizeMode' && h.sizeMode === 'zoom') delete h.sizeMode;
        if (k === 'size') {
          $('#szVal').textContent = inp.value + '%';
          if (!$('#szReset')) {
            $('#szNote').innerHTML = '<button type="button" id="szReset" class="ed-mini">기본값으로</button>';
            $('#szReset').onclick = () => { delete h.size; changed({ hotspots: true }); renderHsForm(box, s, h); };
          }
        }
        if (k === 'font' || k === 'style') { changed({ hotspots: true }); renderHsForm(box, s, h); return; }
        if (k === 'icon' && !h.icon) delete h.icon;
        if (k === 'target' && !h.label) { h.label = (getScene(h.target) || {}).title || ''; const l = $('[data-k=label]', box); if (l) l.value = h.label; }
        changed({ hotspots: true });
      };
    });
    // 버튼 꾸미기 이벤트
    $$('[data-shape]', box).forEach((b) => b.onclick = () => {
      if (b.dataset.shape === 'default') delete h.shape; else h.shape = b.dataset.shape;
      changed({ hotspots: true }); renderHsForm(box, s, h);
    });
    const iconFile = $('#iconImgFile');
    if (iconFile) iconFile.onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const { blob } = await processImage(f, 512, true);
      h.iconImage = 'media/icon-' + uid() + '.' + extOf(blob, 'png');
      putFile(h.iconImage, blob);
      h.shape = 'image';
      changed({ hotspots: true }); renderHsForm(box, s, h);
    };
    const setColor = (c) => { if (c) h.color = c; else delete h.color; changed({ hotspots: true }); renderHsForm(box, s, h); };
    $$('[data-color]', box).forEach((b) => b.onclick = () => setColor(b.dataset.color));
    if ($('#hsColorPick')) $('#hsColorPick').onchange = (e) => setColor(e.target.value);
    $$('[data-rot]', box).forEach((b) => b.onclick = () => {
      const v = Number(b.dataset.rot);
      if (v) h.rotate = v; else delete h.rotate;
      $('[data-k=rotate]', box).value = v; $('#rotVal').textContent = v + '°';
      changed({ hotspots: true });
    });
    if ($('#hsFloor')) $('#hsFloor').onchange = (e) => { if (e.target.checked) h.floor = true; else delete h.floor; changed({ hotspots: true }); };
    if ($('#szReset')) $('#szReset').onclick = () => { delete h.size; changed({ hotspots: true }); renderHsForm(box, s, h); };
    // 안내판 아이콘 빠른 선택
    $$('[data-icon]', box).forEach((b) => b.onclick = () => {
      if (b.dataset.icon) h.icon = b.dataset.icon; else delete h.icon;
      $('[data-k=icon]', box).value = h.icon || '';
      changed({ hotspots: true });
    });
    // 이미지 (정보 카드 · 이미지 패널)
    const ib = $('#hsImg');
    if (ib) {
      const renderImg = () => {
        ib.innerHTML = (h.image ? '<img src="' + esc(resolve(h.image)) + '" alt="">' : '<span class="ed-muted">없음</span>') +
          '<label class="ed-filebtn ed-ghost">' + (h.image ? '바꾸기' : '사진 선택') + '<input type="file" accept="image/*" hidden></label>' +
          (h.image && h.type === 'info' ? '<button class="ed-danger" id="imgDel">빼기</button>' : '');
        $('input', ib).onchange = async (e) => {
          const f = e.target.files[0];
          if (!f) return;
          const { blob } = await processImage(f, 2048, true);
          h.image = 'media/' + uid() + '.' + extOf(blob, 'jpg');
          putFile(h.image, blob);
          changed({ hotspots: true });
          renderImg();
        };
        if ($('#imgDel')) $('#imgDel').onclick = () => { h.image = ''; changed({ hotspots: true }); renderImg(); };
      };
      renderImg();
    }
    // 퀴즈 보기
    if (h.type === 'quiz') {
      const renderChoices = () => {
        const cb = $('#choices');
        cb.innerHTML = h.choices.map((c, i) =>
          '<div class="ed-choice"><input type="radio" name="ans" value="' + i + '"' + (Number(h.answer) === i ? ' checked' : '') + ' title="정답으로"><input type="text" data-ci="' + i + '" value="' + esc(c) + '" placeholder="보기 ' + (i + 1) + '"><button data-rm="' + i + '" title="빼기">✕</button></div>').join('');
        $$('input[type=radio]', cb).forEach((r) => r.onchange = () => { h.answer = Number(r.value); changed(); });
        $$('input[data-ci]', cb).forEach((r) => r.oninput = () => { h.choices[Number(r.dataset.ci)] = r.value; changed(); });
        $$('button[data-rm]', cb).forEach((b) => b.onclick = () => {
          const i = Number(b.dataset.rm);
          if (h.choices.length <= 2) return alert('보기는 2개 이상 있어야 해요.');
          h.choices.splice(i, 1);
          if (Number(h.answer) === i) h.answer = 0; else if (Number(h.answer) > i) h.answer -= 1;
          changed();
          renderChoices();
        });
      };
      renderChoices();
      $('#addChoice').onclick = () => { if (h.choices.length >= 6) return; h.choices.push(''); changed(); renderChoices(); };
    }
  }

  /* ============ 미니맵 위치 지정 ============ */
  function mapPicker(s) {
    const t = S.tour;
    modal('<h2>"' + esc(s.title) + '" 위치를 지도에서 클릭하세요</h2><div class="ed-map-pick" id="mapPick"><img src="' + esc(resolve(t.map.image)) + '" alt=""></div>', true);
    const box = $('#mapPick');
    const draw = () => {
      $$('.ed-map-dot', box).forEach((d) => d.remove());
      t.scenes.filter((x) => x.mapPos).forEach((x) => {
        const d = document.createElement('div');
        d.className = 'ed-map-dot' + (x.id === s.id ? ' cur' : '');
        d.style.left = x.mapPos.x * 100 + '%';
        d.style.top = x.mapPos.y * 100 + '%';
        d.innerHTML = '<i>' + esc(x.title) + '</i>';
        box.appendChild(d);
      });
    };
    draw();
    box.onclick = (e) => {
      const r = $('img', box).getBoundingClientRect();
      s.mapPos = { x: Math.round((e.clientX - r.left) / r.width * 10000) / 10000, y: Math.round((e.clientY - r.top) / r.height * 10000) / 10000 };
      changed();
      draw();
      renderInspector();
    };
  }

  /* ============ 미리보기 ============ */
  let previewPlayer = null;
  function openPreview() {
    if (!S.tour || !S.tour.scenes.length) return alert('장면이 없어요.');
    $('#preview').hidden = false;
    previewPlayer = new TourPlayer($('#previewBox'), JSON.parse(JSON.stringify(S.tour)), { resolve, skipIntro: false });
    previewPlayer.start(S.sceneId);
  }
  function closePreview() {
    if (previewPlayer) { previewPlayer.destroy(); previewPlayer = null; }
    $('#preview').hidden = true;
  }

  /* ============ PC 폴더(저장소)에 바로 열기·저장 — 크롬·엣지 ============ */
  // geo_tour 저장소 폴더를 한 번 고르면, tours/<id>에서 열고 저장해요. 폴더 정보는 이 브라우저에 기억해요.
  const HAS_FS = typeof window.showDirectoryPicker === 'function';
  const KV = { // DB.clear()로 지워지지 않는 별도 저장소
    _p: null,
    open() {
      if (!this._p) this._p = new Promise((res, rej) => {
        const r = indexedDB.open('vtour-editor-settings', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      return this._p;
    },
    async get(k) { const db = await this.open(); return new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); },
    async put(k, v) { const db = await this.open(); return new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); }
  };
  let repo = null; // { root, tours } 디렉터리 핸들

  // 저장소 폴더 확인: 고른 폴더가 geo_tour(안에 tours 폴더가 있음)인지, tours 폴더 자체인지 판단
  async function resolveRepo(root) {
    try { const tours = await root.getDirectoryHandle('tours'); return { root, tours }; } catch (e) { /* 아래에서 확인 */ }
    try { await root.getFileHandle('index.json'); return { root: null, tours: root }; } catch (e) { /* */ }
    try { await root.getFileHandle('tour.json'); throw new Error('투어 폴더 하나(tours/' + root.name + ')를 고르셨어요. 그 위의 geo_tour 폴더를 골라 주세요.'); } catch (e) { if (e.message.includes('geo_tour')) throw e; }
    throw new Error('"' + root.name + '" 폴더 안에 tours 폴더가 없어요. GitHub 저장소 폴더(예: D:\\github\\geo_tour)를 골라 주세요.');
  }
  async function ensurePerm(h) {
    if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
    return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
  }
  // 버튼을 누를 때(사용자 동작) 불러야 함: 기억해 둔 폴더를 쓰거나, 새로 고르게 함
  async function getRepo(forcePick) {
    if (!HAS_FS) throw new Error('이 브라우저는 PC 폴더 저장을 지원하지 않아요. 크롬이나 엣지를 써 주세요. (zip 내보내기는 그대로 쓸 수 있어요)');
    if (repo && !forcePick && await ensurePerm(repo.root || repo.tours)) return repo;
    let h = forcePick ? null : await KV.get('repoDir');
    if (h && !(await ensurePerm(h))) h = null;
    if (!h) {
      h = await window.showDirectoryPicker({ id: 'geo-tour-repo', mode: 'readwrite' });
      if (!(await ensurePerm(h))) throw new Error('폴더 수정 권한이 없어요.');
    }
    repo = await resolveRepo(h);
    await KV.put('repoDir', h);
    showRepoName();
    return repo;
  }
  function showRepoName() {
    const el = $('#repoName');
    if (el) el.textContent = repo ? '📁 ' + (repo.root ? repo.root.name : repo.tours.name) : '';
  }
  async function readJson(dir, name) {
    const f = await (await dir.getFileHandle(name)).getFile();
    return JSON.parse(await f.text());
  }
  async function getDirPath(dir, path, create) { // 'images/a.jpg' → [images 폴더 핸들, 'a.jpg']
    const parts = path.split('/'); const name = parts.pop();
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: !!create });
    return [dir, name];
  }
  async function fileExists(dir, path) {
    try { const [d, n] = await getDirPath(dir, path); await d.getFileHandle(n); return true; } catch (e) { return false; }
  }
  async function writeFile(dir, path, data) {
    const [d, n] = await getDirPath(dir, path, true);
    const w = await (await d.getFileHandle(n, { create: true })).createWritable();
    await w.write(data); await w.close();
  }

  async function openFromRepo(forcePick) {
    const box = $('#siteList');
    try {
      const r = await getRepo(forcePick);
      let list = [];
      try { list = await readJson(r.tours, 'index.json'); } catch (e) { list = []; }
      // index.json에 없어도 tour.json이 있는 폴더는 보여 줌
      for await (const [name, h] of r.tours.entries()) {
        if (h.kind !== 'directory' || list.some((t) => t.id === name)) continue;
        try { await h.getFileHandle('tour.json'); list.push({ id: name, title: name + ' (목록에 없음)' }); } catch (e) { /* */ }
      }
      box.innerHTML = '<p class="ed-muted" style="margin:0 0 6px">' + esc(r.root ? r.root.name : r.tours.name) + ' 폴더의 투어 · <a href="#" id="rePick">다른 폴더 고르기</a></p>' +
        '<div class="ed-choicebox">' + list.map((t) =>
          '<button data-rid="' + esc(t.id) + '"><b>' + esc(t.title) + '</b><span>tours/' + esc(t.id) + '</span></button>').join('') + '</div>';
      $$('button[data-rid]', box).forEach((b) => b.onclick = () => loadFromRepo(b.dataset.rid));
      $('#rePick').onclick = (e) => { e.preventDefault(); openFromRepo(true); };
    } catch (e) {
      if (e.name === 'AbortError') return;
      box.innerHTML = '<span class="ed-muted">' + esc(e.message) + '</span>';
    }
  }

  async function loadFromRepo(id) {
    if (S.tour && S.tour.scenes.length && !confirm('지금 작업 중인 투어를 닫고 불러올까요?')) return;
    try {
      const r = await getRepo();
      const dir = await r.tours.getDirectoryHandle(id);
      const tour = await readJson(dir, 'tour.json');
      tour.id = tour.id || id;
      await DB.clear();
      resetFiles();
      const paths = collectPaths(tour);
      for (let i = 0; i < paths.length; i++) {
        setStatus('PC 폴더에서 읽는 중… (' + (i + 1) + '/' + paths.length + ')');
        try { const [d, n] = await getDirPath(dir, paths[i]); putFile(paths[i], await (await d.getFileHandle(n)).getFile()); } catch (e) { /* 없는 파일은 점검에서 알려 줌 */ }
      }
      S.dirty.clear(); // 방금 읽은 파일은 바뀐 게 아님
      await setTour(tour, '', true);
      closeModal();
      scheduleSave();
      setStatus('PC 폴더에서 "' + tour.title + '"을(를) 열었어요.');
    } catch (e) {
      if (e.name !== 'AbortError') alert('PC 폴더에서 열지 못했어요: ' + e.message);
      setStatus('');
    }
  }

  async function saveToRepo() {
    const t = S.tour;
    if (!t || !t.scenes.length) return alert('장면이 없어요.');
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(t.id || '')) return alert('투어 설정의 폴더 이름(영어)을 먼저 정해 주세요. (영어 소문자·숫자·-·_)');
    const errs = validate().filter((i) => i.level === 'error');
    if (errs.length && !confirm('오류가 ' + errs.length + '개 있어요. 그래도 저장할까요?\n(왼쪽 아래 [점검]에서 확인할 수 있어요)')) return;
    try {
      const r = await getRepo();
      const repoName = r.root ? r.root.name + '/tours' : r.tours.name;
      let exists = true;
      try { await r.tours.getDirectoryHandle(t.id); } catch (e) { exists = false; }
      const dir = await r.tours.getDirectoryHandle(t.id, { create: true });
      // 쓸 파일: 바뀐 파일 + 폴더에 아직 없는 파일
      const paths = collectPaths(t);
      const todo = [];
      for (const p of paths) if (S.dirty.has(p) || !(await fileExists(dir, p))) todo.push(p);
      if (!confirm((exists ? '덮어쓰기: ' : '새 투어 폴더 만들기: ') + repoName + '/' + t.id + '\n\n' +
        'tour.json과 사진·소리 파일 ' + todo.length + '개를 저장할까요?\n(투어에서 뺀 파일은 지우지 않고 남겨 둬요)')) return;
      for (let i = 0; i < todo.length; i++) {
        const p = todo[i];
        setStatus('PC 폴더에 저장 중… (' + (i + 1) + '/' + todo.length + ')');
        let blob = S.files.get(p);
        if (!blob) {
          const res = await fetch(resolve(p));
          if (!res.ok) throw new Error(p + ' 파일을 찾을 수 없어요.');
          blob = await res.blob();
        }
        await writeFile(dir, p, blob);
        S.dirty.delete(p);
      }
      await writeFile(dir, 'tour.json', JSON.stringify(JSON.parse(JSON.stringify(t)), null, 2) + '\n');
      // tours/index.json: 새 투어면 추가, 있으면 제목·소개만 맞춤
      let list = [];
      try { list = await readJson(r.tours, 'index.json'); } catch (e) { list = []; }
      const first = getScene(t.firstScene) || t.scenes[0];
      const short = (t.description || '').split('\n')[0];
      const ent = list.find((x) => x.id === t.id);
      let idxMsg = '';
      if (ent) { ent.title = t.title; }
      else { list.push({ id: t.id, title: t.title, description: short, thumbnail: 'tours/' + t.id + '/' + (first.thumb || first.panorama) }); idxMsg = ' · 메인 화면 목록(tours/index.json)에 새로 추가했어요'; }
      // 지도 위치도 목록에 맞춤
      const ent2 = list.find((x) => x.id === t.id);
      if (t.location) ent2.location = JSON.parse(JSON.stringify(t.location)); else delete ent2.location;
      if (t.badge) ent2.badge = JSON.parse(JSON.stringify(t.badge));   // 배지 칸을 비우면 목록의 예전 배지는 그대로 둠
      await writeFile(r.tours, 'index.json', JSON.stringify(list, null, 2) + '\n');
      setStatus('PC 폴더에 저장됨 ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }));
      modal('<h2>PC 폴더에 저장했어요</h2><p><b>' + esc(repoName + '/' + t.id) + '</b>' + esc(idxMsg) + '</p>' +
        '<ol style="line-height:1.8;padding-left:20px"><li>GitHub Desktop을 열면 Changes에 바뀐 파일이 보여요.</li>' +
        '<li>아래 Summary에 무엇을 고쳤는지 적고 <b>Commit to main</b> → <b>Push origin</b>을 눌러요.</li>' +
        '<li>1~2분 뒤 사이트에 반영돼요.</li></ol>');
    } catch (e) {
      if (e.name !== 'AbortError') alert('PC 폴더에 저장하지 못했어요: ' + e.message);
      setStatus('');
    }
  }

  // 사이트 공용 배경음악 (assets/music) — 여러 투어가 같은 파일을 씀
  const SHARED_BGM = [
    { name: '돌과 달빛 (동굴·산)', path: '../../assets/music/stone-and-moonlight.mp3' },
    { name: '바닷바람 오후 (화산 해안)', path: '../../assets/music/saltwater-afternoon.mp3' },
    { name: '여름 끝 물결 (바닷가 지층)', path: '../../assets/music/summer-fading-tide.mp3' },
    { name: '그라나도스 (클래식 피아노)', path: '../../assets/music/granados.mp3' }
  ];

  /* ============ 내보내기 ============ */
  function collectPaths(t) {
    const set = new Set();
    const add = (p) => { if (p && !/^(https?:|data:|blob:|\.\.\/)/.test(p)) set.add(p); };   // ../ 로 시작하면 사이트 공용 파일(예: 공용 배경음악) → 투어 폴더에 따로 저장하지 않음
    add(t.bgm);
    add(t.map && t.map.image);
    t.scenes.forEach((s) => {
      add(s.panorama); add(s.panoramaSmall); add(s.thumb); add(s.audio);
      s.hotspots.forEach((h) => add(h.image));
    });
    return Array.from(set);
  }

  async function exportZip() {
    const t = S.tour;
    if (!t || !t.scenes.length) return alert('장면이 없어요.');
    const errs = validate().filter((i) => i.level === 'error');
    if (errs.length && !confirm('오류가 ' + errs.length + '개 있어요. 그래도 내보낼까요?\n(왼쪽 아래 [점검]에서 확인할 수 있어요)')) return;
    try {
      const zip = new JSZip();
      const dir = zip.folder(t.id);
      const paths = collectPaths(t);
      for (let i = 0; i < paths.length; i++) {
        const p = paths[i];
        setStatus('파일 모으는 중… (' + (i + 1) + '/' + paths.length + ')');
        let blob = S.files.get(p);
        if (!blob) {
          const r = await fetch(resolve(p));
          if (!r.ok) throw new Error(p + ' 파일을 찾을 수 없어요.');
          blob = await r.blob();
        }
        dir.file(p, blob, { binary: true });
      }
      const clean = JSON.parse(JSON.stringify(t));
      dir.file('tour.json', JSON.stringify(clean, null, 2));
      const out = await zip.generateAsync({ type: 'blob' }, (m) => setStatus('zip 만드는 중… ' + Math.round(m.percent) + '%'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(out);
      a.download = t.id + '.zip';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      setStatus('내보내기 완료 (' + (out.size / 1048576).toFixed(1) + 'MB)');
      const first = getScene(t.firstScene) || t.scenes[0];
      const entry = { id: t.id, title: t.title, description: t.description, thumbnail: 'tours/' + t.id + '/' + (first.thumb || first.panorama) };
      if (t.location) entry.location = t.location;
      if (t.badge) entry.badge = t.badge;
      modal('<h2>내보내기 완료 — ' + esc(t.id) + '.zip</h2>' +
        '<p><b>사이트에 올리는 방법</b></p><ol style="line-height:1.8;padding-left:20px">' +
        '<li>zip을 풀면 <b>' + esc(t.id) + '</b> 폴더가 나와요. 이 폴더를 저장소의 <b>tours</b> 폴더 안에 넣어요.</li>' +
        '<li>새 투어라면 <b>tours/index.json</b>에 아래 내용을 한 항목으로 추가해요. (이미 있는 투어를 고친 거면 건너뛰세요)</li>' +
        '<li>GitHub에 올리면(커밋·푸시) 1~2분 뒤 사이트에 반영돼요.</li></ol>' +
        '<textarea class="ed-code" readonly id="idxJson">' + esc(JSON.stringify(entry, null, 2)) + '</textarea>' +
        '<div class="ed-row" style="margin-top:8px"><button id="cpIdx">복사</button></div>');
      $('#cpIdx').onclick = () => { navigator.clipboard.writeText($('#idxJson').value); $('#cpIdx').textContent = '복사됨'; };
    } catch (e) {
      alert('내보내기 실패: ' + e.message);
      setStatus('');
    }
  }

  /* ============ 모달 · 파일 선택 ============ */
  function modal(html, wide) {
    $('#modalBody').innerHTML = html;
    $('.ed-modal-card').classList.toggle('wide', !!wide);
    $('#modal').hidden = false;
  }
  function closeModal() { $('#modal').hidden = true; }
  function pickFile(accept, cb) {
    const inp = $('#fAny');
    inp.value = '';
    inp.accept = accept;
    inp.onchange = () => { if (inp.files[0]) cb(inp.files[0]); };
    inp.click();
  }

  /* ============ 시작 ============ */
  async function init() {
    S.player = new TourPlayer($('#stage'), { scenes: [] }, {
      editMode: true,
      resolve,
      onPick,
      onHotspotClick: (h) => { if (!S.addMode && !S.repickId) selectHs(h.id); },
      // 버튼을 끌어서 옮겼을 때
      onHotspotMove: (h, coords) => {
        const s = curScene();
        const hh = s && s.hotspots.find((x) => x.id === h.id);
        if (!hh) return;
        Object.assign(hh, coords);
        changed();
        selectHs(hh.id);
        setStatus('위치를 옮겼어요.');
      }
    });
    // 편집기 플레이어는 항상 S.tour를 보도록
    Object.defineProperty(S.player, 'tour', { get: () => S.tour || { scenes: [] }, set: () => {} });

    $('#bNew').onclick = newTour;
    $('#bOpen').onclick = openDialog;
    $('#bPreview').onclick = openPreview;
    $('#bExport').onclick = exportZip;
    if (HAS_FS) {
      $('#bSaveRepo').onclick = saveToRepo;
      KV.get('repoDir').then((h) => { if (h) { repo = null; $('#repoName').textContent = '📁 ' + h.name; } }).catch(() => {});
    } else {
      $('#bSaveRepo').hidden = true;
      $('#bExport').classList.add('ed-primary');
    }
    $('#previewX').onclick = closePreview;
    $('#modalX').onclick = closeModal;
    $('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };
    $('#fPano').onchange = (e) => { addScenes(e.target.files, 'pano'); e.target.value = ''; };
    $('#fFlat').onchange = (e) => { addScenes(e.target.files, 'flat'); e.target.value = ''; };
    $$('[data-add]').forEach((b) => b.onclick = () => {
      if (b.classList.contains('ed-on')) return cancelAdd();
      startAdd(b.dataset.add);
    });
    $('#bSetView').onclick = () => {
      const s = curScene();
      if (!s || s.type !== 'pano') return alert('360° 장면에서만 쓸 수 있어요.');
      const v = S.player.getView();
      if (!v) return;
      s.view = v;
      changed();
      renderInspector();
      setStatus('시작 시점을 저장했어요.');
    };
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('#preview').hidden) closePreview();
        else if (!$('#modal').hidden) closeModal();
        else cancelAdd();
      }
    });
    // 저장이 남아 있으면 떠나기 전에 바로 저장
    window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });
    // 투어 목록(메인 화면)으로: 저장을 마친 뒤 이동
    $('#bHome').onclick = async (e) => {
      e.preventDefault();
      if (saveTimer) { setStatus('저장 중…'); await saveNow(); }
      location.href = $('#bHome').getAttribute('href');
    };

    let draft = null;
    try { draft = await DB.get('draft'); } catch (e) { /* 개인정보 보호 모드 등 */ }
    if (draft && draft.tour) {
      await restoreDraft(draft);
    } else {
      await setTour(blankTour(), '');
      $('#secTour').open = true;
      modal('<h2>가상 답사 편집기</h2><p>왼쪽 <b>+ 360° 사진</b>으로 장면을 추가해서 새 투어를 만들거나, 위쪽 <b>불러오기</b>로 사이트에 있는 투어를 고칠 수 있어요.</p>' +
        '<p class="ed-muted">작업 내용은 이 브라우저에 자동 저장돼요. 다 만들면 <b>💻 PC 폴더에 저장</b>을 누르고 GitHub Desktop에서 커밋·푸시하면 사이트에 올라가요. (크롬·엣지가 아니면 <b>내보내기 (zip)</b>로 받아서 tours 폴더에 넣으세요.)</p>');
    }
  }

  init();
})();
