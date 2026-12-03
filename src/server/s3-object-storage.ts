import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type {
  DeleteObjectsCommandInput,
  GetObjectCommandInput,
  HeadObjectCommandInput,
  ListObjectsV2CommandInput,
  PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import type { ObjectBucketBinding, StoredObject } from './object-storage';

interface S3ObjectMetadata {
  contentLength?: number;
  lastModified?: Date;
  metadata?: Record<string, string>;
  contentType?: string;
}

interface S3CompatibleClient {
  putObject(input: PutObjectCommandInput): Promise<void>;
  getObject(input: GetObjectCommandInput): Promise<(S3ObjectMetadata & { body: Uint8Array }) | null>;
  headObject(input: HeadObjectCommandInput): Promise<S3ObjectMetadata | null>;
  listObjects(input: ListObjectsV2CommandInput): Promise<{
    objects: Array<{ key: string; size: number; lastModified: Date }>;
    prefixes: string[];
    truncated: boolean;
    nextCursor?: string;
  }>;
  deleteObjects(input: DeleteObjectsCommandInput): Promise<void>;
}

export interface SupabaseStorageConfig {
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

function requiredConfig(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`Missing required Supabase S3 configuration: ${name}`);
  return value.trim();
}

function isMissingObjectError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return candidate.name === 'NoSuchKey'
    || candidate.name === 'NotFound'
    || candidate.$metadata?.httpStatusCode === 404;
}

