// Visit counting on the production host only: Cloudflare Web Analytics and the
// self-hosted Umami. Neither sets cookies; Umami drops the query string and hash.
(function () {
  if (location.hostname !== 'netview.hwpark.net') return;
  function add(src, attrs) {
    var s = document.createElement('script');
    s.defer = true;
    s.src = src;
    for (var k in attrs) s.setAttribute(k, attrs[k]);
    document.head.appendChild(s);
  }
  add('https://static.cloudflareinsights.com/beacon.min.js', {'data-cf-beacon': '{"token":"7f06d18eadb549b8860cd422b9887a91"}'});
  add('https://umami.hwpark.net/script.js', {
    'data-website-id': 'c74d0dff-0d96-41aa-99d8-9eb6a09a4ba9',
    'data-domains': 'netview.hwpark.net',
    'data-exclude-search': 'true',
    'data-exclude-hash': 'true'
  });
})();
