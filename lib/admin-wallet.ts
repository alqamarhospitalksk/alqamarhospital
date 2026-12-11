import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";

// The admin wallet: the cash management holds. It grows when management confirms cash an operator handed over
// (the amount actually received on the Cash received page) and shrinks when management pays the owners.
// Doctor and salary payouts and expenses are not taken from it. Nothing here is income or expense.

type Client = Pick<typeof db, "operatorDayClosing" | "ownerPayout">;

export async function adminWallet(client: Client = db) {
  const [received, paid] = await Promise.all([
    client.operatorDayClosing.aggregate({ where: { status: "RECEIVED" }, _sum: { receivedAmount: true } }),
    client.ownerPayout.aggregate({ _sum: { amount: true } }),
  ]);
  const receivedPaisa = toPaisa(received._sum.receivedAmount ?? 0);
  const paidPaisa = toPaisa(paid._sum.amount ?? 0);
  return { received: fromPaisa(receivedPaisa), paidToOwner: fromPaisa(paidPaisa), balance: fromPaisa(receivedPaisa - paidPaisa) };
}
