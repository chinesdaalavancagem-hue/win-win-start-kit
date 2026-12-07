import type { Database } from "@/integrations/supabase/types";

// Matches drizzle/migrations/0015_device_access.sql in external deployments.
// This extends types only; it never creates tables or changes authorization.
type DeviceRow = {
  id: string;
  user_id: string;
  device_type: "desktop" | "mobile";
  token_hash: string;
  user_agent: string;
  status: "pending" | "approved" | "revoked";
  created_at: string;
  last_seen_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
};
export type DeviceDatabase = Database & {
  public: {
    Tables: {
      device_access: {
        Row: DeviceRow;
        Insert: Pick<DeviceRow, "user_id" | "device_type" | "token_hash"> & Partial<DeviceRow>;
        Update: Partial<DeviceRow>;
        Relationships: [];
      };
    };
    Functions: {
      approve_device_access: {
        Args: { p_device_id: string; p_admin_id: string };
        Returns: boolean;
      };
    };
  };
};