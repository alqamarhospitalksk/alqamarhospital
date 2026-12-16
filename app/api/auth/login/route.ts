import { NextResponse } from "next/server";
import { createSession, verifyPassword } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { LOGIN_UNLOCKED, loginRefusal, recordWrongPassword } from "../../../../lib/login-lock";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!username || !password) {
    return NextResponse.json({ error: "Username and password are required." }, { status: 400 });
  }

  // Waits and blocks are per username (lib/login-lock.ts), never per IP: every PC in the clinic shares one
  // address, so other staff can still sign in while one account is locked.
  const now = new Date();
  const user = await db.user.findUnique({ where: { username } });
  if (!user || !user.active) {
    return NextResponse.json({ error: "Invalid username or password." }, { status: 401 });
  }

  const refusal = loginRefusal(user, now);
  if (refusal) {
    return NextResponse.json({ error: refusal.error, blocked: refusal.blocked, retryAfterSeconds: refusal.retryAfterSeconds }, { status: refusal.status });
  }

  if (!verifyPassword(password, user.passwordHash)) {
    const lock = await recordWrongPassword(user.id, now);
    const warning = `${lock.attemptsLeft} more wrong password${lock.attemptsLeft === 1 ? "" : "s"} will block this account.`;
    const error = lock.blocked
      ? "Wrong password. This account is now blocked. Ask management to unblock it and reset your password."
      : lock.retryAfterSeconds > 0
        ? `Wrong password. Wait ${lock.retryAfterSeconds} seconds before trying again. ${warning}`
        : `Invalid username or password. ${warning}`;
    return NextResponse.json({ error, ...lock }, { status: lock.blocked ? 423 : 401 });
  }

  if (user.failedLoginCount > 0 || user.loginLockedUntil) await db.user.update({ where: { id: user.id }, data: LOGIN_UNLOCKED });

  await createSession(user.id);
  await db.auditLog.create({
    data: { action: "LOGIN", entity: "User", entityId: String(user.id), userId: user.id },
  });

  return NextResponse.json({ user: { username: user.username, role: user.role, mustChangePassword: user.mustChangePassword } });
}
