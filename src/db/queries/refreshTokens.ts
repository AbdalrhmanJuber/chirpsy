import { db } from "../index.js";
import { refreshTokens } from "../schema.js";
import { users } from "../schema.js";
import { eq, and, isNull, gt } from "drizzle-orm";

export async function createRefreshToken(
  token: string,
  userId: string,
  expiresAt: Date
) {
  const [result] = await db
    .insert(refreshTokens)
    .values({
      token,
      userId,
      expiresAt,
      revokedAt: null,
    })
    .returning();
  return result;
}

export async function getUserFromRefreshToken(token: string) {
  const now = new Date();
  const [result] = await db
    .select({
      id: users.id,
      email: users.email,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(refreshTokens)
    .innerJoin(users, eq(refreshTokens.userId, users.id))
    .where(
      and(
        eq(refreshTokens.token, token),
        isNull(refreshTokens.revokedAt),
        gt(refreshTokens.expiresAt, now)
      )
    );
  return result;
}

export async function revokeRefreshToken(token: string) {
  const [result] = await db
    .update(refreshTokens)
    .set({
      revokedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(refreshTokens.token, token))
    .returning();
  return result;
}
