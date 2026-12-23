/**
 * Phase 12 — shared path validation surface for File API security.
 * Re-exports canonical implementations so routes and tests can import from one place.
 */
export {
  resolveSafeTenantPath,
  validateUploadFile,
  validateZipExpansion,
} from '../../lib/security';

export {
  assertSafeTenantAccountCode,
  normalizeRelativeStoragePath,
  tenantObjectKey,
  tenantFolderPrefix,
  systemObjectKey,
} from '../object-storage';
