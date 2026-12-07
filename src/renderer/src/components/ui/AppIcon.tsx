import React, { useState } from 'react'
import { Monitor } from 'lucide-react'
import { APP_ICON_PALETTE, getAppIconMeta } from './appIconMeta'

export interface AppIconProps {
  appName: string | null | undefined
  iconUrl?: string
  size?: 'sm' | 'md'
  isSystem?: boolean
}

export function AppIcon({
  appName,
  iconUrl,
  size = 'sm',
  isSystem = false
}: AppIconProps): React.JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const sizeClass =
    size === 'md'
      ? 'w-8 h-8 rounded-xl text-xs'
      : 'w-5 h-5 rounded-md text-[10px]'

  if (isSystem) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center shrink-0 border bg-[#1e2330] border-[#2e354a] text-[#94a3b8] ${sizeClass}`}
      >
        <Monitor className={size === 'md' ? 'w-4 h-4' : 'w-3 h-3'} />
      </span>
    )
  }

  if (iconUrl && failedUrl !== iconUrl) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center shrink-0 overflow-hidden border bg-[#1e2330] border-[#2e354a] ${sizeClass}`}
      >
        <img
          src={iconUrl}
          alt=""
          aria-hidden="true"
          onError={() => setFailedUrl(iconUrl)}
          className="w-full h-full object-contain"
        />
      </span>
    )
  }

  const { letter, colorIndex } = getAppIconMeta(appName)
  const palette = APP_ICON_PALETTE[colorIndex]

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center shrink-0 font-bold uppercase select-none border ${palette.bg} ${palette.text} ${palette.border} ${sizeClass}`}
    >
      {letter}
    </span>
  )
}
