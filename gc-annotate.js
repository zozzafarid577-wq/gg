/* ============================================================================
   gc-annotate.js — full-workspace student scratch / annotation layer
   ----------------------------------------------------------------------------
   A self-contained, dependency-free overlay that lets a student write ANYWHERE
   across the test workspace (including blank margins beside a question) while
   solving. Vector model + viewport-culled rendering keeps it smooth; strokes
   live in page/world coordinates so they stay glued to their question as the
   page scrolls and survive question navigation. Persists to localStorage.

   It never blocks answering: the resting tool is "Answer" (canvas is fully
   click-through). Picking a drawing tool captures pointer input; Esc / Answer
   returns control to the page.

   Usage:  GCAnnotate.mount({ surfaceId: 'test:evolution' });
   API:    GCAnnotate.clear()  GCAnnotate.destroy()  GCAnnotate.toggleFocus()
   ========================================================================== */
(function () {
  'use strict';

  var PALETTE = [
    { id: 'ink',    hex: null,      label: 'Ink (adapts to theme)' }, // resolved per theme
    { id: 'purple', hex: '#a0509f', label: 'Purple' },
    { id: 'red',    hex: '#e5484d', label: 'Red' },
    { id: 'blue',   hex: '#3b82f6', label: 'Blue' },
    { id: 'green',  hex: '#22a06b', label: 'Green' },
    { id: 'amber',  hex: '#f0a020', label: 'Amber' }
  ];
  var SIZES = [
    { id: 's', w: 2,  dot: 5 },
    { id: 'm', w: 4,  dot: 8 },
    { id: 'l', w: 8,  dot: 12 }
  ];
  var TOOLS = ['answer', 'pen', 'marker', 'line', 'rect', 'arrow', 'text', 'sticky', 'erase', 'select'];

  var ICON = {
    answer: '<svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.5L11 20 5 3z"/></svg>',
    pen:    '<svg viewBox="0 0 24 24"><path d="M15 4l5 5L8.5 20.5 3 22l1.5-5.5L15 4z"/></svg>',
    marker: '<svg viewBox="0 0 24 24"><path d="M4 20h5l9-9-4-4-9 9v4z"/><path d="M13 7l4 4"/></svg>',
    line:   '<svg viewBox="0 0 24 24"><path d="M5 19L19 5"/></svg>',
    rect:   '<svg viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="12" rx="1.5"/></svg>',
    arrow:  '<svg viewBox="0 0 24 24"><path d="M5 19L19 5"/><path d="M11 5h8v8"/></svg>',
    text:   '<svg viewBox="0 0 24 24"><path d="M5 6h14M12 6v13M9 19h6"/></svg>',
    sticky: '<svg viewBox="0 0 24 24"><path d="M4 4h16v11l-5 5H4z"/><path d="M20 15h-5v5"/></svg>',
    erase:  '<svg viewBox="0 0 24 24"><path d="M4 15l7-7 6 6-4 4H7l-3-3z"/><path d="M9 20h9"/></svg>',
    select: '<svg viewBox="0 0 24 24"><path d="M6 3l14 9-6 1 3 6-3 1-3-6-4 4V3z"/></svg>',
    undo:   '<svg viewBox="0 0 24 24"><path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-2"/></svg>',
    redo:   '<svg viewBox="0 0 24 24"><path d="M15 7l5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h2"/></svg>',
    clear:  '<svg viewBox="0 0 24 24"><path d="M6 7h12M9 7V4h6v3M8 7l1 13h6l1-13"/></svg>',
    focus:  '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    hide:   '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    show:   '<svg viewBox="0 0 24 24"><path d="M15 4l-6 6 6 6"/></svg>'
  };

  // ---- instance state ------------------------------------------------------
  var S = null; // set on mount

  function themeIsDark() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t === 'dark') return true;
    if (t === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function inkColor() { return themeIsDark() ? '#ece3ee' : '#2e1a2e'; }
  function resolve(c) { return (c === 'ink' || c == null) ? inkColor() : c; }

  // ---- persistence ---------------------------------------------------------
  function storageKey() { return 'gc-annot:' + (S.surfaceId || 'default'); }
  var saveTimer = null;
  function scheduleSave() {
    setStatus('Saving…');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 500);
  }
  function saveNow() {
    try { localStorage.setItem(storageKey(), JSON.stringify(S.objects)); setStatus('Saved'); }
    catch (e) { setStatus(''); }
  }
  function load() {
    try {
      var raw = localStorage.getItem(storageKey());
      S.objects = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(S.objects)) S.objects = [];
    } catch (e) { S.objects = []; }
  }

  // ---- undo / redo ---------------------------------------------------------
  function snapshot() {
    S.undo.push(JSON.stringify(S.objects));
    if (S.undo.length > 50) S.undo.shift();
    S.redo.length = 0;
    syncUndoButtons();
  }
  function undo() {
    if (!S.undo.length) return;
    S.redo.push(JSON.stringify(S.objects));
    S.objects = JSON.parse(S.undo.pop());
    afterMutation(); syncUndoButtons();
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(JSON.stringify(S.objects));
    S.objects = JSON.parse(S.redo.pop());
    afterMutation(); syncUndoButtons();
  }
  function afterMutation() { requestRender(); scheduleSave(); }

  // ---- coordinate + geometry helpers --------------------------------------
  function worldFromEvent(e) {
    return { x: e.clientX + window.pageXOffset, y: e.clientY + window.pageYOffset };
  }
  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
  function bbox(o) {
    if (o.type === 'stroke') {
      var xs = [], ys = [];
      for (var i = 0; i < o.pts.length; i++) { xs.push(o.pts[i][0]); ys.push(o.pts[i][1]); }
      return [Math.min.apply(0, xs), Math.min.apply(0, ys), Math.max.apply(0, xs), Math.max.apply(0, ys)];
    }
    if (o.type === 'line' || o.type === 'rect' || o.type === 'arrow')
      return [Math.min(o.a[0], o.b[0]), Math.min(o.a[1], o.b[1]), Math.max(o.a[0], o.b[0]), Math.max(o.a[1], o.b[1])];
    if (o.type === 'text') return [o.x, o.y, o.x + (o.w || 160), o.y + (o.h || 30)];
    if (o.type === 'sticky') return [o.x, o.y, o.x + (o.w || 170), o.y + (o.h || 120)];
    return [0, 0, 0, 0];
  }
  function hit(o, x, y, pad) {
    pad = pad || 8;
    if (o.type === 'stroke') {
      for (var i = 0; i < o.pts.length; i++)
        if (dist2(x, y, o.pts[i][0], o.pts[i][1]) < (pad + (o.size || 3)) * (pad + (o.size || 3))) return true;
      return false;
    }
    var b = bbox(o);
    return x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
  }
  function topAt(x, y) {
    for (var i = S.objects.length - 1; i >= 0; i--) if (hit(S.objects[i], x, y)) return i;
    return -1;
  }
  function translate(o, dx, dy) {
    if (o.type === 'stroke') { for (var i = 0; i < o.pts.length; i++) { o.pts[i][0] += dx; o.pts[i][1] += dy; } }
    else if (o.a) { o.a[0] += dx; o.a[1] += dy; o.b[0] += dx; o.b[1] += dy; }
    else { o.x += dx; o.y += dy; }
  }

  // ---- rendering -----------------------------------------------------------
  var renderQueued = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
  }
  function render() {
    renderQueued = false;
    var cv = S.canvas, ctx = S.ctx, dpr = S.dpr;
    var vw = window.innerWidth, vh = window.innerHeight;
    var ox = window.pageXOffset, oy = window.pageYOffset;
    ctx.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
    ctx.clearRect(ox, oy, vw, vh);
    var top = oy - 40, bot = oy + vh + 40, left = ox - 40, right = ox + vw + 40;
    for (var i = 0; i < S.objects.length; i++) {
      var o = S.objects[i], b = bbox(o);
      if (b[2] < left || b[0] > right || b[3] < top || b[1] > bot) continue; // cull
      drawObject(ctx, o);
    }
  }
  function drawObject(ctx, o) {
    ctx.save();
    var col = resolve(o.color);
    if (o.type === 'stroke') {
      ctx.strokeStyle = col; ctx.lineWidth = o.size || 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalAlpha = o.alpha != null ? o.alpha : 1;
      ctx.beginPath();
      var p = o.pts;
      if (p.length) { ctx.moveTo(p[0][0], p[0][1]); for (var i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]); }
      ctx.stroke();
    } else if (o.type === 'line' || o.type === 'arrow') {
      ctx.strokeStyle = col; ctx.lineWidth = o.size || 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(o.a[0], o.a[1]); ctx.lineTo(o.b[0], o.b[1]); ctx.stroke();
      if (o.type === 'arrow') {
        var ang = Math.atan2(o.b[1] - o.a[1], o.b[0] - o.a[0]), h = 10 + (o.size || 3) * 1.5;
        ctx.beginPath();
        ctx.moveTo(o.b[0], o.b[1]);
        ctx.lineTo(o.b[0] - h * Math.cos(ang - 0.4), o.b[1] - h * Math.sin(ang - 0.4));
        ctx.moveTo(o.b[0], o.b[1]);
        ctx.lineTo(o.b[0] - h * Math.cos(ang + 0.4), o.b[1] - h * Math.sin(ang + 0.4));
        ctx.stroke();
      }
    } else if (o.type === 'rect') {
      ctx.strokeStyle = col; ctx.lineWidth = o.size || 3;
      ctx.strokeRect(Math.min(o.a[0], o.b[0]), Math.min(o.a[1], o.b[1]), Math.abs(o.b[0] - o.a[0]), Math.abs(o.b[1] - o.a[1]));
    } else if (o.type === 'text') {
      ctx.fillStyle = col; ctx.textBaseline = 'top';
      ctx.font = (o.fs || 18) + 'px Montserrat, system-ui, sans-serif';
      drawLines(ctx, o.text, o.x, o.y, o.fs || 18);
    } else if (o.type === 'sticky') {
      var w = o.w || 170, h = o.h || 120, dark = themeIsDark();
      ctx.fillStyle = dark ? '#4a4110' : '#fff6b8';
      ctx.strokeStyle = dark ? '#7a6a1e' : '#e6c84e'; ctx.lineWidth = 1;
      roundRect(ctx, o.x, o.y, w, h, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = dark ? '#fbeec0' : '#3a2f00'; ctx.textBaseline = 'top';
      ctx.font = '15px Montserrat, system-ui, sans-serif';
      drawLines(ctx, o.text, o.x + 10, o.y + 10, 15, w - 20);
    }
    ctx.restore();
  }
  function drawLines(ctx, text, x, y, fs, maxw) {
    var lines = String(text || '').split('\n'), lh = fs * 1.35;
    for (var i = 0; i < lines.length; i++) {
      if (maxw) { wrapLine(ctx, lines[i], x, y, lh, maxw); y += lh * Math.max(1, wrapCount(ctx, lines[i], maxw)); }
      else { ctx.fillText(lines[i], x, y); y += lh; }
    }
  }
  function wrapCount(ctx, s, maxw) {
    var words = s.split(' '), line = '', n = 1;
    for (var i = 0; i < words.length; i++) {
      var t = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(t).width > maxw && line) { n++; line = words[i]; } else line = t;
    }
    return n;
  }
  function wrapLine(ctx, s, x, y, lh, maxw) {
    var words = s.split(' '), line = '';
    for (var i = 0; i < words.length; i++) {
      var t = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(t).width > maxw && line) { ctx.fillText(line, x, y); y += lh; line = words[i]; } else line = t;
    }
    ctx.fillText(line, x, y);
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // ---- canvas sizing -------------------------------------------------------
  function resize() {
    var cv = S.canvas, dpr = window.devicePixelRatio || 1;
    S.dpr = dpr;
    cv.width = window.innerWidth * dpr; cv.height = window.innerHeight * dpr;
    cv.style.width = window.innerWidth + 'px'; cv.style.height = window.innerHeight + 'px';
    requestRender();
  }

  // ---- input ---------------------------------------------------------------
  function setTool(t) {
    S.tool = t;
    var draw = (t !== 'answer' && t !== 'select');
    S.canvas.style.pointerEvents = (t === 'answer') ? 'none' : 'auto';
    S.canvas.classList.toggle('gc-draw', draw);
    S.canvas.classList.toggle('gc-select', t === 'select');
    // Any active tool captures touch (finger draws / drags); only Answer mode
    // leaves native scroll+zoom to the page. To scroll on a touch device,
    // tap Answer (Esc) first.
    S.canvas.style.touchAction = (t === 'answer') ? 'auto' : 'none';
    var btns = S.bar.querySelectorAll('[data-tool]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-tool') === t;
      btns[i].classList.toggle('gc-on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function newStrokeObject(w) {
    var marker = S.tool === 'marker';
    return {
      type: 'stroke', tool: S.tool, color: S.color,
      size: marker ? Math.max(10, w * 3) : w,
      alpha: marker ? 0.32 : 1, pts: []
    };
  }

  function onDown(e) {
    if (S.tool === 'answer') return;
    // palm rejection: once a pen is seen, ignore touch for drawing
    if (e.pointerType === 'pen') S.penSeen = true;
    if (S.penSeen && e.pointerType === 'touch') return;
    // second finger → let the browser scroll/zoom, abort any stroke
    if (e.pointerType === 'touch') { S.touches++; if (S.touches > 1) { cancelDraw(); return; } }
    var w = worldFromEvent(e);

    if (S.tool === 'text' || S.tool === 'sticky') { openEditor(e.clientX, e.clientY, w, S.tool); return; }
    if (S.tool === 'erase') { snapshot(); S.erasing = true; eraseAt(w.x, w.y); capture(e); return; }
    if (S.tool === 'select') {
      var idx = topAt(w.x, w.y);
      if (idx >= 0) { snapshot(); S.dragIdx = idx; S.dragLast = w; capture(e); }
      return;
    }
    // drawing tools
    snapshot();
    e.preventDefault();
    S.active = true; S.last = w;
    var size = SIZES.filter(function (s) { return s.id === S.size; })[0].w;
    if (S.tool === 'pen' || S.tool === 'marker') {
      S.cur = newStrokeObject(size); S.cur.pts.push([w.x, w.y]); S.objects.push(S.cur);
    } else { // line / rect / arrow
      S.cur = { type: S.tool, color: S.color, size: size, a: [w.x, w.y], b: [w.x, w.y] };
      S.objects.push(S.cur);
    }
    capture(e); requestRender();
  }
  function onMove(e) {
    var w = worldFromEvent(e);
    if (S.erasing) { eraseAt(w.x, w.y); return; }
    if (S.dragIdx != null) {
      translate(S.objects[S.dragIdx], w.x - S.dragLast.x, w.y - S.dragLast.y);
      S.dragLast = w; requestRender(); return;
    }
    if (!S.active || !S.cur) return;
    e.preventDefault();
    if (S.cur.type === 'stroke') {
      var p = S.cur.pts[S.cur.pts.length - 1];
      if (dist2(w.x, w.y, p[0], p[1]) >= 4) S.cur.pts.push([w.x, w.y]); // simplify
    } else { S.cur.b = [w.x, w.y]; }
    requestRender();
  }
  function onUp(e) {
    if (e.pointerType === 'touch' && S.touches > 0) S.touches--;
    if (S.erasing) { S.erasing = false; afterMutation(); return; }
    if (S.dragIdx != null) { S.dragIdx = null; afterMutation(); return; }
    if (!S.active) return;
    S.active = false;
    // discard zero-length shapes/dots
    if (S.cur && S.cur.type !== 'stroke' && S.cur.a[0] === S.cur.b[0] && S.cur.a[1] === S.cur.b[1]) {
      S.objects.pop();
    }
    S.cur = null; afterMutation();
  }
  function cancelDraw() {
    if (S.active && S.cur) { S.objects.pop(); S.cur = null; }
    S.active = false; requestRender();
  }
  function capture(e) { try { S.canvas.setPointerCapture(e.pointerId); } catch (_) {} }
  function eraseAt(x, y) {
    var removed = false;
    for (var i = S.objects.length - 1; i >= 0; i--) if (hit(S.objects[i], x, y, 6)) { S.objects.splice(i, 1); removed = true; }
    if (removed) requestRender();
  }

  // ---- text / sticky editor ------------------------------------------------
  function openEditor(sx, sy, world, kind) {
    closeEditor();
    var ta = document.createElement('textarea');
    ta.className = 'gc-annot-editor' + (kind === 'sticky' ? ' gc-sticky' : '');
    ta.rows = 1; ta.style.left = sx + 'px'; ta.style.top = sy + 'px';
    if (kind === 'sticky') { ta.style.width = '170px'; ta.style.minHeight = '110px'; }
    if (kind === 'text') ta.style.color = resolve(S.color);
    document.body.appendChild(ta);
    ta.focus();
    S.editor = { el: ta, world: world, kind: kind };
    var commit = function () { commitEditor(); };
    ta.addEventListener('blur', commit);
    ta.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ta.value = ''; ta.blur(); }
      if (ev.key === 'Enter' && !ev.shiftKey && kind === 'text') { ev.preventDefault(); ta.blur(); }
    });
    ta.addEventListener('input', function () { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; });
  }
  function commitEditor() {
    if (!S.editor) return;
    var ed = S.editor, val = ed.el.value.trim();
    S.editor = null;
    if (ed.el.parentNode) ed.el.parentNode.removeChild(ed.el);
    if (!val) return;
    snapshot();
    if (ed.kind === 'sticky') S.objects.push({ type: 'sticky', x: ed.world.x, y: ed.world.y, w: 170, h: 120, text: val });
    else S.objects.push({ type: 'text', x: ed.world.x, y: ed.world.y, color: S.color, fs: 18, text: val });
    afterMutation();
  }
  function closeEditor() { if (S.editor) { var e = S.editor; S.editor = null; if (e.el.parentNode) e.el.parentNode.removeChild(e.el); } }

  // ---- toolbar -------------------------------------------------------------
  function btn(icon, label, tool) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'gc-annot-btn'; b.innerHTML = icon;
    b.setAttribute('title', label); b.setAttribute('aria-label', label);
    if (tool) b.setAttribute('data-tool', tool);
    return b;
  }
  function group() { var g = document.createElement('div'); g.className = 'gc-annot-group'; return g; }
  function sep() { var s = document.createElement('span'); s.className = 'gc-annot-sep'; return s; }

  function buildBar() {
    var bar = document.createElement('div');
    bar.className = 'gc-annot-bar'; bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Annotation tools');

    var gTools = group();
    var toolDefs = [
      ['answer', 'Answer mode — click through to the test (Esc)'],
      ['pen', 'Pen (P)'], ['marker', 'Highlighter (H)'], ['line', 'Line'],
      ['rect', 'Rectangle'], ['arrow', 'Arrow'], ['text', 'Text (T)'],
      ['sticky', 'Sticky note'], ['erase', 'Eraser (E)'], ['select', 'Select & move (V)']
    ];
    toolDefs.forEach(function (d) {
      var b = btn(ICON[d[0]], d[1], d[0]);
      b.addEventListener('click', function () { setTool(d[0]); });
      gTools.appendChild(b);
    });

    var gColor = group();
    PALETTE.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gc-annot-color'; b.setAttribute('data-color', c.id);
      b.setAttribute('title', c.label); b.setAttribute('aria-label', c.label);
      b.style.background = c.hex || 'linear-gradient(135deg,#2e1a2e 50%,#ece3ee 50%)';
      b.addEventListener('click', function () { setColor(c.id); });
      gColor.appendChild(b);
    });

    var gSize = group(); gSize.className += ' gc-annot-sizes';
    SIZES.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gc-annot-size'; b.setAttribute('data-size', s.id);
      b.setAttribute('title', 'Stroke ' + s.id.toUpperCase()); b.setAttribute('aria-label', 'Stroke size ' + s.id);
      var i = document.createElement('i'); i.style.width = s.dot + 'px'; i.style.height = s.dot + 'px'; b.appendChild(i);
      b.addEventListener('click', function () { setSize(s.id); });
      gSize.appendChild(b);
    });

    var gAct = group();
    var bUndo = btn(ICON.undo, 'Undo (Ctrl+Z)'); bUndo.addEventListener('click', undo); S.undoBtn = bUndo;
    var bRedo = btn(ICON.redo, 'Redo (Ctrl+Shift+Z)'); bRedo.addEventListener('click', redo); S.redoBtn = bRedo;
    var bClear = btn(ICON.clear, 'Clear all annotations'); bClear.addEventListener('click', clearAll);
    var bFocus = btn(ICON.focus, 'Focus mode'); bFocus.addEventListener('click', toggleFocus);
    var bHide = btn(ICON.hide, 'Hide toolbar'); bHide.addEventListener('click', function () { document.body.classList.add('gc-annot-hidden'); });
    gAct.appendChild(bUndo); gAct.appendChild(bRedo); gAct.appendChild(bClear); gAct.appendChild(bFocus); gAct.appendChild(bHide);

    var status = document.createElement('span'); status.className = 'gc-annot-status'; S.statusEl = status;

    bar.appendChild(gTools); bar.appendChild(sep());
    bar.appendChild(gColor); bar.appendChild(sep());
    bar.appendChild(gSize); bar.appendChild(sep());
    bar.appendChild(gAct); bar.appendChild(status);
    return bar;
  }
  function setColor(id) {
    S.color = id;
    var els = S.bar.querySelectorAll('[data-color]');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('gc-on', els[i].getAttribute('data-color') === id);
    if (S.tool === 'answer' || S.tool === 'select' || S.tool === 'erase') setTool('pen');
  }
  function setSize(id) {
    S.size = id;
    var els = S.bar.querySelectorAll('[data-size]');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('gc-on', els[i].getAttribute('data-size') === id);
  }
  function setStatus(t) { if (S.statusEl) S.statusEl.textContent = t; }
  function syncUndoButtons() {
    if (S.undoBtn) S.undoBtn.disabled = !S.undo.length;
    if (S.redoBtn) S.redoBtn.disabled = !S.redo.length;
  }
  function clearAll() {
    if (!S.objects.length) return;
    if (!window.confirm('Clear all your annotations on this test? This cannot be undone from here.')) return;
    snapshot(); S.objects = []; afterMutation();
  }
  function toggleFocus() {
    var on = document.body.classList.toggle('gc-annot-focus');
    try { if (on && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      else if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) {}
  }

  // ---- keyboard ------------------------------------------------------------
  function onKey(e) {
    if (S.editor) return; // don't steal keys while typing a note
    var mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && (e.key === 'y')) { e.preventDefault(); redo(); return; }
    if (e.key === 'Escape') { setTool('answer'); return; }
    if (mod) return;
    var map = { p: 'pen', h: 'marker', t: 'text', e: 'erase', v: 'select' };
    if (map[e.key]) setTool(map[e.key]);
  }

  // ---- lifecycle -----------------------------------------------------------
  function mount(opts) {
    opts = opts || {};
    if (S) destroy();
    S = {
      surfaceId: opts.surfaceId, objects: [], undo: [], redo: [],
      tool: 'answer', color: 'ink', size: 'm',
      dpr: 1, active: false, cur: null, last: null,
      erasing: false, dragIdx: null, dragLast: null, editor: null,
      penSeen: false, touches: 0
    };
    var canvas = document.createElement('canvas');
    canvas.className = 'gc-annot-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    S.canvas = canvas; S.ctx = canvas.getContext('2d');
    var scrim = document.createElement('div'); scrim.className = 'gc-annot-scrim';
    var handle = document.createElement('button');
    handle.type = 'button'; handle.className = 'gc-annot-handle';
    handle.setAttribute('title', 'Show annotation toolbar'); handle.setAttribute('aria-label', 'Show annotation toolbar');
    handle.innerHTML = ICON.pen;
    handle.addEventListener('click', function () { document.body.classList.remove('gc-annot-hidden'); });

    document.body.appendChild(scrim);
    document.body.appendChild(canvas);
    S.bar = buildBar();
    document.body.appendChild(S.bar);
    document.body.appendChild(handle);
    S.scrim = scrim; S.handle = handle;

    load(); resize();
    setTool('answer'); setColor('ink'); setSize('m'); syncUndoButtons(); setStatus('');

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('scroll', requestRender, { passive: true });
    window.addEventListener('resize', resize);
    document.addEventListener('keydown', onKey);
    S._theme = new MutationObserver(requestRender);
    S._theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('pagehide', saveNow);
    S._mm = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    if (S._mm && S._mm.addEventListener) S._mm.addEventListener('change', requestRender);

    return window.GCAnnotate;
  }
  function destroy() {
    if (!S) return;
    saveNow();
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('scroll', requestRender);
    window.removeEventListener('resize', resize);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('pagehide', saveNow);
    if (S._theme) S._theme.disconnect();
    if (S._mm && S._mm.removeEventListener) S._mm.removeEventListener('change', requestRender);
    [S.canvas, S.bar, S.scrim, S.handle].forEach(function (el) { if (el && el.parentNode) el.parentNode.removeChild(el); });
    closeEditor();
    S = null;
  }

  window.GCAnnotate = {
    mount: mount,
    destroy: destroy,
    clear: function () { if (S) { snapshot(); S.objects = []; afterMutation(); } },
    toggleFocus: toggleFocus
  };
})();
