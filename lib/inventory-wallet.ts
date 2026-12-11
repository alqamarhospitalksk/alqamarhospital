import { db } from "./db";
import { toDateColumnBoundary } from "./date-range";
import { adminWallet } from "./admin-wallet";
import { fromPaisa } from "./fixed-assets";

// Inventory money goes through the admin wallet. Both helpers run inside the caller's transaction and write an
// expense flagged `fromAdminWallet`, which is what adminWallet() adds up:
//  - buying inventory is an INVENTORY expense taken from the wallet;
//  - selling inventory is a negative INVENTORY_SALE expense: the proceeds go back into the wallet and the expense
//    total on the Expenses page goes down by the same amount.
// Neither touches the hospital profit: the dashboard and reports leave both categories out (lib/store-separation.ts).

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
