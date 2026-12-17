// @story 04.6
// @implements AC-02, AC-04 (Chat File Intake Helper for Text Snippets & Binary CAS Files)
const MAX_TEXT_SNIPPET_CHARS = 8000;
const MAX_IMAGE_DATA_URL_BYTES = 4 * 1024 * 1024;
export const IMAGE_DATA_URL_SNIPPET_PREFIX = "__COWOK_IMAGE_DATA_URL__:";
const TEXT_READABLE_EXT_RE = /\.(md|markdown|txt|html|htm|css|json|svg|csv|tsv|ts|tsx|js|jsx|yaml|yml)$/i;
const IMAGE_PREVIEW_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const CAS_SUPPORTED_EXT_RE = /\.(csv|tsv|xlsx|docx|fig|pdf|png|jpe?g|webp|gif|svg|txt|md|markdown)$/i;

export const ALLOWED_CHAT_ATTACHMENT_ACCEPT =
  ".csv,.tsv,.xlsx,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.fig,.pdf,.png,.jpg,.jpeg,.webp,.gif,.svg,.txt,.md,.markdown";

const DDE_TRIGGER_CHARS = new Set(["=", "+", "-", "@", "\t", "\r"]);

function neutralizeCell(cell: string): string {
  if (cell.length > 0 && DDE_TRIGGER_CHARS.has(cell[0])) {
    return `'${cell}`;
  }
  if (cell.length > 1 && cell[0] === "\"" && DDE_TRIGGER_CHARS.has(cell[1])) {
    return `"'${cell.slice(1)}`;
  }
  return cell;
}

export function neutralizeCsvTsvText(raw: string, filename: string): string {
  if (!/\.(csv|tsv)$/i.test(filename)) return raw;
  const delim = /\.tsv$/i.test(filename) ? "\t" : ",";
  return raw
    .split("\n")
    .map((line) => line.split(delim).map(neutralizeCell).join(delim))
    .join("\n");
}

function readFileAsDataUrl(file: File): Promise<string | null> {
  if (typeof FileReader === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export async function readSelectedChatFiles(
  files: File[]
): Promise<{ names: string[]; snippets: Record<string, string>; binaryFiles: File[] }> {
  const names = files.map((file) => file.name);
  const snippets: Record<string, string> = {};
  const binaryFiles: File[] = [];

  await Promise.all(
    files.map(async (file) => {
      if (CAS_SUPPORTED_EXT_RE.test(file.name)) {
        binaryFiles.push(file);
      }
      if (IMAGE_PREVIEW_EXT_RE.test(file.name) && !/\.svg$/i.test(file.name) && file.size <= MAX_IMAGE_DATA_URL_BYTES) {
        const dataUrl = await readFileAsDataUrl(file);
        if (dataUrl) snippets[file.name] = `${IMAGE_DATA_URL_SNIPPET_PREFIX}${dataUrl}`;
      }
      if (!TEXT_READABLE_EXT_RE.test(file.name) || typeof file.text !== "function") return;
      try {
        const rawText = await file.text();
        if (rawText.trim()) {
          const safeText = neutralizeCsvTsvText(rawText, file.name);
          snippets[file.name] = safeText.slice(0, MAX_TEXT_SNIPPET_CHARS);
        }
      } catch {
        // Ignore unreadable text slice while preserving filename and binary handle
      }
    })
  );
  return { names, snippets, binaryFiles };
}
