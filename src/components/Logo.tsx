export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="brand-logo">
      <rect width="100" height="100" rx="24" fill="#6d9dff" />
      <text
        x="50"
        y="71"
        textAnchor="middle"
        fontSize="58"
        fontWeight="700"
        fontFamily="Arial, Helvetica, sans-serif"
        fill="#0a0f1a"
      >
        И
      </text>
    </svg>
  );
}
