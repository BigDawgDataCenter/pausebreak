// The clock check and the other small tells. Tells our own counter, once per visit: which time zone this browser's clock is set to and how
// far that is from UTC, whether a program drives the browser, and whether something that calls itself an iPhone isn't one. The counter
// turns that into numbers per day and keeps nothing about a visit. It bans nobody. The privacy page explains it.
(function () {
  try {
    if (document.referrer.indexOf(location.origin + '/') === 0) return; // came from another page here: counted already
    var n = navigator, touch = n.maxTouchPoints;
    fetch('https://pausebreak-control.tyler-b26.workers.dev/api/clock', { method: 'POST', mode: 'no-cors', credentials: 'omit', keepalive: true, body: JSON.stringify({
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      ahead: -new Date().getTimezoneOffset(),
      robot: n.webdriver === true,
      fake: /iPhone/.test(n.userAgent) && (!/^iP/.test(n.platform || 'iP') || touch < 1 || touch > 5)
    }) }).catch(function () {});
  } catch (e) { /* an old browser: then not */ }
})();
