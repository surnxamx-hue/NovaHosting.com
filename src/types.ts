export interface User {
  id: number;
  email: string;
  full_name: string;
  status?: string;
  roles: string[];
  two_factor_enabled?: number;
  credit_balance_thb?: number;
  created_at?: string;
}

export interface HostingPlan {
  id: number;
  slug: string;
  name: string;
  tagline: string;
  tier_type: 'free' | 'premium';
  disk_mb: number;
  bandwidth_mb: number;
  max_websites: number;
  max_databases: number;
  max_domains: number;
  max_subdomains: number;
  monthly_price_thb: number;
  annual_price_thb: number;
  php_version: string;
}

export interface HostingAccount {
  id: number;
  account_code: string;
  user_id: number;
  plan_id: number;
  node_id: number;
  system_username: string;
  primary_domain: string;
  status: 'provisioning' | 'active' | 'suspended' | 'expired' | 'failed' | 'deleted';
  disk_used_mb: number;
  bandwidth_used_mb: number;
  ftp_host: string;
  ftp_username: string;
  ftp_port: number;
  expires_at: string;
  created_at: string;
  plan_name: string;
  plan_slug: string;
  tier_type: 'free' | 'premium';
  quota_disk_mb: number;
  quota_bandwidth_mb: number;
  max_websites: number;
  max_databases: number;
  max_domains: number;
  max_subdomains: number;
  monthly_price_thb: number;
  node_code: string;
  node_name: string;
  node_region: string;
  node_ip: string;
  node_status: string;
}

export interface WebsiteItem {
  id: number;
  account_id: number;
  account_code: string;
  node_code: string;
  domain_name: string;
  document_root: string;
  php_version: string;
  ssl_enabled: number;
  force_https: number;
  status: string;
  created_at: string;
}

export interface DomainItem {
  id: number;
  account_id: number | null;
  domain_name: string;
  domain_type: 'external' | 'registered' | 'subdomain';
  role: 'primary' | 'addon' | 'subdomain';
  status: string;
  redirect_url: string | null;
  txt_host?: string;
  txt_value?: string;
  txt_verified?: number;
  expires_at: string | null;
  created_at: string;
}

export interface DnsRecordItem {
  id: number;
  domain_id: number;
  cloudflare_record_id: string | null;
  record_type: string;
  name: string;
  content: string;
  ttl: number;
  priority: number | null;
  proxied: number;
  sync_status: string;
  updated_at: string;
}

export interface ServerNodeItem {
  id: number;
  node_code: string;
  name: string;
  hostname: string;
  ip_address: string;
  region: string;
  os_name: string;
  web_server: string;
  status: 'online' | 'offline' | 'degraded' | 'maintenance' | 'pending';
  maintenance_mode: number;
  total_disk_mb: number;
  used_disk_mb: number;
  total_ram_mb: number;
  used_ram_mb: number;
  vram_mb?: number;
  used_vram_mb?: number;
  max_accounts: number;
  active_accounts: number;
  cpu_usage_pct: number;
  bandwidth_mbps: number;
  uptime_seconds: number;
  weight: number;
  is_local_host: number;
  agent_credential_configured?: boolean;
  agent_credential_rotation_pending?: boolean;
  last_heartbeat_at: string;
  websiteCount?: number;
  latestHeartbeat?: {
    apache_status: string;
    nginx_status: string;
    mysql_status: string;
    php_fpm_status: string;
  };
  metricsHistory?: Array<{
    cpu_pct: number;
    ram_pct: number;
    disk_pct: number;
    network_mbps?: number;
    disk_io_mbps?: number;
    recorded_at: string;
  }>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
}

export interface StoragePoolSummary {
  totalClusterDiskMb: number;
  usedClusterDiskMb: number;
  availableClusterDiskMb: number;
  totalClusterRamMb: number;
  usedClusterRamMb: number;
  availableClusterRamMb: number;
  totalClusterVramMb: number;
  usedClusterVramMb: number;
  availableClusterVramMb: number;
  onlineNodesCount: number;
  nodes: Array<{
    id: number;
    node_code: string;
    name: string;
    region: string;
    status: string;
    total_disk_mb: number;
    used_disk_mb: number;
    free_disk_mb: number;
    total_ram_mb: number;
    used_ram_mb: number;
    vram_mb: number;
    used_vram_mb: number;
  }>;
}


