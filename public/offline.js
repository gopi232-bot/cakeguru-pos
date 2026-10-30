// The offline page's "Try again" button (inline scripts are blocked by the site's security policy).
document.getElementById('retry').addEventListener('click', e => { e.preventDefault(); location.reload(); });
