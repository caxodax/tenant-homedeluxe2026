'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';

export interface PosStaffSummary {
  full_name: string;
  role: string;
}

export interface PosBrandInfo {
  business_name: string;
  store_id?: string | null;
  logo_url?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
  accent_color?: string | null;
  staff?: PosStaffSummary | null;
  setStaff?: (staff: PosStaffSummary | null) => void;
}

const PosBrandContext = createContext<PosBrandInfo | null>(null);

export function PosBrandProvider({
  initialBrand,
  children,
}: {
  initialBrand: PosBrandInfo;
  children: React.ReactNode;
}) {
  const [staff, setStaff] = useState<PosStaffSummary | null>(initialBrand.staff ?? null);
  const value = useMemo(
    () => ({
      ...initialBrand,
      staff,
      setStaff,
    }),
    [initialBrand, staff]
  );

  return (
    <PosBrandContext.Provider value={value}>
      {children}
    </PosBrandContext.Provider>
  );
}

export function usePosBrand() {
  return useContext(PosBrandContext);
}
