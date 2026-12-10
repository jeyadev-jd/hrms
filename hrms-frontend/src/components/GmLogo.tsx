/** GM IT Solutions mark, redrawn as vector from the supplied logo so it stays sharp at any size. */
export function GmLogo({ className, tagline = true }: { className?: string; tagline?: boolean }) {
  return (
    <svg viewBox={`0 0 232 ${tagline ? 168 : 128}`} className={className} role="img" aria-label="GM IT Solutions">
      <defs>
        <mask id="gm-cut">
          <path fill="#fff" d="M24 0H208A24 24 0 0 1 232 24V128H20A20 20 0 0 1 0 108V24A24 24 0 0 1 24 0Z" />
          <g fill="#000">
            <rect x="24" y="24" width="82" height="28" />
            <rect x="100" y="44" width="56" height="8" />
            <rect x="132" y="24" width="24" height="106" />
            <rect x="182" y="24" width="24" height="106" />
            <rect x="24" y="50" width="26" height="54" />
            <rect x="24" y="76" width="76" height="28" />
          </g>
        </mask>
      </defs>
      <rect width="232" height="128" fill="#7dbf78" mask="url(#gm-cut)" />
      {tagline && (
        <text x="116" y="162" textAnchor="middle" fill="#f2f2f2" fontFamily="'Space Grotesk Variable', sans-serif" fontSize="17" fontWeight="500" letterSpacing="7.2">
          IT SOLUTIONS
        </text>
      )}
    </svg>
  );
}
