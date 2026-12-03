import assert from 'node:assert/strict';
import test from 'node:test';
import {
  copyTenantPath,
  listTenantDirectory,
  tenantObjectKey,
  type ObjectBucketBinding,
  type StoredObject,
} from './object-storage';

class MemoryBucket implements ObjectBucketBinding {
  private readonly objects = new Map<
    string,
    { value: Buffer; uploaded: Date; customMetadata?: Record<string, string>; contentType?: string }
  >();

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> },
  ): Promise<void> {
    let data: Buffer;
    if (typeof value === 'string') data = Buffer.from(value);
    else if (value instanceof ArrayBuffer) data = Buffer.from(value);
    else data = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    this.objects.set(key, {
      value: Buffer.from(data),
      uploaded: new Date(),
      customMetadata: options?.customMetadata,
      contentType: options?.httpMetadata?.contentType,
    });
  }

  async get(key: string): Promise<StoredObject | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const value = stored.value;
    return {
      key,
      size: value.byteLength,
      uploaded: stored.uploaded,
      customMetadata: stored.customMetadata,
      httpMetadata: { contentType: stored.contentType },
      async arrayBuffer() {
        return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
      },
      async text() {
        return value.toString('utf8');
      },
    };
  }

  async head(key: string): Promise<Pick<StoredObject, 'key' | 'size' | 'uploaded' | 'customMetadata'> | null> {
    const stored = this.objects.get(key);
    return stored
      ? { key, size: stored.value.byteLength, uploaded: stored.uploaded, customMetadata: stored.customMetadata }
      : null;
  }

  async list(options: {
    prefix: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
    include?: Array<'httpMetadata' | 'customMetadata'>;
  }) {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(options.prefix)).sort();
    const children = new Map<string, (typeof this.objects extends Map<string, infer T> ? T : never)>();
    const prefixes = new Set<string>();
    for (const key of keys) {
      const remainder = key.slice(options.prefix.length);
      const delimiterIndex = options.delimiter ? remainder.indexOf(options.delimiter) : -1;
      if (delimiterIndex >= 0) {
        prefixes.add(`${options.prefix}${remainder.slice(0, delimiterIndex + 1)}`);
      } else {
        children.set(key, this.objects.get(key)!);
      }
    }
    const limit = options.limit || 1000;
    const offset = Number(options.cursor || 0);
    const page = [...children.entries()].slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    return {
      objects: page.map(([key, object]) => ({
        key,
        size: object.value.byteLength,
        uploaded: object.uploaded,
        ...(options.include?.includes('customMetadata') ? { customMetadata: object.customMetadata } : {}),
      })),
      delimitedPrefixes: [...prefixes],
      truncated: nextOffset < children.size,
      cursor: nextOffset < children.size ? String(nextOffset) : undefined,
    };
  }

  async delete(keys: string | string[]): Promise<void> {
    for (const key of typeof keys === 'string' ? [keys] : keys) this.objects.delete(key);
  }
}

test('lists direct object-storage children and reports stored file permissions', async () => {
  const bucket = new MemoryBucket();
  await bucket.put(tenantObjectKey('acct-1', 'index.html'), '<h1>Hi</h1>', {
    customMetadata: { permissions: '640' },
  });
  await bucket.put(tenantObjectKey('acct-1', 'assets/logo.svg'), '<svg/>');
  await bucket.put(tenantObjectKey('acct-1', 'assets/icons/home.svg'), '<svg/>');

  const directory = await listTenantDirectory(bucket, 'acct-1', '');
  assert.equal(directory.exists, true);
  assert.deepEqual(
    directory.entries.map(({ name, type, permissions }) => ({ name, type, permissions })),
    [
      { name: 'assets', type: 'directory', permissions: '755' },
      { name: 'index.html', type: 'file', permissions: '640' },
    ],
  );
});

test('moves a file within its tenant and rejects traversal and recursive copies', async () => {
  const bucket = new MemoryBucket();
  await bucket.put(tenantObjectKey('acct-1', 'index.html'), '<h1>Hi</h1>');

  const moved = await copyTenantPath(bucket, 'acct-1', 'index.html', 'renamed.html', true);
  assert.deepEqual(moved, { found: true, isFile: true, size: 11 });
  assert.equal(await bucket.get(tenantObjectKey('acct-1', 'index.html')), null);
  assert.equal(await (await bucket.get(tenantObjectKey('acct-1', 'renamed.html')))?.text(), '<h1>Hi</h1>');
  assert.throws(() => tenantObjectKey('acct-1', '../outside'), /Path traversal/);

  await bucket.put(tenantObjectKey('acct-1', 'folder/file.txt'), 'content');
  await assert.rejects(copyTenantPath(bucket, 'acct-1', 'folder', 'folder/child'));
});
