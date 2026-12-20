import { useEffect, useId, useState } from 'react';

interface TacticalLoaderProps {
  exiting?: boolean;
}

const LOADING_TIPS = [
  '正在空投考勤数据…',
  '正在核对在圈名单…',
  '正在清点近期战绩…',
];

export function TacticalLoader({ exiting = false }: TacticalLoaderProps) {
  const uid = useId().replace(/:/g, '');
  const [tipIdx, setTipIdx] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTipIdx((prev) => (prev + 1) % LOADING_TIPS.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, []);

  const clipId = `tl-clip-${uid}`;
  const mapGradId = `tl-map-${uid}`;
  const canopyGradId = `tl-canopy-${uid}`;
  const crateRedId = `tl-red-${uid}`;
  const crateBlueId = `tl-blue-${uid}`;
  const smokeGradId = `tl-smoke-${uid}`;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`app-canvas fixed inset-0 z-50 flex flex-col items-center justify-center px-4 transition-all duration-300 ease-out ${
        exiting ? 'pointer-events-none scale-[1.02] opacity-0' : 'scale-100 opacity-100'
      }`}
    >
      {/* Tactical Minimap + PUBG Airdrop Visual */}
      <div className="relative flex items-center justify-center">
        {/* Ambient golden drop glow */}
        <div
          className="pointer-events-none absolute h-40 w-40 rounded-full bg-amber-400/15 blur-3xl dark:bg-amber-400/10"
          aria-hidden="true"
        />

        <svg
          width="184"
          height="184"
          viewBox="0 0 180 180"
          fill="none"
          className="relative drop-shadow-[0_12px_28px_rgba(15,23,42,0.18)] dark:drop-shadow-[0_14px_34px_rgba(0,0,0,0.55)]"
          aria-hidden="true"
        >
          <defs>
            <clipPath id={clipId}>
              <circle cx="90" cy="90" r="72" />
            </clipPath>
            <radialGradient id={mapGradId} cx="50%" cy="46%" r="58%">
              <stop offset="0%" stopColor="#182234" />
              <stop offset="62%" stopColor="#0f1520" />
              <stop offset="100%" stopColor="#080c13" />
            </radialGradient>
            <linearGradient id={canopyGradId} x1="66" y1="45" x2="114" y2="69" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#F8FAFC" />
              <stop offset="55%" stopColor="#E2E8F0" />
              <stop offset="100%" stopColor="#94A3B8" />
            </linearGradient>
            <linearGradient id={crateRedId} x1="76" y1="84" x2="104" y2="95" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#F87171" />
              <stop offset="55%" stopColor="#DC2626" />
              <stop offset="100%" stopColor="#991B1B" />
            </linearGradient>
            <linearGradient id={crateBlueId} x1="78" y1="92" x2="102" y2="110" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="50%" stopColor="#1D4ED8" />
              <stop offset="100%" stopColor="#1E3A8A" />
            </linearGradient>
            <radialGradient id={smokeGradId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#EF4444" stopOpacity="0.45" />
              <stop offset="65%" stopColor="#F59E0B" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#EF4444" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Outer tactical bezel & compass ticks */}
          <circle
            cx="90"
            cy="90"
            r="80"
            className="stroke-slate-900/15 dark:stroke-white/[0.06]"
            strokeWidth="1"
            strokeDasharray="2 6"
          />
          <circle cx="90" cy="90" r="72.5" fill={`url(#${mapGradId})`} stroke="rgba(245,176,20,0.45)" strokeWidth="1.25" />

          {/* Cardinal viewfinder brackets */}
          <path
            d="M90 8V14M90 166V172M8 90H14M166 90H172"
            stroke="#F5B014"
            strokeOpacity="0.88"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M32 32L36 36M148 32L144 36M32 148L36 144M148 148L144 144"
            className="stroke-slate-900/25 dark:stroke-white/22"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Minimap interior */}
          <g clipPath={`url(#${clipId})`}>
            {/* Tactical map grid */}
            <path
              d="M42 18V162M66 18V162M90 18V162M114 18V162M138 18V162M18 42H162M18 66H162M18 90H162M18 114H162M18 138H162"
              stroke="rgba(255,255,255,0.042)"
              strokeWidth="1"
            />

            {/* Diagonal transport plane flight path */}
            <line
              x1="20"
              y1="136"
              x2="160"
              y2="44"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.15"
              strokeDasharray="3.5 4.5"
            />

            {/* Gliding C-130 transport plane silhouette */}
            <g className="pubg-plane">
              <path
                d="M7 0L1.5 -1.4L-2.5 -7.5L-4.3 -7.5L-2.2 -1.3L-6.2 -1L-8 -3.4L-9.3 -3.4L-8.3 0L-9.3 3.4L-8 3.4L-6.2 1L-2.2 1.3L-4.3 7.5L-2.5 7.5L1.5 1.4Z"
                fill="#FFE28A"
                fillOpacity="0.92"
              />
            </g>

            {/* White Safe Zone circle */}
            <circle
              cx="90"
              cy="92"
              r="36"
              fill="rgba(245,176,20,0.035)"
              stroke="rgba(255,255,255,0.58)"
              strokeWidth="1.2"
            />

            {/* Shrinking Blue Zone circle */}
            <circle
              cx="90"
              cy="92"
              r="68"
              stroke="#38BDF8"
              strokeWidth="1.8"
              className="pubg-blue-zone"
            />

            {/* Drop zone landing ripple + red flare glow */}
            <ellipse
              cx="90"
              cy="120"
              rx="16"
              ry="5.5"
              stroke="#F5B014"
              strokeWidth="1.25"
              className="pubg-drop-ripple"
            />
            <ellipse
              cx="90"
              cy="120"
              rx="11"
              ry="3.6"
              fill="rgba(239,68,68,0.3)"
            />
            <circle cx="90" cy="113" r="14" fill={`url(#${smokeGradId})`} className="pubg-flare-smoke" />

            {/* Swaying PUBG Parachute & Red/Blue Airdrop Supply Crate */}
            <g className="pubg-crate-sway">
              {/* Suspension cords */}
              <path
                d="M68 65L80 87M81 64L84 87M99 64L96 87M112 65L100 87"
                stroke="rgba(226,232,240,0.52)"
                strokeWidth="0.95"
                strokeLinecap="round"
              />

              {/* Parachute canopy */}
              <path
                d="M64 66C64 47 116 47 116 66Q107 62 99 66Q90 62 81 66Q73 62 64 66Z"
                fill={`url(#${canopyGradId})`}
                stroke="rgba(255,255,255,0.45)"
                strokeWidth="0.8"
              />
              {/* Center gold canopy gore panel */}
              <path
                d="M81 66C81 50.5 99 50.5 99 66Q90 62 81 66Z"
                fill="#F5B014"
                fillOpacity="0.32"
              />
              <path
                d="M81 66C81 51 86 49 90 49C94 49 99 51 99 66"
                stroke="rgba(15,23,42,0.28)"
                strokeWidth="0.85"
              />

              {/* Supply crate blue lower body */}
              <rect
                x="78"
                y="92"
                width="24"
                height="16.5"
                rx="2.5"
                fill={`url(#${crateBlueId})`}
                stroke="rgba(147,197,253,0.42)"
                strokeWidth="0.9"
              />
              {/* Iconic red supply crate tarp cover */}
              <rect
                x="76.5"
                y="86"
                width="27"
                height="8.5"
                rx="2.2"
                fill={`url(#${crateRedId})`}
                stroke="rgba(254,202,202,0.42)"
                strokeWidth="0.85"
              />
              {/* Gold tactical cargo straps */}
              <rect x="83" y="86" width="2.4" height="22.5" rx="0.8" fill="#F5B014" fillOpacity="0.9" />
              <rect x="94.6" y="86" width="2.4" height="22.5" rx="0.8" fill="#F5B014" fillOpacity="0.9" />
              {/* Center latch accent */}
              <rect x="87.5" y="96.5" width="5" height="3.2" rx="0.8" fill="#FDE68A" fillOpacity="0.85" />
            </g>
          </g>
        </svg>
      </div>

      {/* Title & Status */}
      <div className="mt-5 flex flex-col items-center text-center">
        <div className="flex items-center gap-2">
          <span className="text-base font-bold tracking-wide text-slate-900 dark:text-slate-100">
            摸鱼考勤
          </span>
          <span className="font-mono-num rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300">
            DROP IN
          </span>
        </div>

        <p className="mt-2 h-4 text-xs text-slate-500 transition-opacity duration-300 dark:text-slate-400">
          {LOADING_TIPS[tipIdx]}
        </p>

        {/* Segmented tactical loading bar */}
        <div className="relative mt-4 h-1.5 w-52 overflow-hidden rounded-full border border-slate-900/10 bg-slate-900/[0.06] dark:border-white/[0.08] dark:bg-white/[0.04]">
          <div className="pubg-load-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-transparent via-amber-500 to-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.55)] dark:via-amber-400 dark:to-yellow-200 dark:shadow-[0_0_12px_rgba(245,176,20,0.6)]" />
          {/* Subtle HUD ticks */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                'repeating-linear-gradient(90deg, transparent 0 18px, var(--background) 18px 20px)',
            }}
          />
        </div>
      </div>
    </div>
  );
}
