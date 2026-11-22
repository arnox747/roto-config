//
// USB Firmware File (UF2) parser.
//
// Every 512-byte block must carry the UF2 magic, be in block order,
// and the block count must match totalBlocks.
//

const CHUNK_SIZE = 512;
const MAGIC0 = 0x0A324655;
const MAGIC1 = 0x9E5D5157;
const MAGIC2 = 0x0AB16F30;

export function bytesToUint32(bytes) {
    return (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
}

export function uint32ToBytes(n) {
    return [n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF];
}

export function blockFloor(v, round) {
    return Math.floor(v / round) * round;
}

export function blockCeil(v, round) {
    return Math.ceil(v / round) * round;
}

function parseChunk(chunk, idx) {
    if (chunk.length !== CHUNK_SIZE)
        throw new Error(`Invalid chunk ${idx}: bad size`);

    const magic0 = bytesToUint32(chunk.subarray(0, 4));
    const magic1 = bytesToUint32(chunk.subarray(4, 8));
    const finalMagic = bytesToUint32(chunk.subarray(508, 512));
    if (magic0 !== MAGIC0 || magic1 !== MAGIC1 || finalMagic !== MAGIC2)
        throw new Error(`Invalid chunk ${idx}: bad magic`);

    const blockNumber = bytesToUint32(chunk.subarray(20, 24));
    if (blockNumber !== idx)
        throw new Error(`Invalid chunk ${idx}: block number ${blockNumber} out of order`);

    const payloadSize = bytesToUint32(chunk.subarray(16, 20));
    if (payloadSize > 256)
        throw new Error(`Invalid chunk ${idx}: payload too large`);

    return {
        loadAddress: bytesToUint32(chunk.subarray(12, 16)),
        chunkPayloadSize: payloadSize,
        payload: chunk.slice(32, 32 + payloadSize),
    };
}

export function makeUf2File(data) {
    if (data.length === 0)
        throw new Error('No chunks read');
    if (data.length % CHUNK_SIZE !== 0)
        throw new Error('File truncated: not a whole number of 512-byte blocks');

    const chunks = [];
    for (let i = 0; i < data.length; i += CHUNK_SIZE)
        chunks.push(parseChunk(data.subarray(i, i + CHUNK_SIZE), chunks.length));

    const totalBlocks = bytesToUint32(data.subarray(24, 28));
    if (chunks.length !== totalBlocks)
        throw new Error(`File truncated: ${chunks.length} blocks, header says ${totalBlocks}`);

    return {
        chunks,
        firmwareStart: () => chunks[0].loadAddress,
        firmwareSize: () => chunks.reduce((acc, c) => acc + c.chunkPayloadSize, 0),
    };
}
