import { db } from "./db";
import { toDateColumnBoundary } from "./date-range";
import { adminWallet } from "./admin-wallet";
import { fromPaisa } from "./fixed-assets";

// Inventory money goes through the admin wallet. Both helpers run inside the caller's transaction and write an
// expense flagged `fromAdminWallet`, which is what adminWallet() adds up:
//  - buying inventory is an INVENTORY expense taken from the wallet: it shows on the Expenses page and lowers the
//    hospital net profit;
//  - selling inventory is a negative INVENTORY_SALE expense: the proceeds go back into the wallet, the expense total
//    goes down and the hospital net profit goes up by the same amount.

type Transaction = Parameters<Parameters<typeof db.$transaction>[0]>[0];

// Thrown when the wallet cannot cover a purchase; the routes turn it into a 400 with this sentence.
export class WalletShortError extends Error {}

// Called before anything is written, so a purchase the wallet cannot cover leaves nothing behind.
export async function assertWalletCovers(transaction: Transaction, amountPaisa: number) {
  if (amountPaisa <= 0) return;
  const wallet = await adminWallet(transaction);
  if (amountPaisa > Math.round(wallet.balance * 100)) {
    throw new WalletShortError(`This costs PKR ${fromPaisa(amountPaisa).toLocaleString("en-PK")}, but the admin wallet has only PKR ${wallet.balance.toLocaleString("en-PK")}.`);
  }
}

export async function spendFromWallet(transaction: Transaction, amountPaisa: number, note: string, userId: number) {
  if (amountPaisa <= 0) return;
  await transaction.expense.create({
    data: { category: "INVENTORY", amount: fromPaisa(amountPaisa), method: "CASH", note, expenseDate: toDateColumnBoundary(new Date()), fromAdminWallet: true, createdById: userId },
  });
}

export async function receiveIntoWallet(transaction: Transaction, amountPaisa: number, note: string, userId: number) {
  if (amountPaisa <= 0) return;
  await transaction.expense.create({
    data: { category: "INVENTORY_SALE", amount: -fromPaisa(amountPaisa), method: "CASH", note, expenseDate: toDateColumnBoundary(new Date()), fromAdminWallet: true, createdById: userId },
  });
}

// A purchase taken back (a lab supply cancelled before the lab received it): the same amount as a negative INVENTORY
// expense, so the wallet and the expense total are as if it was never bought, and both rows stay on record.
export async function returnToWallet(transaction: Transaction, amountPaisa: number, note: string, userId: number) {
  if (amountPaisa <= 0) return;
  await transaction.expense.create({
    data: { category: "INVENTORY", amount: -fromPaisa(amountPaisa), method: "CASH", note: note.slice(0, 500), expenseDate: toDateColumnBoundary(new Date()), fromAdminWallet: true, createdById: userId },
  });
}
