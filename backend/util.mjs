//
// Small shared helpers.
//

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

function toHexOctet(n) {
    // 2-digit uppercase hex, no 0x prefix.
    return (n & 0xFF).toString(16).toUpperCase().padStart(2, '0');
}

function toHexString(bytes) {
    let out = '';
    for (const b of bytes) out += toHexOctet(b);
    return out;
}

function toNullPaddedAndTerminatedString(str, len) {
    // UTF-8 encode, keep at most len-1 bytes (never splitting a character),
    // NUL-pad to exactly len bytes.
    const out = new Uint8Array(len);
    let offset = 0;
    for (const ch of str) {
        const encoded = utf8Encoder.encode(ch);
        if (offset + encoded.length > len - 1) break;
        out.set(encoded, offset);
        offset += encoded.length;
    }
    return out;
}

function fromNullPaddedAndTerminatedString(bytes, len) {
    const slice = bytes.subarray(0, len);
    return utf8Decoder.decode(slice).replace(/\0+$/, '');
}

function toDataDebugString(data) {
    // "5A 41  |  Z A " style hex + ascii mirror, for serial log lines.
    let hex = '';
    let ascii = '';
    for (const b of data) {
        hex += toHexOctet(b) + ' ';
        ascii += (b >= 0x20 && b < 0x7F) ? String.fromCharCode(b) : '.';
    }
    return hex.trimEnd() + '  |  ' + ascii;
}

function isWindows() {
    return process.platform === 'win32';
}

export const util = {
    toHexOctet,
    toHexString,
    toNullPaddedAndTerminatedString,
    fromNullPaddedAndTerminatedString,
    toDataDebugString,
    isWindows,
};
