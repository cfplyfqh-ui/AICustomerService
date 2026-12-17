const ALLOWED = new Set(["jpg", "jpeg", "png", "gif", "webp"]);
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function sniffImageExt(data: Uint8Array): string {
  if (!data || data.length < 12) return "";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpg";
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "png";
  const head = new TextDecoder().decode(data.subarray(0, 6));
  if (head === "GIF87a" || head === "GIF89a") return "gif";
  const riff = new TextDecoder().decode(data.subarray(0, 4));
  const webp = new TextDecoder().decode(data.subarray(8, 12));
  if (riff === "RIFF" && webp === "WEBP") return "webp";
  return "";
}

export function detectImageExt(filename: string, contentType: string, data: Uint8Array): string {
  const sniffed = sniffImageExt(data);
  if (sniffed) return sniffed;
  const ct = (contentType || "").split(";")[0].trim().toLowerCase();
  if (MIME_TO_EXT[ct]) return MIME_TO_EXT[ct];
  if (filename.includes(".")) {
    let ext = filename.split(".").pop()?.toLowerCase() || "";
    if (ext === "jpeg") ext = "jpg";
    if (ALLOWED.has(ext)) return ext;
  }
  return "";
}

export function contentTypeFor(ext: string): string {
  if (ext === "png") return "image/png";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

export function mediaUrl(rel: string): string {
  if (!rel) return "";
  if (rel.startsWith("http://") || rel.startsWith("https://")) return rel;
  return `/media/${rel.replace(/^\/+/, "")}`;
}

export async function saveImage(bucket: R2Bucket, data: Uint8Array, ext: string): Promise<string> {
  const normalized = ext === "jpeg" ? "jpg" : ext;
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value || "1970";
  const month = parts.find((part) => part.type === "month")?.value || "01";
  const key = `${year}/${month}/${crypto.randomUUID().replace(/-/g, "")}.${normalized}`;
  await bucket.put(key, data, {
    httpMetadata: { contentType: contentTypeFor(normalized) },
    customMetadata: { uploadedAt: String(Date.now()) },
  });
  return key;
}

export async function cleanupImages(bucket: R2Bucket, beforeTsSeconds: number): Promise<{ deleted: number; freed_bytes: number }> {
  let cursor: string | undefined;
  let deleted = 0;
  let freed = 0;
  const doomed: string[] = [];
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const object of page.objects) {
      const ext = object.key.includes(".") ? object.key.split(".").pop()?.toLowerCase() || "" : "";
      if (!ALLOWED.has(ext)) continue;
      const uploadedAt = Number(object.customMetadata?.uploadedAt || object.uploaded.getTime());
      if (beforeTsSeconds <= 0 || uploadedAt < beforeTsSeconds * 1000) {
        doomed.push(object.key);
        deleted += 1;
        freed += object.size;
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < doomed.length; i += 1000) {
    await bucket.delete(doomed.slice(i, i + 1000));
  }
  return { deleted, freed_bytes: freed };
}

export function imageTooLarge(size: number): boolean {
  return size > MAX_IMAGE_SIZE;
}

export const MAX_IMAGE_BYTES = MAX_IMAGE_SIZE;
