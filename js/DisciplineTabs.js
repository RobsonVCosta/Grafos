import { iconElement } from "./icons.js";

export class DisciplineTabs {
  constructor(container, onSelect, onCollapse) {
    this.container = container;
    this.onSelect = onSelect;
    this.onCollapse = onCollapse;
  }

  render(disciplines, activeId) {
    this.container.replaceChildren();
    const header = document.createElement("div");
    header.className = "discipline-tabs__header";
    const eyebrow = document.createElement("span");
    eyebrow.className = "discipline-tabs__eyebrow";
    eyebrow.textContent = "DISCIPLINES";
    const collapse = document.createElement("button");
    collapse.type = "button";
    collapse.className = "discipline-tabs__collapse";
    collapse.setAttribute("aria-label", "Recolher barra de disciplinas");
    collapse.append(iconElement("chevron", "", this.container.ownerDocument));
    collapse.addEventListener("click", this.onCollapse);
    header.append(eyebrow, collapse);

    const list = document.createElement("div");
    list.className = "discipline-tabs__list";
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Disciplinas do projeto");
    disciplines.forEach((discipline) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "discipline-tab";
      button.dataset.disciplineId = discipline.id;
      button.style.setProperty("--discipline-color", discipline.color || "#155eef");
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(discipline.id === activeId));
      button.setAttribute("aria-label", discipline.label);
      const glyph = document.createElement("span");
      glyph.className = "discipline-tab__icon";
      glyph.append(iconElement(discipline.icon || "architect", "", this.container.ownerDocument));
      const label = document.createElement("span");
      label.className = "discipline-tab__label";
      label.textContent = discipline.label;
      button.append(glyph, label);
      list.append(button);
    });
    list.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-discipline-id]");
      if (tab) this.onSelect(tab.dataset.disciplineId);
    });
    this.container.append(header, list);
  }
}
