(() => {
  'use strict';
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  // The already-published Android WebView allows only the original release
  // endpoints. GitHub redirects the old slug to the same renamed repository.
  const legacyAndroid = /\bAndroid\b/.test(navigator.userAgent) && /\bwv\b/.test(navigator.userAgent);
  const repoPath = legacyAndroid ? 'kavianpcx/afterglow-watch' : 'kavianpcx/lanowatch';
  const repo = 'https://github.com/' + repoPath;
  const releases = repo + '/releases';
  const version = /^v?(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;
  let dialog;
  function showUpdateDialog() {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'ag-update-dialog';
      dialog.setAttribute('aria-labelledby', 'ag-update-title');
      dialog.innerHTML = '<form method="dialog"><h2 id="ag-update-title">Software updates</h2><p data-update-status role="status"></p><div><a target="_blank" rel="noopener noreferrer">GitHub Releases ↗</a><button type="submit">Done</button></div></form>';
      document.body.append(dialog);
    }
    if (dialog.open) return;
    const status = dialog.querySelector('[data-update-status]');
    const link = dialog.querySelector('a');
    link.href = releases;
    status.textContent = 'Checking this server and GitHub…';
    dialog.showModal();
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 5000);
    checkVersion(status, link, timeout.signal).finally(() => clearTimeout(timer));
  }

  async function checkVersion(status, link, signal) {
    let current, installed;
    try {
      const config = await fetch('/api/config', {cache:'no-store', signal});
      if (!config.ok) throw new Error('server unavailable');
      const data = await config.json();
      installed = typeof data.version === 'string' && data.version.match(version);
      if (!installed) throw new Error('unknown server version');
      current = installed.slice(1).join('.');
      status.textContent = 'Server: v' + current + '. Checking GitHub…';
    } catch {
      status.textContent = 'I couldn’t read this server’s version. You can open GitHub Releases to check manually.';
      return;
    }
    try {
      const reply = await fetch('https://api.github.com/repos/' + repoPath + '/releases/latest',
        {credentials:'omit', referrerPolicy:'no-referrer', signal});
      if (!reply.ok) throw new Error('release unavailable');
      const result = await reply.json();
      if (result.draft || result.prerelease || typeof result.tag_name !== 'string') throw new Error('invalid release');
      const remote = result.tag_name.match(version);
      if (!remote) throw new Error('unknown release format');
      let cmp = 0;
      for (let i=1; i<=3 && cmp === 0; i++) cmp = Number(remote[i]) - Number(installed[i]);
      const latest = remote.slice(1).join('.');
      if (cmp > 0) {
        status.textContent = 'Server: v' + current + '. v' + latest + ' is available. The server administrator installs it. Reconnect to load the updated player.';
        link.href = releases + '/tag/v' + latest;
      } else if (cmp < 0) {
        status.textContent = 'Server: v' + current + '. Latest stable GitHub release: v' + latest + '.';
      } else {
        status.textContent = 'Server: v' + current + '. You’re running the latest stable version.';
      }
    } catch {
      status.textContent = 'Server: v' + current + '. I couldn’t check the latest release. You can open GitHub Releases to check manually.';
    }
  }
  window.addEventListener('afterglow:updates', showUpdateDialog);
})();
