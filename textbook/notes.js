/* notes.js — small helpers for the 'Lesson Explained' notes pages.
   1. Short bullet lists flow into two columns to use the page width.
   2. On screen, a 1 / 2 column switch (remembered per device). */
(function () {
  var page = document.querySelector('.page'); if (!page) return;
  if (window.self !== window.top) document.documentElement.style.zoom = '0.9';   /* a little smaller inside the portal */
  [].forEach.call(page.querySelectorAll('ul'), function (ul) {
    if (ul.closest('.card,.cols,.fig-side,.key')) return;
    var li = ul.children, n = li.length, total = 0;
    for (var i = 0; i < n; i++) total += li[i].textContent.length;
    if (n >= 3 && total / n < 150) ul.classList.add('split');
  });
  var hero = page.querySelector('.hero'), foot = page.querySelector('.foot'), flow = document.createElement('div');
  flow.className = 'flow';
  var kids = [].slice.call(page.children).filter(function (k) { return k !== hero && k !== foot; });
  if (kids.length) { page.insertBefore(flow, kids[0]); kids.forEach(function (k) { flow.appendChild(k); }); }
  var sw = document.createElement('div'); sw.className = 'colswitch';
  sw.innerHTML = '<button type="button" data-c="1">1 column</button><button type="button" data-c="2">2 columns</button>';
  document.body.appendChild(sw);
  function set(c) { document.body.classList.toggle('two', c === '2');
    [].forEach.call(sw.children, function (b) { b.classList.toggle('on', b.getAttribute('data-c') === c); });
    try { localStorage.setItem('gc-notes-cols', c); } catch (e) {} }
  var saved = '1'; try { saved = localStorage.getItem('gc-notes-cols') || '1'; } catch (e) {}
  set(saved);
  sw.addEventListener('click', function (e) { var c = e.target.getAttribute && e.target.getAttribute('data-c'); if (c) set(c); });
})();
