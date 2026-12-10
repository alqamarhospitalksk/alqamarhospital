import { NextResponse } from "next/server";
import { isDevAuthenticated } from "../../../../../lib/dev-auth";
import { readBackupFile } from "../../../../../lib/dev-db-tools";

// Lets the developer save a backup to their own PC: the host's file manager cannot be relied on for that.
export async function GET(request: Request) {
  if (!(await isDevAuthenticated())) return NextResponse.json({ error: "Developer authentication required." }, { status: 401 });
  const file = new URL(request.url).searchParams.get("file") ?? "";
  try {
    const content = readBackupFile(file);
    return new NextResponse(new Uint8Array(content), {
      headers: {
        "Content-Type": "application/sql; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to read the backup." }, { status: 404 });
  }
}
