const DAY_MS = 86_400_000;

export function parseDateOnly(value) {
  if (value instanceof Date) return new Date(value.getTime());
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) throw new TypeError(`Expected a YYYY-MM-DD value, received ${value}`);
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new RangeError(`Invalid calendar date: ${value}`);
  }
  return date;
}

export function toDateOnly(value) {
  return parseDateOnly(value).toISOString().slice(0, 10);
}

export function addDays(value, amount) {
  return new Date(parseDateOnly(value).getTime() + Number(amount) * DAY_MS);
}

export function getStartOfWeek(value) {
  const date = parseDateOnly(value);
  const day = date.getUTCDay();
  return addDays(date, day === 0 ? -6 : 1 - day);
}

export function getEndOfWeek(value) {
  return addDays(getStartOfWeek(value), 6);
}

export function differenceInDays(start, end) {
  return Math.round((parseDateOnly(end).getTime() - parseDateOnly(start).getTime()) / DAY_MS);
}

export function differenceInWeeks(start, end) {
  return differenceInDays(start, end) / 7;
}

export function minDate(values) {
  const dates = values.filter(Boolean).map(parseDateOnly);
  return dates.length ? new Date(Math.min(...dates.map(Number))) : null;
}

export function maxDate(values) {
  const dates = values.filter(Boolean).map(parseDateOnly);
  return dates.length ? new Date(Math.max(...dates.map(Number))) : null;
}

export function scaleViewport(view, scale) {
  const start = scale === "week" ? getStartOfWeek(view.startDate) : parseDateOnly(view.startDate);
  const end = scale === "week" ? getEndOfWeek(view.endDate) : parseDateOnly(view.endDate);
  return { ...view, startDate: toDateOnly(start), endDate: toDateOnly(end) };
}

export function getScaleUnits(view, scale) {
  const viewport = scaleViewport(view, scale);
  const step = scale === "week" ? 7 : 1;
  const units = [];
  for (let cursor = parseDateOnly(viewport.startDate), index = 0; cursor <= parseDateOnly(viewport.endDate); cursor = addDays(cursor, step), index += 1) {
    units.push({
      index,
      startDate: toDateOnly(cursor),
      endDate: toDateOnly(scale === "week" ? addDays(cursor, 6) : cursor)
    });
  }
  return units;
}

export function dateToPosition(value, view, scale) {
  const viewport = scaleViewport(view, scale);
  const days = differenceInDays(viewport.startDate, value);
  return (days / (scale === "week" ? 7 : 1)) * view.unitWidth;
}

export function durationToWidth(start, end, view, scale) {
  const inclusiveDays = Math.max(1, differenceInDays(start, end) + 1);
  return Math.max(scale === "week" ? 46 : 52, (inclusiveDays / (scale === "week" ? 7 : 1)) * view.unitWidth - 10);
}

const formatter = (locale, options) => new Intl.DateTimeFormat(locale || "en-US", { timeZone: "UTC", ...options });

export function formatDayHeader(value, locale = "en-US") {
  const date = parseDateOnly(value);
  return {
    weekday: formatter(locale, { weekday: "short" }).format(date).toUpperCase(),
    day: formatter(locale, { month: "short", day: "numeric" }).format(date).toUpperCase(),
    month: formatter(locale, { month: "short" }).format(date).toUpperCase(),
    isWeekend: [0, 6].includes(date.getUTCDay())
  };
}

function compactMonthDay(value, locale = "en-US") {
  return formatter(locale, { month: "short", day: "numeric" }).format(parseDateOnly(value)).toUpperCase();
}

export function formatWeekHeader(start, end, index, locale = "en-US") {
  const startDate = parseDateOnly(start);
  const endDate = parseDateOnly(end);
  const sameMonth = startDate.getUTCMonth() === endDate.getUTCMonth();
  const startLabel = sameMonth ? String(startDate.getUTCDate()) : compactMonthDay(startDate, locale);
  const endLabel = compactMonthDay(endDate, locale);
  return { title: `WEEK ${index + 1}`, range: `${startLabel}–${endLabel}` };
}

export function formatDateRange(start, end, locale = "en-US", { includeYear = false } = {}) {
  const startDate = parseDateOnly(start);
  const endDate = parseDateOnly(end);
  const month = (date) => formatter(locale, { month: "short" }).format(date);
  let label;
  if (startDate.getUTCFullYear() === endDate.getUTCFullYear() && startDate.getUTCMonth() === endDate.getUTCMonth()) {
    label = `${month(startDate)} ${startDate.getUTCDate()}–${endDate.getUTCDate()}`;
  } else {
    label = `${month(startDate)} ${startDate.getUTCDate()}–${month(endDate)} ${endDate.getUTCDate()}`;
  }
  return includeYear ? `${label}, ${endDate.getUTCFullYear()}` : label;
}

export function clampDate(value, start, end) {
  const time = parseDateOnly(value).getTime();
  return toDateOnly(new Date(Math.min(parseDateOnly(end).getTime(), Math.max(parseDateOnly(start).getTime(), time))));
}

