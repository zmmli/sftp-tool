import React from 'react'

interface IosSwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  size?: 'sm' | 'md'
}

export const IosSwitch: React.FC<IosSwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  size = 'md'
}) => {
  const trackCls = size === 'sm' ? 'w-9 h-5' : 'w-11 h-6'
  const thumbCls = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'
  const translateCls =
    size === 'sm'
      ? checked
        ? 'translate-x-4'
        : 'translate-x-0.5'
      : checked
        ? 'translate-x-5'
        : 'translate-x-0.5'

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex items-center shrink-0 rounded-full transition-colors duration-200 focus:outline-none disabled:opacity-40 ${trackCls} ${
        checked ? 'bg-ios-green' : 'bg-ios-fill-strong'
      }`}
    >
      <span
        className={`inline-block rounded-full bg-white shadow-sm transform transition-transform duration-200 ${thumbCls} ${translateCls}`}
      />
    </button>
  )
}
