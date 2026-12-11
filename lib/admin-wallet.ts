import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";

// The admin wallet: the cash management holds. It grows when management confirms cash an operator handed over
// (the amount actually received on the Cash received page) and when inventory is sold, and shrinks when
// management pays the owners or buys inventory. Expenses flagged `fromAdminWallet` carry the inventory money
// (a purchase is positive, a sale is stored negative). Doctor and salary payouts and other expenses are not
// taken from it. Nothing here is income or expense by itself.

type Client = Pick<typeof db, "operatorDayClosing" | "ownerPayout" | "expense">;

export async function adminWallet(client: Client = db) {
  const [received, paid, inventory] = await Promise.all([
    client.operatorDayClosing.aggregate({ where: { status: "RECEIVED" }, _sum: { receivedAmount: true } }),
    client.ownerPayout.aggregate({ _sum: { amount: true } }),
    client.expense.aggregate({ where: { fromAdminWallet: true }, _sum: { amount: true } }),
  ]);
  const receivedPaisa = toPaisa(received._sum.receivedAmount ?? 0);
  const paidPaisa = toPaisa(paid._sum.amount ?? 0);
  const inventoryPaisa = toPaisa(inventory._sum.amount ?? 0);
  return {
    received: fromPaisa(receivedPaisa),
    paidToOwner: fromPaisa(paidPaisa),
    // Inventory bought less inventory sold, since the wallet pays for purchases and takes the sale money.
    inventoryNet: fromPaisa(inventoryPaisa),
    balance: fromPaisa(receivedPaisa - paidPaisa - inventoryPaisa),
  };
}
