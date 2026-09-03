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
  ["Graph", "Experiments", "Tastes", "Decisions", "Schedule", "Files", "Activity"].forEach((label) => {
    const item = element("button", label === activeItem ? "is-active" : "", label);
    item.type = "button";
    item.dataset.appRoute = label.toLowerCase();
    if (!["Graph", "Schedule"].includes(label)) item.disabled = true;
    nav.append(item);
  });
  const actions = element("div", "activity-topbar__actions");
  const search = element("label", "activity-search");
  const input = element("input");
  input.type = "search";
  input.placeholder = "Search graph…";
  input.setAttribute("aria-label", "Buscar no grafo");
  input.dataset.appSearch = "true";
  input.autocomplete = "off";
  input.setAttribute("aria-controls", "global-search-results");
  input.setAttribute("aria-expanded", "false");
  const searchResults = element("div", "activity-search__results");
  searchResults.id = "global-search-results";
  searchResults.hidden = true;
  searchResults.setAttribute("role", "listbox");
  search.append(input, searchResults);
  const panelToggle = button("Mostrar ou esconder painel lateral", "activity-icon-button app-header__panel-toggle", "toggle-panel");
  panelToggle.append(iconElement("legend", "", ownerDocument));
  const experiment = button("Criar experimento", "activity-primary-button", "experiment");
  experiment.textContent = "+ Experiment";
  const admin = button("Administrar clientes e projetos", "activity-icon-button app-header__admin", "admin");
  admin.textContent = "Admin";
  const userName = session?.user?.displayName || "Usuário";
  const userEmail = session?.user?.email || "";
  const user = element("details", "app-user");
  const userTrigger = element("summary", "app-user__trigger");
  const avatar = element("span", "app-user__avatar", userName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase());
  avatar.setAttribute("aria-hidden", "true");
  const userIdentity = element("span", "app-user__identity");
  userIdentity.append(element("strong", "", userName), element("small", "", "Minha conta"));
  const chevron = iconElement("chevron", "", ownerDocument);
  chevron.classList.add("app-user__chevron");
  userTrigger.append(avatar, userIdentity, chevron);
  const userMenu = element("div", "app-user__menu");
  userMenu.setAttribute("role", "menu");
  const account = element("div", "app-user__account");
  account.append(element("strong", "", userName));
  if (userEmail) account.append(element("small", "", userEmail));
  const logout = button("Sair da conta", "app-user__logout", "logout");
  logout.textContent = "Sair da conta";
  logout.setAttribute("role", "menuitem");
  userMenu.append(account, logout);
  user.append(userTrigger, userMenu);
  const canAdminister = session?.user?.systemRole === "superadmin" || ["owner", "admin"].includes(activeClient?.role);
  actions.append(search, panelToggle, experiment);
  if (canAdminister) actions.append(admin);
  actions.append(user);
  header.append(brand, context, nav, actions);
  return header;
}
