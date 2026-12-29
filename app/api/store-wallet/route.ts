import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { adminWallet } from "../../../lib/admin-wallet";
import { addDaysToDate, clinicToday } from "../../../lib/clinic-date";
import { storeOperatorBalances, storeWalletLedger } from "../../../lib/store-wallet";
import { readWalletRange } from "../../../lib/wallet-ledger";

// The store wallet (lib/store-wallet.ts) for a range of clinic days, with the cash each store operator holds and the
// money moved between the store wallet and the owner or admin. The Store Admin works with it; management sees it,
// answers requests for admin money and confirms money the Store Admin hands over.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["STORE_ADMIN", "MANAGEMENT"]);
  if (denied) return denied;

  const range = readWalletRange(new URL(request.url).searchParams, clinicToday(), (day) => addDaysToDate(day, 1));
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 });

  const people = { requestedBy: { select: { name: true, username: true } }, reviewedBy: { select: { name: true, username: true } } } as const;
  const [ledger, operators, waiting, decided, admin] = await Promise.all([
    storeWalletLedger(range.since, range.until),
    storeOperatorBalances(),
    db.storeWalletFund.findMany({ where: { status: "PENDING" }, orderBy: { id: "desc" }, include: people }),
    db.storeWalletFund.findMany({ where: { status: { not: "PENDING" } }, orderBy: { id: "desc" }, take: 50, include: people }),
    // Only management may see what the admin wallet holds.
    user.role === "MANAGEMENT" ? adminWallet() : null,
  ]);

  return NextResponse.json({
    from: range.from,
    to: range.to,
    ...ledger,
    role: user.role,
    adminWalletBalance: admin ? admin.balance : null,
    operators,
    funds: [...waiting, ...decided].map((f) => ({
      id: f.id,
      source: f.source,
      amount: Number(f.amount),
      note: f.note,
      status: f.status,
      requestedBy: f.requestedBy.name || f.requestedBy.username,
      requestedAt: f.requestedAt,
      reviewedBy: f.reviewedBy ? f.reviewedBy.name || f.reviewedBy.username : null,
      reviewedAt: f.reviewedAt,
      reviewNote: f.reviewNote,
    })),
  });
}
