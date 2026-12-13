import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateNumericCode,
  hashToken,
  hashesEqual,
  hotp,
  totp,
  verifyTotp,
} from "./auth-crypto";

describe("auth-crypto", () => {
  it("hashes tokens deterministically to 64 hex chars", () => {
    expect(hashToken("abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("abc")).toEqual(hashToken("abc"));
    expect(hashToken("abc")).not.toEqual(hashToken("abd"));
  });

  it("hashesEqual is exact and length-safe", () => {
    expect(hashesEqual(hashToken("x"), hashToken("x"))).toBe(true);
    expect(hashesEqual(hashToken("x"), hashToken("y"))).toBe(false);
    expect(hashesEqual("short", hashToken("x"))).toBe(false);
  });

  it("generates 6-digit numeric codes", () => {
    for (let i = 0; i < 50; i++) {
      expect(generateNumericCode()).toMatch(/^\d{6}$/);
    }
  });

  it("base32 encodes the RFC 4226 secret", () => {
    const secret = Buffer.from("12345678901234567890", "ascii");
    expect(base32Encode(secret)).toEqual("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")).toEqual(secret);
  });

  it("matches the RFC 4226 HOTP test vectors", () => {
    const secret = Buffer.from("12345678901234567890", "ascii");
    expect(hotp(secret, 0)).toEqual("755224");
    expect(hotp(secret, 1)).toEqual("287082");
    expect(hotp(secret, 2)).toEqual("359152");
  });

  it("verifies TOTP at the current step and rejects wrong codes", () => {
    const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    // 59 seconds -> counter 1 -> 287082.
    expect(totp(secret, 59_000)).toEqual("287082");
    expect(verifyTotp(secret, "287082", 59_000)).toBe(true);
    // Previous step is inside the clock-skew window.
    expect(verifyTotp(secret, "755224", 59_000)).toBe(true);
    expect(verifyTotp(secret, "000000", 59_000)).toBe(false);
    expect(verifyTotp(secret, "not-a-code", 59_000)).toBe(false);
  });

  it("encrypts and decrypts a secret; wrong material fails", () => {
    const encrypted = encryptSecret("MYSECRET", "material-1");
    expect(encrypted).not.toContain("MYSECRET");
    expect(decryptSecret(encrypted, "material-1")).toEqual("MYSECRET");
    expect(() => decryptSecret(encrypted, "material-2")).toThrow();
  });
});
