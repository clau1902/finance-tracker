import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets (bank tokens) before they are stored, using
 * AES-256-GCM with a key from BANK_TOKEN_KEY. The key lives in the environment,
 * not the database, so a copy of the database alone does not reveal the tokens.
 *
 * Stored format: "enc:v1:<iv>:<auth tag>:<ciphertext>" (base64 parts). Values
 * without the prefix are treated as legacy plaintext, so old rows keep working
 * until they are re-encrypted (see encryptLegacyBankCredentials).
 *
 * `purpose` ("access" / "refresh") is authenticated with the data, so an
 * encrypted access token can't be swapped into the refresh token column.
 */

const PREFIX = "enc:v1:";

/** BANK_TOKEN_KEY is missing or malformed. Encryption fails closed rather than storing plaintext. */
export class SecretConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretConfigError";
  }
}

/** The stored value is corrupt, was tampered with, or was encrypted with a different key. */
export class SecretDecryptionError extends Error {
  constructor(message = "Could not decrypt stored secret") {
    super(message);
    this.name = "SecretDecryptionError";
  }
}

function getKey(): Buffer {
  const raw = process.env.BANK_TOKEN_KEY;
  if (!raw) {
    throw new SecretConfigError(
      "BANK_TOKEN_KEY is not set. Generate one with: openssl rand -base64 32"
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new SecretConfigError(
      "BANK_TOKEN_KEY must be 32 bytes, base64-encoded. Generate one with: openssl rand -base64 32"
    );
  }
  return key;
}

/**
 * Throws SecretConfigError unless BANK_TOKEN_KEY is present and valid. Call this
 * before anything that would send a bank a one-time code or rotate a refresh
 * token, so a missing key is caught before the bank has handed out credentials
 * the app could then fail to store.
 */
export function assertSecretKeyConfigured(): void {
  getKey();
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptSecret(plaintext: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  cipher.setAAD(Buffer.from(purpose));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + [iv, tag, ciphertext].map((b) => b.toString("base64")).join(":");
}

/** Decrypts a stored value. Legacy plaintext (no prefix) is returned unchanged. */
export function decryptSecret(stored: string, purpose: string): string {
  if (!isEncrypted(stored)) return stored;

  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 3) throw new SecretDecryptionError();
  const key = getKey();
  try {
    const [iv, tag, ciphertext] = parts.map((p) => Buffer.from(p, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretDecryptionError();
  }
}
