import { ProjectGraph } from "./ProjectGraph.js";
import { iconElement } from "./icons.js";
import { activityGraphData, blockingDeliveries, deliveryGroups, deliverySummary } from "./DeliveryData.js";
import { createActivityPanel } from "./ActivityPanel.js";
import { createProgressTrack } from "./ProgressBar.js";
import { createTaskActivityPanel } from "./TaskActivityPanel.js";
import { ensureTaskActivityDetail, taskActivityDetail } from "./TaskActivityData.js";

const CHECKPOINT_LABELS = {
  ready: "Ready to test",
  partial: "Partial",
  notStarted: "Not started",
  approved: "Approved",
  rejected: "Rejected",
  adjustments: "Adjustments"
};

export function breadcrumbActivityId(actionElement) {
  return actionElement?.dataset?.activityId || null;
}

export function isActivityEntrypoint(node) {
  return node?.type === "master" && ["ACTIVITY ENTRYPOINT", "TASK ENTRYPOINT"].includes(String(node.subtitle || "").toUpperCase());
}

export class ActivityDetailView {
  constructor({ container, activity, parentActivity = null, breadcrumbs = [], projectData, contributors = [], onTaskAssigneeChange = null, onClose }) {
    this.container = container;
    this.activity = activity;
    this.parentActivity = parentActivity;
    this.breadcrumbs = breadcrumbs;
    this.projectData = projectData;
    this.contributors = structuredClone(contributors);
    this.contributorMap = new Map(this.contributors.map((person) => [person.id, person]));
    this.onTaskAssigneeChange = onTaskAssigneeChange;
    this.onClose = onClose;
    this.summary = deliverySummary(activity);
    this.groups = deliveryGroups(activity);
    this.blockers = blockingDeliveries(activity);
    this.selectedTaskId = null;
    this.assigneeSavingTaskId = null;
  }

  render() {
    this.destroy();
    this.abortController = new AbortController();
    const shell = this.#element("section", "activity-detail");
    shell.dataset.activityId = this.activity.id;
    shell.setAttribute("aria-label", `Detalhamento da atividade ${this.activity.title}`);
    const content = this.#element("div", "activity-detail__content");
    const workspace = this.#element("main", "activity-workspace");
    const heading = this.#heading();
    const graphHost = this.#element("div", "activity-graph-host");
    workspace.append(heading, graphHost);
    const panel = this.#createPanel();
    content.append(workspace, panel);
    shell.append(content);
    this.container.replaceChildren(shell);
    this.elements = { shell, content, workspace, heading, graphHost, panel };

    this.graph = new ProjectGraph({
      container: graphHost,
      data: activityGraphData(this.activity, this.projectData)
    }).render();
    this.graph.elements.shell.classList.add("project-graph--activity");
    this.#bind();
    return this;
  }

  destroy() {
    this.abortController?.abort();
    this.graph?.destroy(false);
    this.graph = null;
    this.container.replaceChildren();
  }

