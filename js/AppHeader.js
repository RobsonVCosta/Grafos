import { iconElement } from "./icons.js";

export function createAppHeader({ ownerDocument = document, projectName = "Project", activeItem = "Graph", session = null, activeClientId = null, activeProjectId = null } = {}) {
  const element = (tag, className = "", text = null) => {
    const node = ownerDocument.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (label, className, action) => {
    const node = element("button", className);
    node.type = "button";
    node.dataset.appAction = action;
    node.setAttribute("aria-label", label);
    return node;
  };

  const header = element("header", "activity-topbar app-header");
  const brand = element("div", "activity-topbar__brand");
  const brandMark = element("span", "activity-topbar__mark");
  brandMark.append(iconElement("architect", "", ownerDocument));
  brand.append(brandMark, element("strong", "", "GraphFlow"));
  const context = element("div", "app-context");
  const contextSelect = (kind, label, items, selected) => {
    const select = element("select", "app-context__select");
    select.dataset.appContext = kind;
    select.setAttribute("aria-label", label);
    items.forEach((item) => {
      const option = element("option", "", item.name);
      option.value = item.id;
      option.selected = item.id === selected;
      select.append(option);
    });
    return select;
  };
  const clients = session?.clients || [];
  const activeClient = clients.find(({ id }) => id === activeClientId) || clients[0];
  if (clients.length) context.append(contextSelect("client", "Cliente ativo", clients, activeClient?.id));
  if (activeClient?.projects?.length) context.append(contextSelect("project", "Projeto ativo", activeClient.projects, activeProjectId));
  if (!clients.length) context.append(element("div", "activity-topbar__project", projectName));
  const nav = element("nav", "activity-topbar__nav");
  nav.setAttribute("aria-label", "Navegação principal");
  ["Graph", "Experiments", "Tastes", "Decisions", "Files", "Activity"].forEach((label) => {
    nav.append(element("span", label === activeItem ? "is-active" : "", label));
  });
  const actions = element("div", "activity-topbar__actions");
  const search = element("label", "activity-search");
  const input = element("input");
  input.type = "search";
  input.placeholder = "Search graph…";
  input.setAttribute("aria-label", "Buscar no grafo");
  search.append(input);
  const panelToggle = button("Mostrar ou esconder painel lateral", "activity-icon-button app-header__panel-toggle", "toggle-panel");
  panelToggle.append(iconElement("legend", "", ownerDocument));
  const experiment = button("Criar experimento", "activity-primary-button", "experiment");
  experiment.textContent = "+ Experiment";
  const admin = button("Administrar clientes e projetos", "activity-icon-button app-header__admin", "admin");
  admin.textContent = "Admin";
  const user = element("div", "app-user");
  user.append(element("strong", "", session?.user?.displayName || ""), button("Sair", "app-user__logout", "logout"));
  const canAdminister = session?.user?.systemRole === "superadmin" || ["owner", "admin"].includes(activeClient?.role);
  actions.append(search, panelToggle, experiment);
  if (canAdminister) actions.append(admin);
  actions.append(user);
  header.append(brand, context, nav, actions);
  return header;
}
