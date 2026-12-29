import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { adminWallet } from "../../../../../lib/admin-wallet";
import { toPaisa } from "../../../../../lib/fixed-assets";
import { pkr } from "../../../../../lib/store-drawer";
import { storeWalletBalance } from "../../../../../lib/store-wallet";
import { runTransaction } from "../../../../../lib/transaction";

class FundError extends Error {}

// approve / reject: management answers a request for admin money. Approving moves the amount from the admin wallet to
// the store wallet, so the admin wallet must cover it. For money the Store Admin hands over (TO_ADMIN), approve means
// "received" and reject puts it back in the store wallet.
// cancel: the Store Admin withdraws a waiting request, or takes back an owner entry typed wrongly (only while the
// store wallet still holds that much).
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "STORE_ADMIN"]);
  if (denied) return denied;

  const id = Number((await context.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action.trim().toLowerCase() : "";
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 255) : "";
  if (!["approve", "reject", "cancel"].includes(action)) return NextResponse.json({ error: "Choose approve, reject or cancel." }, { status: 400 });
  if (action === "cancel" ? user.role !== "STORE_ADMIN" : user.role !== "MANAGEMENT") return NextResponse.json({ error: "You do not have access to this." }, { status: 403 });
  if (action !== "approve" && !note) return NextResponse.json({ error: "Write the reason." }, { status: 400 });

  try {
    const status = await runTransaction(async (tx) => {
      const fund = await tx.storeWalletFund.findUnique({ where: { id } });
      if (!fund) throw new FundError("Request not found.");
      const ownerEntry = action === "cancel" && fund.source === "OWNER" && fund.status === "APPROVED";
      if (fund.status !== "PENDING" && !ownerEntry) throw new FundError(`This was already ${fund.status.toLowerCase()}.`);

      // Money the Store Admin hands over (TO_ADMIN) comes in, so there is nothing to cover.
      if (action === "approve" && fund.source === "ADMIN") {
        const { balance } = await adminWallet(tx);
        if (toPaisa(fund.amount) > toPaisa(balance)) throw new FundError(`The request is for ${pkr(Number(fund.amount))}, but the admin wallet has only ${pkr(balance)}.`);
      }
      if (ownerEntry) {
        const balance = await storeWalletBalance(tx);
        if (toPaisa(fund.amount) > toPaisa(balance)) throw new FundError(`The store wallet has only ${pkr(balance)} left, so this ${pkr(Number(fund.amount))} cannot be taken back.`);
      }

      const next = action === "approve" ? "APPROVED" : action === "reject" ? "REJECTED" : "CANCELLED";
      const now = new Date();
      // The status is part of the condition: two people cannot both decide the same request.
      const claimed = await tx.storeWalletFund.updateMany({
        where: { id, status: fund.status },
        data: { status: next, reviewedById: user.id, reviewedAt: now, reviewNote: note || null, ...(action === "approve" ? { approvedAt: now } : {}) },
      });
      if (claimed.count !== 1) throw new FundError("This request was just decided by someone else.");
      await tx.auditLog.create({
        data: { action: "UPDATE", entity: "StoreWalletFund", entityId: String(id), userId: user.id, reason: note || null, beforeJson: JSON.stringify({ status: fund.status }), afterJson: JSON.stringify({ status: next, source: fund.source, amount: Number(fund.amount) }) },
      });
      return next;
    });
    return NextResponse.json({ status });
  } catch (error) {
    if (error instanceof FundError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
