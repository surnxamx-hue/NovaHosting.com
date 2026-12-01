export interface User {
  id: number;
  email: string;
  full_name: string;
  status?: string;
  roles: string[];
  email_verified?: boolean;
  two_factor_enabled?: boolean;
  credit_balance_thb?: number | string;
}

export interface StoragePoolSummary {
  totalClusterDiskMb: number;
  usedClusterDiskMb: number;
  availableClusterDiskMb: number;
  totalClusterRamMb: number;
  usedClusterRamMb: number;
  availableClusterRamMb: number;
  totalClusterVramMb?: number;
  usedClusterVramMb?: number;
  availableClusterVramMb?: number;
  onlineNodesCount: number;
  nodes?: Array<Record<string, unknown>>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
}

export interface HostingPlan {
  id: number;
  slug: string;
  name: string;
  monthly_price_thb: number | string;
  annual_price_thb: number | string;
  disk_mb: number;
  bandwidth_mb: number;
  is_active?: boolean;
}

export interface HostingAccount {
  id: number;
  account_code: string;
  primary_domain: string;
  status: string;
  plan_name?: string;
  node_code?: string;
}
