import React, { useEffect, useRef } from 'react';

// Magnetic cursor-repulsive cosmic stardust & royal-violet/gold bokeh canvas
export default function CosmicRepulsionCanvas({ dimmed = false }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = null;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const pointer = { x: -9999, y: -9999, active: false };
    const PARTICLE_COUNT = width < 768 ? 36 : 72;

    const palette = [
      'rgba(255, 236, 205, ', // Champagne gold
      'rgba(212, 175, 55, ',  // Molten gold
      'rgba(199, 125, 255, ', // Soft orchid lavender
      'rgba(123, 44, 191, ',  // Royal violet
    ];

    const particles = [];
    const initParticles = () => {
      particles.length = 0;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const homeX = Math.random() * width;
        const homeY = Math.random() * height;
        const isBokeh = i % 7 === 0;
        particles.push({
          x: homeX,
          y: homeY,
          homeX,
          homeY,
          vx: 0,
          vy: 0,
          driftAngle: Math.random() * Math.PI * 2,
          driftSpeed: 0.004 + Math.random() * 0.008,
          driftRadius: 12 + Math.random() * 24,
          radius: isBokeh ? 7 + Math.random() * 14 : 1.2 + Math.random() * 2.4,
          alpha: isBokeh ? 0.07 + Math.random() * 0.08 : 0.25 + Math.random() * 0.5,
          color: palette[i % palette.length],
          twinklePhase: Math.random() * Math.PI * 2,
          isBokeh,
        });
      }
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initParticles();
    };

    resize();

    const onPointerMove = (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };
    const onPointerLeave = () => {
      pointer.active = false;
      pointer.x = -9999;
      pointer.y = -9999;
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave);

    const REPEL_RADIUS = 155;
    let tick = 0;

    const render = () => {
      tick += 1;
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.driftAngle += p.driftSpeed;
        const targetX = p.homeX + Math.cos(p.driftAngle) * p.driftRadius;
        const targetY = p.homeY + Math.sin(p.driftAngle * 0.8) * p.driftRadius;

        // Magnetic cursor repulsion
        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < REPEL_RADIUS * REPEL_RADIUS && distSq > 1) {
            const dist = Math.sqrt(distSq);
            const force = Math.pow(1 - dist / REPEL_RADIUS, 2) * 3.8;
            p.vx += (dx / dist) * force;
            p.vy += (dy / dist) * force;
          }
        }

        // Elastic spring back toward floating home position
        p.vx += (targetX - p.x) * 0.025;
        p.vy += (targetY - p.y) * 0.025;
        p.vx *= 0.86;
        p.vy *= 0.86;
        p.x += p.vx;
        p.y += p.vy;

        const twinkle = 0.65 + 0.35 * Math.sin(tick * 0.025 + p.twinklePhase);
        const a = p.alpha * twinkle;

        if (p.isBokeh) {
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius);
          grad.addColorStop(0, `${p.color}${(a * 1.4).toFixed(3)})`);
          grad.addColorStop(1, `${p.color}0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `${p.color}${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      animId = window.requestAnimationFrame(render);
    };

    animId = window.requestAnimationFrame(render);

    return () => {
      if (animId) window.cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-0 transition-opacity duration-500 ${
        dimmed ? 'opacity-15' : 'opacity-100'
      }`}
    />
  );
}