  selectNode(nodeId) { const result = this.graph?.selectNode(nodeId); if (result) this.graph.focusNode(nodeId); return result; }
  selectDiscipline(id) { return this.graph?.selectDiscipline(id) || false; }
  focusNode(id) { return this.graph?.focusNode(id) || false; }
  openLayer(id) { return this.graph?.openLayer(id) || false; }
  togglePanel(force) {
    const collapsed = force ?? !this.elements.shell.classList.contains("is-panel-collapsed");
    this.elements.shell.classList.toggle("is-panel-collapsed", collapsed);
    requestAnimationFrame(() => this.graph?.viewportController.setTransform(
      this.graph.viewportController.state.x,
      this.graph.viewportController.state.y,
      this.graph.viewportController.state.scale
    ));
    return collapsed;
  }
  fitView() { this.graph?.fitView(); return this; }
  updateNode(nodeId, changes) {
    const updated = this.graph?.updateNode(nodeId, changes) || false;
    if (updated) this.#persistGraphChanges({ type: "graph:node-update", detail: { node: this.graph.data.nodes.find(({ id }) => id === nodeId) } });
    return updated;
  }
  updateNodeStatus(nodeId, status) { return this.updateNode(nodeId, { status }); }
  async assignTask(itemId, userId) { return this.#commitTaskAssigneeChange(itemId, userId, "add"); }
  async unassignTask(itemId, userId) { return this.#commitTaskAssigneeChange(itemId, userId, "remove"); }
  addNode(node) {
    const added = this.graph?.addNode(node) || false;
    if (added) this.#persistGraphChanges({ type: "graph:node-create", detail: { node } });
    return added;
  }
  removeNode(nodeId) {
    const node = this.graph?.data.nodes.find(({ id }) => id === nodeId);
    const removed = this.graph?.removeNode(nodeId) || false;
    if (removed) this.#persistGraphChanges({ type: "graph:node-remove", detail: { node } });
    return removed;
  }
  addEdge(edge) {
    const added = this.graph?.addEdge(edge) || false;
    if (added) this.#persistGraphChanges({ type: "graph:edge-create", detail: { edge } });
    return added;
  }
  removeEdge(edgeId) {
    const removed = this.graph?.removeEdge(edgeId) || false;
    if (removed) this.#persistGraphChanges({ type: "graph:edge-remove", detail: { edgeId } });
    return removed;
  }
  registerIcon(id, renderer) { this.graph?.registerIcon(id, renderer); return this; }
  unregisterIcon(id) { return this.graph?.unregisterIcon(id) || false; }
  hasIcon(id) { return this.graph?.hasIcon(id) || false; }

  #heading() {
    const header = this.#element("header", "activity-heading");
    const breadcrumb = this.#element("nav", "activity-breadcrumb");
    breadcrumb.setAttribute("aria-label", "Breadcrumb");
    const back = this.#button("Master Graph", "activity-link");
    back.dataset.action = "breadcrumb";
    breadcrumb.append(back);
    for (const ancestor of this.breadcrumbs) {
      breadcrumb.append(this.#element("span", "", "/"));
      const link = this.#button(ancestor.title, "activity-link");
      link.dataset.action = "breadcrumb";
      link.dataset.activityId = ancestor.id;
      breadcrumb.append(link);
    }
    breadcrumb.append(this.#element("span", "", "/"), this.#element("strong", "", this.activity.title));
    const summaryRow = this.#element("div", "activity-heading__summary");
    const titleBlock = this.#element("div", "activity-heading__title");
    titleBlock.append(
      this.#element("h1", "", `${this.activity.title.toUpperCase()} — DELIVERY BREAKDOWN`),
      this.#element("p", "", this.activity.description || "Cross-discipline activities required to complete this master activity")
    );
    const progress = this.#progress("activity-heading__progress");
    const checkpoints = this.#checkpoints();
    summaryRow.append(titleBlock, progress, checkpoints);
    header.append(breadcrumb, summaryRow);
    return header;
  }

  #progress(className) {
    const progress = this.#element("div", className);
    const label = this.#element("strong", "", `${this.summary.completed} of ${this.summary.total} delivered`);
    const value = this.#element("strong", "", `${this.summary.percent}%`);
    const track = createProgressTrack({ ownerDocument: this.container.ownerDocument, ...this.summary });
    progress.append(label, track, value);
    return progress;
  }

  #checkpoints() {
    const card = this.#element("section", "taste-checkpoints");
    card.append(this.#element("h2", "", "Taste checkpoints"));
    const row = this.#element("div", "taste-checkpoints__row");
    (this.activity.tasteCheckpoints || []).forEach((checkpoint, index, checkpoints) => {
      const item = this.#element("div", "taste-checkpoint");
      item.dataset.status = checkpoint.status;
      const orb = this.#element("span", "taste-checkpoint__orb");
      orb.append(iconElement("forkKnife", "", this.container.ownerDocument));
      item.append(orb, this.#element("strong", "", checkpoint.label), this.#element("span", "", CHECKPOINT_LABELS[checkpoint.status] || checkpoint.status));
      row.append(item);
      if (index < checkpoints.length - 1) row.append(this.#element("span", "taste-checkpoint__connector", "→"));
    });
    card.append(row);
    return card;
  }

  #createPanel() {
    const task = this.selectedTaskId
      ? (this.graph?.data.nodes || this.activity.nodes).find(({ id, type }) => id === this.selectedTaskId && type === "task")
      : null;
    if (task) {
      return createTaskActivityPanel({
        ownerDocument: this.container.ownerDocument,
        task,
        detail: taskActivityDetail(this.activity, task, this.projectData),
        contributors: this.contributors,
        assigneeSaving: this.assigneeSavingTaskId === task.id
      });
    }
    if (this.selectedTaskId && !task) this.selectedTaskId = null;
    return createActivityPanel({
      ownerDocument: this.container.ownerDocument,
      activity: this.activity,
      projectData: this.projectData,
      summary: this.summary,
      groups: this.groups,
      blockers: this.blockers
    });
  }

  #bind() {
    const { signal } = this.abortController;
    this.elements.shell.addEventListener("click", (event) => {
      const actionElement = event.target.closest("[data-action]");
      const action = actionElement?.dataset.action;
      const nodeId = event.target.closest("[data-node-id]")?.dataset.nodeId;
      const disciplineId = event.target.closest("[data-open-layer]")?.dataset.openLayer;
      if (action === "close") this.#close();
      if (action === "breadcrumb") this.#dispatch("activity:breadcrumb-open", { activityId: breadcrumbActivityId(actionElement) });
      if (action === "close-panel") this.togglePanel(true);
      if (action === "notify") this.#dispatch("activity:notify-owners");
      if (action === "edit") this.#dispatch("activity:edit");
      if (action === "task-add-evidence") this.elements.panel.querySelector(".task-panel__evidence-input")?.click();
      if (action === "task-edit") {
        const task = this.graph.data.nodes.find(({ id }) => id === this.selectedTaskId);
        if (task) this.graph.nodeEditor.openEdit(task);
      }
      if (action === "task-edit-schedule") this.elements.panel.querySelector(".task-schedule-dialog")?.showModal();
      if (["task-schedule-close", "task-schedule-cancel"].includes(action)) this.elements.panel.querySelector(".task-schedule-dialog")?.close();
      if (action === "task-open-detail") {
        const task = this.graph.data.nodes.find(({ id }) => id === this.selectedTaskId);
        if (task) this.#dispatch("activity:task-open-detail", { task: structuredClone(task), sourceGraphId: this.activity._graphId });
      }
      if (action === "task-open-evidence") this.#openTaskEvidence();
      if (action === "task-open-evidence-item") this.#openTaskEvidence(event.target.closest("[data-evidence-id]")?.dataset.evidenceId);
      if (action === "task-remove-assignee") void this.unassignTask(this.selectedTaskId, actionElement.dataset.userId);
      if (disciplineId) this.openLayer(disciplineId);
      if (nodeId) {
        this.selectNode(nodeId);
        this.#dispatch("activity:task-select", { nodeId });
      }
    }, { signal });
    this.elements.shell.addEventListener("submit", (event) => {
      const scheduleForm = event.target.closest('.task-schedule-dialog__form[data-action="task-schedule-update"]');
      if (scheduleForm) {
        event.preventDefault();
        this.#updateTaskSchedule(scheduleForm);
        return;
      }
      const form = event.target.closest('.task-comment-form[data-action="task-add-comment"]');
      if (!form) return;
      event.preventDefault();
      this.#addTaskComment(form);
    }, { signal });
    this.elements.shell.addEventListener("change", (event) => {
      if (event.target.matches('[data-action="task-add-assignee"]') && event.target.value) {
        void this.assignTask(this.selectedTaskId, event.target.value);
        return;
      }
      if (!event.target.matches(".task-panel__evidence-input")) return;
      this.#addTaskEvidence(event.target.files);
    }, { signal });
    this.elements.graphHost.addEventListener("graph:node-select", (event) => {
      if (isActivityEntrypoint(event.detail.node)) this.#close();
      else this.#syncSelection(event.detail.node);
    }, { signal });
    this.elements.graphHost.addEventListener("graph:discipline-change", (event) => this.#syncDiscipline(event.detail.discipline.id), { signal });
    ["graph:node-update", "graph:node-create", "graph:node-remove", "graph:edge-create", "graph:edge-update", "graph:edge-remove", "graph:nodes-move"].forEach((eventName) => {
      this.elements.graphHost.addEventListener(eventName, (event) => this.#persistGraphChanges(event), { signal });
    });
    window.addEventListener("keydown", (event) => { if (event.key === "Escape") this.#close(); }, { signal });
  }

  #persistGraphChanges(event) {
    this.activity.nodes = structuredClone(this.graph.data.nodes.map(({ nodeProgress, ...node }) => node));
    this.activity.edges = structuredClone(this.graph.data.edges);
    if (event.type === "graph:node-create" && (event.detail.node?.type === "task" || event.detail.node?.type === "areaAssignment")) {
      const createdNode = event.detail.node;
      this.activity.deliveryGroups ||= [];
      let group = this.activity.deliveryGroups.find(({ disciplineId }) => disciplineId === createdNode.disciplineId);
      if (!group) {
        const discipline = this.projectData.disciplines.find(({ id }) => id === createdNode.disciplineId);
        group = {
          id: `group-${createdNode.disciplineId || "unassigned"}`,
          label: discipline?.label || "Unassigned",
          disciplineId: createdNode.disciplineId,
          assignmentId: null,
          taskIds: [],
          owner: { name: discipline?.label || "Unassigned" },
          dueDate: "—"
        };
        this.activity.deliveryGroups.push(group);
      }
      if (createdNode.type === "areaAssignment") group.assignmentId = createdNode.id;
      if (createdNode.type === "task" && !group.taskIds.includes(createdNode.id)) group.taskIds.push(createdNode.id);
    }
    if (event.type === "graph:node-remove") {
      this.activity.deliveryGroups?.forEach((group) => {
        group.taskIds = group.taskIds.filter((id) => id !== event.detail.node.id);
      });
    }
    this.projectData.activityDetails[this.activity.id] = this.activity;
    if (event.type !== "graph:nodes-move") this.#refreshDerivedInterface();
    this.#dispatch("activity:data-change", {
      changeType: event.type,
      change: structuredClone(event.detail || {}),
      activity: structuredClone(this.activity)
    });
  }

  #refreshDerivedInterface() {
    const panelScrollTop = this.elements.panel.scrollTop;
    const selectedNodeId = this.graph.state.selectedNodeId;
    this.summary = deliverySummary(this.activity);
    this.groups = deliveryGroups(this.activity);
    this.blockers = blockingDeliveries(this.activity);
    this.graph.refreshNodeProgress();
    const heading = this.#heading();
    const panel = this.#createPanel();
    this.elements.heading.replaceWith(heading);
    this.elements.panel.replaceWith(panel);
    this.elements.heading = heading;
    this.elements.panel = panel;
    panel.scrollTop = panelScrollTop;
    if (selectedNodeId) {
      const selected = this.graph.data.nodes.find(({ id }) => id === selectedNodeId);
      if (selected) this.#syncSelection(selected);
    }
    this.#syncDiscipline(this.graph.state.activeDisciplineId);
  }

  #syncSelection(node) {
    const nextTaskId = node.type === "task" ? node.id : null;
    if (nextTaskId !== this.selectedTaskId) {
      this.selectedTaskId = nextTaskId;
      this.#replacePanel(false);
    }
    this.elements.panel.querySelectorAll("[data-node-id]").forEach((element) => element.classList.toggle("is-selected", element.dataset.nodeId === node.id));
    if (node.disciplineId) this.#syncDiscipline(node.disciplineId);
  }

  #syncDiscipline(disciplineId) {
    this.elements.panel.querySelectorAll(".delivery-group-card").forEach((card) => card.classList.toggle("is-active", card.dataset.disciplineId === disciplineId));
  }

