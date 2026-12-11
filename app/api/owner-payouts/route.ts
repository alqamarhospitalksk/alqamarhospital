import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { adminWallet } from "../../../lib/admin-wallet";
import { fromPaisa, isMoneyAmount, percentOf, splitPayout, toPaisa, type PayoutShare } from "../../../lib/fixed-assets";
import { shareholderHoldings } from "../../../lib/fixed-asset-holdings";

// Management pays the owners out of the admin wallet. The payout is divided among the shareholders by what each
// holds in the fixed assets, and that split is kept with the payout. Not an expense: profit figures are unchanged.

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const [wallet, holdings, payouts] = await Promise.all([
    adminWallet(),
    shareholderHoldings(),
    db.ownerPayout.findMany({ orderBy: { id: "desc" }, take: 100 }),
  ]);
  const creators = await db.user.findMany({ where: { id: { in: payouts.map((row) => row.createdById).filter((id): id is number => id !== null) } }, select: { id: true, name: true, username: true } });

  return NextResponse.json({
    wallet,
    // The shareholders and their percentages right now: what the next payout would be divided by.
    shareholders: holdings.holders.filter((holder) => holder.paisa > 0).map((holder) => ({ id: holder.id, name: holder.name, value: fromPaisa(holder.paisa), percent: percentOf(holder.paisa, holdings.totalPaisa) })),
    payouts: payouts.map((row) => {
      const by = creators.find((creator) => creator.id === row.createdById);
      return { id: row.id, amount: Number(row.amount), note: row.note, createdAt: row.createdAt, by: by ? by.name || by.username : "", split: JSON.parse(row.splitJson) as PayoutShare[] };
    }),
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const amount = Number(body?.amount);
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (!isMoneyAmount(amount) || amount <= 0) return NextResponse.json({ error: "Enter the amount to pay the owner (more than 0, at most 2 decimals)." }, { status: 400 });
  if (note.length > 255) return NextResponse.json({ error: "The note can be at most 255 characters." }, { status: 400 });

  const holdings = await shareholderHoldings();
  const split = splitPayout(toPaisa(amount), holdings.holders, holdings.totalPaisa);

  try {
    const result = await db.$transaction(async (transaction) => {
      const wallet = await adminWallet(transaction);
      if (toPaisa(amount) > toPaisa(wallet.balance)) throw new RangeError(`The admin wallet has PKR ${wallet.balance.toLocaleString("en-PK")}. You cannot pay the owner more than that.`);
      const created = await transaction.ownerPayout.create({ data: { amount, note: note || null, splitJson: JSON.stringify(split), createdById: user.id } });
      await transaction.auditLog.create({ data: { action: "CREATE", entity: "OwnerPayout", entityId: String(created.id), userId: user.id, afterJson: JSON.stringify({ amount, note, split }) } });
      return { created, balanceAfter: fromPaisa(toPaisa(wallet.balance) - toPaisa(amount)) };
    });
    return NextResponse.json({ payout: { id: result.created.id, amount, split, balanceAfter: result.balanceAfter } }, { status: 201 });
  } catch (error) {
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
