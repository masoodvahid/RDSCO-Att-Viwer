'use strict';
/**
 * Decodes text files written by attendance software and Excel.
 * UTF-16 is detected by BOM / NUL bytes; anything that is not valid UTF-8 is read as
 * Windows-1256, which is what Excel uses for "CSV" on Persian/Arabic Windows.
 */
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2, buf.length - (buf.length % 2)));
    return body.swap16().toString('utf16le');
  }
  if (buf.length > 3 && buf[1] === 0 && buf[3] === 0) return buf.toString('utf16le');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf); // also strips the UTF-8 BOM
  } catch {
    return new TextDecoder('windows-1256').decode(buf);
  }
}

module.exports = { decodeText };
