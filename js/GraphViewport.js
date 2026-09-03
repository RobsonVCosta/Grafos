const SNAP_SIZE = 16;
const AUTO_PAN_MARGIN = 52;
const AUTO_PAN_MAX_SPEED = 18;

export class GraphViewport {
  constructor({ viewport, world, phaseTrack, width, height, editable = true, nodeSelector = ".graph-node", onChange }) {
    this.viewport = viewport;
    this.world = world;
    this.phaseTrack = phaseTrack;
    this.worldWidth = width;
    this.worldHeight = height;
    this.onChange = onChange;
    this.editable = editable;
    this.nodeSelector = nodeSelector;
    this.state = { x: 0, y: 0, scale: 1 };
    this.pointer = null;
    this.dragNode = null;
    this.connection = null;
    this.marquee = null;
    this.autoPanFrame = null;
    this.#bind();
    this.resizeObserver = new ResizeObserver(() => this.#emit());
    this.resizeObserver.observe(viewport);
  }

  setTransform(x, y, scale) {
    this.state = { x, y, scale: Math.max(.35, Math.min(2.2, scale)) };
    this.#apply();
  }

  zoomBy(factor, clientX, clientY) {
    const rect = this.viewport.getBoundingClientRect();
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
    const nextScale = Math.max(.35, Math.min(2.2, this.state.scale * factor));
    const worldX = (px - this.state.x) / this.state.scale;
    const worldY = (py - this.state.y) / this.state.scale;
    this.setTransform(px - worldX * nextScale, py - worldY * nextScale, nextScale);
  }

  fitView(nodes = []) {
    const rect = this.viewport.getBoundingClientRect();
    const positions = nodes.length ? nodes.map(({ position }) => position) : [{ x: 0, y: 0 }, { x: this.worldWidth, y: this.worldHeight }];
    const minX = Math.min(...positions.map(({ x }) => x)) - 38;
    const maxX = Math.max(...positions.map(({ x }) => x)) + 98;
    const minY = Math.min(...positions.map(({ y }) => y)) - 10;
    const maxY = Math.max(...positions.map(({ y }) => y)) + 12;
    const contentWidth = Math.max(1, maxX - minX);
    const contentHeight = Math.max(1, maxY - minY);
    const widthScale = (rect.width - 16) / contentWidth;
    const heightScale = (rect.height - 16) / contentHeight;
    const scale = Math.max(.35, Math.min(1.15, Math.min(widthScale, heightScale)));
    const x = 8 - minX * scale;
    const y = 16 - minY * scale;
    this.setTransform(x, y, scale);
  }

  centerAt(worldX, worldY) {
    const rect = this.viewport.getBoundingClientRect();
    this.setTransform(rect.width / 2 - worldX * this.state.scale, rect.height / 2 - worldY * this.state.scale, this.state.scale);
  }

  destroy() {
    this.abortController.abort();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.autoPanFrame);
    this.connection?.targetElement?.classList.remove("is-connection-target");
    this.viewport.classList.remove("is-panning", "is-connecting", "is-selecting");
  }