function toUint8Array(value: string | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

function toStoredObject(key: string, metadata: S3ObjectMetadata, value: Uint8Array): StoredObject {
  const uploaded = metadata.lastModified ?? new Date(0);
  return {
    key,
    size: metadata.contentLength ?? value.byteLength,
    uploaded,
    customMetadata: metadata.metadata,
    httpMetadata: { contentType: metadata.contentType },
    async arrayBuffer() {
      return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
    },
    async text() {
      return new TextDecoder().decode(value);
    },
  };
}

export function createS3ObjectBucketBinding(
  bucket: string,
  client: S3CompatibleClient,
): ObjectBucketBinding {
  return {
    async put(key, value, options) {
      await client.putObject({
        Bucket: bucket,
        Key: key,
        Body: toUint8Array(value),
        ContentType: options?.httpMetadata?.contentType,
        Metadata: options?.customMetadata,
      });
    },

    async get(key) {
      let object: (S3ObjectMetadata & { body: Uint8Array }) | null;
      try {
        object = await client.getObject({ Bucket: bucket, Key: key });
      } catch (error) {
        if (isMissingObjectError(error)) return null;
        throw error;
      }
      return object ? toStoredObject(key, object, object.body) : null;
    },

    async head(key) {
      let object: S3ObjectMetadata | null;
      try {
        object = await client.headObject({ Bucket: bucket, Key: key });
      } catch (error) {
        if (isMissingObjectError(error)) return null;
        throw error;
      }
      if (!object) return null;
      return {
        key,
        size: object.contentLength ?? 0,
        uploaded: object.lastModified ?? new Date(0),
        customMetadata: object.metadata,
      };
    },

    async list(options) {
      const page = await client.listObjects({
        Bucket: bucket,
        Prefix: options.prefix,
        Delimiter: options.delimiter,
        ContinuationToken: options.cursor,
        MaxKeys: options.limit,
      });
      if (page.truncated && !page.nextCursor) {
        throw new Error('Supabase S3 object listing was truncated without a continuation token.');
      }
      const objects: Array<{
        key: string;
        size: number;
        lastModified: Date;
        customMetadata?: Record<string, string>;
      }> = options.include?.includes('customMetadata')
        ? await Promise.all(page.objects.map(async (object) => ({
          ...object,
          customMetadata: (await client.headObject({ Bucket: bucket, Key: object.key }))?.metadata,
        })))
        : page.objects;
      return {
        objects: objects.map((object) => ({
          key: object.key,
          size: object.size,
          uploaded: object.lastModified,
          ...('customMetadata' in object ? { customMetadata: object.customMetadata } : {}),
        })),
        delimitedPrefixes: page.prefixes,
        truncated: page.truncated,
        cursor: page.nextCursor,
      };
    },

    async delete(keys) {
      const keyList = typeof keys === 'string' ? [keys] : keys;
      if (keyList.length === 0) return;
      for (let offset = 0; offset < keyList.length; offset += 1000) {
        await client.deleteObjects({
          Bucket: bucket,
          Delete: { Objects: keyList.slice(offset, offset + 1000).map((Key) => ({ Key })) },
        });
      }
    },
  };
}

export function createSupabaseStorageBinding(config: SupabaseStorageConfig): ObjectBucketBinding {
  const endpoint = requiredConfig(config.endpoint, 'SUPABASE_S3_ENDPOINT');
  const region = requiredConfig(config.region, 'SUPABASE_S3_REGION');
  const bucket = requiredConfig(config.bucket, 'SUPABASE_S3_BUCKET');
  const accessKeyId = requiredConfig(config.accessKeyId, 'SUPABASE_S3_ACCESS_KEY_ID');
  const secretAccessKey = requiredConfig(config.secretAccessKey, 'SUPABASE_S3_SECRET_ACCESS_KEY');
  const parsedEndpoint = new URL(endpoint);
  if (parsedEndpoint.protocol !== 'https:') {
    throw new Error('Supabase S3 endpoint must use HTTPS.');
  }

  const s3 = new S3Client({
    endpoint,
    region,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  const client: S3CompatibleClient = {
    async putObject(input) {
      await s3.send(new PutObjectCommand(input));
    },
    async getObject(input) {
      const result = await s3.send(new GetObjectCommand(input));
      if (!result.Body) throw new Error('Supabase S3 returned an object without a body.');
      return {
        body: await result.Body.transformToByteArray(),
        contentLength: result.ContentLength,
        lastModified: result.LastModified,
        metadata: result.Metadata,
        contentType: result.ContentType,
      };
    },
    async headObject(input) {
      const result = await s3.send(new HeadObjectCommand(input));
      return {
        contentLength: result.ContentLength,
        lastModified: result.LastModified,
        metadata: result.Metadata,
        contentType: result.ContentType,
      };
    },
    async listObjects(input) {
      const result = await s3.send(new ListObjectsV2Command(input));
      return {
        objects: (result.Contents ?? []).flatMap((object) => (
          object.Key === undefined
            ? []
            : [{
              key: object.Key,
              size: object.Size ?? 0,
              lastModified: object.LastModified ?? new Date(0),
            }]
        )),
        prefixes: (result.CommonPrefixes ?? []).flatMap((prefix) => (
          prefix.Prefix === undefined ? [] : [prefix.Prefix]
        )),
        truncated: result.IsTruncated ?? false,
        nextCursor: result.NextContinuationToken,
      };
    },
    async deleteObjects(input) {
      const result = await s3.send(new DeleteObjectsCommand(input));
      if (result.Errors?.length) {
        const failures = result.Errors.map((failure) => `${failure.Key ?? '(unknown key)'}: ${failure.Message ?? failure.Code ?? 'delete failed'}`);
        throw new Error(`Supabase S3 delete failed: ${failures.join('; ')}`);
      }
    },
  };
  return createS3ObjectBucketBinding(bucket, client);
}

export function createOptionalSupabaseStorageBinding(
  config: SupabaseStorageConfig,
): ObjectBucketBinding | null {
  const accessKeyId = config.accessKeyId?.trim();
  const secretAccessKey = config.secretAccessKey?.trim();
  if (!accessKeyId && !secretAccessKey) return null;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('Both Supabase S3 access key and secret key must be configured.');
  }
  return createSupabaseStorageBinding({ ...config, accessKeyId, secretAccessKey });
}
