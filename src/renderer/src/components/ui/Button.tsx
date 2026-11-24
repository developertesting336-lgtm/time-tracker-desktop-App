import { type ButtonHTMLAttributes, forwardRef } from 'react'
import { cn } from '../../lib/utils'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg' | 'icon'
  isLoading?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', isLoading = false, children, disabled, ...props }, ref) => {
    const baseStyles =
      'inline-flex items-center justify-center font-medium rounded-xl transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090a0f] disabled:opacity-50 disabled:pointer-events-none cursor-pointer select-none active:scale-[0.98]'

    const variants = {
      primary: 'bg-indigo-600 text-white hover:bg-indigo-500 active:bg-indigo-700 shadow-md shadow-indigo-950/40 font-semibold',
      secondary:
        'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 active:bg-amber-500/30 border border-amber-500/30 font-medium',
      outline:
        'border border-[#2e354a] bg-[#0f1118] text-[#f8fafc] hover:bg-[#181c28] hover:border-[#3e4763]',
      ghost: 'bg-transparent text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1e2330]',
      danger: 'bg-rose-600 text-white hover:bg-rose-500 active:bg-rose-700 shadow-md shadow-rose-950/40 font-semibold'
    }

    const sizes = {
      sm: 'h-9 px-3.5 text-[13px] gap-1.5',
      md: 'h-10 px-4 text-[15px] gap-2',
      lg: 'min-h-[44px] h-12 px-6 text-base gap-2.5',
      icon: 'h-10 w-10 p-0'
    }

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        disabled={disabled || isLoading}
        {...props}
      >
        {isLoading ? (
          <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
        ) : null}
        {children}
      </button>
    )
  }
)

Button.displayName = 'Button'
