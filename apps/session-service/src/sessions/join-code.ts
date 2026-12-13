import { randomBytes } from "crypto";
import { ConflictException } from "@nestjs/common";

/**
 * Generates a join code using a CSPRNG over an unambiguous alphabet.
 *
 * A join code is the credential for entering a live session, so `Math.random`
 * is not acceptable here. The alphabet omits I, O, 0 and 1 because these get
 * read aloud and typed in from a projected slide.
 */
export function generateJoinCode(length = 6): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(length);
  let code = "";

  for (let i = 0; i < length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }

  return code;
}

/** True when a Prisma error is the unique-constraint violation on joinCode. */
export function isJoinCodeCollision(error: unknown): boolean {
  const target = error as { code?: string; meta?: { target?: string[] } };
  return (
    target?.code === "P2002" &&
    (target.meta?.target ?? []).some((field) => field.includes("joinCode"))
  );
}

/**
 * Creates a row with a fresh join code, retrying on the (rare) chance of a
 * collision. `Session.joinCode` is unique, so without this a collision
 * surfaces to the caller as an unhandled Prisma P2002.
 */
export async function createWithJoinCode<T>(
  create: (joinCode: string) => Promise<T>,
  maxAttempts = 5,
): Promise<T> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await create(generateJoinCode());
    } catch (error) {
      if (attempt === maxAttempts || !isJoinCodeCollision(error)) {
        throw error;
      }
    }
  }

  // Unreachable: the loop either returns or throws.
  throw new ConflictException("Could not allocate a unique join code.");
}
