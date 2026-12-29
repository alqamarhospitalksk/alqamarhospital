"use client";

import { WalletPage } from "../wallet-page";

// Every credit and debit of the admin wallet (lib/admin-wallet.ts).

const kindLabels = {
  HANDOVER: "Cash received",
  COUNTER_CASH: "Taken at counter",
  COUNTER_REFUND: "Handed back at counter",
  STORE_FUND: "Given to medical store",
  FROM_STORE: "Received from medical store",
  OWNER_PAYOUT: "Paid to owner",
  EXPENSE: "Expense",
  DOCTOR_PAYOUT: "Doctor payout",
  SALARY: "Salary",
  INVENTORY: "Inventory purchase",
  INVENTORY_SALE: "Inventory sale",
  CORRECTION: "Expense corrected",
};

export default function AdminWalletPage() {
  return (
    <WalletPage
      endpoint="/api/admin-wallet"
      eyebrow="Finance"
      title="Admin wallet"
      subtitle="The money management holds. In: cash handed over by the front desk and received, spare money from the store wallet, cash management takes at a counter, inventory sold, expenses corrected down. Out: expenses, doctor and salary payouts, inventory, owner payouts, money given to the store wallet, money handed back."
      kindLabels={kindLabels}
    />
  );
}
