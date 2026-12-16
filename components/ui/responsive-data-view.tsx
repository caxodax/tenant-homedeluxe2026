import React from 'react';
import { cn } from '@/lib/utils';

export interface ResponsiveDataViewProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string;
  renderDesktop: () => React.ReactNode;
  renderMobileCard: (item: T, index: number) => React.ReactNode;
  emptyState?: React.ReactNode;
  mobileFooter?: React.ReactNode;
  desktopClassName?: string;
  mobileClassName?: string;
  breakpoint?: 'md' | 'lg';
}

export function ResponsiveDataView<T>({
  items,
  getKey,
  renderDesktop,
  renderMobileCard,
  emptyState,
  mobileFooter,
  desktopClassName,
  mobileClassName,
  breakpoint = 'lg',
}: ResponsiveDataViewProps<T>) {
  if (items.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  const desktopVis = breakpoint === 'md' ? 'hidden md:block' : 'hidden lg:block';
  const mobileVis = breakpoint === 'md' ? 'md:hidden space-y-3' : 'lg:hidden space-y-3';

  return (
    <>
      <div className={cn(desktopVis, desktopClassName)}>{renderDesktop()}</div>
      <div className={cn(mobileVis, mobileClassName)}>
        {items.map((item, idx) => (
          <React.Fragment key={getKey(item, idx)}>
            {renderMobileCard(item, idx)}
          </React.Fragment>
        ))}
        {mobileFooter}
      </div>
    </>
  );
}
