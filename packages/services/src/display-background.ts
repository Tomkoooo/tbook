import { ActionError } from "@tbook/actions";
import { getOwnedBlob, mediaRef, parseMediaRef, putBlob } from "./blob-store";

/**
 * Background pictures of the check-in display (kivetítő), in the blob
 * store as kind "display-background". An upload is EXIF-rotated, scaled to
 * fit 3840×2160 (a 4K TV; never enlarged) and stored as WebP, so a 7 MB
 * designer PNG reaches the TV over venue Wi-Fi as a few hundred KB. The
 * module config keeps the reference (`/media/<hash>.webp`); the screen
 * fetches it through its own token-gated route.
 */

export const DISPLAY_BACKGROUND_MAX_BYTES = 15 * 1024 * 1024;
const MAX_WIDTH = 3840;
const MAX_HEIGHT = 2160;
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "avif", "heif", "tiff"]);

export async function storeDisplayBackground(organizationId: string, upload: Buffer): Promise<string> {
  if (upload.length === 0) throw ActionError.validation("The file is empty.");
  if (upload.length > DISPLAY_BACKGROUND_MAX_BYTES) throw ActionError.validation("The picture can be at most 15 MB.");
  const sharp = (await import("sharp")).default;
  let format: string | undefined;
  try {
    format = (await sharp(upload).metadata()).format;
  } catch {
    throw ActionError.validation("That file isn't a picture we can read (use JPG, PNG or WebP).");
  }
  if (!format || !ACCEPTED_FORMATS.has(format)) throw ActionError.validation("Use a JPG, PNG or WebP picture.");
  const bytes = await sharp(upload, { limitInputPixels: 80_000_000 })
    .rotate()
    .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer();
  const hash = await putBlob({ bytes, contentType: "image/webp", owner: organizationId, kind: "display-background" });
  return mediaRef(hash, "image/webp");
}

/** The picture behind a `/media/<hash>.webp` reference, only if this organization uploaded it as a display background. */
export async function readDisplayBackground(organizationId: string, ref: string): Promise<{ data: Buffer; contentType: string } | null> {
  const hash = parseMediaRef(ref);
  if (!hash) return null;
  const blob = await getOwnedBlob(organizationId, hash, "display-background");
  return blob ? { data: blob.data, contentType: blob.contentType } : null;
}
