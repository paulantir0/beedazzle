// Applies a saved Light or Dark choice before the page paints, so a pinned theme never flashes the
// system one. A file rather than an inline script because the site's CSP allows only 'self'.
// src/lib/theme.ts owns the choice after load; the key and colors here must match it.
;(function () {
  var choice = null
  try {
    choice = localStorage.getItem('bd-theme')
  } catch (e) {}
  if (choice !== 'light' && choice !== 'dark') return
  document.documentElement.setAttribute('data-theme', choice)
  // Before the stylesheet arrives, the color-scheme meta decides the blank page's color.
  var scheme = document.querySelector('meta[name="color-scheme"]')
  if (scheme) scheme.setAttribute('content', choice)
  var metas = document.querySelectorAll('meta[name="theme-color"]')
  for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', choice === 'dark' ? '#0b0b0c' : '#ffffff')
})()
