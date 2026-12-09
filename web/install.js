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
  const current = '0.3.0';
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
    status.textContent = 'Installed: v' + current + '. Checking GitHub…';
    dialog.showModal();
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 5000);
    fetch('https://api.github.com/repos/' + repoPath + '/releases/latest',
      {credentials:'omit', referrerPolicy:'no-referrer', signal:timeout.signal})
      .then(async r => {
        if (!r.ok) throw new Error('release unavailable');
        const result = await r.json();
        if (result.draft || result.prerelease || typeof result.tag_name !== 'string') throw new Error('invalid release');
        const remote = result.tag_name.match(version);
        if (!remote) throw new Error('unknown release format');
        const installed = current.match(version);
        let cmp = 0;
        for (let i=1; i<=3 && cmp === 0; i++) cmp = Number(remote[i]) - Number(installed[i]);
        if (cmp > 0) {
          status.textContent = 'v' + remote.slice(1).join('.') + ' is available. The server administrator installs it; the client updates when you reopen the app.';
          link.href = releases + '/tag/v' + remote.slice(1).join('.');
        } else status.textContent = 'You’re running the latest stable version (v' + current + ').';
      })
      .catch(() => { status.textContent = 'I couldn’t check the latest release. You can open GitHub Releases to check manually.'; })
      .finally(() => clearTimeout(timer));
  }
  window.addEventListener('afterglow:updates', showUpdateDialog);
})();
