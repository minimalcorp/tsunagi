import * as React from 'react';

import { cn } from '@/lib/utils';

interface SwitchProps extends Omit<React.ComponentProps<'button'>, 'onChange' | 'role'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  size?: 'default' | 'sm';
}

/** ON/OFF の切り替え。ラベルは aria-label / aria-labelledby で付ける */
function Switch({
  checked,
  onCheckedChange,
  size = 'default',
  className,
  disabled,
  ...props
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-size={size}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'group/switch relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full transition-colors duration-[130ms] ease-[cubic-bezier(0.4,0,0.2,1)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[size=sm]:h-5 data-[size=sm]:w-[34px]',
        checked ? 'bg-primary' : 'bg-input',
        className
      )}
      {...props}
    >
      <span
        className={cn(
          'pointer-events-none size-4 rounded-full bg-background shadow-sm transition-transform duration-[130ms] ease-[cubic-bezier(0.4,0,0.2,1)] group-data-[size=sm]/switch:size-3.5',
          checked
            ? 'translate-x-[21px] group-data-[size=sm]/switch:translate-x-[17px]'
            : 'translate-x-[3px]'
        )}
      />
    </button>
  );
}

export { Switch };
