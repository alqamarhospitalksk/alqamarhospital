import { fromPaisa } from "./fixed-assets";

// A wallet is a list of signed movements (+ in, - out), oldest first; its balance is their sum. Shared by the
// admin wallet (lib/admin-wallet.ts) and the store wallet (lib/store-wallet.ts).
export type WalletEvent<K extends string> = { id: string; at: Date; kind: K; description: string; paisa: number; by: string | null };

// The transactions from `since` on, with the balance after each one, the balance before the first, and the totals
// in and out. `currentBalance` is the wallet right now, whatever range is shown.
export function buildLedger<K extends string>(events: WalletEvent<K>[], since: Date, currentBalance: number) {
  let running = 0;
  let opening = 0;
  let creditPaisa = 0;
  let debitPaisa = 0;
  const rows: { id: string; at: Date; kind: K; description: string; credit: number; debit: number; balance: number; by: string | null }[] = [];
  for (const event of events) {
    running += event.paisa;
    if (event.at < since) {
      opening = running;
      continue;
    }
    if (event.paisa === 0) continue;
    if (event.paisa > 0) creditPaisa += event.paisa;
    else debitPaisa -= event.paisa;
    rows.push({
      id: event.id,
      at: event.at,
      kind: event.kind,
      description: event.description,
      credit: event.paisa > 0 ? fromPaisa(event.paisa) : 0,
      debit: event.paisa < 0 ? fromPaisa(-event.paisa) : 0,
      balance: fromPaisa(running),
      by: event.by,
    });
  }
  return { opening: fromPaisa(opening), totalCredit: fromPaisa(creditPaisa), totalDebit: fromPaisa(debitPaisa), closing: fromPaisa(running), currentBalance, rows };
}

const isDay = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
// Midnight at the start of a clinic day. Pakistan has no daylight saving, so the offset is always +05:00.
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:00`);

// ?from=&to= of a wallet page: clinic days, both inclusive, default today. `until` is exclusive.
export function readWalletRange(params: URLSearchParams, today: string, nextDay: (day: string) => string) {
  const from = params.get("from");
  const to = params.get("to");
  if ((from && !isDay(from)) || (to && !isDay(to))) return { error: "Enter valid dates." } as const;
  const start = from ?? today;
  const end = to ?? start;
  if (end < start) return { error: "The 'to' date must not be before the 'from' date." } as const;
  return { from: start, to: end, since: dayStart(start), until: dayStart(nextDay(end)) } as const;
}
