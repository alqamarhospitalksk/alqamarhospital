"use client";

import { Grid } from "@chakra-ui/react";
import { WalletPage, type Ledger } from "../wallet-page";
import { FundsPanel, type Fund } from "./funds-panel";
import { OperatorBalances, type OperatorBalance } from "./operator-balances";

// The medical store's money, held by the Store Admin (lib/store-wallet.ts). Management sees the same page and answers
// the requests for admin money, confirms money handed over to it, and can give money to the store.

type StoreLedger = Ledger & { role: string; adminWalletBalance: number | null; operators: OperatorBalance[]; funds: Fund[] };

const kindLabels = {
  HANDOVER: "Cash received",
  OWNER_FUND: "Added from owner",
  ADMIN_FUND: "Added from admin",
  TO_ADMIN: "Given to admin",
  SUPPLIER_PAYMENT: "Paid to supplier",
  SUPPLIER_REFUND: "Supplier cash back",
  COUNTER_CASH: "Taken at counter",
  COUNTER_REFUND: "Handed back at counter",
};

export default function StoreWalletPage() {
  return (
    <WalletPage<StoreLedger>
      endpoint="/api/store-wallet"
      eyebrow="Medical store"
      title="Store wallet"
      subtitle="The medical store's money, held by the Store Admin. In: cash received from store operators, money added from the owner or admin, cash back from suppliers. Out: supplier payments, money given to admin."
      kindLabels={kindLabels}
    >
      {(data, reload) => (
        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "repeat(2, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }} alignItems="start">
          <OperatorBalances operators={data?.operators ?? null} />
          <FundsPanel funds={data?.funds ?? null} role={data?.role ?? null} storeBalance={data?.currentBalance ?? 0} adminBalance={data?.adminWalletBalance ?? null} onChanged={reload} />
        </Grid>
      )}
    </WalletPage>
  );
}
