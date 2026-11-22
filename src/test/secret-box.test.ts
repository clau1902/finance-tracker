// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import {
  encryptSecret,
  decryptSecret,
  isEncrypted,
  SecretConfigError,
  SecretDecryptionError,
} from "@/lib/secret-box";

const newKey = () => randomBytes(32).toString("base64");
let original: string | undefined;

beforeEach(() => {
  original = process.env.BANK_TOKEN_KEY;
  process.env.BANK_TOKEN_KEY = newKey();
});
afterEach(() => {
  if (original === undefined) delete process.env.BANK_TOKEN_KEY;
  else process.env.BANK_TOKEN_KEY = original;
});

describe("secret-box", () => {
  it("round-trips a secret", () => {
    const stored = encryptSecret("eyJhbGciOi.token", "access");
    expect(decryptSecret(stored, "access")).toBe("eyJhbGciOi.token");
  });

  it("does not store the plaintext", () => {
    const stored = encryptSecret("super-secret-token", "access");
    expect(isEncrypted(stored)).toBe(true);
    expect(stored).not.toContain("super-secret-token");
  });

  it("uses a fresh IV every time", () => {
    expect(encryptSecret("same", "access")).not.toBe(encryptSecret("same", "access"));
  });

  it("handles unicode and long values", () => {
    const value = "ñ€漢".repeat(500);
    expect(decryptSecret(encryptSecret(value, "refresh"), "refresh")).toBe(value);
  });

  it("detects tampering", () => {
    const stored = encryptSecret("token", "access");
    const parts = stored.split(":");
    const ct = Buffer.from(parts[4], "base64");
    ct[0] ^= 1;
    parts[4] = ct.toString("base64");
    expect(() => decryptSecret(parts.join(":"), "access")).toThrow(SecretDecryptionError);
  });

  it("refuses a different key", () => {
    const stored = encryptSecret("token", "access");
    process.env.BANK_TOKEN_KEY = newKey();
    expect(() => decryptSecret(stored, "access")).toThrow(SecretDecryptionError);
  });

  it("refuses a value moved to a different column (purpose is authenticated)", () => {
    const stored = encryptSecret("token", "access");
    expect(() => decryptSecret(stored, "refresh")).toThrow(SecretDecryptionError);
  });

  it("rejects malformed stored values", () => {
    expect(() => decryptSecret("enc:v1:onlyonepart", "access")).toThrow(SecretDecryptionError);
  });

  it("returns legacy plaintext unchanged, even without a key", () => {
    delete process.env.BANK_TOKEN_KEY;
    expect(decryptSecret("old-plaintext-token", "access")).toBe("old-plaintext-token");
    expect(isEncrypted("old-plaintext-token")).toBe(false);
  });

  it("fails closed when the key is missing, instead of storing plaintext", () => {
    delete process.env.BANK_TOKEN_KEY;
    expect(() => encryptSecret("token", "access")).toThrow(SecretConfigError);
  });

  it("rejects a key of the wrong length", () => {
    process.env.BANK_TOKEN_KEY = randomBytes(16).toString("base64");
    expect(() => encryptSecret("token", "access")).toThrow(SecretConfigError);
  });

  it("needs the key to decrypt encrypted values", () => {
    const stored = encryptSecret("token", "access");
    delete process.env.BANK_TOKEN_KEY;
    expect(() => decryptSecret(stored, "access")).toThrow(SecretConfigError);
  });
});
