export interface StoredObject {
  key: string;
  size: number;
  uploaded: Date;
  customMetadata?: Record<string, string>;
  httpMetadata?: {
    contentType?: string;
  };
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface ObjectBucketBinding {
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<unknown>;
  get(key: string): Promise<StoredObject | null>;
  head(key: string): Promise<Pick<StoredObject, 'key' | 'size' | 'uploaded' | 'customMetadata'> | null>;
  list(options: {
    prefix: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
    include?: Array<'httpMetadata' | 'customMetadata'>;
  }): Promise<{
    objects: Array<Pick<StoredObject, 'key' | 'size' | 'uploaded' | 'customMetadata'>>;
    delimitedPrefixes: string[];
    truncated: boolean;
    cursor?: string;
  }>;
  delete(keys: string | string[]): Promise<void>;
}

let bucketBinding: ObjectBucketBinding | null = null;

export function configureObjectBucket(binding: ObjectBucketBinding | null): void {
  bucketBinding = binding;
}

export function getObjectBucket(): ObjectBucketBinding | null {
  return bucketBinding;
}

/** Tenant account codes used as storage key segments must be simple identifiers. */
export function assertSafeTenantAccountCode(accountCode: string): string {
  const code = String(accountCode ?? '').trim();
  if (!code || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(code)) {
    throw new Error('Invalid tenant account code for storage key.');
  }
  return code;
}

/**
 * Normalize a user-supplied relative path for object-storage keys.
 * Rejects null bytes, absolute paths, Windows drive letters, and `..` segments.
 */
export function normalizeRelativeStoragePath(relativePath = ''): string {
  if (relativePath.includes('\0')) {
    throw new Error('Invalid null byte in path.');
  }
  const normalized = relativePath.replaceAll('\\', '/').replace(/^\/+/, '');
  if (/^[a-zA-Z]:/.test(normalized)) {
    throw new Error('Absolute Windows paths are not allowed.');
  }
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) {
    throw new Error('Path traversal is not allowed.');
  }
  return parts.join('/');
}

export function tenantObjectKey(accountCode: string, relativePath = ''): string {
  const code = assertSafeTenantAccountCode(accountCode);
  const normalized = normalizeRelativeStoragePath(relativePath);
  return normalized
    ? `tenants/${code}/public_html/${normalized}`
    : `tenants/${code}/public_html/`;
}

export function systemObjectKey(relativePath: string): string {
  const normalized = normalizeRelativeStoragePath(relativePath);
  return normalized ? `system/${normalized}` : 'system/';
}

export function tenantFolderPrefix(accountCode: string, relativePath = ''): string {
  const key = tenantObjectKey(accountCode, relativePath);
  return key.endsWith('/') ? key : `${key}/`;
}

export async function listAllObjects(
  bucket: ObjectBucketBinding,
  prefix: string,
  delimiter?: string,
  include?: Array<'httpMetadata' | 'customMetadata'>,
): Promise<{
  objects: Array<Pick<StoredObject, 'key' | 'size' | 'uploaded' | 'customMetadata'>>;
  delimitedPrefixes: string[];
}> {
  const objects: Array<Pick<StoredObject, 'key' | 'size' | 'uploaded' | 'customMetadata'>> = [];
  const delimitedPrefixes = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, delimiter, cursor, limit: 1000, include });
    objects.push(...page.objects);
    for (const delimitedPrefix of page.delimitedPrefixes) delimitedPrefixes.add(delimitedPrefix);
    if (!page.truncated) break;
    if (!page.cursor) throw new Error('Object listing was truncated without a continuation cursor.');
    cursor = page.cursor;
  } while (true);

  return { objects, delimitedPrefixes: [...delimitedPrefixes] };
}

export async function listTenantDirectory(
  bucket: ObjectBucketBinding,
  accountCode: string,
  relativePath: string,
): Promise<{
  exists: boolean;
  entries: Array<{
    name: string;
    path: string;
    type: 'directory' | 'file';
    size: number;
    permissions: string;
    modifiedAt: string;
  }>;
}> {
  const prefix = tenantFolderPrefix(accountCode, relativePath);
  const [listing, marker] = await Promise.all([
    listAllObjects(bucket, prefix, '/', ['customMetadata']),
    bucket.head(prefix),
  ]);
  const newestChildTimestamp = listing.objects.reduce(
    (latest, object) => Math.max(latest, object.uploaded.getTime()),
    marker?.uploaded.getTime() || 0,
  );
  const directoryModifiedAt = new Date(newestChildTimestamp).toISOString();
  const entries = [
    ...listing.delimitedPrefixes.map((childPrefix) => {
      const name = childPrefix.slice(prefix.length).replace(/\/$/, '');
      return {
        name,
        path: [relativePath, name].filter(Boolean).join('/'),
        type: 'directory' as const,
        size: 0,
        permissions: '755',
        modifiedAt: directoryModifiedAt,
      };
    }),
    ...listing.objects
      .filter((object) => object.key !== prefix && !object.key.endsWith('/'))
      .map((object) => {
        const name = object.key.slice(prefix.length);
        return {
          name,
          path: [relativePath, name].filter(Boolean).join('/'),
          type: 'file' as const,
          size: object.size,
          permissions: object.customMetadata?.permissions || '644',
          modifiedAt: object.uploaded.toISOString(),
        };
      }),
  ];
  return {
    exists: relativePath === '' || Boolean(marker) || entries.length > 0,
    entries,
  };
}

export async function copyTenantPath(
  bucket: ObjectBucketBinding,
  accountCode: string,
  fromPath: string,
  toPath: string,
  move = false,
): Promise<{ found: boolean; isFile: boolean; size: number }> {
  const sourceKey = tenantObjectKey(accountCode, fromPath);
  const file = await bucket.get(sourceKey);
  const isFile = Boolean(file);
  const sourcePrefix = tenantFolderPrefix(accountCode, fromPath);
  const destinationKey = tenantObjectKey(accountCode, toPath);
  const destinationPrefix = tenantFolderPrefix(accountCode, toPath);
  const sources = file ? [{ key: sourceKey, size: file.size }] : (await listAllObjects(bucket, sourcePrefix)).objects;

  if (!sources.length) return { found: false, isFile, size: 0 };
  if (isFile && sourceKey === destinationKey) throw new Error('Source and destination are the same.');
  if (!isFile && destinationPrefix.startsWith(sourcePrefix)) {
    throw new Error('Cannot copy a directory into itself.');
  }

  for (const source of sources) {
    const object = source.key === sourceKey && file ? file : await bucket.get(source.key);
    if (!object) throw new Error(`Object ${source.key} disappeared during copy.`);
    const targetKey = isFile
      ? destinationKey
      : `${destinationPrefix}${source.key.slice(sourcePrefix.length)}`;
    await bucket.put(targetKey, await object.arrayBuffer(), {
      httpMetadata: object.httpMetadata,
      customMetadata: object.customMetadata,
    });
  }
  if (move) {
    if (isFile) await bucket.delete(sourceKey);
    else await deleteObjectPrefix(bucket, sourcePrefix);
  }
  return { found: true, isFile, size: sources.reduce((total, source) => total + source.size, 0) };
}

export async function deleteObjectPrefix(
  bucket: ObjectBucketBinding,
  prefix: string,
): Promise<void> {
  const { objects } = await listAllObjects(bucket, prefix);
  for (let offset = 0; offset < objects.length; offset += 1000) {
    await bucket.delete(objects.slice(offset, offset + 1000).map((object) => object.key));
  }
}
