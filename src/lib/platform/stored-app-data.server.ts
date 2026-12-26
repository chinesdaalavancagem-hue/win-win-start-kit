import { gunzipSync } from "node:zlib";

export const STORED_GZIP_PREFIX = "WOWGZIP1:";

export function decodeStoredAppData(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  if (!value.startsWith(STORED_GZIP_PREFIX)) return value;
  try {
    return gunzipSync(Buffer.from(value.slice(STORED_GZIP_PREFIX.length), "base64"), {
      maxOutputLength: 100_000_000,
    }).toString("utf8");
  } catch {
    throw new Error("stored_app_data_corrupt");
  }
}
