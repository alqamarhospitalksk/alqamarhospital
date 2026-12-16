import { db } from "./db";

// The wrong-password lock. It is kept on the user record, so it only ever stops that one username: other staff on
// the same PC or network sign in as usual, and a restart or deploy does not lift it.
//
//   wrong #1, #2  try again at once
//   wrong #3      wait 10 seconds
//   wrong #4      wait 30 seconds
//   wrong #5      wait 1 minute
//   wrong #6      blocked, until management resets the password on the Users page (that also unblocks)
//
// While a wait runs, a try is refused without checking the password, so it is neither counted nor able to sign in.
// A correct password starts the count again from 0.

const WAIT_SECONDS: Record<number, number> = { 3: 10, 4: 30, 5: 60 };
export const BLOCK_AT = 6;

type LockFields = { failedLoginCount: number; loginLockedUntil: Date | null; loginBlockedAt: Date | null };

// Why this user may not try now, or null when they may.
export function loginRefusal(user: LockFields, now: Date) {
  if (user.loginBlockedAt) {
    return { status: 423, error: "This account is blocked after too many wrong passwords. Ask management to unblock it and reset your password.", blocked: true, retryAfterSeconds: 0 };
  }
  if (user.loginLockedUntil && user.loginLockedUntil > now) {
    const seconds = Math.ceil((user.loginLockedUntil.getTime() - now.getTime()) / 1000);
    return { status: 429, error: `Too many wrong passwords. Wait ${seconds} second${seconds === 1 ? "" : "s"} before trying again.`, blocked: false, retryAfterSeconds: seconds };
  }
  return null;
}

// Counts one more wrong password and sets the wait or the block it earns. The count is added in the database, so
// two tries at the same moment are both counted.
export async function recordWrongPassword(userId: number, now: Date) {
  const { failedLoginCount: count } = await db.user.update({ where: { id: userId }, data: { failedLoginCount: { increment: 1 } }, select: { failedLoginCount: true } });
  if (count >= BLOCK_AT) {
    await db.user.update({ where: { id: userId }, data: { loginBlockedAt: now, loginLockedUntil: null } });
    await db.auditLog.create({ data: { action: "UPDATE", entity: "User", entityId: String(userId), userId, reason: `${count} wrong passwords in a row`, afterJson: JSON.stringify({ loginBlocked: true }) } });
    return { blocked: true, retryAfterSeconds: 0, attemptsLeft: 0 };
  }
  const wait = WAIT_SECONDS[count] ?? 0;
  if (wait > 0) await db.user.update({ where: { id: userId }, data: { loginLockedUntil: new Date(now.getTime() + wait * 1000) } });
  return { blocked: false, retryAfterSeconds: wait, attemptsLeft: BLOCK_AT - count };
}

// What management's password reset (and the /dev console's) writes to lift a wait or a block.
export const LOGIN_UNLOCKED = { failedLoginCount: 0, loginLockedUntil: null, loginBlockedAt: null };
