// Umami visit counting on the production host only. It sets no cookies and
// drops the query string and hash. Cloudflare Web Analytics is injected by the
// edge itself (see the script-src entry in _headers), not by this file.
(function () {
  if (location.hostname !== 'netview.hwpark.net') return;
  var s = document.createElement('script');
  s.defer = true;
  s.src = 'https://umami.hwpark.net/script.js';
  var attrs = {
    'data-website-id': 'c74d0dff-0d96-41aa-99d8-9eb6a09a4ba9',
    'data-domains': 'netview.hwpark.net',
    'data-exclude-search': 'true',
    'data-exclude-hash': 'true'
  };
  for (var k in attrs) s.setAttribute(k, attrs[k]);
  document.head.appendChild(s);
})();
