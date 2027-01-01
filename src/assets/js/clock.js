// The clock check. Tells our own counter which time zone this browser's clock is set to, once per visit. The counter compares it with
// the place the address is in and keeps one number: fits, or doesn't. It bans nobody. The privacy page explains it.
(function () {
  try {
    if (document.referrer.indexOf(location.origin + '/') === 0) return; // came from another page here: counted already
    var zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) fetch('https://pausebreak-control.tyler-b26.workers.dev/api/clock', { method: 'POST', body: zone, mode: 'no-cors', credentials: 'omit', keepalive: true }).catch(function () {});
  } catch (e) { /* an old browser: then not */ }
})();
