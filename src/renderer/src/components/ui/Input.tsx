import { type InputHTMLAttributes, forwardRef } from 'react'
import { cn } from '../../lib/utils'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: string
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, type = 'text', error, ...props }, ref) => {
  return (
    <div className="w-full">
      <input
        type={type}
        className={cn(
          'flex min-h-[44px] h-11 w-full rounded-xl border border-[#2e354a] bg-[#0f1118] px-3.5 py-2 text-base text-[#f8fafc] shadow-sm transition-colors placeholder:text-[#64748b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:border-indigo-500 disabled:cursor-not-allowed disabled:opacity-50',
          error && 'border-rose-500 focus-visible:ring-rose-500',
          className
        )}
        ref={ref}
        {...props}
      />
      {error && <span className="text-[13px] text-rose-400 mt-1 block">{error}</span>}
    </div>
  )
})
Input.displayName = 'Input'
