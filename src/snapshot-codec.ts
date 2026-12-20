import { gunzipSync, gzipSync } from 'node:zlib';

export const MAX_STORED_SNAPSHOT_BYTES = 256 * 1024;
const GZIP_ENCODING = 'gzip-base64' as const;

type CompressedSnapshot = { encoding: typeof GZIP_ENCODING; data: string; origin?: string };

export function encodeSnapshot(snapshot: object): CompressedSnapshot {
  return {
    encoding: GZIP_ENCODING,
    data: gzipSync(Buffer.from(JSON.stringify(snapshot))).toString('base64'),
    ...('origin' in snapshot && typeof snapshot.origin === 'string'
      ? { origin: snapshot.origin }
      : {}),
  };
}

export function decodeSnapshot(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('encoding' in value) || !('data' in value)) {
    return value;
  }
  const encoded = value as Partial<CompressedSnapshot>;
  if (encoded.encoding !== GZIP_ENCODING || typeof encoded.data !== 'string') return value;
  return JSON.parse(gunzipSync(Buffer.from(encoded.data, 'base64')).toString('utf8')) as unknown;
}

export function storedSnapshotByteSize(snapshot: object): number {
  return Buffer.byteLength(encodeSnapshot(snapshot).data, 'utf8');
}
