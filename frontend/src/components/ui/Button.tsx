import React from 'react'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}) => {
  const base =
    'inline-flex items-center justify-center rounded-md font-medium transition-all duration-150 ease-out active:scale-[0.98] disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-olive disabled:pointer-events-none disabled:opacity-50'

  const variants = {
    primary: 'bg-brand-forest text-white hover:bg-brand-olive',
    secondary: 'bg-brand-olive text-white hover:bg-brand-forest',
    outline: 'border border-brand-mist bg-white text-brand-forest hover:bg-brand-mist/20',
    ghost: 'text-brand-forest hover:bg-brand-mist/20',
  }

  const sizes = {
    sm: 'h-8 px-3 text-xs',
    md: 'h-9 px-4 text-sm',
    lg: 'h-10 px-5 text-base',
  }

  return (
    <button className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...props}>
      {children}
    </button>
  )
}
