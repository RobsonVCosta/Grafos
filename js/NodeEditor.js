import { iconElement } from "./icons.js";

const NODE_TYPES = [
  ["task", "Tarefa"],
  ["taste", "Taste"],
  ["milestone", "Marco"],
  ["branch", "Ramificação"],
  ["master", "Nó inicial"],
  ["areaAssignment", "Atribuição de área"]
];

const TASK_STATUSES = [
  ["todo", "A fazer"],
  ["done", "Concluído"],
  ["inProgress", "Em andamento"],
  ["blocked", "Bloqueado"],
  ["cancelled", "Cancelado"]
];

export class NodeEditor {
  constructor({ container, getData, onCreate, onUpdate }) {
    this.container = container;
    this.getData = getData;
    this.onCreate = onCreate;
    this.onUpdate = onUpdate;
    this.counter = 1;
    this.#build();
    this.#bind();
  }

  openCreate(context = {}) {
    this.#refreshOptions();
    const data = this.getData();
    this.mode = "create";
    this.nodeId = null;
    this.createContext = context;
    this.form.reset();
    this.#enableAllControls();
    this.elements.type.disabled = false;
    this.elements.discipline.disabled = false;
    this.elements.phase.disabled = false;
    this.elements.status.disabled = false;
    this.#setType("task");
    this.elements.status.value = "todo";
    this.elements.progress.value = "0";
    this.elements.discipline.value = context.sourceNode?.disciplineId || (data.activeDisciplineId === data.disciplines[0]?.id
      ? data.disciplines[1]?.id || data.disciplines[0]?.id || ""
      : data.activeDisciplineId || data.disciplines[0]?.id || "");
    this.elements.phase.value = context.sourceNode?.phaseId || data.phases.find(({ id }) => id === "exploration")?.id || data.phases[0]?.id || "";
    this.elements.title.textContent = "Criar nó conectado";
    this.elements.submit.textContent = "Criar nó";
    this.#updateConditionalFields();
    if (!this.dialog.open) this.dialog.showModal();
    this.elements.label.focus();
  }

  openEdit(node) {
    if (!node) return;
    this.#refreshOptions();
    this.mode = "edit";
    this.nodeId = node.id;
    this.createContext = null;
    this.form.reset();
    this.#enableAllControls();
    this.elements.title.textContent = "Editar texto do nó";
    this.elements.submit.textContent = "Salvar alterações";
    this.#setType(node.type);
    this.elements.label.value = node.label || "";
    this.elements.subtitle.value = node.subtitle || "";
    this.elements.details.value = node.description || node.note || "";
    this.elements.discipline.value = node.disciplineId || "";
    this.elements.phase.value = node.phaseId || "";
    this.elements.status.value = node.status || "todo";
    this.elements.progress.value = Number.isFinite(node.progress)
      ? String(node.progress)
      : node.status === "done" ? "100" : "0";
    this.elements.type.disabled = true;
    this.elements.discipline.disabled = true;
    this.elements.phase.disabled = true;
    this.elements.status.disabled = true;
    this.#updateConditionalFields();
    if (!this.dialog.open) this.dialog.showModal();
    this.elements.label.focus();
    this.elements.label.select();
  }

  openTastePhase(node) {
    if (!node?.id || node.type !== "taste") return false;
    this.#refreshOptions();
    this.mode = "taste-phase";
    this.nodeId = node.id;
    this.createContext = null;
    this.form.reset();
    this.#enableAllControls();
    this.elements.title.textContent = `Alterar fase de ${node.label}`;
    this.elements.submit.textContent = "Salvar fase";
    this.#setType(node.type);
    this.elements.label.value = node.label || "Taste";
    this.elements.subtitle.value = node.subtitle || "";
    this.elements.details.value = node.note || "";
    this.elements.discipline.value = node.disciplineId || "";
    this.elements.phase.value = node.phaseId || "";
    this.elements.status.value = node.status || "todo";
    [this.elements.type, this.elements.label, this.elements.subtitle, this.elements.details, this.elements.discipline, this.elements.status, this.elements.progress]
      .forEach((control) => { control.disabled = true; });
    this.elements.phase.disabled = false;
    this.#updateConditionalFields();
    if (!this.dialog.open) this.dialog.showModal();
    this.elements.phase.focus();
    return true;
  }

  destroy() {
    this.abortController.abort();
    if (this.dialog.open) this.dialog.close();
    this.dialog.remove();
  }

  #build() {
    this.dialog = document.createElement("dialog");
    this.dialog.className = "graph-node-editor";
    this.dialog.setAttribute("aria-labelledby", "graph-node-editor-title");
    this.form = document.createElement("form");
    this.form.method = "dialog";
    this.form.className = "graph-node-editor__form";

