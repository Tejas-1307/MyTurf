import React from 'react'

export const Card: React.FC<{ className?: string; onClick?: () => void; children: React.ReactNode }> = ({
  className = '',
  onClick,
  children,
}) => (
  <div
    onClick={onClick}
    className={`rounded-lg border border-brand-mist/50 bg-white p-5 shadow-sm transition-all duration-200 ease-out ${
      onClick ? 'hover:-translate-y-0.5 hover:border-brand-olive/60 hover:shadow-md active:translate-y-0' : ''
    } ${className}`}
  >
    {children}
  </div>
)
