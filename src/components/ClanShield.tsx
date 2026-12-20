import { useId } from 'react';

interface ClanShieldProps {
  tag?: string;
  size?: number;
}

/**
 * Brand mark: Machined obsidian medallion with tactical crosshair ring & live activity pulse.
 */
export function ClanShield({ size = 44 }: ClanShieldProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `bm-bg-${uid}`;
  const rimId = `bm-rim-${uid}`;
  const sweepId = `bm-sweep-${uid}`;
  const pulseId = `bm-pulse-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className="shrink-0 drop-shadow-[0_4px_12px_rgba(217,119,6,0.22)] dark:drop-shadow-[0_6px_16px_rgba(245,176,20,0.26)]"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1F2838" />
          <stop offset="55%" stopColor="#121722" />
          <stop offset="100%" stopColor="#090C12" />
        </linearGradient>
        <linearGradient id={rimId} x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFE494" stopOpacity="0.92" />
          <stop offset="45%" stopColor="#F5B014" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#7A5612" stopOpacity="0.45" />
        </linearGradient>
        <radialGradient id={sweepId} cx="24" cy="24" r="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F5B014" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#F5B014" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={pulseId} x1="12" y1="24" x2="36" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="50%" stopColor="#FFE17D" />
          <stop offset="100%" stopColor="#F5B014" />
        </linearGradient>
      </defs>

      {/* Machined squircle medallion */}
      <rect x="2.5" y="2.5" width="43" height="43" rx="12" fill={`url(#${bgId})`} stroke={`url(#${rimId})`} strokeWidth="1.5" />

      {/* Subtle top inner specular highlight */}
      <path d="M14 4.5H34" stroke="rgba(255,255,255,0.22)" strokeWidth="1" strokeLinecap="round" />

      {/* Radar sweep sector */}
      <path d="M24 24L24 10.5A13.5 13.5 0 0 1 37.5 24Z" fill={`url(#${sweepId})`} />

      {/* Tactical reticle ring */}
      <circle cx="24" cy="24" r="13.5" stroke="rgba(245,176,20,0.3)" strokeWidth="1.25" />

      {/* Precision compass notches */}
      <path
        d="M24 7.5V11M24 37V40.5M7.5 24H11M37 24H40.5"
        stroke="rgba(255,226,138,0.62)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Live activity heartbeat / radar pulse */}
      <path
        d="M12.5 25H17.2L20.6 16.8L25.2 31.2L28.8 21.5L31.1 25H35.5"
        stroke={`url(#${pulseId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Glowing signal dot */}
      <circle cx="35.5" cy="25" r="2.2" fill="#F8C846" />
    </svg>
  );
}
