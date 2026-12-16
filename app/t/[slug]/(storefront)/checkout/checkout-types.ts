export interface DeliveryZoneItem {
  id: string;
  name: string;
  description: string | null;
  center_lat: number | null;
  center_lng: number | null;
  radius_km: number;
  rate_primary: number;
  estimated_time: string;
}

export interface CheckoutStoreOption {
  id: string;
  name: string;
  address: string;
  is_default: boolean;
}
