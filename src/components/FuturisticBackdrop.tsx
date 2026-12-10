import React from 'react';

interface FuturisticBackdropProps {
  animated?: boolean;
}

export const FuturisticBackdrop: React.FC<FuturisticBackdropProps> = ({
  animated = true,
}) => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Base Canvas */}
      <div className="absolute inset-0 bg-[#F2F7FD] dark:bg-[#050B1A]" />

      {/* Generated High-Res Futuristic Network Background */}
      <img
        src="/assets/background.webp"
        alt=""
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover opacity-[0.09] saturate-150 dark:opacity-50"
      />

      {/* Atmospheric Royal Blue & Electric Cyan Radial Lighting */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(37,99,235,0.14),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(6,182,212,0.12),transparent_50%)] dark:bg-[radial-gradient(ellipse_at_top_left,rgba(37,99,235,0.28),transparent_58%),radial-gradient(ellipse_at_bottom_right,rgba(34,211,238,0.18),transparent_55%)]" />

      {/* Readability Contrast Scrim */}
      <div className="absolute inset-0 bg-gradient-to-b from-white/55 via-white/35 to-[#F2F7FD]/85 dark:from-[#050B1A]/70 dark:via-[#050B1A]/55 dark:to-[#040915]/90" />

      {/* Lightweight Animated Network Vector Trails */}
      {animated && (
        <svg
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          className="absolute inset-0 h-full w-full opacity-45 dark:opacity-70"
          fill="none"
        >
          <path
            d="M-40 210 C 260 120, 510 310, 820 190 C 1080 90, 1290 240, 1490 150"
            stroke="#0EA5E9"
            strokeOpacity="0.32"
            strokeWidth="1.5"
            className="animate-fc-trail"
          />
          <path
            d="M-60 720 C 290 610, 560 790, 910 660 C 1170 560, 1320 680, 1490 610"
            stroke="#22D3EE"
            strokeOpacity="0.28"
            strokeWidth="1.5"
            className="animate-fc-trail"
            style={{ animationDelay: '-4.5s' }}
          />
          <circle cx="240" cy="182" r="4" fill="#22D3EE" className="animate-fc-node" />
          <circle
            cx="820"
            cy="190"
            r="4.5"
            fill="#38BDF8"
            className="animate-fc-node"
            style={{ animationDelay: '-1.5s' }}
          />
          <circle
            cx="1190"
            cy="185"
            r="3.5"
            fill="#22D3EE"
            className="animate-fc-node"
            style={{ animationDelay: '-2.8s' }}
          />
          <circle
            cx="420"
            cy="695"
            r="4"
            fill="#38BDF8"
            className="animate-fc-node"
            style={{ animationDelay: '-3.2s' }}
          />
          <circle
            cx="910"
            cy="660"
            r="4.5"
            fill="#22D3EE"
            className="animate-fc-node"
            style={{ animationDelay: '-0.8s' }}
          />
        </svg>
      )}
    </div>
  );
};
