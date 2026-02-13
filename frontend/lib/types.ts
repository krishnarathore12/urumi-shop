export interface Store {
  id: string;
  name: string;
  status: "PROVISIONING" | "READY" | "FAILED";
  url?: string;
  admin_user?: string;
  admin_password?: string;
  created_at?: string;
  provisioned_at?: string;
  failure_reason?: string;
  user_id?: string;
}

export interface AuditLogEntry {
  id: string;
  user_id: string;
  action: string;
  store_id?: string;
  store_name?: string;
  detail?: string;
  created_at?: string;
}
