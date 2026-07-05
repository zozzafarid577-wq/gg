/* ============================================================================
   gc-theme.js — Gcourses light/dark theme controller (no dependencies)
   ----------------------------------------------------------------------------
   Pairs with gc-tokens.css. Responsibilities:
     • persist the user's explicit choice in localStorage ('gc-theme')
     • reflect it onto <html data-theme="…"> ('dark' | 'light' | absent=auto)
     • auto-inject one accessible floating toggle (skip if the page already
       provides an element with [data-gc-theme-toggle])
     • keep the toggle icon in sync when the OS theme changes in auto mode

   FIRST-PAINT NOTE: to avoid a flash of the wrong theme, add this one line to
   each page's <head> BEFORE any stylesheet:
     <script>try{var t=localStorage.getItem('gc-theme');if(t)document.documentElement.dataset.theme=t;}catch(e){}</script>
   ========================================================================== */
(function () {
  'use strict';
  var KEY = 'gc-theme';
  var root = document.documentElement;
  var mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  /** The theme actually showing right now (resolves 'auto' against the OS). */
  function effective() {
    var s = stored();
    if (s === 'dark' || s === 'light') return s;
    return (mql && mql.matches) ? 'dark' : 'light';
  }
  function apply(choice) {
    if (choice === 'dark' || choice === 'light') root.setAttribute('data-theme', choice);
    else root.removeAttribute('data-theme'); // auto → let the media query govern
    syncToggle();
  }
  function set(choice) {
    try {
      if (choice === 'dark' || choice === 'light') localStorage.setItem(KEY, choice);
      else localStorage.removeItem(KEY);
    } catch (e) {}
    apply(choice);
  }
  /** Flip to the opposite of what's currently visible (explicit choice). */
  function toggle() { set(effective() === 'dark' ? 'light' : 'dark'); }

  var toggleEls = [];
  function syncToggle() {
    var dark = effective() === 'dark';
    for (var i = 0; i < toggleEls.length; i++) {
      var el = toggleEls[i];
      el.setAttribute('aria-pressed', dark ? 'true' : 'false');
      el.setAttribute('title', dark ? 'Switch to light mode' : 'Switch to dark mode');
      el.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    }
  }

  var ICONS =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<g class="gc-moon"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8Z"/></g>' +
      '<g class="gc-sun"><circle cx="12" cy="12" r="4"/>' +
        '<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>' +
      '</g></svg>';

  function wire(el) {
    if (!el || el.__gcThemeWired) return;
    el.__gcThemeWired = true;
    if (!el.innerHTML.trim()) el.innerHTML = ICONS;
    el.addEventListener('click', function (e) { e.preventDefault(); toggle(); });
    toggleEls.push(el);
  }

  // Are we the top-level document, or embedded (portal loads lessons/tests as
  // same-origin iframes)? Only the top document owns the floating button.
  var isTop = true;
  try { isTop = (window.self === window.top); } catch (e) { isTop = false; }

  function init() {
    // Page-provided toggles first…
    var provided = document.querySelectorAll('[data-gc-theme-toggle]');
    for (var i = 0; i < provided.length; i++) wire(provided[i]);
    // …otherwise inject one floating control, but never inside an iframe
    // (that would stack a button per embedded lesson).
    if (!toggleEls.length && isTop) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gc-theme-toggle';
      wire(btn);
      document.body.appendChild(btn);
    }
    // Reflect the stored choice (the inline head snippet already set the
    // attribute; this keeps things consistent if that snippet was absent).
    apply(stored() || 'auto');
    // Follow OS changes while in auto mode.
    if (mql) {
      var onChange = function () { if (!stored()) apply('auto'); };
      if (mql.addEventListener) mql.addEventListener('change', onChange);
      else if (mql.addListener) mql.addListener(onChange);
    }
    // Propagate a choice made in another same-origin document (e.g. the parent
    // portal) to this one live — themes embedded iframes without a reload.
    window.addEventListener('storage', function (e) {
      if (e.key === KEY) apply(stored() || 'auto');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Public API for pages that want to build their own controls.
  window.GCTheme = { toggle: toggle, set: set, effective: effective };
})();
