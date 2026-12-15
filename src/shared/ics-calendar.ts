import type { CalendarEvent } from "./coach-tracker";

/**
 * A small, read-only reader for exported calendar files (.ics from Outlook, Google, or Teams).
 *
 * Times are resolved to real instants: `Z` values are UTC, `TZID` values are converted from that
 * zone's wall clock (IANA names, common Windows names, or the file's own VTIMEZONE rules), and
 * values with neither are floating local time. Repeats are expanded on the event's own wall clock
 * (DAILY, WEEKLY, MONTHLY and plain YEARLY rules with COUNT, UNTIL, INTERVAL and the common BY*
 * parts), EXDATE removes instances, and RECURRENCE-ID overrides replace them. Output dates and
 * times use the machine's local clock. Anything it does not understand is skipped, never guessed.
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** Upper bound on recurrence periods walked for one event (guards against runaway rules). */
const MAX_PERIODS = 50_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

interface Property {
  params: Record<string, string>;
  value: string;
}

interface Component {
  name: string;
  props: Map<string, Property[]>;
  children: Component[];
}

interface ZonePart {
  start: number;
  offsetTo: number;
  offsetFrom: number;
  standard: boolean;
  rule: Rule | null;
}

type Zone =
  | { kind: "floating" }
  | { kind: "utc" }
  | { kind: "fixed"; offset: number }
  | { kind: "intl"; format: Intl.DateTimeFormat }
  | { kind: "rules"; parts: ZonePart[] };

interface Context {
  vtimezones: Map<string, Component>;
  zones: Map<string, Zone>;
}

/** A parsed DATE or DATE-TIME. `wall` is the wall-clock time encoded as if it were UTC. */
interface Stamp {
  wall: number;
  allDay: boolean;
  zone: Zone;
}

interface ByDay {
  n: number;
  wd: number;
}

interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: { wall: number; allDay: boolean; utc: boolean };
  byDay: ByDay[];
  byMonth: number[];
  byMonthDay: number[];
  bySetPos: number[];
  wkst: number;
}

const FLOATING: Zone = { kind: "floating" };
const UTC: Zone = { kind: "utc" };

/** Common Windows (Outlook/Teams/Exchange) zone names mapped to IANA names. */
const WINDOWS_ZONES: Record<string, string> = {
  "dateline standard time": "Etc/GMT+12",
  "hawaiian standard time": "Pacific/Honolulu",
  "alaskan standard time": "America/Anchorage",
  "pacific standard time": "America/Los_Angeles",
  "pacific standard time (mexico)": "America/Tijuana",
  "us mountain standard time": "America/Phoenix",
  "mountain standard time": "America/Denver",
  "central america standard time": "America/Guatemala",
  "central standard time": "America/Chicago",
  "central standard time (mexico)": "America/Mexico_City",
  "mexico standard time": "America/Mexico_City",
  "canada central standard time": "America/Regina",
  "sa pacific standard time": "America/Bogota",
  "eastern standard time": "America/New_York",
  "us eastern standard time": "America/Indiana/Indianapolis",
  "atlantic standard time": "America/Halifax",
  "newfoundland standard time": "America/St_Johns",
  "e. south america standard time": "America/Sao_Paulo",
  "argentina standard time": "America/Argentina/Buenos_Aires",
  utc: "UTC",
  "coordinated universal time": "UTC",
  "gmt standard time": "Europe/London",
  "greenwich standard time": "Atlantic/Reykjavik",
  "w. europe standard time": "Europe/Berlin",
  "romance standard time": "Europe/Paris",
  "central europe standard time": "Europe/Budapest",
  "central european standard time": "Europe/Warsaw",
  "e. europe standard time": "Europe/Chisinau",
  "fle standard time": "Europe/Kiev",
  "gtb standard time": "Europe/Bucharest",
  "russian standard time": "Europe/Moscow",
  "turkey standard time": "Europe/Istanbul",
  "israel standard time": "Asia/Jerusalem",
  "egypt standard time": "Africa/Cairo",
  "south africa standard time": "Africa/Johannesburg",
  "w. central africa standard time": "Africa/Lagos",
  "arab standard time": "Asia/Riyadh",
  "arabian standard time": "Asia/Dubai",
  "iran standard time": "Asia/Tehran",
  "pakistan standard time": "Asia/Karachi",
  "india standard time": "Asia/Kolkata",
  "sri lanka standard time": "Asia/Colombo",
  "nepal standard time": "Asia/Kathmandu",
  "bangladesh standard time": "Asia/Dhaka",
  "se asia standard time": "Asia/Bangkok",
  "singapore standard time": "Asia/Singapore",
  "malay peninsula standard time": "Asia/Kuala_Lumpur",
  "china standard time": "Asia/Shanghai",
  "taipei standard time": "Asia/Taipei",
  "w. australia standard time": "Australia/Perth",
  "tokyo standard time": "Asia/Tokyo",
  "korea standard time": "Asia/Seoul",
  "cen. australia standard time": "Australia/Adelaide",
  "aus central standard time": "Australia/Darwin",
  "e. australia standard time": "Australia/Brisbane",
  "aus eastern standard time": "Australia/Sydney",
  "tasmania standard time": "Australia/Hobart",
  "new zealand standard time": "Pacific/Auckland",
};