    const header = this.#element("header", "graph-node-editor__header");
    const title = document.createElement("h2");
    title.id = "graph-node-editor-title";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "graph-node-editor__close";
    close.setAttribute("aria-label", "Fechar editor");
    close.textContent = "×";
    header.append(title, close);

    const body = this.#element("div", "graph-node-editor__body");
    const type = this.#typeField(body);
    type.dataset.field = "type";
    const label = this.#inputField(body, "Texto do nó", true);
    label.closest("label").dataset.field = "label";
    const subtitle = this.#inputField(body, "Subtítulo", false);
    subtitle.closest("label").dataset.field = "subtitle";
    const details = this.#inputField(body, "Descrição ou nota", false, true);
    details.closest("label").dataset.field = "details";
    const discipline = this.#selectField(body, "Disciplina", []);
    discipline.closest("label").dataset.field = "discipline";
    const phase = this.#selectField(body, "Fase", []);
    phase.closest("label").dataset.field = "phase";
    const status = this.#selectField(body, "Status", TASK_STATUSES);
    status.closest("label").dataset.field = "status";
    const progress = this.#rangeField(body, "Progresso (%)", 0, 100);
    progress.closest("label").dataset.field = "progress";

    const footer = this.#element("footer", "graph-node-editor__footer");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "graph-node-editor__cancel";
    cancel.textContent = "Cancelar";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "graph-node-editor__submit";
    footer.append(cancel, submit);
    this.form.append(header, body, footer);
    this.dialog.append(this.form);
    this.container.append(this.dialog);
    this.elements = { title, close, type, label, subtitle, details, discipline, phase, status, progress, cancel, submit };
    this.#refreshOptions();
  }

  #bind() {
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.elements.close.addEventListener("click", () => this.dialog.close(), { signal });
    this.elements.cancel.addEventListener("click", () => this.dialog.close(), { signal });
    this.elements.type.addEventListener("click", (event) => {
      const option = event.target.closest(".graph-node-type-option");
      if (!option || this.elements.type.disabled) return;
      this.#setType(option.dataset.nodeType);
      this.#updateConditionalFields();
    }, { signal });
    this.elements.type.addEventListener("keydown", (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || this.elements.type.disabled) return;
      const options = [...this.elements.type.querySelectorAll(".graph-node-type-option")];
      const current = Math.max(0, options.findIndex((option) => option.classList.contains("is-selected")));
      const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const next = options[(current + direction + options.length) % options.length];
      event.preventDefault();
      this.#setType(next.dataset.nodeType);
      this.#updateConditionalFields();
      next.focus();
    }, { signal });
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.dialog.close();
    }, { signal });
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.form.reportValidity()) return;
      const values = this.#values();
      if (this.mode === "taste-phase") {
        this.onUpdate(this.nodeId, { phaseId: values.phaseId });
      } else if (this.mode === "edit") {
        const current = this.getData().nodes.find(({ id }) => id === this.nodeId);
        const changes = { label: values.label };
        if (current?.type === "master" || current?.type === "taste") changes.subtitle = values.subtitle;
        if (current?.type === "master") changes.description = values.details;
        if (current?.type === "taste") changes.note = values.details;
        if (current?.type === "task") changes.progress = values.progress;
        this.onUpdate(this.nodeId, changes);
      } else {
        this.onCreate(this.#newNode(values), this.createContext);
      }
      this.dialog.close();
    }, { signal });
  }

  #refreshOptions() {
    const data = this.getData();
    this.#replaceOptions(this.elements.discipline, data.disciplines.map(({ id, label }) => [id, label]));
    this.#replaceOptions(this.elements.phase, data.phases.map(({ id, label }) => [id, label]));
  }

  #values() {
    return {
      type: this.#selectedType(),
      label: this.elements.label.value.trim(),
      subtitle: this.elements.subtitle.value.trim(),
      details: this.elements.details.value.trim(),
      disciplineId: this.elements.discipline.value,
      phaseId: this.elements.phase.value,
      status: this.elements.status.value,
      progress: Math.min(100, Math.max(0, Number(this.elements.progress.value) || 0))
    };
  }

  #newNode(values) {
    const node = {
      id: this.#uniqueId(values.label, values.type),
      type: values.type,
      label: values.label,
      disciplineId: values.disciplineId,
      phaseId: values.phaseId
    };
    if (values.type === "master" || values.type === "taste") node.subtitle = values.subtitle;
    if (values.type === "task") {
      node.status = values.status;
      node.progress = values.progress;
    }
    if (values.type === "taste") {
      node.tasteStatus = "notStarted";
      node.tasteDecision = null;
      node.note = values.details;
    }
    if (values.type === "master") node.description = values.details;
    if (values.type === "areaAssignment") {
      const discipline = this.getData().disciplines.find(({ id }) => id === values.disciplineId);
      node.iconId = discipline?.icon || "architect";
      node.color = discipline?.color || "#155eef";
    }
    return node;
  }

  #uniqueId(label, type) {
    const base = label.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || type;
    const existing = new Set(this.getData().nodes.map(({ id }) => id));
    let id = `${type}-${base}`;
    while (existing.has(id)) id = `${type}-${base}-${this.counter++}`;
    return id;
  }

  #updateConditionalFields() {
    const type = this.#selectedType();
    const creating = this.mode === "create";
    if (this.mode === "taste-phase") {
      this.form.querySelectorAll("[data-field]").forEach((field) => { field.hidden = field.dataset.field !== "phase"; });
      return;
    }
    this.form.querySelector('[data-field="type"]').hidden = false;
    this.form.querySelector('[data-field="status"]').hidden = creating || type !== "task";
    this.form.querySelector('[data-field="progress"]').hidden = type !== "task";
    this.form.querySelector('[data-field="subtitle"]').hidden = creating || (type !== "master" && type !== "taste");
    this.form.querySelector('[data-field="details"]').hidden = creating || (type !== "master" && type !== "taste");
    this.form.querySelector('[data-field="discipline"]').hidden = creating;
    this.form.querySelector('[data-field="phase"]').hidden = creating;
  }

  #enableAllControls() {
    [this.elements.type, this.elements.label, this.elements.subtitle, this.elements.details, this.elements.discipline, this.elements.phase, this.elements.status, this.elements.progress]
      .forEach((control) => { control.disabled = false; });
  }

  #inputField(parent, text, required, multiline = false) {
    const wrapper = this.#element("label", "graph-node-editor__field");
    const caption = document.createElement("span");
    caption.textContent = text;
    const input = document.createElement(multiline ? "textarea" : "input");
    if (!multiline) input.type = "text";
    input.required = required;
    wrapper.append(caption, input);
    parent.append(wrapper);
    return input;
  }

  #rangeField(parent, text, min, max) {
    const wrapper = this.#element("label", "graph-node-editor__field graph-node-editor__range-field");
    const caption = this.#element("span", "graph-node-editor__range-caption");
    caption.textContent = text;
    const row = this.#element("span", "graph-node-editor__range-row");
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.value = String(min);
    input.setAttribute("aria-label", text);
    row.append(this.#rangeEndpoint(min), input, this.#rangeEndpoint(max));
    wrapper.append(caption, row);
    parent.append(wrapper);
    return input;
  }

  #rangeEndpoint(value) {
    const endpoint = this.#element("span", "graph-node-editor__range-endpoint");
    endpoint.textContent = String(value);
    endpoint.setAttribute("aria-hidden", "true");
    return endpoint;
  }

  #typeField(parent) {
    const fieldset = this.#element("fieldset", "graph-node-editor__field graph-node-editor__type-field");
    const legend = document.createElement("legend");
    legend.textContent = "Tipo";
    const options = this.#element("div", "graph-node-type-options");
    options.setAttribute("role", "radiogroup");
    options.setAttribute("aria-label", "Tipo de nó");
    NODE_TYPES.forEach(([value, text]) => {
      const option = this.#element("button", "graph-node-type-option");
      option.type = "button";
      option.dataset.nodeType = value;
      option.setAttribute("role", "radio");
      option.setAttribute("aria-checked", "false");
      const preview = this.#element("span", "graph-node-type-option__preview");
      preview.setAttribute("aria-hidden", "true");
      const mark = this.#element("span", "graph-node-type-option__mark");
      if (value === "milestone") mark.append(iconElement("flag", "", this.container.ownerDocument));
      if (value === "areaAssignment") mark.append(iconElement("legend", "", this.container.ownerDocument));
      preview.append(mark);
      const label = this.#element("span", "graph-node-type-option__label");
      label.textContent = text;
      option.append(preview, label);
      options.append(option);
    });
    fieldset.append(legend, options);
    parent.append(fieldset);
    return fieldset;
  }

  #selectedType() {
    return this.elements.type.querySelector(".graph-node-type-option.is-selected")?.dataset.nodeType || "task";
  }

  #setType(type) {
    this.elements.type.querySelectorAll(".graph-node-type-option").forEach((option) => {
      const selected = option.dataset.nodeType === type;
      option.classList.toggle("is-selected", selected);
      option.setAttribute("aria-checked", String(selected));
      option.tabIndex = selected ? 0 : -1;
    });
  }

  #selectField(parent, text, options) {
    const wrapper = this.#element("label", "graph-node-editor__field");
    const caption = document.createElement("span");
    caption.textContent = text;
    const select = document.createElement("select");
    this.#replaceOptions(select, options);
    wrapper.append(caption, select);
    parent.append(wrapper);
    return select;
  }

  #replaceOptions(select, options) {
    select.replaceChildren();
    options.forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    });
  }

  #element(tag, className) {
    const element = document.createElement(tag);
    element.className = className;
    return element;
  }
}
