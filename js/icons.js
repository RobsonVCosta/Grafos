import { iconRegistry } from "./IconRegistry.js";

const paths = {
  architect: '<path d="M5 3.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z"/><path d="M7 1.5v4M11 1.5v4M7 8h4v4H7z"/>',
  gamepad: '<path d="M5.2 6h5.6c2 0 3.6 1.7 3.2 3.7l-.5 2.6c-.3 1.4-2 1.8-2.8.6l-1-1.5H6.3l-1 1.5c-.8 1.2-2.5.8-2.8-.6L2 9.7C1.6 7.7 3.2 6 5.2 6Z"/><path d="M5 8v2M4 9h2M11.5 8.5h.01M13 10h.01"/>',
  brush: '<path d="m10.5 2.5 3 3-6.8 6.8-3.4.7.7-3.4 6.5-7.1Z"/><path d="m9 4 3 3M3.3 13c-.8 0-1.3-.4-1.3-1 0-.5.4-1 1.1-1.4"/>',
  code: '<path d="m6 4-4 4 4 4M10 4l4 4-4 4M9 2 7 14"/>',
  speaker: '<path d="M3 6h3l4-3v10l-4-3H3V6Z"/><path d="M12 6c1.3 1.2 1.3 2.8 0 4M13.5 4.5c2.2 2 2.2 5 0 7"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  minus: '<path d="M3 8h10"/>',
  fit: '<path d="M6 3H3v3M10 3h3v3M6 13H3v-3M10 13h3v-3"/>',
  legend: '<path d="M3 4h10M3 8h10M3 12h10"/><circle cx="5" cy="4" r="1"/><circle cx="9" cy="8" r="1"/><circle cx="6" cy="12" r="1"/>',
  chevron: '<path d="m10 4-4 4 4 4"/>',
  forkKnife: '<path d="M4.5 1.5v5M2.8 1.5v3.2c0 1.1.8 1.8 1.7 1.8s1.7-.7 1.7-1.8V1.5M4.5 6.5v8M11.5 1.5c-1.4 1.2-2.1 3-2.1 5v2h2.1v6M11.5 1.5v7"/>',
  flag: '<path d="M4 14V2.5"/><path d="M4 3h7l-1.7 2.5L11 8H4"/><circle cx="4" cy="14" r="1" fill="currentColor" stroke="none"/>'
};

export function icon(name, label = "") {
  const body = paths[name] || paths.architect;
  const aria = label ? `role="img" aria-label="${escapeAttribute(label)}"` : 'aria-hidden="true"';
  return `<svg viewBox="0 0 16 16" ${aria} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

export function iconElement(name, label = "", ownerDocument = document) {
  return iconRegistry.create(name, { label, document: ownerDocument });
}

export { iconRegistry };

function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}
