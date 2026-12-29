import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { isMoneyAmount, toPaisa } from "../../../../lib/fixed-assets";
import { adminWallet } from "../../../../lib/admin-wallet";
import { pkr } from "../../../../lib/store-drawer";
import { storeWalletBalance } from "../../../../lib/store-wallet";
import { runTransaction } from "../../../../lib/transaction";

class FundError extends Error {}

// How many requests for admin money, or money handed to management, wait for management (the number next to "Store wallet" in the menu).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "STORE_ADMIN"]);
  if (denied) return denied;
  return NextResponse.json({ pending: await db.storeWalletFund.count({ where: { status: "PENDING" } }) });
}

// The Store Admin adds money to the store wallet. Owner money goes in at once. Admin money is only a request:
// it leaves the admin wallet, so management has to approve it first (./[id]). TO_ADMIN hands spare money to management:
// out of the store wallet now, into the admin wallet when management confirms it.
// Management gives money to the store wallet itself (source ADMIN): moved at once, if the admin wallet covers it.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["STORE_ADMIN", "MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const source = typeof body?.source === "string" ? body.source.trim().toUpperCase() : "";
  const amount = Number(body?.amount);
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  const byManagement = user.role === "MANAGEMENT";
  if (!(byManagement ? ["ADMIN"] : ["OWNER", "ADMIN", "TO_ADMIN"]).includes(source)) return NextResponse.json({ error: "Choose where the money comes from." }, { status: 400 });
  if (!isMoneyAmount(amount) || amount <= 0 || amount > 9_999_999_999) return NextResponse.json({ error: "Enter an amount greater than zero, with at most 2 decimals." }, { status: 400 });
  if (note.length > 255) return NextResponse.json({ error: "The note can be at most 255 characters." }, { status: 400 });

  try {
    const fund = await runTransaction(async (tx) => {
      if (byManagement) {
        const { balance } = await adminWallet(tx);
        if (toPaisa(amount) > toPaisa(balance)) throw new FundError(`The admin wallet has only ${pkr(balance)}.`);
      }
      if (source === "TO_ADMIN") {
        const balance = await storeWalletBalance(tx);
        if (toPaisa(amount) > toPaisa(balance)) throw new FundError(`The store wallet has only ${pkr(balance)}.`);
      }
      const now = new Date();
      const created = await tx.storeWalletFund.create({
        data: { source, amount, note: note || null, requestedById: user.id, ...(source === "OWNER" ? { status: "APPROVED", approvedAt: now } : {}), ...(byManagement ? { status: "APPROVED", approvedAt: now, reviewedById: user.id, reviewedAt: now } : {}) },
      });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "StoreWalletFund", entityId: String(created.id), userId: user.id, afterJson: JSON.stringify({ source, amount, status: created.status, note }) } });
      return created;
    });
    return NextResponse.json({ fund: { id: fund.id, status: fund.status } }, { status: 201 });
  } catch (error) {
    if (error instanceof FundError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
