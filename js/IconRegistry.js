const SVG_NS = "http://www.w3.org/2000/svg";

const BUILTIN_PATHS = {
  architect: ['<path d="M5 3.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z"/>', '<path d="M7 1.5v4M11 1.5v4M7 8h4v4H7z"/>'],
  gamepad: ['<path d="M5.2 6h5.6c2 0 3.6 1.7 3.2 3.7l-.5 2.6c-.3 1.4-2 1.8-2.8.6l-1-1.5H6.3l-1 1.5c-.8 1.2-2.5.8-2.8-.6L2 9.7C1.6 7.7 3.2 6 5.2 6Z"/>', '<path d="M5 8v2M4 9h2M11.5 8.5h.01M13 10h.01"/>'],
  brush: ['<path d="m10.5 2.5 3 3-6.8 6.8-3.4.7.7-3.4 6.5-7.1Z"/>', '<path d="m9 4 3 3M3.3 13c-.8 0-1.3-.4-1.3-1 0-.5.4-1 1.1-1.4"/>'],
  code: ['<path d="m6 4-4 4 4 4M10 4l4 4-4 4M9 2 7 14"/>'],
  speaker: ['<path d="M3 6h3l4-3v10l-4-3H3V6Z"/>', '<path d="M12 6c1.3 1.2 1.3 2.8 0 4M13.5 4.5c2.2 2 2.2 5 0 7"/>'],
  plus: ['<path d="M8 3v10M3 8h10"/>'],
  minus: ['<path d="M3 8h10"/>'],
  fit: ['<path d="M6 3H3v3M10 3h3v3M6 13H3v-3M10 13h3v-3"/>'],
  legend: ['<path d="M3 4h10M3 8h10M3 12h10"/>', '<circle cx="5" cy="4" r="1"/>', '<circle cx="9" cy="8" r="1"/>', '<circle cx="6" cy="12" r="1"/>'],
  chevron: ['<path d="m10 4-4 4 4 4"/>'],
  forkKnife: ['<path d="M4.5 1.5v5M2.8 1.5v3.2c0 1.1.8 1.8 1.7 1.8s1.7-.7 1.7-1.8V1.5M4.5 6.5v8M11.5 1.5c-1.4 1.2-2.1 3-2.1 5v2h2.1v6M11.5 1.5v7"/>'],
  close: ['<path d="m3.5 3.5 9 9M12.5 3.5l-9 9"/>'],
  bell: ['<path d="M4 7.2c0-2.4 1.3-4.2 4-4.2s4 1.8 4 4.2c0 3 1.5 3.3 1.5 4.3h-11C2.5 10.5 4 10.2 4 7.2Z"/>', '<path d="M6.5 13.2c.4.8 2.6.8 3 0"/>'],
  pencil: ['<path d="m3 11.5-.5 2 2-.5 8-8-1.5-1.5-8 8Z"/>', '<path d="m9.8 4.7 1.5 1.5"/>'],
  comment: ['<path d="M2.5 3.5h11v7h-6l-3.5 3v-3H2.5v-7Z"/>'],
  more: ['<circle cx="3" cy="8" r=".7" fill="currentColor" stroke="none"/>', '<circle cx="8" cy="8" r=".7" fill="currentColor" stroke="none"/>', '<circle cx="13" cy="8" r=".7" fill="currentColor" stroke="none"/>'],
  check: ['<path d="m3 8.2 3.1 3.1L13 4.7"/>'],
  filter: ['<path d="M2 3h12L9.5 8v4.2l-3 1.3V8L2 3Z"/>'],
  bookmark: ['<path d="M4 2.2h8v11.5L8 11.2l-4 2.5V2.2Z"/>'],
  calendar: ['<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/>', '<path d="M5 1.8v3.3M11 1.8v3.3M2.5 6.5h11"/>'],
  link: ['<path d="M6.4 9.6 5 11a2.1 2.1 0 0 1-3-3l2-2a2.1 2.1 0 0 1 3 0M9.6 6.4 11 5a2.1 2.1 0 0 1 3 3l-2 2a2.1 2.1 0 0 1-3 0M5.7 10.3l4.6-4.6"/>'],
  user: ['<circle cx="8" cy="5" r="2.6"/>', '<path d="M3 14c.3-3.1 1.9-4.7 5-4.7s4.7 1.6 5 4.7"/>'],
  alert: ['<path d="M8 2 14 13H2L8 2Z"/>', '<path d="M8 5.5v3.6M8 11.4h.01"/>'],
  hand: ['<path d="M5 8V4.3a1 1 0 0 1 2 0V7M7 6V2.9a1 1 0 0 1 2 0V7M9 6V3.5a1 1 0 0 1 2 0v4M11 6a1 1 0 0 1 2 0v3.2c0 3-1.8 4.8-4.7 4.8H8c-1.8 0-3-.8-4-2.3L2.3 9.2A1 1 0 0 1 4 8.1L5 9.3V8Z"/>'],
  sparkles: ['<path d="m5 2 .7 2.2L8 5l-2.3.8L5 8l-.7-2.2L2 5l2.3-.8L5 2ZM11.5 7l.6 1.7 1.7.6-1.7.6-.6 1.8-.6-1.8-1.7-.6 1.7-.6.6-1.7Z"/>'],
  flag: ['<path d="M4 14V2.5"/>', '<path d="M4 3h7l-1.7 2.5L11 8H4"/>', '<circle cx="4" cy="14" r="1" fill="currentColor" stroke="none"/>']
};

function builtinRenderer(parts) {
  return ({ document }) => {
    const template = document.createElement("template");
    template.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${parts.join("")}</svg>`;
    return template.content.firstElementChild;
  };
}

export class IconRegistry {
  constructor() {
    this.renderers = new Map(Object.entries(BUILTIN_PATHS).map(([id, parts]) => [id, builtinRenderer(parts)]));
  }

  register(id, renderer) {
    if (!id || typeof renderer !== "function") throw new TypeError("Icon registration requires an ID and renderer function.");
    this.renderers.set(String(id), renderer);
    return this;
  }

  unregister(id) {
    if (Object.hasOwn(BUILTIN_PATHS, id)) return false;
    return this.renderers.delete(id);
  }

  has(id) { return this.renderers.has(id); }

  create(id, { label = "", document: ownerDocument = globalThis.document } = {}) {
    if (!ownerDocument) throw new Error("An owner document is required to render an icon.");
    const renderer = this.renderers.get(id) || this.renderers.get("architect");
    let svg;
    try { svg = renderer({ document: ownerDocument, svgNamespace: SVG_NS }); } catch { svg = null; }
    if (!(svg instanceof ownerDocument.defaultView.SVGElement) || svg.tagName.toLowerCase() !== "svg") {
      svg = this.renderers.get("architect")({ document: ownerDocument, svgNamespace: SVG_NS });
    }
    svg = svg.cloneNode(true);
    if (label) {
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", label);
    } else {
      svg.setAttribute("aria-hidden", "true");
    }
    return svg;
  }
}

export const iconRegistry = new IconRegistry();
