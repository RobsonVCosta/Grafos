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
  more: ['<circle cx="3" cy="8" r=".7" fill="currentColor" stroke="none"/>', '<circle cx="8" cy="8" r=".7" fill="currentColor" stroke="none"/>', '<circle cx="13" cy="8" r=".7" fill="currentColor" stroke="none"/>']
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
