// NOVA new logo — Modern Premium Light compatible
// Usage: <NovaLogo size={36} withWordmark />
export function NovaLogo({ size = 38, withWordmark = true, dark = false }: { size?: number; withWordmark?: boolean; dark?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <span
        style={{
          width: size, height: size, borderRadius: size * 0.32,
          background: 'linear-gradient(135deg,#3B5BFF 0%,#6D5CFF 55%,#9B4DFF 100%)',
          display: 'grid', placeItems: 'center', position: 'relative',
          boxShadow: '0 8px 20px rgba(59,91,255,.35), inset 0 1px 0 rgba(255,255,255,.35)',
          flexShrink: 0,
        }}
      >
        {/* orbit ring */}
        <svg width={size} height={size} viewBox="0 0 40 40" style={{ position: 'absolute', inset: 0 }}>
          <ellipse cx="20" cy="20" rx="14" ry="8.5" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.4" transform="rotate(-24 20 20)" />
          <circle cx="30.5" cy="12.5" r="2.2" fill="#fff" />
        </svg>
        <span style={{ color: '#fff', fontWeight: 800, fontSize: size * 0.52, lineHeight: 1, fontFamily: 'Plus Jakarta Sans, Inter, sans-serif' }}>N</span>
      </span>
      {withWordmark && (
        <span style={{ lineHeight: 1 }}>
          <span style={{ display: 'block', fontWeight: 800, fontSize: 17, letterSpacing: '.06em', color: dark ? '#fff' : '#0E1B33' }}>NOVA</span>
          <span style={{ display: 'block', fontSize: 8.5, letterSpacing: '.24em', color: dark ? '#8EA0C5' : '#7A8AA5', fontWeight: 700, marginTop: 2 }}>HOSTING PLATFORM</span>
        </span>
      )}
    </span>
  );
}
