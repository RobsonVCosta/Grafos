const DEFAULT_STATE = Object.freeze({
  scale: "day",
  detail: "tasks",
  viewStart: null,
  viewEnd: null,
  selectedItemId: null,
  selectedDisciplineId: null,
  showDependencies: true,
  showCriticalPath: true,
  filters: Object.freeze({ status: "all", disciplineId: "all" }),
  transform: Object.freeze({ scale: 1, translateX: 0, translateY: 0 })
});

const SCALE_DETAIL = Object.freeze({ day: "tasks", week: "summary" });

export class ScheduleState {
  constructor(initial = {}) {
    this.value = {
      ...DEFAULT_STATE,
      ...initial,
      filters: { ...DEFAULT_STATE.filters, ...(initial.filters || {}) },
      transform: { ...DEFAULT_STATE.transform, ...(initial.transform || {}) }
    };
    this.listeners = new Set();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  update(patch, reason = "state") {
    const nextPatch = typeof patch === "function" ? patch(this.snapshot()) : patch;
    this.value = {
      ...this.value,
      ...nextPatch,
      filters: nextPatch.filters ? { ...this.value.filters, ...nextPatch.filters } : this.value.filters,
      transform: nextPatch.transform ? { ...this.value.transform, ...nextPatch.transform } : this.value.transform
    };
    const snapshot = this.snapshot();
    this.listeners.forEach((listener) => listener(snapshot, reason));
    return snapshot;
  }

  setScale(scale) {
    if (!Object.hasOwn(SCALE_DETAIL, scale)) throw new RangeError(`Unsupported schedule scale: ${scale}`);
    return this.update({ scale, detail: SCALE_DETAIL[scale] }, "scale");
  }

  setDetail(detail) {
    if (!["tasks", "summary"].includes(detail)) throw new RangeError(`Unsupported schedule detail: ${detail}`);
    return this.update({ detail }, "detail");
  }

  snapshot() {
    return structuredClone(this.value);
  }
}

export const scheduleState = structuredClone(DEFAULT_STATE);
export const detailForScale = (scale) => SCALE_DETAIL[scale];

