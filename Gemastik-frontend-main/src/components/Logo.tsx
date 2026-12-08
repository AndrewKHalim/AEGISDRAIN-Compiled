export function Logo({ size = 28, withText = true, light = false }: { size?: number; withText?: boolean; light?: boolean }) {
  return (
    <span className="row" style={{ gap: 10 }}>
      <img
        src="/logo-shield.png"
        alt=""
        width={size}
        height={size}
        style={{ display: 'block', ...(light ? { background: '#fff', borderRadius: 8, padding: 3 } : {}) }}
      />
      {withText && (
        <span style={{ fontWeight: 800, fontSize: size * 0.72, letterSpacing: '0.01em', color: light ? '#fff' : 'var(--navy)' }}>
          AEGIS DRAIN
        </span>
      )}
    </span>
  )
}
