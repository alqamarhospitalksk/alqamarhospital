import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { fromPaisa, isMoneyAmount, percentOf, toPaisa } from "../../../lib/fixed-assets";

// The fixed-asset register: shareholders, assets, and what each shareholder put into each asset. Management only.
// It is a record of values; nothing here is income or expense.

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const [shareholders, assets] = await Promise.all([
    db.shareholder.findMany({ orderBy: { name: "asc" } }),
    db.fixedAsset.findMany({ orderBy: { id: "desc" }, include: { shares: true } }),
  ]);

  const totalPaisa = assets.reduce((sum, asset) => sum + toPaisa(asset.totalValue), 0);
  const heldPaisa = new Map<number, number>();
  for (const asset of assets) for (const share of asset.shares) heldPaisa.set(share.shareholderId, (heldPaisa.get(share.shareholderId) ?? 0) + toPaisa(share.amount));

  return NextResponse.json({
    totalValue: fromPaisa(totalPaisa),
    shareholders: shareholders.map((holder) => ({
      id: holder.id,
      name: holder.name,
      value: fromPaisa(heldPaisa.get(holder.id) ?? 0),
      percent: percentOf(heldPaisa.get(holder.id) ?? 0, totalPaisa),
    })),
    assets: assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      note: asset.note,
      createdAt: asset.createdAt,
      totalValue: Number(asset.totalValue),
      shares: asset.shares.map((share) => ({ shareholderId: share.shareholderId, amount: Number(share.amount), percent: percentOf(toPaisa(share.amount), toPaisa(asset.totalValue)) })),
    })),
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  const totalValue = Number(body?.totalValue);
  if (!name) return NextResponse.json({ error: "Enter the asset name." }, { status: 400 });
  if (name.length > 150) return NextResponse.json({ error: "The asset name can be at most 150 characters." }, { status: 400 });
  if (note.length > 255) return NextResponse.json({ error: "The note can be at most 255 characters." }, { status: 400 });
  if (!isMoneyAmount(totalValue) || totalValue <= 0) return NextResponse.json({ error: "Enter the total value of the asset (more than 0, at most 2 decimals)." }, { status: 400 });

  const rawShares: unknown[] = Array.isArray(body?.shares) ? body.shares : [];
  const shares: { shareholderId: number; paisa: number }[] = [];
  for (const entry of rawShares as { shareholderId?: unknown; amount?: unknown }[]) {
    const amount = Number(entry?.amount);
    const shareholderId = Number(entry?.shareholderId);
    if (!Number.isInteger(shareholderId)) return NextResponse.json({ error: "A share has no valid shareholder." }, { status: 400 });
    if (!isMoneyAmount(amount) || amount < 0) return NextResponse.json({ error: "Each share must be an amount of 0 or more, with at most 2 decimals." }, { status: 400 });
    if (shares.some((share) => share.shareholderId === shareholderId)) return NextResponse.json({ error: "A shareholder appears twice in the shares." }, { status: 400 });
    // A shareholder who put nothing in is simply not recorded for this asset.
    if (amount > 0) shares.push({ shareholderId, paisa: toPaisa(amount) });
  }
  if (shares.length === 0) return NextResponse.json({ error: "Enter the share of at least one shareholder." }, { status: 400 });

  const sharedPaisa = shares.reduce((sum, share) => sum + share.paisa, 0);
  if (sharedPaisa !== toPaisa(totalValue)) {
    const difference = fromPaisa(toPaisa(totalValue) - sharedPaisa);
    return NextResponse.json({ error: `The shares add up to PKR ${fromPaisa(sharedPaisa).toLocaleString("en-PK")}, but the asset is worth PKR ${totalValue.toLocaleString("en-PK")}. ${difference > 0 ? "Still to share" : "Shared too much"}: PKR ${Math.abs(difference).toLocaleString("en-PK")}.` }, { status: 400 });
  }

  const known = await db.shareholder.findMany({ where: { id: { in: shares.map((share) => share.shareholderId) } }, select: { id: true } });
  if (known.length !== shares.length) return NextResponse.json({ error: "A selected shareholder was not found." }, { status: 404 });

  const asset = await db.$transaction(async (transaction) => {
    const created = await transaction.fixedAsset.create({
      data: {
        name,
        note: note || null,
        totalValue,
        createdById: user.id,
        shares: { create: shares.map((share) => ({ shareholderId: share.shareholderId, amount: fromPaisa(share.paisa) })) },
      },
    });
    await transaction.auditLog.create({ data: { action: "CREATE", entity: "FixedAsset", entityId: String(created.id), userId: user.id, afterJson: JSON.stringify({ name, totalValue, shares: shares.map((share) => ({ shareholderId: share.shareholderId, amount: fromPaisa(share.paisa) })) }) } });
    return created;
  });

  return NextResponse.json({ asset: { id: asset.id, name: asset.name, totalValue: Number(asset.totalValue) } }, { status: 201 });
}
