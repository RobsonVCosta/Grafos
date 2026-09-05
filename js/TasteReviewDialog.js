const DECISIONS = [
  ["approved", "Aprovado", "Aceite final"],
  ["continue", "Continuar", "Pode avançar"],
  ["adjustments", "Ajustes", "Requer alterações"],
  ["rejected", "Reprovado", "Não aceito"]
];

const DECISION_LABELS = Object.fromEntries(DECISIONS.map(([value, label]) => [value, label]));

export class TasteReviewDialog {
  constructor({ container, getData, onPhaseUpdate, onReview, onEditText }) {
    this.container = container;
    this.getData = getData;
    this.onPhaseUpdate = onPhaseUpdate;
    this.onReview = onReview;
    this.onEditText = onEditText;
    this.#build();
    this.#bind();
  }

  open(node) {
    if (!node?.id || node.type !== "taste") return false;
    const data = this.getData();
    this.nodeId = node.id;
    this.elements.title.textContent = node.label;
    this.elements.subtitle.textContent = node.subtitle || "Taste review";
    this.elements.phaseSection.hidden = data.tastePhaseEditable !== true;
    this.elements.phase.replaceChildren(...data.phases.map(({ id, label }) => new Option(label, id)));
    this.elements.phase.value = node.phaseId || data.phases[0]?.id || "";
    this.elements.editText.hidden = data.editable !== true;
    this.elements.reviewSection.hidden = data.tasteReviewable !== true;
    this.elements.comment.value = "";
    const selectedDecision = node.tasteDecision || "continue";
    this.dialog.querySelector(`input[name="taste-decision"][value="${selectedDecision}"]`)?.click();
    this.#renderHistory(node._tasteReviews || []);
    if (!this.dialog.open) this.dialog.showModal();
    (data.tasteReviewable === true ? this.elements.comment : this.elements.phase).focus();
    return true;
  }

  destroy() {
    this.abortController.abort();
    if (this.dialog.open) this.dialog.close();
    this.dialog.remove();
  }

  #build() {
    const document = this.container.ownerDocument;
    this.dialog = document.createElement("dialog");
    this.dialog.className = "taste-review-dialog";
    this.dialog.setAttribute("aria-labelledby", "taste-review-dialog-title");
    const shell = this.#element("section", "taste-review-dialog__shell");
    const header = this.#element("header", "taste-review-dialog__header");
    const heading = this.#element("div", "taste-review-dialog__heading");
    const title = this.#element("h2", "");
    title.id = "taste-review-dialog-title";
    const subtitle = this.#element("p", "");
    heading.append(title, subtitle);
    const close = this.#button("×", "taste-review-dialog__close");
    close.setAttribute("aria-label", "Fechar revisão do Taste");
    header.append(heading, close);

