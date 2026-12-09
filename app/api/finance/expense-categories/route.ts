import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { categoryNameError, customExpenseCategories, normaliseCategoryName } from "../../../../lib/expense-categories";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  return NextResponse.json({ categories: await customExpenseCategories() });
}

// "Add new category" on the Expenses page: saves it for everyone and returns the stored name.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const rawName = typeof body?.name === "string" ? body.name : "";
  const name = normaliseCategoryName(rawName);
  const problem = categoryNameError(rawName, name, await customExpenseCategories());
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  // The unique index settles two people adding the same name at once.
  const created = await db.expenseCategory.create({ data: { name, createdById: user.id } }).catch(() => null);
  if (!created) return NextResponse.json({ error: "This category already exists." }, { status: 400 });

  await db.auditLog.create({ data: { action: "CREATE", entity: "ExpenseCategory", entityId: String(created.id), userId: user.id, afterJson: JSON.stringify({ name }) } });
  return NextResponse.json({ category: name }, { status: 201 });
}
