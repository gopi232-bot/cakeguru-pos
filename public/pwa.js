// Shared by the staff app, the shop and the portal: registers the service worker and turns any
// #install-app button into an "Install app" button when the browser offers installation.
(() => {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
  let offer = null;
  const buttons = () => document.querySelectorAll('#install-app');
  const show = on => buttons().forEach(b => { b.hidden = !on; });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; show(true); });
  window.addEventListener('appinstalled', () => { offer = null; show(false); });
  document.addEventListener('click', async e => {
    if (!e.target.closest('#install-app') || !offer) return;
    offer.prompt();
    await offer.userChoice.catch(() => {});
    offer = null; show(false);
  });
})();
