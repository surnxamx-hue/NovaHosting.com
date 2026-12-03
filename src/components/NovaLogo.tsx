// NOVA logo — Premium Cosmic identity
export function NovaLogo({
  size = 38,
  withWordmark = true,
  dark = false,
}: {
  size?: number;
  withWordmark?: boolean;
  dark?: boolean;
}) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <span
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.28,
          background: 'linear-gradient(135deg, #45658f 0%, #5879a5 55%, #718caf 100%)',
          display: 'grid',
          placeItems: 'center',
          position: 'relative',
          boxShadow:
            '0 4px 12px rgba(25, 42, 65, 0.24), 0 1px 0 rgba(255,255,255,0.25) inset',
          flexShrink: 0,
        }}
      >
        {/* Orbit ring */}
        <svg
          width={size}
          height={size}
          viewBox="0 0 40 40"
          style={{ position: 'absolute', inset: 0 }}
          aria-hidden
        >
          <ellipse
            cx="20"
            cy="20"
            rx="14"
            ry="8.5"
            fill="none"
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="1.35"
            transform="rotate(-24 20 20)"
          />
          <circle cx="30.5" cy="12.5" r="2.1" fill="#fff" />
        </svg>
        <span
          style={{
            color: '#fff',
            fontWeight: 800,
            fontSize: size * 0.5,
            lineHeight: 1,
            fontFamily: 'Plus Jakarta Sans, Inter, system-ui, sans-serif',
            textShadow: '0 1px 3px rgba(0,0,0,0.25)',
            letterSpacing: '-0.02em',
          }}
        >
          N
        </span>
      </span>
      {withWordmark && (
        <span style={{ lineHeight: 1.05 }}>
          <span
            style={{
              display: 'block',
              fontWeight: 800,
              fontSize: 16.5,
              letterSpacing: '0.04em',
              color: dark ? '#f0f9ff' : 'var(--nova-text)',
              fontFamily: 'Plus Jakarta Sans, system-ui, sans-serif',
            }}
          >
            NOVA
          </span>
          <span
            style={{
              display: 'block',
              fontSize: 8.5,
              letterSpacing: '0.2em',
              color: dark ? '#94a3b8' : 'var(--nova-text-muted)',
              fontWeight: 600,
              marginTop: 2,
              textTransform: 'uppercase',
            }}
          >
            Hosting
          </span>
        </span>
      )}
    </span>
  );
}
