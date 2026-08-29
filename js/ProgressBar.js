export function createProgressTrack({
  ownerDocument = document,
  completed = 0,
  total = 0,
  percent = null,
  ariaValueText = null,
  className = ""
} = {}) {
  const safeTotal = Number.isFinite(total) ? Math.max(0, total) : 0;
  const safeCompleted = Number.isFinite(completed) ? Math.min(safeTotal, Math.max(0, completed)) : 0;
  const calculatedPercent = safeTotal ? Math.round((safeCompleted / safeTotal) * 100) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : calculatedPercent;
  const track = ownerDocument.createElement("span");
  track.className = ["delivery-progress-track", className].filter(Boolean).join(" ");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", String(safePercent));
  track.setAttribute("aria-valuetext", ariaValueText || `${safeCompleted} de ${safeTotal} concluídas`);
  const bar = ownerDocument.createElement("span");
  bar.className = "delivery-progress-bar";
  bar.style.width = `${safePercent}%`;
  track.append(bar);
  return track;
}