// ---------------------------------------------------------------------------------------------
// Lines and components

function unfold(content: string): string[] {
  return content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n[ \t]/g, "")
    .replace(/\n[ \t]/g, "")
    .split(/\r?\n/);
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).trim()
    : trimmed;
}

function splitOutsideQuotes(value: string, separator: string): string[] {
  const parts: string[] = [];
  let quoted = false;
  let from = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '"') quoted = !quoted;
    else if (char === separator && !quoted) {
      parts.push(value.slice(from, index));
      from = index + 1;
    }
  }
  parts.push(value.slice(from));
  return parts;
}

function parseLine(line: string): (Property & { name: string }) | null {
  let quoted = false;
  let colon = -1;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (char === ":" && !quoted) {
      colon = index;
      break;
    }
  }
  if (colon < 1) return null;
  const [head = "", ...paramParts] = splitOutsideQuotes(line.slice(0, colon), ";");
  const fullName = head.trim().toUpperCase();
  const name = fullName.slice(fullName.lastIndexOf(".") + 1);
  if (!name) return null;
  const params: Record<string, string> = {};
  for (const param of paramParts) {
    const equals = param.indexOf("=");
    if (equals < 1) continue;
    params[param.slice(0, equals).trim().toUpperCase()] = unquote(param.slice(equals + 1));
  }
  return { name, params, value: line.slice(colon + 1) };
}

function parseComponents(content: string): Component[] {
  const roots: Component[] = [];
  const stack: Component[] = [];
  for (const line of unfold(content)) {
    const property = parseLine(line);
    if (!property) continue;
    if (property.name === "BEGIN") {
      stack.push({ name: property.value.trim().toUpperCase(), props: new Map(), children: [] });
    } else if (property.name === "END") {
      const name = property.value.trim().toUpperCase();
      const index = stack.map((item) => item.name).lastIndexOf(name);
      if (index < 0) continue;
      stack.length = index + 1; // Unclosed inner components are dropped.
      const done = stack.pop();
      if (!done) continue;
      const parent = stack[stack.length - 1];
      (parent ? parent.children : roots).push(done);
    } else {
      const current = stack[stack.length - 1];
      if (!current) continue;
      const list = current.props.get(property.name) ?? [];
      list.push({ params: property.params, value: property.value });
      current.props.set(property.name, list);
    }
  }
  return roots;
}

function first(component: Component, name: string): Property | undefined {
  return component.props.get(name)?.[0];
}

function decodeText(value: string): string {
  return value
    .replace(/\\n/gi, " ")
    .replace(/\\([,;\\])/g, "$1")
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Calendar arithmetic on wall-clock values (wall time encoded as UTC milliseconds)

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function dayStart(wall: number): number {
  return Math.floor(wall / DAY_MS) * DAY_MS;
}

function dayKey(wall: number): string {
  const date = new Date(wall);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const STAMP_PATTERN = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i;

function parseWall(value: string): { wall: number; allDay: boolean; utc: boolean } | null {
  const match = STAMP_PATTERN.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, z] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h ?? 0);
  const minute = Number(mi ?? 0);
  const second = Math.min(Number(s ?? 0), 59);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59) return null;
  return {
    wall: Date.UTC(year, month - 1, day, hour, minute, second),
    allDay: h === undefined,
    utc: Boolean(z),
  };
}

