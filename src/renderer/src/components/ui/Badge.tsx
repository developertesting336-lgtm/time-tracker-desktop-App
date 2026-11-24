import React, { HTMLAttributes } from 'react'
import { cn } from '../../lib/utils'

export interface BadgeProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info' | 'outline' | 'neutral'
  dot?: boolean
}

export function Badge({ className, variant = 'default', dot = false, children, ...props }: BadgeProps): React.JSX.Element {
  const variants = {
    default: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    success: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    warning: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    danger: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    info: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    outline: 'border border-[#2e354a] text-[#94a3b8] bg-transparent',
    neutral: 'bg-[#1e2330] text-[#94a3b8] border-[#2e354a]'
  }

  const dotColors = {
    default: 'bg-indigo-400',
    success: 'bg-emerald-400',
    warning: 'bg-amber-400',
    danger: 'bg-rose-400',
    info: 'bg-sky-400',
    outline: 'bg-slate-400',
    neutral: 'bg-slate-400'
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[13px] font-medium border transition-colors',
        variants[variant],
        className
      )}
      {...props}
    >
      {dot && <span className={cn('w-2 h-2 rounded-full animate-pulse shrink-0', dotColors[variant])} />}
      {children}
    </div>
  )
}