  #replacePanel(preserveScroll = true) {
    const scrollTop = preserveScroll ? this.elements.panel.scrollTop : 0;
    const panel = this.#createPanel();
    this.elements.panel.replaceWith(panel);
    this.elements.panel = panel;
    panel.scrollTop = scrollTop;
    this.#syncDiscipline(this.graph.state.activeDisciplineId);
  }

  #addTaskComment(form) {
    const input = form.elements.comment;
    const text = input?.value.trim();
    const task = this.graph.data.nodes.find(({ id }) => id === this.selectedTaskId);
    if (!text || !task) return;
    const stored = ensureTaskActivityDetail(this.activity, task, this.projectData);
    stored.comments ||= [];
    stored.comments.push({
      id: `comment-${task.id}-${Date.now()}`,
      author: "You",
      time: "Now",
      text
    });
    stored.activityLog ||= [];
    stored.activityLog.unshift({
      id: `log-${task.id}-${Date.now()}`,
      actor: "You",
      action: "added a comment",
      time: "Now"
    });
    this.#persistTaskDetailChange("task:comment-add", task.id, { comment: structuredClone(stored.comments.at(-1)) });
  }

  #updateTaskSchedule(form) {
    const task = this.graph.data.nodes.find(({ id }) => id === this.selectedTaskId);
    if (!task) return;
    const dates = Object.fromEntries(["startDate", "dueDate", "projectedCompletionDate", "actualCompletionDate"].map((name) => [name, form.elements[name]?.value || null]));
    form.querySelectorAll('input[type="date"]').forEach((input) => input.setCustomValidity(""));
    if (dates.startDate) {
      const comparisons = [
        ["dueDate", "Due date cannot be before the start date."],
        ["projectedCompletionDate", "Projected completion cannot be before the start date."],
        ["actualCompletionDate", "Actual completion cannot be before the start date."]
      ];
      for (const [name, message] of comparisons) {
        if (dates[name] && dates[name] < dates.startDate) {
          form.elements[name].setCustomValidity(message);
          form.elements[name].reportValidity();
          return;
        }
      }
    }
    const stored = ensureTaskActivityDetail(this.activity, task, this.projectData);
    Object.assign(stored, dates);
    stored.activityLog ||= [];
    stored.activityLog.unshift({ id: `log-${task.id}-${Date.now()}`, actor: "You", action: "updated the task schedule", time: "Now" });
    form.closest("dialog")?.close();
    this.#persistTaskDetailChange("task:dates-update", task.id, { dates: structuredClone(dates) });
  }

  #addTaskEvidence(fileList) {
    const files = Array.from(fileList || []);
    const task = this.graph.data.nodes.find(({ id }) => id === this.selectedTaskId);
    if (!files.length || !task) return;
    const stored = ensureTaskActivityDetail(this.activity, task, this.projectData);
    stored.evidence ||= [];
    files.forEach((file, index) => {
      const extension = file.name.includes(".") ? file.name.split(".").pop().toUpperCase() : "FILE";
      const type = file.type.startsWith("video/") ? "video" : file.type === "application/pdf" ? "pdf" : file.type.startsWith("image/") ? "image" : "file";
      stored.evidence.push({
        id: `evidence-${task.id}-${Date.now()}-${index}`,
        title: file.name,
        type,
        format: extension,
        size: this.#formatFileSize(file.size),
        date: "Today",
        href: URL.createObjectURL(file)
      });
    });
    stored.activityLog ||= [];
    stored.activityLog.unshift({
      id: `log-${task.id}-${Date.now()}`,
      actor: "You",
      action: `added ${files.length} work evidence ${files.length === 1 ? "item" : "items"}`,
      time: "Now"
    });
    this.#persistTaskDetailChange("task:evidence-add", task.id, { files });
  }

  #openTaskEvidence(evidenceId = null) {
    const task = this.graph.data.nodes.find(({ id }) => id === this.selectedTaskId);
    if (!task) return;
    const detail = taskActivityDetail(this.activity, task, this.projectData);
    const evidence = evidenceId ? detail.evidence.find(({ id }) => id === evidenceId) : detail.evidence[0] || null;
    this.#dispatch("activity:evidence-open", { taskId: task.id, evidence: structuredClone(evidence), evidenceItems: structuredClone(detail.evidence) });
    if (evidence?.href && evidence.href !== "#") window.open(evidence.href, "_blank", "noopener,noreferrer");
  }

  #persistTaskDetailChange(changeType, taskId, extra = {}) {
    this.projectData.activityDetails[this.activity.id] = this.activity;
    this.#replacePanel(true);
    this.#dispatch("activity:data-change", {
      changeType,
      taskId,
      ...extra,
      activity: structuredClone(this.activity)
    });
  }

  async #commitTaskAssigneeChange(taskId, userId, action) {
    if (!taskId || this.assigneeSavingTaskId) return { saved: false, pending: true };
    const task = this.graph.data.nodes.find(({ id, type }) => id === taskId && type === "task");
    const user = this.contributorMap.get(userId);
    if (!task) throw new RangeError(`Unknown activity task: ${taskId}`);
    if (!user) throw new RangeError(`Unknown project contributor: ${userId}`);
    const stored = ensureTaskActivityDetail(this.activity, task, this.projectData);
    stored.assignees ||= [];
    const current = stored.assignees.find(({ id }) => id === userId);
    if (action === "add" && current) return { saved: false, unchanged: true };
    if (action === "remove" && !current) return { saved: false, unchanged: true };
    const previousAssignees = structuredClone(stored.assignees);
    const previousAssignee = structuredClone(stored.assignee || { name: "Unassigned", role: "Contributor" });
    const nextAssignees = action === "add"
      ? [...previousAssignees, { ...structuredClone(user), role: user.role || "Contributor" }]
      : previousAssignees.filter(({ id }) => id !== userId);
    this.assigneeSavingTaskId = task.id;
    stored.assignees = nextAssignees;
    stored.assignee = nextAssignees[0] || { name: "Unassigned", role: "Contributor" };
    this.#replacePanel(true);
    try {
      const response = await this.onTaskAssigneeChange?.({
        task: { ...structuredClone(task), _taskPublicId: stored._publicId || null },
        user: structuredClone(user),
        action,
        assignmentId: current?.assignmentId || null,
        nextAssigneeIds: nextAssignees.map(({ id }) => id)
      });
      if (action === "add" && response?.assignmentId) {
        const added = stored.assignees.find(({ id }) => id === userId);
        if (added) added.assignmentId = response.assignmentId;
      }
      this.assigneeSavingTaskId = null;
      this.projectData.activityDetails[this.activity.id] = this.activity;
      this.#replacePanel(true);
      this.#dispatch("activity:assignee-change", { taskId, user: structuredClone(user), action });
      return { saved: true, assignmentId: response?.assignmentId || null };
    } catch (error) {
      stored.assignees = previousAssignees;
      stored.assignee = previousAssignee;
      this.assigneeSavingTaskId = null;
      this.#replacePanel(true);
      this.#dispatch("activity:assignee-error", { taskId, error });
      return { saved: false, error };
    }
  }

  #formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }

  #close() {
    this.#dispatch("activity:close");
    this.onClose?.(this.activity.id);
  }

  #dispatch(type, extra = {}) {
    this.container.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: { activityId: this.activity.id, ...extra } }));
  }

  #button(text, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = text;
    return button;
  }

  #element(tag, className = "", text = null) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }
}
