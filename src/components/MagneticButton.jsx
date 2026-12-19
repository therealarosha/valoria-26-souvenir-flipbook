import React, { useRef, useState } from 'react';

// Magnetic Button with subtle cursor pull + Pulse-to-Confirm golden confirmation ring
export function MagneticButton({
  children,
  onClick,
  disabled = false,
  className = '',
  title,
  strength = 0.28,
  pulseOnClick = true,
  onMouseEnter,
  onFocus,
  type = 'button',
  ...rest
}) {
  const btnRef = useRef(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [pulseKey, setPulseKey] = useState(0);

  const handleMouseMove = (e) => {
    if (disabled || !btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const relX = e.clientX - (rect.left + rect.width / 2);
    const relY = e.clientY - (rect.top + rect.height / 2);
    const maxPull = 7;
    const x = Math.max(-maxPull, Math.min(maxPull, relX * strength));
    const y = Math.max(-maxPull, Math.min(maxPull, relY * strength));
    setOffset({ x, y });
  };

  const handleMouseLeave = () => {
    setOffset({ x: 0, y: 0 });
  };

  const handleClick = (e) => {
    if (disabled) return;
    if (pulseOnClick) {
      setPulseKey((k) => k + 1);
    }
    onClick?.(e);
  };

  return (
    <button
      ref={btnRef}
      type={type}
      disabled={disabled}
      title={title}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onMouseEnter={onMouseEnter}
      onFocus={onFocus}
      onClick={handleClick}
      style={{
        transform: `translate3d(${offset.x.toFixed(1)}px, ${offset.y.toFixed(1)}px, 0)`,
      }}
      className={`relative transition-transform duration-150 ease-out active:scale-95 ${className}`}
      {...rest}
    >
      {pulseKey > 0 && (
        <span
          key={pulseKey}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-xl border border-amber-300/75 animate-confirm-pulse"
        />
      )}
      {children}
    </button>
  );
}

// Smooth cross-fade between two icons with subtle Gaussian blur + scale transition
export function BlurCrossfadeIcon({ active, activeIcon, inactiveIcon, className = 'w-4 h-4' }) {
  return (
    <span className={`relative inline-flex items-center justify-center ${className}`}>
      <span
        className={`absolute inset-0 inline-flex items-center justify-center transition-all duration-250 ease-out ${
          active
            ? 'opacity-100 scale-100 blur-0'
            : 'opacity-0 scale-75 blur-[4px] pointer-events-none'
        }`}
      >
        {activeIcon}
      </span>
      <span
        className={`absolute inset-0 inline-flex items-center justify-center transition-all duration-250 ease-out ${
          !active
            ? 'opacity-100 scale-100 blur-0'
            : 'opacity-0 scale-75 blur-[4px] pointer-events-none'
        }`}
      >
        {inactiveIcon}
      </span>
    </span>
  );
}
