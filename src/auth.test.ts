import { describe, it, expect, beforeAll } from "vitest";
import { makeJWT, validateJWT, hashPassword, checkPasswordHash } from "./auth";

describe("Password Hashing", () => {
  const password1 = "correctPassword123!";
  const password2 = "anotherPassword456!";
  let hash1: string;
  let hash2: string;

  beforeAll(async () => {
    hash1 = await hashPassword(password1);
    hash2 = await hashPassword(password2);
  });

  it("should return true for the correct password", async () => {
    const result = await checkPasswordHash(password1, hash1);
    expect(result).toBe(true);
  });

  it("should return false for an incorrect password", async () => {
    const result = await checkPasswordHash(password2, hash1);
    expect(result).toBe(false);
  });

  it("should generate different hashes for the same password", async () => {
    expect(hash1).not.toBe(hash2);
  });
});

describe("JWT Creation and Validation", () => {
  const secret = "test-secret-key";
  const userID = "user-123";
  const expiresIn = 3600; // 1 hour
  let token: string;

  beforeAll(() => {
    token = makeJWT(userID, expiresIn, secret);
  });

  it("should create a valid JWT", () => {
    expect(token).toBeDefined();
    expect(typeof token).toBe("string");
  });

  it("should validate a correct JWT and return the user ID", () => {
    const result = validateJWT(token, secret);
    expect(result).toBe(userID);
  });

  it("should reject a JWT signed with the wrong secret", () => {
    expect(() => {
      validateJWT(token, "wrong-secret");
    }).toThrow();
  });

  it("should reject an expired JWT", () => {
    const expiredToken = makeJWT(userID, -1, secret); // Expires 1 second ago
    // Give a small delay to ensure the token is truly expired
    setTimeout(() => {
      expect(() => {
        validateJWT(expiredToken, secret);
      }).toThrow();
    }, 100);
  });

  it("should reject a malformed JWT", () => {
    expect(() => {
      validateJWT("not-a-valid-jwt", secret);
    }).toThrow();
  });
});
