'use client';

import * as React from 'react';
import { Switch as SwitchPrimitive } from '@base-ui/react/switch';

import { cn } from '@/lib/utils';

/** ON/OFF の切り替え。ラベルは aria-label / aria-labelledby で付ける */
function Switch({
  className,
  size = 'default',
  ...props
}: SwitchPrimitive.Root.Props & { size?: 'default' | 'sm' }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        'group/switch relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full bg-input transition-colors duration-[130ms] ease-[cubic-bezier(0.4,0,0.2,1)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[checked]:bg-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[size=sm]:h-5 data-[size=sm]:w-[34px]',
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none size-4 translate-x-[3px] rounded-full bg-background shadow-sm transition-transform duration-[130ms] ease-[cubic-bezier(0.4,0,0.2,1)] group-data-[size=sm]/switch:size-3.5 data-[checked]:translate-x-[21px] group-data-[size=sm]/switch:data-[checked]:translate-x-[17px]"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
