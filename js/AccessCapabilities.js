export function graphCapabilities({ session, client, project }) {
  const elevatedClient = session?.user?.systemRole === "superadmin" || ["owner", "admin"].includes(client?.role);
  const editable = elevatedClient || ["admin", "editor"].includes(project?.role);
  return {
    editable,
    tastePhaseEditable: editable || project?.role === "stakeholder",
    tasteReviewable: editable || project?.role === "stakeholder"
  };
}
