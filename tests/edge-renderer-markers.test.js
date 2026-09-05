import test from "node:test";
import assert from "node:assert/strict";
import { EdgeRenderer } from "../js/EdgeRenderer.js";

function svgElement(ownerDocument = null) {
  const classes = new Set();
  return {
    ownerDocument,
    children: [],
    attributes: {},
    dataset: {},
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = [...children]; },
    querySelector(selector) {
      const className = selector.match(/\.([\w-]+)/)?.[1];
      const control = selector.match(/data-control="([^"]+)"/)?.[1];
      return this.children.find((child) => (!className || child.classList.contains(className)) && (!control || child.dataset.control === control)) || null;
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    remove() { this.removed = true; }
  };
}

function svgRoot() {
  const ownerDocument = {
    createElementNS() { return svgElement(ownerDocument); }
  };
  return svgElement(ownerDocument);
}

test("each graph renderer owns unique SVG arrow markers", () => {
  const homeSvg = svgRoot();
  const detailSvg = svgRoot();
  const homeRenderer = new EdgeRenderer(homeSvg);
  const detailRenderer = new EdgeRenderer(detailSvg);

  assert.notEqual(homeRenderer.markerUrl("dependency"), detailRenderer.markerUrl("dependency"));
  assert.equal(homeSvg.children[0].children[0].id, homeRenderer.markerUrl("dependency").slice(5, -1));
  assert.equal(detailSvg.children[0].children[0].id, detailRenderer.markerUrl("dependency").slice(5, -1));
});

test("edges expose a wide selectable hit target with synchronized state", () => {
  const svg = svgRoot();
  const renderer = new EdgeRenderer(svg);
  const nodes = [
    { id: "source", type: "task", label: "Source", position: { x: 100, y: 100 } },
    { id: "target", type: "taste", label: "Target", position: { x: 300, y: 100 } }
  ];
  renderer.render([{ id: "edge-source-target", source: "source", target: "target", type: "dependency" }], nodes);

  const path = renderer.paths.get("edge-source-target");
  const hitPath = renderer.hitPaths.get("edge-source-target");
  assert(path);
  assert(hitPath);
  assert.equal(hitPath.attributes.tabindex, "0");
  assert.equal(hitPath.attributes.role, "button");
  assert.equal(hitPath.attributes["aria-label"], "Conexão de Source para Target");

  const automaticPath = path.attributes.d;
  assert.equal(path.dataset.shape, "task-exit");
  assert.equal(automaticPath.includes(" L "), false, "Outgoing arrows should use the same smooth curve as incoming arrows");
  const [sx, , sourceHandleX, , targetHandleX, , tx] = automaticPath.match(/-?\d+(?:\.\d+)?/g).map(Number);
  const routeWidth = tx - sx;
  assert.ok(Math.abs((sourceHandleX - sx) / routeWidth - .3) < .001);
  assert.ok(Math.abs((tx - targetHandleX) / routeWidth - .42) < .001);
  renderer.render([{ id: "edge-source-target", source: "source", target: "target", type: "dependency", routeOffset: { x: 0, y: 0 } }], nodes);
  assert.equal(path.attributes.d, automaticPath);
  renderer.render([{ id: "edge-source-target", source: "source", target: "target", type: "dependency", routeOffset: { x: 35, y: 48 } }], nodes);
  assert.notEqual(path.attributes.d, automaticPath);
  assert.equal(hitPath.attributes.d, path.attributes.d);

  renderer.setSelection(new Set(), new Set(["edge-source-target"]), "edge-source-target");
  assert.equal(path.classList.contains("is-selected"), true);
  assert.equal(hitPath.attributes["aria-pressed"], "true");
  const handles = renderer.controlLayer.children.filter((child) => child.classList.contains("edge-control-handle"));
  assert.equal(handles.length, 2);
  assert.deepEqual(handles.map(({ dataset }) => dataset.control), ["source", "target"]);

  const automaticHandles = renderer.getRouteHandles("edge-source-target");
  renderer.render([{
    id: "edge-source-target", source: "source", target: "target", type: "dependency",
    routePoints: { source: { x: 190, y: 65 }, target: { x: 245, y: 140 } }
  }], nodes);
  assert.deepEqual(renderer.getRouteHandles("edge-source-target"), {
    source: { x: 190, y: 65 }, target: { x: 245, y: 140 }
  });
  assert.notDeepEqual(renderer.getRouteHandles("edge-source-target"), automaticHandles);
  assert.equal(renderer.controlLayer.children.filter((child) => child.classList.contains("edge-control-handle")).length, 2);

  renderer.setVisibility(new Set());
  assert.equal(path.hidden, true);
  assert.equal(hitPath.hidden, true);
});
