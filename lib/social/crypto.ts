import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const AAD = Buffer.from("maestra-social-token:v1");

function readEncryptionKey(): Buffer {
  const value = process.env.SOCIAL_TOKEN_ENCRYPTION_KEY;

  if (!value || !/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error(
      "SOCIAL_TOKEN_ENCRYPTION_KEY must be configured as exactly 32 random bytes in hexadecimal."
    );
  }

  return Buffer.from(value, "hex");
}

export function encryptSocialToken(plaintext: string): string {
  if (typeof plaintext !== "string" || !plaintext.length) {
    throw new Error("Cannot encrypt an empty social token.");
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, readEncryptionKey(), iv);
  cipher.setAAD(AAD);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  return [
    "v1",
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

export function decryptSocialToken(payload: string): string {
  if (typeof payload !== "string" || payload.length > 100_000) {
    throw new Error("Invalid encrypted social token payload.");
  }

  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unsupported encrypted social token format.");
  }

  const [, encodedIv, encodedTag, encodedCiphertext] = parts;

  if (
    !/^[A-Za-z0-9_-]+$/.test(encodedIv) ||
    !/^[A-Za-z0-9_-]+$/.test(encodedTag) ||
    (encodedCiphertext && !/^[A-Za-z0-9_-]+$/.test(encodedCiphertext))
  ) {
    throw new Error("Malformed encrypted social token payload.");
  }

  const iv = Buffer.from(encodedIv, "base64url");
  const authTag = Buffer.from(encodedTag, "base64url");
  const ciphertext = Buffer.from(encodedCiphertext, "base64url");

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid encrypted social token parameters.");
  }

  const decipher = createDecipheriv(ALGORITHM, readEncryptionKey(), iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}