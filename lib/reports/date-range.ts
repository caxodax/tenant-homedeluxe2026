const FALLBACK_TIME_ZONE = 'UTC';
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function resolveSafeTimeZone(timeZone?: string | null): string {
  const candidate = String(timeZone || '').trim();
  if (!candidate) return FALLBACK_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

function getZonedDateTimeParts(
  date: Date,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);

  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value || '0');

  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour') % 24,
    minute: pick('minute'),
    second: pick('second'),
  };
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = getZonedDateTimeParts(new Date(utcMs), timeZone);
  const zonedAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
  const alignedUtc = Math.floor(utcMs / 1000) * 1000;
  return zonedAsUtc - alignedUtc;
}

function zonedWallTimeToUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  timeZone: string
): Date {
  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const firstCandidate = targetWallMs - getTimeZoneOffsetMs(targetWallMs, timeZone);
  const refinedOffset = getTimeZoneOffsetMs(firstCandidate, timeZone);
  return new Date(targetWallMs - refinedOffset);
}

function shiftCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function formatIsoDateInTimeZone(
  date: Date = new Date(),
  timeZone?: string | null
): string {
  const tz = resolveSafeTimeZone(timeZone);
  const p = getZonedDateTimeParts(date, tz);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const m = DATE_ONLY_REGEX.exec(String(isoDate || '').trim());
  if (!m) return formatIsoDateInTimeZone(new Date(Date.now() + deltaDays * 86400_000));
  const shifted = shiftCalendarDays(Number(m[1]), Number(m[2]), Number(m[3]), deltaDays);
  return `${String(shifted.year).padStart(4, '0')}-${String(shifted.month).padStart(2, '0')}-${String(shifted.day).padStart(2, '0')}`;
}

export function zonedDateRangeToUtc(
  fromIso: string,
  toIso: string,
  timeZone?: string | null
): { startUtc: Date | null; endExclUtc: Date | null } {
  const tz = resolveSafeTimeZone(timeZone);
  const mFrom = DATE_ONLY_REGEX.exec(String(fromIso || '').trim());
  const mTo = DATE_ONLY_REGEX.exec(String(toIso || '').trim());
  const startUtc = mFrom
    ? zonedWallTimeToUtcDate(Number(mFrom[1]), Number(mFrom[2]), Number(mFrom[3]), 0, 0, 0, 0, tz)
    : null;
  let endExclUtc: Date | null = null;
  if (mTo) {
    const nextDay = shiftCalendarDays(Number(mTo[1]), Number(mTo[2]), Number(mTo[3]), 1);
    endExclUtc = zonedWallTimeToUtcDate(nextDay.year, nextDay.month, nextDay.day, 0, 0, 0, 0, tz);
  }
  return { startUtc, endExclUtc };
}

export function getReportDateRange(
  preset = '7d',
  customFrom?: string,
  customTo?: string,
  timeZone?: string | null,
  referenceNow: Date = new Date()
): { start: Date; end: Date; label: string } {
  const tz = resolveSafeTimeZone(timeZone);
  const nowParts = getZonedDateTimeParts(referenceNow, tz);

  if (preset === 'today') {
    return {
      start: zonedWallTimeToUtcDate(nowParts.year, nowParts.month, nowParts.day, 0, 0, 0, 0, tz),
      end: zonedWallTimeToUtcDate(nowParts.year, nowParts.month, nowParts.day, 23, 59, 59, 999, tz),
      label: 'Hoy',
    };
  }

  if (preset === 'yesterday') {
    const y = shiftCalendarDays(nowParts.year, nowParts.month, nowParts.day, -1);
    return {
      start: zonedWallTimeToUtcDate(y.year, y.month, y.day, 0, 0, 0, 0, tz),
      end: zonedWallTimeToUtcDate(y.year, y.month, y.day, 23, 59, 59, 999, tz),
      label: 'Ayer',
    };
  }

  if (preset === '30d') {
    const s = shiftCalendarDays(nowParts.year, nowParts.month, nowParts.day, -30);
    return {
      start: zonedWallTimeToUtcDate(s.year, s.month, s.day, 0, 0, 0, 0, tz),
      end: referenceNow,
      label: 'Últimos 30 días',
    };
  }

  if (preset === 'month') {
    return {
      start: zonedWallTimeToUtcDate(nowParts.year, nowParts.month, 1, 0, 0, 0, 0, tz),
      end: referenceNow,
      label: 'Este mes',
    };
  }

  if (preset === 'custom' && customFrom) {
    const mFrom = DATE_ONLY_REGEX.exec(customFrom.trim());
    const start = mFrom
      ? zonedWallTimeToUtcDate(Number(mFrom[1]), Number(mFrom[2]), Number(mFrom[3]), 0, 0, 0, 0, tz)
      : new Date(`${customFrom}T00:00:00`);
    const mTo = customTo ? DATE_ONLY_REGEX.exec(customTo.trim()) : null;
    const end = customTo
      ? mTo
        ? zonedWallTimeToUtcDate(Number(mTo[1]), Number(mTo[2]), Number(mTo[3]), 23, 59, 59, 999, tz)
        : new Date(`${customTo}T23:59:59.999`)
      : referenceNow;
    return { start, end, label: `${customFrom} a ${customTo || 'hoy'}` };
  }

  const s = shiftCalendarDays(nowParts.year, nowParts.month, nowParts.day, -7);
  return {
    start: zonedWallTimeToUtcDate(s.year, s.month, s.day, 0, 0, 0, 0, tz),
    end: referenceNow,
    label: 'Últimos 7 días',
  };
}
