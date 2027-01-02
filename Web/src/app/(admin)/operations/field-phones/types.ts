export type FieldPhone = {
  id: string;
  device_id: string;
  operator_id: string;
  full_name: string | null;
  phone: string | null;
  role: string | null;
  app_version: string | null;
  runtime_version: string | null;
  pending_count: number;
  unsynced_count: number;
  last_seen_at: string;
  pull_requested_at: string | null;
  last_dump_id: string | null;
  last_dump_at: string | null;
  last_dump_status: string | null;
  last_dump_error: string | null;
  active: boolean;
};

export type FieldPhoneList = {
  active_count: number;
  offline_data_count: number;
  device_count: number;
  devices: FieldPhone[];
};

export type FieldPhoneRecord = {
  id: string;
  entity_type: string;
  local_id: string;
  payload: Record<string, unknown>;
  captured_at: string;
  updated_at: string;
  dump_id: string | null;
};

export type FieldPhoneDetail = {
  device: FieldPhone;
  records: FieldPhoneRecord[];
};
