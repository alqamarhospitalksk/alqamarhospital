import { redirect } from "next/navigation";

// "Stock history" became the Stock page, which opens each medicine's history from its row.
// Kept so old bookmarks still land somewhere useful.
export default function OldStockHistoryPage() {
  redirect("/medical-store/stock");
}
