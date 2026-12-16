import { NextResponse } from "next/server";
import { isDevAuthenticated } from "../../../../../lib/dev-auth";
import { saveUploadedBackup } from "../../../../../lib/dev-db-tools";

// Puts a .sql backup from the developer's PC into the backups folder, so it can be restored with
// POST /api/dev/restore. The file is the raw request body and its original name is in ?name=.
export async function POST(request: Request) {
  if (!(await isDevAuthenticated())) return NextResponse.json({ error: "Developer authentication required." }, { status: 401 });
  const name = new URL(request.url).searchParams.get("name") ?? "";
  try {
    const saved = await saveUploadedBackup(name, request.body);
    return NextResponse.json({ ok: true, ...saved });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Upload failed." }, { status: 400 });
  }
}
