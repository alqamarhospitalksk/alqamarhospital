import { db } from "./db";
import { toPaisa } from "./fixed-assets";

// What each shareholder holds in the fixed assets, in paisa, and the total of all assets.
export async function shareholderHoldings() {
  const [shareholders, assets] = await Promise.all([
    db.shareholder.findMany({ orderBy: { name: "asc" } }),
    db.fixedAsset.findMany({ select: { totalValue: true, shares: { select: { shareholderId: true, amount: true } } } }),
  ]);
  const totalPaisa = assets.reduce((sum, asset) => sum + toPaisa(asset.totalValue), 0);
  const held = new Map<number, number>();
  for (const asset of assets) for (const share of asset.shares) held.set(share.shareholderId, (held.get(share.shareholderId) ?? 0) + toPaisa(share.amount));
  return { totalPaisa, holders: shareholders.map((holder) => ({ id: holder.id, name: holder.name, paisa: held.get(holder.id) ?? 0 })) };
}
