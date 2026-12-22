// The id the claude.ai artefact « Cockpit » gives a meeting taken from Outlook: « ev- » and the
// FNV-1a 64 hash of the event id's UTF-8 bytes, in 16 hex digits (reunionIdDepuisEvenement in the
// artefact). The recording chain writes its fiche into reunions/<this id>.

const OFFSET_BASIS = 0xcbf29ce484222325n;
const PRIME = 0x100000001b3n;
const MASK_64 = (1n << 64n) - 1n;

/** The UTF-8 bytes of `text`, as TextEncoder gives them (a lone surrogate becomes U+FFFD). */
export function utf8Bytes(text) {
  const bytes = [];
  for (const char of String(text)) {
    let code = char.codePointAt(0);
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return bytes;
}

/** FNV-1a 64 of the UTF-8 bytes of `text`, as 16 lowercase hex digits. */
export function fnv1a64Hex(text) {
  let hash = OFFSET_BASIS;
  for (const byte of utf8Bytes(text)) hash = ((hash ^ BigInt(byte)) * PRIME) & MASK_64;
  return hash.toString(16).padStart(16, "0");
}

/** The artefact's meeting id of an Outlook event id. */
export const meetingIdOf = (outlookId) => `ev-${fnv1a64Hex(outlookId)}`;
