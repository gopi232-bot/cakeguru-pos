// Shared helpers for text (Sprint 4, server/lib/).
export const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Control characters become spaces; the text is trimmed and cut to `max` characters.
export const cleanText = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
// An Indian mobile number as its 10 digits, without spaces, dashes or +91.
export const phoneDigits = v =>
  String(v || '')
    .replace(/\D/g, '')
    .replace(/^91(?=\d{10}$)/, '');