function parseOffset(value: string | undefined): number | null {
  const match = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec((value ?? "").trim());
  if (!match) return null;
  const [, sign, h, m, s] = match;
  const ms = (Number(h) * 3600 + Number(m) * 60 + Number(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

function parseDuration(value: string): number | null {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    value.trim(),
  );
  if (!match) return null;
  const [, sign, w, d, h, m, s] = match;
  const ms =
    ((Number(w ?? 0) * 7 + Number(d ?? 0)) * 86_400 +
      Number(h ?? 0) * 3600 +
      Number(m ?? 0) * 60 +
      Number(s ?? 0)) *
    1000;
  return sign === "-" ? -ms : ms;
}

// ---------------------------------------------------------------------------------------------
// Time zones

const intlFormats = new Map<string, Intl.DateTimeFormat | null>();

function intlFormat(name: string): Intl.DateTimeFormat | null {
  const cached = intlFormats.get(name);
  if (cached !== undefined) return cached;
  let format: Intl.DateTimeFormat | null = null;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: name,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    format = null;
  }
  intlFormats.set(name, format);
  return format;
}

/** The zone's UTC offset (ms) at an instant. */
function intlOffset(format: Intl.DateTimeFormat, instant: number): number {
  const parts = format.formatToParts(new Date(instant));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wall = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * Converts a zone wall time to an instant. In an overlap the earlier instant wins; in a gap the
 * offset from before the gap is used (both as RFC 5545 specifies).
 */
function intlWallToInstant(format: Intl.DateTimeFormat, wall: number): number {
  const before = intlOffset(format, wall - DAY_MS);
  const after = intlOffset(format, wall + DAY_MS);
  const early = wall - before;
  if (before === after) return early;
  const late = wall - after;
  const earlyValid = intlOffset(format, early) === before;
  const lateValid = intlOffset(format, late) === after;
  if (earlyValid && lateValid) return Math.min(early, late);
  if (lateValid && !earlyValid) return late;
  return early;
}

function monthDays(
  year: number,
  month: number,
  rule: Pick<Rule, "byDay" | "byMonthDay">,
  fallbackDay: number,
): number[] {
  const length = daysInMonth(year, month);
  let days: number[];
  if (rule.byMonthDay.length) {
    days = rule.byMonthDay
      .map((day) => (day > 0 ? day : length + day + 1))
      .filter((day) => day >= 1 && day <= length);
  } else if (rule.byDay.length) {
    days = Array.from({ length }, (_, index) => index + 1);
  } else {
    days = fallbackDay <= length ? [fallbackDay] : [];
  }
  if (rule.byDay.length) {
    days = days.filter((day) => {
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      return rule.byDay.some(
        (entry) =>
          entry.wd === weekday &&
          (entry.n === 0 ||
            (entry.n > 0
              ? Math.ceil(day / 7) === entry.n
              : Math.ceil((length - day + 1) / 7) === -entry.n)),
      );
    });
  }
  return [...new Set(days)].sort((left, right) => left - right);
}

function ruleUntilWall(rule: Rule, utcOffset: (instant: number) => number): number {
  const until = rule.until;
  if (!until) return Number.POSITIVE_INFINITY;
  if (until.allDay) return dayStart(until.wall) + DAY_MS - 1;
  if (until.utc) return until.wall + utcOffset(until.wall);
  return until.wall;
}

/** The most recent onset of a VTIMEZONE STANDARD/DAYLIGHT part at or before a wall time. */
function latestOnset(part: ZonePart, wall: number): number | null {
  if (part.start > wall) return null;
  const rule = part.rule;
  if (!rule) return part.start;
  const limit = Math.min(
    wall,
    ruleUntilWall(rule, () => part.offsetFrom),
  );
  if (limit < part.start) return part.start;
  const startDate = new Date(part.start);
  const startYear = startDate.getUTCFullYear();
  const timeOfDay = part.start - dayStart(part.start);
  const months = rule.byMonth.length ? rule.byMonth : [startDate.getUTCMonth() + 1];
  const lastYear = new Date(limit).getUTCFullYear();
  for (let year = lastYear; year >= Math.max(startYear, lastYear - 1); year -= 1) {
    if ((year - startYear) % rule.interval !== 0) continue;
    let best: number | null = null;
    for (const month of months) {
      for (const day of monthDays(year, month, rule, startDate.getUTCDate())) {
        const onset = Date.UTC(year, month - 1, day) + timeOfDay;
        if (onset >= part.start && onset <= limit && (best === null || onset > best)) best = onset;
      }
    }
    if (best !== null) return best;
  }
  return part.start;
}

function rulesOffset(parts: ZonePart[], wall: number): number {
  let best: { onset: number; offset: number } | null = null;
  for (const part of parts) {
    const onset = latestOnset(part, wall);
    if (onset !== null && (!best || onset > best.onset)) best = { onset, offset: part.offsetTo };
  }
  if (best) return best.offset;
  const fallback = parts.find((part) => part.standard) ?? parts[0];
  return fallback?.offsetTo ?? 0;
}

function wallToInstant(wall: number, zone: Zone): number {
  switch (zone.kind) {
    case "utc":
      return wall;
    case "fixed":
      return wall - zone.offset;
    case "intl":
      return intlWallToInstant(zone.format, wall);
    case "rules":
      return wall - rulesOffset(zone.parts, wall);
    default: {
      const date = new Date(wall);
      return new Date(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds(),
      ).getTime();
    }
  }
}

/** The offset (ms) a zone applies at an instant, so that wall = instant + offset. */
function zoneOffsetAt(zone: Zone, instant: number): number {
  switch (zone.kind) {
    case "utc":
      return 0;
    case "fixed":
      return zone.offset;
    case "intl":
      return intlOffset(zone.format, instant);
    case "rules":
      return rulesOffset(zone.parts, instant + rulesOffset(zone.parts, instant));
    default: {
      const date = new Date(instant);
      return (
        Date.UTC(
          date.getFullYear(),
          date.getMonth(),
          date.getDate(),
          date.getHours(),
          date.getMinutes(),
          date.getSeconds(),
        ) -
        Math.floor(instant / 1000) * 1000
      );
    }
  }
}

function vtimezoneZone(component: Component | undefined): Zone | null {
  if (!component) return null;
  const parts: ZonePart[] = [];
  for (const child of component.children) {
    if (child.name !== "STANDARD" && child.name !== "DAYLIGHT") continue;
    const offsetTo = parseOffset(first(child, "TZOFFSETTO")?.value);
    if (offsetTo === null) continue;
    const startValue = first(child, "DTSTART")?.value;
    const rrule = first(child, "RRULE");
    const rule = rrule ? parseRule(rrule.value) : null;
    parts.push({
      start: (startValue ? parseWall(startValue)?.wall : undefined) ?? Date.UTC(1970, 0, 1),
      offsetTo,
      offsetFrom: parseOffset(first(child, "TZOFFSETFROM")?.value) ?? offsetTo,
      standard: child.name === "STANDARD",
      rule: rule?.freq === "YEARLY" ? rule : null,
    });
  }
  const [only] = parts;
  if (!only) return null;
  if (parts.length === 1) return { kind: "fixed", offset: only.offsetTo };
  return { kind: "rules", parts };
}

function knownZone(name: string): Zone | null {
  const segments = name.split("/").filter(Boolean);
  const candidates = name.startsWith("/")
    ? segments.map((_, index) => segments.slice(index).join("/"))
    : [name];
  for (const candidate of candidates) {
    const mapped = WINDOWS_ZONES[candidate.toLowerCase()] ?? candidate;
    if (/^(utc|gmt|z|etc\/utc|etc\/gmt)$/i.test(mapped)) return UTC;
    const format = intlFormat(mapped);
    if (format) return { kind: "intl", format };
  }
  return null;
}

function resolveZone(tzid: string, context: Context): Zone {
  const name = unquote(tzid);
  const cached = context.zones.get(name);
  if (cached) return cached;
  const zone =
    (name ? knownZone(name) : null) ??
    vtimezoneZone(context.vtimezones.get(name.toLowerCase())) ??
    FLOATING;
  context.zones.set(name, zone);
  return zone;
}

function parseStamp(
  value: string,
  params: Record<string, string>,
  context: Context,
  fallback: Zone,
): Stamp | null {
  const parsed = parseWall(value);
  if (!parsed) return null;
  if (parsed.allDay || params.VALUE?.toUpperCase() === "DATE") {
    return { wall: dayStart(parsed.wall), allDay: true, zone: FLOATING };
  }
  const zone = parsed.utc ? UTC : params.TZID ? resolveZone(params.TZID, context) : fallback;
  return { wall: parsed.wall, allDay: false, zone };
}

// ---------------------------------------------------------------------------------------------
// Recurrence rules

function parseIntegers(values: string[], limit: number, allowNegative: boolean): number[] | null {
  const result: number[] = [];
  for (const value of values) {
    const number = Number(value);
    if (!Number.isInteger(number) || number === 0 || Math.abs(number) > limit) return null;
    if (number < 0 && !allowNegative) return null;
    result.push(number);
  }
  return result;
}

/** Returns null for rules that are malformed or use parts this reader does not expand. */
function parseRule(value: string): Rule | null {
  const parts = new Map<string, string>();
  for (const part of value.split(";")) {
    const equals = part.indexOf("=");
    if (equals < 1) continue;
    parts.set(
      part.slice(0, equals).trim().toUpperCase(),
      part
        .slice(equals + 1)
        .trim()
        .toUpperCase(),
    );
  }
  const freq = parts.get("FREQ");
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;
  for (const key of ["BYSECOND", "BYMINUTE", "BYHOUR", "BYYEARDAY", "BYWEEKNO"]) {
    if (parts.has(key)) return null;
  }
  const list = (key: string) =>
    (parts.get(key) ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  const interval = parts.has("INTERVAL") ? Number(parts.get("INTERVAL")) : 1;
  if (!Number.isInteger(interval) || interval < 1) return null;
  let count: number | undefined;
  if (parts.has("COUNT")) {
    count = Number(parts.get("COUNT"));
    if (!Number.isInteger(count) || count < 1) return null;
  }
  let until: Rule["until"];
  if (parts.has("UNTIL")) {
    const parsed = parseWall(parts.get("UNTIL") ?? "");
    if (!parsed) return null;
    until = parsed;
  }
  const byDay: ByDay[] = [];
  for (const item of list("BYDAY")) {
    const match = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item);
    if (!match) return null;
    const n = Number(match[1] ?? 0);
    if (Math.abs(n) > 53 || (n !== 0 && (freq === "DAILY" || freq === "WEEKLY"))) return null;
    byDay.push({ n, wd: WEEKDAYS.indexOf(match[2] ?? "") });
  }
  const byMonth = parseIntegers(list("BYMONTH"), 12, false);
  const byMonthDay = parseIntegers(list("BYMONTHDAY"), 31, true);
  const bySetPos = parseIntegers(list("BYSETPOS"), 366, true);
  if (!byMonth || !byMonthDay || !bySetPos) return null;
  if (freq === "WEEKLY" && byMonthDay.length) return null;
  if (bySetPos.length && (freq === "DAILY" || freq === "WEEKLY")) return null;
  if (freq === "YEARLY" && (byDay.length || byMonthDay.length) && !byMonth.length) return null;
  const wkst = WEEKDAYS.indexOf(parts.get("WKST") ?? "MO");
  return {
    freq,
    interval,
    count,
    until,
    byDay,
    byMonth: [...new Set(byMonth)].sort((left, right) => left - right),
    byMonthDay,
    bySetPos,
    wkst: wkst < 0 ? 1 : wkst,
  };
}

function applySetPos(days: number[], positions: number[]): number[] {
  if (!positions.length) return days;
  const picked = positions
    .map((position) => days[position > 0 ? position - 1 : days.length + position])
    .filter((day): day is number => day !== undefined);
  return [...new Set(picked)].sort((left, right) => left - right);
}

/**
 * Expands a series on its own wall clock. Returns the wall times of instances that fall within
 * [lo, hi]; instances outside still count towards COUNT. DTSTART is always the first instance.
 */
function expandWalls(
  start: number,
  rule: Rule | null,
  untilWall: number,
  lo: number,
  hi: number,
): number[] {
  const walls: number[] = [];
  if (start >= lo && start <= hi) walls.push(start);
  if (!rule || rule.count === 1) return walls;
  const startDay = dayStart(start);
  const timeOfDay = start - startDay;
  const startDate = new Date(startDay);
  const startYear = startDate.getUTCFullYear();
  const startMonth = startDate.getUTCMonth() + 1;
  const startDayOfMonth = startDate.getUTCDate();
  const startWeekday = startDate.getUTCDay();
  const weekStart = startDay - ((startWeekday - rule.wkst + 7) % 7) * DAY_MS;
  const monthIndex = startYear * 12 + startMonth - 1;
  const monthOk = (day: number) =>
    !rule.byMonth.length || rule.byMonth.includes(new Date(day).getUTCMonth() + 1);

  let period = 0;
  if (rule.count === undefined && lo - DAY_MS > startDay) {
    // Without COUNT, earlier periods cannot matter: jump close to the window.
    const target = lo - DAY_MS;
    const targetDate = new Date(target);
    const units =
      rule.freq === "DAILY"
        ? Math.floor((target - startDay) / DAY_MS)
        : rule.freq === "WEEKLY"
          ? Math.floor((target - weekStart) / WEEK_MS)
          : rule.freq === "MONTHLY"
            ? targetDate.getUTCFullYear() * 12 + targetDate.getUTCMonth() - monthIndex
            : targetDate.getUTCFullYear() - startYear;
    period = Math.max(0, Math.floor(units / rule.interval));
  }

  let count = 1;
  for (let guard = 0; guard < MAX_PERIODS; guard += 1, period += 1) {
    const step = period * rule.interval;
    let periodStart: number;
    let days: number[];
    if (rule.freq === "DAILY") {
      periodStart = startDay + step * DAY_MS;
      const date = new Date(periodStart);
      const length = daysInMonth(date.getUTCFullYear(), date.getUTCMonth() + 1);
      const dayOfMonth = date.getUTCDate();
      const matches =
        monthOk(periodStart) &&
        (!rule.byMonthDay.length ||
          rule.byMonthDay.some((day) => (day > 0 ? day : length + day + 1) === dayOfMonth)) &&
        (!rule.byDay.length || rule.byDay.some((entry) => entry.wd === date.getUTCDay()));
      days = matches ? [periodStart] : [];
    } else if (rule.freq === "WEEKLY") {
      periodStart = weekStart + step * WEEK_MS;
      const weekdays = rule.byDay.length ? rule.byDay.map((entry) => entry.wd) : [startWeekday];
      const base = periodStart;
      days = [...new Set(weekdays.map((wd) => base + ((wd - rule.wkst + 7) % 7) * DAY_MS))]
        .filter(monthOk)
        .sort((left, right) => left - right);
    } else if (rule.freq === "MONTHLY") {
      const index = monthIndex + step;
      const year = Math.floor(index / 12);
      const month = (index % 12) + 1;
      periodStart = Date.UTC(year, month - 1, 1);
      days =
        !rule.byMonth.length || rule.byMonth.includes(month)
          ? applySetPos(
              monthDays(year, month, rule, startDayOfMonth).map((day) =>
                Date.UTC(year, month - 1, day),
              ),
              rule.bySetPos,
            )
          : [];
    } else {
      const year = startYear + step;
      periodStart = Date.UTC(year, 0, 1);
      const months = rule.byMonth.length ? rule.byMonth : [startMonth];
      days = applySetPos(
        months.flatMap((month) =>
          monthDays(year, month, rule, startDayOfMonth).map((day) =>
            Date.UTC(year, month - 1, day),
          ),
        ),
        rule.bySetPos,
      );
    }
    if (periodStart > hi) break;
    for (const day of days) {
      const wall = day + timeOfDay;
      if (wall <= start) continue;
      if (wall > untilWall || wall > hi) return walls;
      if (wall >= lo) walls.push(wall);
      count += 1;
      if (rule.count !== undefined && count >= rule.count) return walls;
    }
  }
  return walls;
}

// ---------------------------------------------------------------------------------------------
// Events

interface Series {
  uid: string;
  start: Stamp;
  durationMs: number;
  title: string;
  location?: string;
  rule: Rule | null;
  skip: Set<string>;
}

function textOf(component: Component, name: string): string | undefined {
  const property = first(component, name);
  return property ? decodeText(property.value).slice(0, 300) : undefined;
}

function isCancelled(component: Component): boolean {
  return first(component, "STATUS")?.value.trim().toUpperCase() === "CANCELLED";
}

function durationOf(component: Component, start: Stamp, context: Context): number | undefined {
  const endProperty = first(component, "DTEND");
  const end = endProperty
    ? parseStamp(endProperty.value, endProperty.params, context, start.zone)
    : null;
  if (end) {
    if (start.allDay) return Math.max(DAY_MS, dayStart(end.wall) - start.wall);
    return Math.max(0, wallToInstant(end.wall, end.zone) - wallToInstant(start.wall, start.zone));
  }
  const durationProperty = first(component, "DURATION");
  const duration = durationProperty ? parseDuration(durationProperty.value) : null;
  if (duration === null) return undefined;
  return start.allDay
    ? Math.max(DAY_MS, Math.round(duration / DAY_MS) * DAY_MS)
    : Math.max(0, duration);
}

/** Keys an EXDATE or RECURRENCE-ID value matches against generated instances. */
function valueKeys(stamp: Stamp, seriesAllDay: boolean): string[] {
  if (stamp.allDay || seriesAllDay) return [`D${dayStart(stamp.wall)}`];
  return [`T${wallToInstant(stamp.wall, stamp.zone)}`];
}

function collect(
  components: Component[],
  events: Component[],
  vtimezones: Map<string, Component>,
): void {
  for (const component of components) {
    if (component.name === "VEVENT") events.push(component);
    else if (component.name === "VTIMEZONE") {
      const tzid = unquote(first(component, "TZID")?.value ?? "").toLowerCase();
      if (tzid && !vtimezones.has(tzid)) vtimezones.set(tzid, component);
    } else collect(component.children, events, vtimezones);
  }
}

export function parseIcs(content: string, fromDay: string, days = 14): CalendarEvent[] {
  const events: Component[] = [];
  const context: Context = { vtimezones: new Map(), zones: new Map() };
  collect(parseComponents(content), events, context.vtimezones);

  const [fy, fm, fd] = fromDay.split("-").map(Number);
  const year = fy ?? 1970;
  const monthIndex = (fm ?? 1) - 1;
  const dayOfMonth = fd ?? 1;
  const windowStart = new Date(year, monthIndex, dayOfMonth).getTime();
  const windowEnd = new Date(year, monthIndex, dayOfMonth + days).getTime();
  const windowStartWall = Date.UTC(year, monthIndex, dayOfMonth);
  const windowEndWall = Date.UTC(year, monthIndex, dayOfMonth + days);

  const result: CalendarEvent[] = [];
  const seen = new Set<string>();

  const place = (
    uid: string,
    idStamp: Stamp,
    start: Stamp,
    durationMs: number,
    title: string,
    location: string | undefined,
  ) => {
    let event: CalendarEvent;
    if (start.allDay) {
      if (start.wall >= windowEndWall || start.wall + durationMs <= windowStartWall) return;
      // All-day values keep their calendar date; one that began before the window shows on its
      // first day.
      event = {
        id: "",
        date: dayKey(Math.max(start.wall, windowStartWall)),
        start: undefined,
        end: undefined,
        title,
      };
    } else {
      const instant = wallToInstant(start.wall, start.zone);
      const endAt = instant + durationMs;
      if (!(instant < windowEnd && (instant >= windowStart || endAt > windowStart))) return;
      const startDate = new Date(instant);
      event = {
        id: "",
        date: localDay(startDate),
        start: localTime(startDate),
        end: durationMs > 0 ? localTime(new Date(endAt)) : undefined,
        title,
      };
    }
    const occurrence = idStamp.allDay
      ? dayKey(idStamp.wall)
      : new Date(wallToInstant(idStamp.wall, idStamp.zone)).toISOString();
    event.id = `${uid}@${occurrence}`.slice(0, 200);
    if (location) event.location = location;
    if (seen.has(event.id)) return;
    seen.add(event.id);
    result.push(event);
  };

  const series = new Map<string, Series>();
  const masters: Series[] = [];
  const overrides: { uid: string; component: Component }[] = [];
  for (const component of events) {
    const uid = first(component, "UID")?.value.trim() ?? "";
    if (uid && first(component, "RECURRENCE-ID")) {
      overrides.push({ uid, component });
      continue;
    }
    if (isCancelled(component)) continue;
    const startProperty = first(component, "DTSTART");
    const start = startProperty
      ? parseStamp(startProperty.value, startProperty.params, context, FLOATING)
      : null;
    const title = textOf(component, "SUMMARY") ?? "";
    if (!start || !title) continue;
    const rrule = first(component, "RRULE");
    const rule = rrule ? parseRule(rrule.value) : null;
    if (rrule && !rule) continue; // Unsupported repeats are skipped rather than guessed.
    const entry: Series = {
      uid: uid || title,
      start,
      durationMs: durationOf(component, start, context) ?? (start.allDay ? DAY_MS : 0),
      title,
      location: textOf(component, "LOCATION") || undefined,
      rule,
      skip: new Set(),
    };
    for (const exdate of component.props.get("EXDATE") ?? []) {
      for (const value of exdate.value.split(",")) {
        const stamp = parseStamp(value, exdate.params, context, start.zone);
        if (stamp) for (const key of valueKeys(stamp, start.allDay)) entry.skip.add(key);
      }
    }
    masters.push(entry);
    if (uid && !series.has(uid)) series.set(uid, entry);
  }

  // Overrides first, so a moved instance keeps the id of the instance it replaces.
  for (const { uid, component } of overrides) {
    const master = series.get(uid);
    const recurrence = first(component, "RECURRENCE-ID");
    const fallbackZone = master?.start.zone ?? FLOATING;
    const recurrenceId = recurrence
      ? parseStamp(recurrence.value, recurrence.params, context, fallbackZone)
      : null;
    if (master && recurrenceId) {
      for (const key of valueKeys(recurrenceId, master.start.allDay)) master.skip.add(key);
    }
    if (isCancelled(component)) continue;
    const startProperty = first(component, "DTSTART");
    const start =
      (startProperty
        ? parseStamp(startProperty.value, startProperty.params, context, fallbackZone)
        : null) ?? recurrenceId;
    const title = textOf(component, "SUMMARY") || master?.title || "";
    if (!start || !title) continue;
    const durationMs =
      durationOf(component, start, context) ??
      (master && master.start.allDay === start.allDay
        ? master.durationMs
        : start.allDay
          ? DAY_MS
          : 0);
    const location = first(component, "LOCATION")
      ? textOf(component, "LOCATION") || undefined
      : master?.location;
    place(uid, recurrenceId ?? start, start, durationMs, title, location);
  }

  for (const entry of masters) {
    const { start, rule } = entry;
    const lo = start.allDay
      ? windowStartWall - entry.durationMs
      : windowStartWall - entry.durationMs - 2 * DAY_MS;
    const hi = start.allDay ? windowEndWall : windowEndWall + 2 * DAY_MS;
    const untilWall = rule
      ? ruleUntilWall(rule, (instant) => zoneOffsetAt(start.zone, instant))
      : Number.POSITIVE_INFINITY;
    for (const wall of expandWalls(start.wall, rule, untilWall, lo, hi)) {
      const stamp: Stamp = { wall, allDay: start.allDay, zone: start.zone };
      const keys = start.allDay
        ? [`D${wall}`]
        : [`T${wallToInstant(wall, start.zone)}`, `D${dayStart(wall)}`];
      if (keys.some((key) => entry.skip.has(key))) continue;
      place(entry.uid, stamp, stamp, entry.durationMs, entry.title, entry.location);
    }
  }

  return result.sort(
    (left, right) =>
      left.date.localeCompare(right.date) || (left.start ?? "").localeCompare(right.start ?? ""),
  );
}