    const body = this.#element("div", "taste-review-dialog__body");
    const phaseSection = this.#element("section", "taste-review-dialog__section taste-review-dialog__phase");
    phaseSection.append(this.#element("h3", "", "Fase"));
    const phaseRow = this.#element("div", "taste-review-dialog__phase-row");
    const phase = document.createElement("select");
    phase.setAttribute("aria-label", "Fase do Taste");
    const savePhase = this.#button("Salvar fase", "taste-review-dialog__secondary");
    phaseRow.append(phase, savePhase);
    phaseSection.append(phaseRow);

    const reviewSection = this.#element("section", "taste-review-dialog__section");
    reviewSection.append(this.#element("h3", "", "Registrar aceite"));
    const decisionOptions = this.#element("div", "taste-review-dialog__decisions");
    DECISIONS.forEach(([value, label, hint]) => {
      const option = this.#element("label", "taste-review-dialog__decision");
      option.dataset.decision = value;
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "taste-decision";
      input.value = value;
      input.required = true;
      const copy = this.#element("span", "");
      copy.append(this.#element("strong", "", label), this.#element("small", "", hint));
      option.append(input, copy);
      decisionOptions.append(option);
    });
    const commentField = this.#element("label", "taste-review-dialog__comment");
    commentField.append(this.#element("span", "", "Comentário da decisão"));
    const comment = document.createElement("textarea");
    comment.required = true;
    comment.maxLength = 4000;
    comment.placeholder = "Explique o aceite, os ajustes necessários ou o motivo da reprovação…";
    commentField.append(comment);
    const submitReview = this.#button("Registrar decisão", "taste-review-dialog__primary");
    reviewSection.append(decisionOptions, commentField, submitReview);

    const historySection = this.#element("section", "taste-review-dialog__section taste-review-dialog__history-section");
    historySection.append(this.#element("h3", "", "Histórico de decisões"));
    const history = this.#element("div", "taste-review-dialog__history");
    historySection.append(history);
    body.append(phaseSection, reviewSection, historySection);

    const footer = this.#element("footer", "taste-review-dialog__footer");
    const editText = this.#button("Editar texto do Taste", "taste-review-dialog__secondary");
    const cancel = this.#button("Fechar", "taste-review-dialog__secondary");
    footer.append(editText, cancel);
    shell.append(header, body, footer);
    this.dialog.append(shell);
    this.container.append(this.dialog);
    this.elements = { title, subtitle, close, phaseSection, phase, savePhase, reviewSection, comment, submitReview, history, editText, cancel };
  }

  #bind() {
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.elements.close.addEventListener("click", () => this.dialog.close(), { signal });
    this.elements.cancel.addEventListener("click", () => this.dialog.close(), { signal });
    this.dialog.addEventListener("click", (event) => { if (event.target === this.dialog) this.dialog.close(); }, { signal });
    this.elements.savePhase.addEventListener("click", () => {
      const node = this.getData().nodes.find(({ id }) => id === this.nodeId);
      if (!node || !this.elements.phase.value) return;
      if (node.phaseId !== this.elements.phase.value) this.onPhaseUpdate(this.nodeId, this.elements.phase.value);
      this.dialog.close();
    }, { signal });
    this.elements.submitReview.addEventListener("click", () => {
      const decision = this.dialog.querySelector('input[name="taste-decision"]:checked')?.value;
      const comment = this.elements.comment.value.trim();
      if (!decision || !comment) {
        this.elements.comment.setCustomValidity(comment ? "" : "Adicione um comentário para registrar a decisão.");
        this.elements.comment.reportValidity();
        return;
      }
      this.elements.comment.setCustomValidity("");
      this.onReview(this.nodeId, { decision, comment });
      this.dialog.close();
    }, { signal });
    this.elements.comment.addEventListener("input", () => this.elements.comment.setCustomValidity(""), { signal });
    this.elements.editText.addEventListener("click", () => {
      const node = this.getData().nodes.find(({ id }) => id === this.nodeId);
      this.dialog.close();
      if (node) this.onEditText(node);
    }, { signal });
  }

  #renderHistory(reviews) {
    this.elements.history.replaceChildren();
    if (!reviews.length) {
      this.elements.history.append(this.#element("p", "taste-review-dialog__empty", "Nenhuma decisão registrada ainda."));
      return;
    }
    reviews.forEach((review) => {
      const item = this.#element("article", "taste-review-dialog__history-item");
      item.dataset.decision = review.decision;
      const avatar = this.#element("span", "taste-review-dialog__avatar");
      if (review.authorAvatarUrl) {
        const image = this.container.ownerDocument.createElement("img");
        image.src = review.authorAvatarUrl;
        image.alt = "";
        avatar.append(image);
      } else avatar.textContent = String(review.authorName || "?").trim().slice(0, 1).toUpperCase();
      const copy = this.#element("div", "taste-review-dialog__history-copy");
      const meta = this.#element("div", "taste-review-dialog__history-meta");
      meta.append(
        this.#element("strong", "", review.authorName || "Usuário"),
        this.#element("span", "taste-review-dialog__history-badge", DECISION_LABELS[review.decision] || review.decision),
        this.#element("time", "", this.#formatTime(review.createdAt))
      );
      copy.append(meta, this.#element("p", "", review.comment));
      item.append(avatar, copy);
      this.elements.history.append(item);
    });
  }

  #formatTime(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  }

  #element(tag, className, text = "") {
    const element = this.container.ownerDocument.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  #button(text, className) {
    const button = this.#element("button", className, text);
    button.type = "button";
    return button;
  }
}
