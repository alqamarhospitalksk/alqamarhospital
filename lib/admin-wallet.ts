import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";

// The admin wallet: the cash management holds. It grows when management confirms cash an operator handed over
// (the amount actually received on the Cash received page) and when inventory is sold, and shrinks when
// management pays the owners, buys inventory or pays an expense. Expenses flagged `fromAdminWallet` carry that
// money: inventory (a purchase is positive, a sale is stored negative) and the expenses management adds on the
// Expenses page (paid from this cash; older ones, entered before that rule, are not flagged and stay outside).
// Doctor and salary payouts are not taken from it. Nothing here is income or expense by itself.

// Payouts are recorded on the Payouts page and are not paid from the wallet; every other expense management
// types in is.
const PAYOUT_CATEGORIES = ["DOCTOR_PAYOUT", "SALARY"];
const INVENTORY_CATEGORIES = ["INVENTORY", "INVENTORY_SALE"];
export const isWalletExpense = (category: string) => !PAYOUT_CATEGORIES.includes(category);

type Client = Pick<typeof db, "operatorDayClosing" | "ownerPayout" | "expense">;

export async function adminWallet(client: Client = db) {
  const [received, paid, inventory, expenses] = await Promise.all([
    client.operatorDayClosing.aggregate({ where: { status: "RECEIVED" }, _sum: { receivedAmount: true } }),
    client.ownerPayout.aggregate({ _sum: { amount: true } }),
    client.expense.aggregate({ where: { fromAdminWallet: true, category: { in: INVENTORY_CATEGORIES } }, _sum: { amount: true } }),
    client.expense.aggregate({ where: { fromAdminWallet: true, category: { notIn: INVENTORY_CATEGORIES } }, _sum: { amount: true } }),
  ]);
  const receivedPaisa = toPaisa(received._sum.receivedAmount ?? 0);
  const paidPaisa = toPaisa(paid._sum.amount ?? 0);
  const inventoryPaisa = toPaisa(inventory._sum.amount ?? 0);
  const expensesPaisa = toPaisa(expenses._sum.amount ?? 0);
  return {
    received: fromPaisa(receivedPaisa),
    paidToOwner: fromPaisa(paidPaisa),
    // Inventory bought less inventory sold, since the wallet pays for purchases and takes the sale money.
    inventoryNet: fromPaisa(inventoryPaisa),
    // Expenses management paid on the Expenses page.
    expensesPaid: fromPaisa(expensesPaisa),
    balance: fromPaisa(receivedPaisa - paidPaisa - inventoryPaisa - expensesPaisa),
  };
}
