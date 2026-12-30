import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { runTransaction } from "../../../../lib/transaction";
import { assertNoWaitingRequest, lockSale, parseReturnLines, planSaleReturn, recordSaleReturn } from "../../../../lib/medical-store-return";
import { requestSaleReturn } from "../../../../lib/store-sale-approvals";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

function canAccess(role: string) {
  return role === "MEDICAL_STORE" || role === "MANAGEMENT";
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canAccess(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  // Recent Returns search: return or sale number, the sale's customer (name or MR number), a medicine (brand or
  // generic) on the return, or the reason. It looks through every return, not only the latest 50.
  // MySQL's collation makes it case-insensitive.
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  const where: Prisma.MedicineSaleReturnWhereInput = q
    ? {
        OR: [
          { returnNumber: { contains: q } },
          { reason: { contains: q } },
          { sale: { is: { saleNumber: { contains: q } } } },
          { sale: { is: { customerName: { contains: q } } } },
          { sale: { is: { patient: { is: { OR: [{ name: { contains: q } }, { mrNumber: { contains: q } }] } } } } },
          { items: { some: { saleItem: { is: { medicineItem: { is: { OR: [{ name: { contains: q } }, { genericName: { contains: q } }] } } } } } } },
        ],
      }
    : {};

  const returns = await db.medicineSaleReturn.findMany({
    where,
    orderBy: { id: "desc" },
    take: 50,
    include: { sale: true, createdBy: { select: { username: true } }, items: { include: { saleItem: { include: { medicineItem: true } } } } },
  });

  return NextResponse.json({
    returns: returns.map((r) => ({
      id: r.id,
      returnNumber: r.returnNumber,
      saleNumber: r.sale.saleNumber,
      reason: r.reason,
      restock: r.restock,
      totalRefund: r.totalRefund.toString(),
      refundMode: r.refundMode,
      createdBy: r.createdBy.username,
      createdAt: r.createdAt,
      items: r.items.map((i) => ({ medicineName: i.saleItem.medicineItem.name, quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(), total: i.total.toString() })),
    })),
  });
}

// A store operator's return is only a request (202): nothing is refunded or restocked until the Store Admin approves
// it (lib/store-sale-approvals.ts). Management's own return is saved at once (201).
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canAccess(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  const body = await request.json().catch(() => null);
  const saleId = Number(body?.saleId);
  const reason = text(body?.reason).slice(0, 500);
  const restock = Boolean(body?.restock);
  const items = parseReturnLines(body?.items);

  if (!Number.isInteger(saleId) || !reason || items.length === 0) {
    return NextResponse.json({ error: "Select a sale, at least one item with a quantity, and enter a reason." }, { status: 400 });
  }

  try {
    if (user.role === "MEDICAL_STORE") {
      const asked = await runTransaction((transaction) => requestSaleReturn(transaction, { saleId, items, restock, reason, userId: user.id }));
      await db.auditLog.create({ data: { action: "CREATE", entity: "ApprovalRequest", entityId: String(asked.id), userId: user.id, reason, afterJson: JSON.stringify({ kind: asked.kind, sale: asked.entityLabel, changes: JSON.parse(asked.changesJson) }) } });
      return NextResponse.json({ request: { id: asked.id, saleNumber: asked.entityLabel } }, { status: 202 });
    }

    const result = await runTransaction(async (transaction) => {
      await lockSale(transaction, saleId);
      await assertNoWaitingRequest(transaction, saleId);
      const plan = await planSaleReturn(transaction, saleId, items);
      return recordSaleReturn(transaction, plan, { userId: user.id, reason, restock });
    });
    await db.auditLog.create({ data: { action: "REFUND", entity: "MedicineSaleReturn", entityId: String(result.id), userId: user.id, reason, afterJson: JSON.stringify({ returnNumber: result.returnNumber, restock, totalRefund: result.totalRefund.toString(), refundMode: result.refundMode }) } });
    return NextResponse.json({ return: { id: result.id, returnNumber: result.returnNumber, totalRefund: result.totalRefund.toString(), refundMode: result.refundMode } }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to record the return." }, { status: 409 });
  }
}
