import { createHash } from 'node:crypto';

const LOG_2 = Math.log(2);

export class EncodedBloomFilter {
  constructor({ capacity, falsePositiveRate = 0.001, bitCount, hashCount, encodedBits }) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new TypeError('Bloom filter capacity must be a positive integer');
    }
    if (!(falsePositiveRate > 0 && falsePositiveRate < 1)) {
      throw new TypeError('Bloom filter false-positive rate must be between zero and one');
    }
    this.capacity = capacity;
    this.falsePositiveRate = falsePositiveRate;
    this.bitCount = bitCount ?? Math.ceil(
      (-capacity * Math.log(falsePositiveRate)) / (LOG_2 ** 2),
    );
    this.hashCount = hashCount ?? Math.max(1, Math.round((this.bitCount / capacity) * LOG_2));
    this.bits = encodedBits ? Buffer.from(encodedBits, 'base64') : Buffer.alloc(Math.ceil(this.bitCount / 8));
    if (this.bits.length !== Math.ceil(this.bitCount / 8)) {
      throw new TypeError('Bloom filter encoding has an invalid bit array');
    }
  }

  indexes(value) {
    const normalized = String(value).trim().toLowerCase();
    const digest = createHash('sha256').update(normalized).digest();
    const first = digest.readBigUInt64BE(0);
    const step = digest.readBigUInt64BE(8) | 1n;
    const modulus = BigInt(this.bitCount);
    return Array.from({ length: this.hashCount }, (_, index) =>
      Number((first + BigInt(index) * step) % modulus),
    );
  }

  add(value) {
    for (const index of this.indexes(value)) {
      const byteIndex = Math.floor(index / 8);
      this.bits[byteIndex] |= 1 << (index % 8);
    }
  }

  mightContain(value) {
    return this.indexes(value).every((index) => {
      const byteIndex = Math.floor(index / 8);
      return (this.bits[byteIndex] & (1 << (index % 8))) !== 0;
    });
  }

  encode() {
    return JSON.stringify({
      version: 1,
      capacity: this.capacity,
      falsePositiveRate: this.falsePositiveRate,
      bitCount: this.bitCount,
      hashCount: this.hashCount,
      bits: this.bits.toString('base64'),
    });
  }

  static decode(encoded) {
    const snapshot = JSON.parse(encoded);
    if (snapshot.version !== 1 || typeof snapshot.bits !== 'string') {
      throw new TypeError('Bloom filter encoding is unsupported');
    }
    return new EncodedBloomFilter({
      capacity: snapshot.capacity,
      falsePositiveRate: snapshot.falsePositiveRate,
      bitCount: snapshot.bitCount,
      hashCount: snapshot.hashCount,
      encodedBits: snapshot.bits,
    });
  }
}