  #bind() {
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.viewport.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.zoomBy(Math.exp(-event.deltaY * .0011), event.clientX, event.clientY);
    }, { passive: false, signal });

    this.viewport.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".graph-toolbar, .graph-popover, .graph-minimap")) return;
      if (this.connection || this.dragNode || this.pointer || this.marquee) return;
      if (event.target.closest(".edge-hit-target")) return;
      const node = event.target.closest(this.nodeSelector);
      const panGesture = event.button === 1 || (event.button === 0 && (event.altKey || (!node && !event.ctrlKey)));
      if (panGesture) {
        event.preventDefault();
        this.pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: this.state.x, y: this.state.y, moved: false };
        this.viewport.classList.add("is-panning");
      } else if (event.button !== 0) {
        return;
      } else if (node && event.shiftKey && this.editable) {
        const selected = [...this.viewport.querySelectorAll(".graph-node.is-selected:not([hidden])")];
        const elements = node.classList.contains("is-selected") && selected.length > 1 ? selected : [node];
        this.dragNode = {
          pointerId: event.pointerId,
          primaryId: node.dataset.nodeId,
          startX: event.clientX,
          startY: event.clientY,
          primaryX: Number.parseFloat(node.style.left),
          primaryY: Number.parseFloat(node.style.top),
          moved: false,
          nodes: elements.map((element) => ({
            element,
            id: element.dataset.nodeId,
            x: Number.parseFloat(element.style.left),
            y: Number.parseFloat(element.style.top)
          }))
        };
        this.viewport.dispatchEvent(new CustomEvent("graph:nodes-drag-start", {
          detail: { primaryId: this.dragNode.primaryId, ids: this.dragNode.nodes.map(({ id }) => id) }
        }));
      } else if (node && this.editable) {
        this.connection = {
          pointerId: event.pointerId,
          sourceId: node.dataset.nodeId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          start: this.#nodeAnchor(node),
          moved: false
        };
      } else if (!node) {
        this.marquee = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          clientX: event.clientX,
          clientY: event.clientY,
          moved: false
        };
        this.viewport.dispatchEvent(new CustomEvent("graph:selection-box-start", {
          detail: { additive: true }
        }));
      }
      if (this.pointer || this.dragNode || this.connection || this.marquee) {
        try { this.viewport.setPointerCapture(event.pointerId); } catch {}
      }
    }, { signal });

    this.viewport.addEventListener("pointermove", (event) => {
      if (this.dragNode?.pointerId === event.pointerId) {
        const pointerDistance = Math.abs(event.clientX - this.dragNode.startX) + Math.abs(event.clientY - this.dragNode.startY);
        if (pointerDistance <= 3 && !this.dragNode.moved) return;
        this.dragNode.moved = true;
        const rawX = this.dragNode.primaryX + (event.clientX - this.dragNode.startX) / this.state.scale;
        const rawY = this.dragNode.primaryY + (event.clientY - this.dragNode.startY) / this.state.scale;
        const snappedX = Math.round(rawX / SNAP_SIZE) * SNAP_SIZE;
        const snappedY = Math.round(rawY / SNAP_SIZE) * SNAP_SIZE;
        const dx = snappedX - this.dragNode.primaryX;
        const dy = snappedY - this.dragNode.primaryY;
        const nodes = this.dragNode.nodes.map((item) => {
          const x = item.x + dx;
          const y = item.y + dy;
          item.element.style.left = `${x}px`;
          item.element.style.top = `${y}px`;
          return { id: item.id, x, y };
        });
        this.viewport.dispatchEvent(new CustomEvent("graph:nodes-drag", { detail: { nodes, primaryId: this.dragNode.primaryId, snap: SNAP_SIZE } }));
      } else if (this.connection?.pointerId === event.pointerId) {
        const distance = Math.hypot(event.clientX - this.connection.startClientX, event.clientY - this.connection.startClientY);
        if (distance <= 5 && !this.connection.moved) return;
        this.connection.moved = true;
        this.connection.clientX = event.clientX;
        this.connection.clientY = event.clientY;
        this.#updateConnectionTarget(event.clientX, event.clientY);
        this.viewport.classList.add("is-connecting");
        this.#emitConnectionDraft();
        this.#startAutoPan();
      } else if (this.pointer?.id === event.pointerId) {
        const dx = event.clientX - this.pointer.startX;
        const dy = event.clientY - this.pointer.startY;
        this.pointer.moved ||= Math.abs(dx) + Math.abs(dy) > 3;
        this.setTransform(this.pointer.x + dx, this.pointer.y + dy, this.state.scale);
      } else if (this.marquee?.pointerId === event.pointerId) {
        this.marquee.clientX = event.clientX;
        this.marquee.clientY = event.clientY;
        this.marquee.moved ||= Math.abs(event.clientX - this.marquee.startX) + Math.abs(event.clientY - this.marquee.startY) > 3;
        if (this.marquee.moved) {
          this.viewport.classList.add("is-selecting");
          this.viewport.dispatchEvent(new CustomEvent("graph:selection-box", { detail: this.#selectionBoxDetail() }));
        }
      }
    }, { signal });

    const stop = (event) => {
      if (this.dragNode?.pointerId === event.pointerId) {
        const detail = {
          primaryId: this.dragNode.primaryId,
          moved: this.dragNode.moved,
          snap: SNAP_SIZE,
          nodes: this.dragNode.nodes.map(({ id, element }) => ({ id, x: Number.parseFloat(element.style.left), y: Number.parseFloat(element.style.top) }))
        };
        this.viewport.dispatchEvent(new CustomEvent("graph:nodes-drop", { detail }));
        this.dragNode = null;
      }
      if (this.pointer?.id === event.pointerId) {
        if (!this.pointer.moved) this.viewport.dispatchEvent(new CustomEvent("graph:background-click"));
        this.pointer = null;
        this.viewport.classList.remove("is-panning");
      }
      if (this.connection?.pointerId === event.pointerId) {
        const connection = this.connection;
        const cancelled = event.type === "pointercancel" || !connection.moved;
        if (!connection.moved && event.type === "pointerup") {
          this.viewport.dispatchEvent(new CustomEvent("graph:node-activate", {
            detail: {
              nodeId: connection.sourceId,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
              pointerType: event.pointerType
            }
          }));
        }
        if (!cancelled) this.#updateConnectionTarget(event.clientX, event.clientY);
        this.viewport.dispatchEvent(new CustomEvent(cancelled ? "graph:edge-draft-cancel" : "graph:edge-draft-drop", {
          detail: {
            sourceId: connection.sourceId,
            targetId: connection.targetId || null,
            start: connection.start,
            position: this.#clientToWorld(event.clientX, event.clientY)
          }
        }));
        connection.targetElement?.classList.remove("is-connection-target");
        this.connection = null;
        cancelAnimationFrame(this.autoPanFrame);
        this.autoPanFrame = null;
        this.viewport.classList.remove("is-connecting");
      }
      if (this.marquee?.pointerId === event.pointerId) {
        const marquee = this.marquee;
        const cancelled = event.type === "pointercancel";
        if (cancelled) {
          this.viewport.dispatchEvent(new CustomEvent("graph:selection-box-cancel"));
        } else if (marquee.moved) {
          this.viewport.dispatchEvent(new CustomEvent("graph:selection-box-drop", { detail: this.#selectionBoxDetail() }));
        } else {
          this.viewport.dispatchEvent(new CustomEvent("graph:background-click"));
        }
        this.marquee = null;
        this.viewport.classList.remove("is-selecting");
      }
    };
    this.viewport.addEventListener("pointerup", stop, { signal });
    this.viewport.addEventListener("pointercancel", stop, { signal });
  }

  #apply() {
    const { x, y, scale } = this.state;
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    if (this.phaseTrack) this.phaseTrack.style.transform = `translateX(${x}px) scaleX(${scale})`;
    this.#emit();
  }

  #emit() {
    const rect = this.viewport.getBoundingClientRect();
    this.onChange?.({ ...this.state, viewportWidth: rect.width, viewportHeight: rect.height });
  }

  #nodeAnchor(node) {
    const marker = node.querySelector(".node-task__dot, .node-branch__dot, .node-taste__orb, .node-master__orb, .node-milestone__dot, .node-area-assignment__orb") || node;
    const rect = marker.getBoundingClientRect();
    return this.#clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  #clientToWorld(clientX, clientY) {
    const rect = this.viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.state.x) / this.state.scale,
      y: (clientY - rect.top - this.state.y) / this.state.scale
    };
  }

  #selectionBoxDetail() {
    const { startX, startY, clientX, clientY } = this.marquee;
    return {
      left: Math.min(startX, clientX),
      top: Math.min(startY, clientY),
      right: Math.max(startX, clientX),
      bottom: Math.max(startY, clientY),
      additive: true
    };
  }

  #emitConnectionDraft() {
    if (!this.connection?.moved) return;
    this.viewport.dispatchEvent(new CustomEvent("graph:edge-draft", {
      detail: {
        sourceId: this.connection.sourceId,
        targetId: this.connection.targetId || null,
        start: this.connection.start,
        end: this.connection.targetElement
          ? this.#nodeAnchor(this.connection.targetElement)
          : this.#clientToWorld(this.connection.clientX, this.connection.clientY)
      }
    }));
  }

  #updateConnectionTarget(clientX, clientY) {
    this.connection.targetElement?.classList.remove("is-connection-target");
    const element = this.viewport.ownerDocument.elementFromPoint?.(clientX, clientY)?.closest?.(this.nodeSelector);
    const isVisibleNode = element && this.viewport.contains(element) && !element.hidden;
    this.connection.targetId = isVisibleNode ? element.dataset.nodeId : null;
    this.connection.targetElement = isVisibleNode && this.connection.targetId !== this.connection.sourceId ? element : null;
    this.connection.targetElement?.classList.add("is-connection-target");
  }

  #startAutoPan() {
    if (this.autoPanFrame) return;
    const tick = () => {
      this.autoPanFrame = null;
      if (!this.connection?.moved) return;
      const rect = this.viewport.getBoundingClientRect();
      const velocity = (value, low, high) => {
        if (value < low + AUTO_PAN_MARGIN) return AUTO_PAN_MAX_SPEED * Math.min(1, (low + AUTO_PAN_MARGIN - value) / AUTO_PAN_MARGIN);
        if (value > high - AUTO_PAN_MARGIN) return -AUTO_PAN_MAX_SPEED * Math.min(1, (value - high + AUTO_PAN_MARGIN) / AUTO_PAN_MARGIN);
        return 0;
      };
      const dx = velocity(this.connection.clientX, rect.left, rect.right);
      const dy = velocity(this.connection.clientY, rect.top, rect.bottom);
      if (dx || dy) {
        this.setTransform(this.state.x + dx, this.state.y + dy, this.state.scale);
        this.#updateConnectionTarget(this.connection.clientX, this.connection.clientY);
        this.#emitConnectionDraft();
        this.autoPanFrame = requestAnimationFrame(tick);
      }
    };
    tick();
  }
}
