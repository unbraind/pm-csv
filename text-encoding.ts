/** Decode CSV files without replacing or losing a letter. */

/** Characters of Windows-1252 at 0x80 to 0x9F, where Latin-1 has only control codes. The five free places stay as they are. */
const WINDOWS_1252 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";

/** The bytes of a file do not fit the encoding it is read with. */
export class EncodingError extends Error {
  /** Say how to import the file; Excel writes such files unless "CSV UTF-8" is chosen. */
  constructor(encoding: string) {
    super(encoding.startsWith("utf-8") || encoding === "utf8"
      ? "The file is not UTF-8 text. Save it as UTF-8 (in Excel: \"CSV UTF-8\"), or name its encoding: --encoding latin1 for older Excel and Windows files, --encoding utf16le for \"Unicode text\"."
      : `The file is not ${encoding} text. Name its real encoding with --encoding, or save it as UTF-8.`);
  }
}

/**
 * A decoder for the parts of one file; the call without bytes ends the file. `latin1` means Windows-1252, as in web
 * browsers, because that is what Excel and other Windows programs write. It has an own table, because `TextDecoder` of
 * Node before 22.23 reads 0x80 to 0x9F as control codes. A byte order mark stays in the text.
 *
 * @throws EncodingError for bytes that do not fit, instead of putting U+FFFD in their place.
 */
export function textDecoder(encoding: string): (bytes?: Uint8Array) => string {
  if (encoding === "latin1") {
    return (bytes = new Uint8Array()) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1")
      .replace(/[\x80-\x9f]/g, (code) => WINDOWS_1252[code.charCodeAt(0) - 0x80]);
  }
  const decoder = new TextDecoder(encoding === "utf16le" ? "utf-16le" : "utf-8", { fatal: true, ignoreBOM: true });
  return (bytes) => {
    try { return bytes === undefined ? decoder.decode() : decoder.decode(bytes, { stream: true }); }
    catch { throw new EncodingError(encoding); }
  };
}

/** Decode a file that is read in one piece, and refuse it when its last letter is cut off. */
export function decodeText(bytes: Uint8Array, encoding = "utf-8"): string {
  const decode = textDecoder(encoding);
  return decode(bytes) + decode();
}
