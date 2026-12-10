import React, { useState } from 'react';

interface FreeConnectLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'icon' | 'full';
  className?: string;
}

export const FreeConnectLogo: React.FC<FreeConnectLogoProps> = ({
  size = 'md',
  variant = 'icon',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  if (variant === 'full') {
    const heightClass =
      size === 'sm'
        ? 'h-8'
        : size === 'lg'
        ? 'h-12 sm:h-14'
        : size === 'xl'
        ? 'h-14 sm:h-16'
        : 'h-10';

    if (!imgFailed) {
      return (
        <img
          src="/assets/logo.svg"
          alt="FreeConnect"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${heightClass} w-auto shrink-0 select-none ${className}`}
        />
      );
    }
  }

  const dim =
    size === 'sm'
      ? 'h-8 w-8'
      : size === 'lg'
      ? 'h-16 w-16'
      : size === 'xl'
      ? 'h-20 w-20'
      : 'h-10 w-10';

  if (!imgFailed) {
    return (
      <img
        src="/assets/logo-icon.svg"
        alt="FreeConnect"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${dim} shrink-0 select-none ${className}`}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      aria-label="FreeConnect"
      className={`${dim} shrink-0 ${className}`}
    >
      <rect x="4" y="4" width="120" height="120" rx="30" fill="#1D4ED8" />
      <path d="M38 64H90" stroke="#22D3EE" strokeWidth="4" strokeLinecap="round" />
      <rect x="20" y="51" width="22" height="26" rx="7" fill="#0B193D" stroke="#22D3EE" strokeWidth="3.5" />
      <rect x="86" y="51" width="22" height="26" rx="7" fill="#0B193D" stroke="#22D3EE" strokeWidth="3.5" />
    </svg>
  );
};
