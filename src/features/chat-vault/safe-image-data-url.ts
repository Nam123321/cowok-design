// @story 04.6
// @implements Strict Raster Image Data-URL Validation Helper (PNG/JPEG/WebP/GIF only, excludes SVG)
import { IMAGE_DATA_URL_SNIPPET_PREFIX } from "./read-selected-chat-files";

export const RASTER_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
export const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i;

export function extractSafeImageDataUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.startsWith(IMAGE_DATA_URL_SNIPPET_PREFIX)
    ? raw.slice(IMAGE_DATA_URL_SNIPPET_PREFIX.length).trim()
    : raw.trim();
  return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : null;
}
