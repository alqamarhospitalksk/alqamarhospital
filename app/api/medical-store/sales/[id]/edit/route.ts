import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth";
import { db } from "../../../../../../lib/db";
import { runTransaction } from "../../../../../../lib/transaction";
import { SALE_PAYMENT_METHODS, parseSaleLines, serializeSavedSale } from "../../../../../../lib/medical-store-sale";
import { assertNoWaitingRequest, lockSale } from "../../../../../../lib/medical-store-return";
import { replaceSale, type ReplacedSale, type SaleEditInput } from "../../../../../../lib/medical-store-sale-edit";
import { editNeedsApproval, requestSaleEdit } from "../../../../../../lib/store-sale-approvals";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

// The edit was worked out and is being rolled back, because the Store Admin has to approve it first.
class NeedsApproval extends Error {
  constructor(public replaced: ReplacedSale) {
    super("Needs approval");
  }
}

// "Edit sale" (what it does: lib/medical-store-sale-edit.ts). A store operator's edit that lowers the bill or takes
// cash out of the drawer is only sent to the Store Admin (202, lib/store-sale-approvals.ts); any other edit, and
// management's, is saved at once (201).
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (user.role !== "MEDICAL_STORE" && user.role !== "MANAGEMENT") return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });
  const saleId = Number((await context.params).id);
  if (!Number.isInteger(saleId)) return NextResponse.json({ error: "Invalid sale." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const patientId = body?.patientId ? Number(body.patientId) : null;
  const customerName = text(body?.customerName) || null;
  const discount = Number(body?.discount ?? 0);
  const discountReason = text(body?.discountReason) || null;
  // The Sell page has no separate field for it: the discount reason is used when there is one.
  const reason = text(body?.reason) || discountReason || "Sale corrected on the Sell page";
  const paymentMethod = text(body?.paymentMethod) || "CASH";
  const lines = parseSaleLines(body?.lines);

  if (reason.length > 300) return NextResponse.json({ error: "The reason can be at most 300 characters." }, { status: 400 });
  if (lines.length === 0) return NextResponse.json({ error: "Add at least one medicine to the sale." }, { status: 400 });
  if (!patientId && !customerName) return NextResponse.json({ error: "Select a patient or enter a walk-in customer name." }, { status: 400 });
  if (!SALE_PAYMENT_METHODS.includes(paymentMethod)) return NextResponse.json({ error: "Select a valid payment method." }, { status: 400 });
  if (!Number.isFinite(discount) || discount < 0 || (discount > 0 && !discountReason)) {
    return NextResponse.json({ error: "A valid discount amount and reason are required for a discount." }, { status: 400 });
  }

  const input: SaleEditInput = { patientId, customerName, discount, discountReason, paymentMethod, lines };
  try {
    const { sale, old } = await runTransaction(async (transaction) => {
      await lockSale(transaction, saleId);
      await assertNoWaitingRequest(transaction, saleId);
      const replaced = await replaceSale(transaction, saleId, user.id, input);
      if (user.role === "MEDICAL_STORE" && editNeedsApproval(replaced, paymentMethod)) throw new NeedsApproval(replaced);
      return replaced;
    });

    await db.auditLog.create({
      data: {
        action: "UPDATE",
        entity: "MedicineSale",
        entityId: String(sale.id),
        userId: user.id,
        reason,
        afterJson: JSON.stringify({ edited: old.saleNumber, replacedBy: sale.saleNumber, oldTotal: old.total.toString(), newTotal: sale.total.toString(), discount }),
      },
    });
    return NextResponse.json({ sale: serializeSavedSale(sale, paymentMethod), replaced: old.saleNumber }, { status: 201 });
  } catch (error) {
    if (error instanceof NeedsApproval) return askStoreAdmin(error.replaced, input, text(body?.reason), user.id);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to edit the sale." }, { status: 409 });
  }
}

async function askStoreAdmin(replaced: ReplacedSale, input: SaleEditInput, reason: string, userId: number) {
  // The Store Admin decides on this reason, so a filled-in default will not do.
  if (!reason) return NextResponse.json({ error: "This edit lowers the bill or the cash, so the Store Admin has to approve it. Enter the reason for the edit." }, { status: 400 });
  try {
    const asked = await runTransaction((transaction) => requestSaleEdit(transaction, replaced, input, reason, userId));
    await db.auditLog.create({ data: { action: "CREATE", entity: "ApprovalRequest", entityId: String(asked.id), userId, reason, afterJson: JSON.stringify({ kind: asked.kind, sale: asked.entityLabel, changes: JSON.parse(asked.changesJson) }) } });
    return NextResponse.json({ request: { id: asked.id, saleNumber: asked.entityLabel } }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to send the edit for approval." }, { status: 409 });
  }
}
