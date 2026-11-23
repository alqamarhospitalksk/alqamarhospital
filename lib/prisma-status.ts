import { readFileSync } from "node:fs";
import { join } from "node:path";

// Prisma keeps a copy of the schema it generated the database client from. If prisma/schema.prisma has changed
// since (an update uploaded without regenerating), the client rejects new fields with "Unknown field ...".
// Same comparison as scripts/ensure-deps.cjs: Prisma re-aligns its copy, so whitespace is ignored.
const squash = (file: string) => {
  try {
    return readFileSync(file, "utf8").replace(/\s+/g, " ").trim();
  } catch {
    return null;
  }
};

export function prismaClientStatus(): "current" | "stale" | "unknown" {
  const wanted = squash(join(process.cwd(), "prisma", "schema.prisma"));
  const built = squash(join(process.cwd(), "node_modules", ".prisma", "client", "schema.prisma"));
  if (wanted === null || built === null) return "unknown";
  return wanted === built ? "current" : "stale";
}
