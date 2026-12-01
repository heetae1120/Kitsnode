/** Advertiser-provided preferences only; these values do not authorize bids. */
export type AdvertiserRequest = {
  days: number[];
  startMinute: number;
  endMinute: number;
  minBid: number | null;
  maxBid: number | null;
  dailyBudget: number | null;
  notes: string;
};
export type AdvertiserRequestInput = {
  days: number[];
  start: string;
  end: string;
  minBid: string;
  maxBid: string;
  dailyBudget: string;
  notes: string;
};
const minute = (value: string, end: boolean) => {
  if (end && value === '24:00') return 1440;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hour, min] = value.split(':').map(Number);
  return hour * 60 + min;
};
const money = (value: string): number | null | undefined => {
  if (value === '') return null;
  if (!/^(0|[1-9]\d{0,9})$/.test(value)) return undefined;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount <= 1_000_000_000 ? amount : undefined;
};

/** Runtime validation also applies to data received from another process. */
export function parseAdvertiserRequest(input: AdvertiserRequestInput): AdvertiserRequest | null {
  if (!input || !Array.isArray(input.days) || !input.days.length || input.days.length > 7 || input.days.some(d => !Number.isInteger(d) || d < 0 || d > 6) || new Set(input.days).size !== input.days.length || typeof input.start !== 'string' || typeof input.end !== 'string' || typeof input.minBid !== 'string' || typeof input.maxBid !== 'string' || typeof input.dailyBudget !== 'string' || typeof input.notes !== 'string' || input.notes.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.notes)) return null;
  const startMinute = minute(input.start, false), endMinute = minute(input.end, true);
  const minBid = money(input.minBid), maxBid = money(input.maxBid), dailyBudget = money(input.dailyBudget);
  if (startMinute === null || endMinute === null || startMinute >= endMinute || minBid === undefined || maxBid === undefined || dailyBudget === undefined || (minBid !== null && maxBid !== null && minBid > maxBid)) return null;
  return {days: [...input.days].sort((a, b) => a - b), startMinute, endMinute, minBid, maxBid, dailyBudget, notes: input.notes.trim()};
}

/** Validate and convert a loaded snapshot to form input without coercing unknown values. */
export function loadedAdvertiserRequest(value: unknown): AdvertiserRequestInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const keys = ['days','startMinute','endMinute','minBid','maxBid','dailyBudget','notes'];
  if (Object.keys(row).length !== keys.length || !keys.every(key => Object.hasOwn(row, key)) || !Number.isInteger(row.startMinute) || !Number.isInteger(row.endMinute) || (row.startMinute as number) < 0 || (row.startMinute as number) >= 1440 || (row.endMinute as number) < 1 || (row.endMinute as number) > 1440 || !Array.isArray(row.days) || typeof row.notes !== 'string') return null;
  const amount = (amount: unknown) => amount === null ? '' : typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 ? String(amount) : undefined;
  const minBid = amount(row.minBid), maxBid = amount(row.maxBid), dailyBudget = amount(row.dailyBudget);
  if (minBid === undefined || maxBid === undefined || dailyBudget === undefined) return null;
  const time = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const input = {days: [...row.days], start: time(row.startMinute as number), end: time(row.endMinute as number), minBid, maxBid, dailyBudget, notes: row.notes};
  return parseAdvertiserRequest(input) ? input : null;
}
