import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PageFlip } from 'page-flip';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Download,
  Check,
  BookOpen,
  Eye,
  EyeOff,
  Sparkles,
  ChevronUp,
  X,
} from 'lucide-react';
import { playPageFlipSound } from '../utils/flipSound';
import CosmicRepulsionCanvas from './CosmicRepulsionCanvas';
import { MagneticButton, BlurCrossfadeIcon } from './MagneticButton';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PDF_URL = `${import.meta.env.BASE_URL}book.pdf`;
const LOGO_URL = `${import.meta.env.BASE_URL}allegro-logo.png`;
const DOWNLOAD_FILENAME = 'Valoria-26-Digital-Souvenir.pdf';
const PORTRAIT_BREAKPOINT = 820;

// Curated Quick-Jump stops (Hick's Law: clean, scannable navigation across 112 pages)
const CHAPTER_STOPS = [
  { label: 'Cover', page: 1 },
  { label: 'Overture', page: 2 },
  { label: 'Legacy', page: 4 },
  { label: 'Programme', page: 12 },
  { label: 'Gallery', page: 40 },
  { label: 'Back Cover', page: 112 },
];

// Deterministic gentle snowfall particles for the Christmas loading splash
const LOADING_FLAKES = [
  { left: '8%', size: 5, dur: '6.2s', delay: '-1.2s', gold: false },
  { left: '16%', size: 3, dur: '5.1s', delay: '-3.4s', gold: true },
  { left: '24%', size: 4, dur: '7.4s', delay: '-0.8s', gold: false },
  { left: '33%', size: 6, dur: '6.8s', delay: '-4.2s', gold: false },
  { left: '41%', size: 3, dur: '5.5s', delay: '-2.1s', gold: true },
  { left: '52%', size: 5, dur: '7.1s', delay: '-5.0s', gold: false },
  { left: '60%', size: 4, dur: '5.9s', delay: '-1.7s', gold: true },
  { left: '68%', size: 6, dur: '6.6s', delay: '-3.9s', gold: false },
  { left: '77%', size: 3, dur: '5.3s', delay: '-0.5s', gold: true },
  { left: '85%', size: 5, dur: '7.6s', delay: '-2.8s', gold: false },
  { left: '92%', size: 4, dur: '6.0s', delay: '-4.6s', gold: false },
  { left: '12%', size: 4, dur: '8.0s', delay: '-5.6s', gold: true },
  { left: '47%', size: 3, dur: '6.4s', delay: '-2.9s', gold: false },
  { left: '73%', size: 4, dur: '7.2s', delay: '-1.1s', gold: false },
];

export default function FlipbookViewer() {
  const viewerRef = useRef(null);
  const bookContainerRef = useRef(null);
  const pageFlipRef = useRef(null);
  const pdfDocRef = useRef(null);
  const renderedPagesRef = useRef(new Set());
  const renderingPagesRef = useRef(new Set());
  const canvasMapRef = useRef(new Map());
  const soundEnabledRef = useRef(true);
  const toolbarRef = useRef(null);

  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [errorMsg, setErrorMsg] = useState('');
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadLabel, setLoadLabel] = useState('Opening Valoria ’26 Souvenir...');

  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const [pageRatio, setPageRatio] = useState(0.707);
  const [isPortrait, setIsPortrait] = useState(
    typeof window !== 'undefined' ? window.innerWidth < PORTRAIT_BREAKPOINT : false
  );
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [viewportTick, setViewportTick] = useState(0);

  // Micro-interaction states
  const [rubberDir, setRubberDir] = useState(null); // 'left' | 'right' | null
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [jumpOpen, setJumpOpen] = useState(false);
  const [glidePill, setGlidePill] = useState({ left: 0, width: 0, visible: false });

  // Button-to-Progress Download state
  const [dlState, setDlState] = useState('idle'); // 'idle' | 'downloading' | 'done'
  const [dlProgress, setDlProgress] = useState(0);

  const lastPointerRef = useRef({ x: 0, y: 0, t: 0 });
  const tiltDecayRef = useRef(null);
  const lastTapRef = useRef(0);
  const touchStartRef = useRef(null);
  const currentPageRef = useRef(0);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const isStageFocused = focusMode || zoom > 1;

  // Compute responsive single-page dimensions preserving exact PDF aspect ratio
  const computePageSize = useCallback((ratio, portrait) => {
    const vw = window.innerWidth;
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    // On phones, fill ~94% of width cleanly with generous breathing room for top header & bottom pill
    const horizMargin = portrait ? 20 : 136;
    const vertMargin = portrait ? 162 : 156;

    const maxAvailW = Math.max(240, vw - horizMargin);
    const maxAvailH = Math.max(300, vh - vertMargin);
    const maxSingleW = portrait ? maxAvailW : maxAvailW / 2;

    let pageH = maxAvailH;
    let pageW = pageH * ratio;

    if (pageW > maxSingleW) {
      pageW = maxSingleW;
      pageH = pageW / ratio;
    }

    return {
      width: Math.max(220, Math.floor(pageW)),
      height: Math.max(280, Math.floor(pageH)),
    };
  }, []);

  // Render a single PDF page onto its high-DPI HTML5 canvas (RAM-safe cap on phones!)
  const renderPage = useCallback(async (pageNum, targetDisplayWidth) => {
    const pdf = pdfDocRef.current;
    if (!pdf || pageNum < 1 || pageNum > pdf.numPages) return;
    if (renderedPagesRef.current.has(pageNum) || renderingPagesRef.current.has(pageNum)) return;

    const canvas = canvasMapRef.current.get(pageNum);
    if (!canvas) return;

    renderingPagesRef.current.add(pageNum);
    try {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const mobile = window.innerWidth < PORTRAIT_BREAKPOINT;
      const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 2 : 2.5);
      // Phones: cap at 1150px wide (~3x retina on 390px phone, 3x lower RAM for iOS Safari stability!)
      const maxCap = mobile ? 1150 : 2000;
      const desiredPixelWidth = Math.min(maxCap, Math.max(mobile ? 760 : 960, targetDisplayWidth * dpr * 1.35));
      const scale = desiredPixelWidth / baseViewport.width;
      const viewport = page.getViewport({ scale });

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport,
        intent: 'display',
      }).promise;

      renderedPagesRef.current.add(pageNum);

      const placeholder = canvas.parentElement?.querySelector('.page-shimmer');
      if (placeholder) placeholder.style.display = 'none';
    } catch (err) {
      console.warn(`Failed rendering page ${pageNum}:`, err);
    } finally {
      renderingPagesRef.current.delete(pageNum);
    }
  }, []);

  const renderAroundPage = useCallback(
    async (centerZeroIdx, total, displayW) => {
      const center1 = centerZeroIdx + 1;
      const priority = [];
      for (let d = 0; d <= 4; d++) {
        if (center1 + d <= total) priority.push(center1 + d);
        if (d > 0 && center1 - d >= 1) priority.push(center1 - d);
      }
      for (const p of priority) {
        await renderPage(p, displayW);
      }
    },
    [renderPage]
  );

  // Initialize PDF.js (with Range Streaming for fast first-paint!) + StPageFlip
  useEffect(() => {
    let cancelled = false;
    let backgroundTimer = null;

    async function initBook() {
      try {
        let pdf = pdfDocRef.current;
        if (!pdf) {
          setStatus('loading');
          setLoadProgress(6);
          setLoadLabel('Streaming Valoria ’26 Souvenir...');

          const loadingTask = pdfjsLib.getDocument({
            url: PDF_URL,
            cMapPacked: true,
            disableStream: false,
            disableAutoFetch: true,
            rangeChunkSize: 65536 * 4,
          });

          loadingTask.onProgress = ({ loaded, total }) => {
            if (cancelled) return;
            if (total && total > 0) {
              const pct = Math.min(72, Math.round((loaded / total) * 72));
              setLoadProgress(pct);
              const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
              const mbTotal = (total / (1024 * 1024)).toFixed(1);
              setLoadLabel(`Loading souvenir (${mbLoaded} / ${mbTotal} MB)...`);
            }
          };

          pdf = await loadingTask.promise;
          if (cancelled) return;
          pdfDocRef.current = pdf;
        }
        const total = pdf.numPages;
        setNumPages(total);
        setLoadProgress(78);
        setLoadLabel('Illuminating cover & first spread...');

        const firstPage = await pdf.getPage(1);
        const vp1 = firstPage.getViewport({ scale: 1 });
        const ratio = vp1.width / vp1.height;
        if (cancelled) return;
        setPageRatio(ratio);

        const portrait = window.innerWidth < PORTRAIT_BREAKPOINT;
        setIsPortrait(portrait);
        const { width, height } = computePageSize(ratio, portrait);

        const container = bookContainerRef.current;
        if (!container) return;

        if (pageFlipRef.current) {
          try {
            pageFlipRef.current.destroy();
          } catch {}
          pageFlipRef.current = null;
        }
        container.innerHTML = '';
        const flipHost = document.createElement('div');
        flipHost.className = 'w-full h-full flex items-center justify-center';
        container.appendChild(flipHost);
        canvasMapRef.current.clear();
        renderedPagesRef.current.clear();
        renderingPagesRef.current.clear();

        const pageEls = [];
        for (let i = 1; i <= total; i++) {
          const isCover = i === 1 || i === total;
          const pageEl = document.createElement('div');
          let gutterClass = '';
          if (!isCover) {
            gutterClass = i % 2 === 0 ? 'spine-gutter-left' : 'spine-gutter-right';
          }
          pageEl.className = `flipbook-page relative ${gutterClass} ${isCover ? 'hard-cover-sheen' : ''}`;
          pageEl.setAttribute('data-density', isCover ? 'hard' : 'soft');
          pageEl.setAttribute('data-page-num', String(i));

          const shimmer = document.createElement('div');
          shimmer.className =
            'page-shimmer skeleton-shimmer absolute inset-0 overflow-hidden flex flex-col items-center justify-center bg-[#180a2a] text-amber-200/60 text-xs gap-2';
          shimmer.innerHTML = `<span class="font-display tracking-widest uppercase text-[10px]">Page ${i}</span>`;
          pageEl.appendChild(shimmer);

          const canvas = document.createElement('canvas');
          pageEl.appendChild(canvas);
          canvasMapRef.current.set(i, canvas);
          pageEls.push(pageEl);
        }

        // Render cover + first spread (3 pages) for fast Doherty-threshold hand-off!
        const initialCount = Math.min(total, 3);
        for (let p = 1; p <= initialCount; p++) {
          if (cancelled) return;
          await renderPage(p, width);
          setLoadProgress(78 + Math.round((p / initialCount) * 22));
        }
        if (cancelled) return;

        const flip = new PageFlip(flipHost, {
          width,
          height,
          size: portrait ? 'fixed' : 'stretch',
          minWidth: 220,
          maxWidth: 1200,
          minHeight: 280,
          maxHeight: 1500,
          drawShadow: true,
          maxShadowOpacity: 0.5,
          showCover: true,
          showPageCorners: true,
          useMouseEvents: true,
          flippingTime: portrait ? 650 : 800,
          usePortrait: true,
          startZIndex: 0,
          autoSize: !portrait,
          mobileScrollSupport: false,
          clickEventForward: true,
          swipeDistance: 28,
        });

        flip.loadFromHTML(pageEls);
        const startIdx = Math.min(total - 1, currentPageRef.current || 0);
        if (startIdx > 0) {
          flip.turnToPage(startIdx);
          renderAroundPage(startIdx, total, width);
        }

        flip.on('flip', (e) => {
          const idx = e.data;
          setCurrentPage(idx);
          if (soundEnabledRef.current) {
            playPageFlipSound();
          }
          renderAroundPage(idx, total, width);
        });

        flip.on('changeOrientation', (e) => {
          setIsPortrait(e.data === 'portrait');
        });

        pageFlipRef.current = flip;
        setCurrentPage(startIdx);
        setStatus('ready');

        // Background-cache nearby pages gently
        let nextBgPage = initialCount + 1;
        const scheduleBgRender = () => {
          if (cancelled || nextBgPage > Math.min(total, 16)) return;
          const p = nextBgPage++;
          renderPage(p, width).finally(() => {
            if (!cancelled && nextBgPage <= Math.min(total, 16)) {
              backgroundTimer = window.setTimeout(scheduleBgRender, 65);
            }
          });
        };
        backgroundTimer = window.setTimeout(scheduleBgRender, 150);
      } catch (err) {
        if (!cancelled) {
          console.error('Flipbook init error:', err);
          setErrorMsg(err?.message || 'Unable to load souvenir PDF');
          setStatus('error');
        }
      }
    }

    initBook();

    return () => {
      cancelled = true;
      if (backgroundTimer) clearTimeout(backgroundTimer);
      if (pageFlipRef.current) {
        try {
          pageFlipRef.current.destroy();
        } catch {}
        pageFlipRef.current = null;
      }
    };
  }, [computePageSize, renderPage, renderAroundPage, isPortrait]);

  // Responsive resize: cleanly rebuild StPageFlip when crossing portrait/landscape breakpoint
  useEffect(() => {
    let resizeTimer = null;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const nextPortrait = window.innerWidth < PORTRAIT_BREAKPOINT;
        setIsPortrait(nextPortrait);
        setViewportTick((v) => v + 1);
        if (pageFlipRef.current && nextPortrait === isPortrait) {
          try {
            pageFlipRef.current.update();
          } catch {}
        }
      }, 180);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
    };
  }, [isPortrait]);

  // Elastic rubber-band trigger when user pushes past Front or Back Cover
  const triggerRubberBand = useCallback((dir) => {
    setRubberDir(null);
    requestAnimationFrame(() => {
      setRubberDir(dir);
      setTimeout(() => setRubberDir(null), 440);
    });
  }, []);

  const goPrev = useCallback(() => {
    if (!pageFlipRef.current || status !== 'ready') return;
    if (currentPage <= 0) {
      triggerRubberBand('left');
      return;
    }
    pageFlipRef.current.flipPrev('bottom');
  }, [currentPage, status, triggerRubberBand]);

  const goNext = useCallback(() => {
    if (!pageFlipRef.current || status !== 'ready') return;
    if (currentPage >= numPages - 1) {
      triggerRubberBand('right');
      return;
    }
    pageFlipRef.current.flipNext('bottom');
  }, [currentPage, numPages, status, triggerRubberBand]);

  const jumpToPage = useCallback(
    (oneBasedPage) => {
      if (!pageFlipRef.current || status !== 'ready') return;
      const clamped = Math.max(1, Math.min(numPages, oneBasedPage));
      const zeroIdx = clamped - 1;
      const { width } = computePageSize(pageRatio, isPortrait);
      renderAroundPage(zeroIdx, numPages, width);
      pageFlipRef.current.turnToPage(zeroIdx);
      setCurrentPage(zeroIdx);
      if (soundEnabledRef.current) playPageFlipSound();
    },
    [status, numPages, pageRatio, isPortrait, computePageSize, renderAroundPage]
  );

  const zoomIn = useCallback(() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2)))), []);
  const zoomOut = useCallback(() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2)))), []);
  const resetZoom = useCallback(() => setZoom(1), []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await viewerRef.current?.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {}
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Velocity Tilt on book stage (desktop mouse only; disabled on touch devices & while zoomed)
  const handleStagePointerMove = useCallback(
    (e) => {
      if (e.pointerType === 'touch' || zoom > 1 || isPortrait || status !== 'ready') return;
      const now = performance.now();
      const prev = lastPointerRef.current;
      const dt = Math.max(8, now - prev.t);
      if (prev.t > 0 && dt < 120) {
        const vx = (e.clientX - prev.x) / dt;
        const vy = (e.clientY - prev.y) / dt;
        const ry = Math.max(-2.2, Math.min(2.2, vx * 1.4));
        const rx = Math.max(-1.2, Math.min(1.2, -vy * 0.9));
        setTilt({ rx, ry });
        if (tiltDecayRef.current) clearTimeout(tiltDecayRef.current);
        tiltDecayRef.current = setTimeout(() => setTilt({ rx: 0, ry: 0 }), 140);
      }
      lastPointerRef.current = { x: e.clientX, y: e.clientY, t: now };
    },
    [zoom, isPortrait, status]
  );

  // Phone-friendly Double-Tap Zoom (1x <-> 1.75x) & Horizontal Swipe Turn
  const handleBookTouchStart = useCallback((e) => {
    if (e.touches.length === 1) {
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        t: Date.now(),
      };
    } else {
      touchStartRef.current = null;
    }
  }, []);

  const handleBookTouchEnd = useCallback(
    (e) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      if (!start || e.changedTouches.length !== 1) return;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const dx = endX - start.x;
      const dy = endY - start.y;
      const dt = Date.now() - start.t;

      // Double-tap detection (small movement, < 300ms between taps)
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 260) {
        const now = Date.now();
        if (now - lastTapRef.current < 320) {
          setZoom((z) => (z > 1 ? 1 : 1.75));
          lastTapRef.current = 0;
        } else {
          lastTapRef.current = now;
        }
        return;
      }

      // Fast horizontal swipe when not zoomed (triggers rubber-band at edges too!)
      if (zoom === 1 && Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 500) {
        if (dx < 0) goNext();
        else goPrev();
      }
    },
    [zoom, goNext, goPrev]
  );

  // Tap Pill Glide: smoothly slides highlight pill behind hovered toolbar control
  const moveGlidePill = useCallback((e) => {
    const bar = toolbarRef.current;
    const el = e.currentTarget;
    if (!bar || !el) return;
    const barRect = bar.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    setGlidePill({
      left: elRect.left - barRect.left,
      width: elRect.width,
      visible: true,
    });
  }, []);

  const hideGlidePill = useCallback(() => {
    setGlidePill((p) => ({ ...p, visible: false }));
  }, []);

  // Button-to-Progress Download PDF with real streaming progress
  const handleDownloadPdf = useCallback(async () => {
    if (dlState === 'downloading') return;
    setDlState('downloading');
    setDlProgress(4);

    try {
      const resp = await fetch(PDF_URL);
      if (!resp.ok || !resp.body) {
        throw new Error('Fallback direct download');
      }
      const total = Number(resp.headers.get('content-length') || 0);
      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        if (total > 0) {
          setDlProgress(Math.min(99, Math.round((received / total) * 100)));
        }
      }

      const blob = new Blob(chunks, { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = DOWNLOAD_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);

      setDlProgress(100);
      setDlState('done');
      setTimeout(() => {
        setDlState('idle');
        setDlProgress(0);
      }, 2400);
    } catch {
      // Fallback native anchor download
      const a = document.createElement('a');
      a.href = PDF_URL;
      a.download = DOWNLOAD_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setDlState('done');
      setTimeout(() => {
        setDlState('idle');
        setDlProgress(0);
      }, 2000);
    }
  }, [dlState]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'Escape' && jumpOpen) {
        setJumpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev, zoomIn, zoomOut, resetZoom, toggleFullscreen, jumpOpen]);

  const getPageLabel = () => {
    if (!numPages) return 'Loading...';
    const p1 = currentPage + 1;
    if (p1 === 1) return `Cover / ${numPages}`;
    if (p1 >= numPages) return `Back Cover / ${numPages}`;
    if (isPortrait) return `Page ${p1} / ${numPages}`;
    const rightPage = Math.min(numPages, p1 + 1);
    if (rightPage === p1) return `Page ${p1} / ${numPages}`;
    return `Page ${p1}–${rightPage} / ${numPages}`;
  };

  // Recompute dimensions cleanly when viewport or portrait changes
  void viewportTick;
  const { width: stagePageW, height: stagePageH } = computePageSize(pageRatio, isPortrait);
  const stageW = isPortrait ? stagePageW : stagePageW * 2;
  const stageH = stagePageH;

  return (
    <div
      ref={viewerRef}
      onPointerMove={handleStagePointerMove}
      className="valoria-backdrop relative w-screen h-[100dvh] flex flex-col items-center justify-between overflow-hidden text-[#f5eefc] select-none"
    >
      {/* Magnetic Cursor-Repulsive Cosmic Stardust Background */}
      <CosmicRepulsionCanvas dimmed={isStageFocused} />

      {/* Top Royal-Purple & Liquid-Gold Header with Official Allegro Academy Logo */}
      <header
        className={`w-full px-3.5 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between z-20 transition-all duration-400 ${
          isStageFocused ? 'opacity-15 blur-[1px] pointer-events-none' : 'opacity-100'
        }`}
      >
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="h-10 sm:h-11 px-2 sm:px-2.5 py-1 rounded-xl bg-white/95 border border-amber-300/60 flex items-center justify-center shadow-[0_4px_20px_rgba(212,175,55,0.28)] shrink-0">
            <img
              src={LOGO_URL}
              alt="Allegro Academy of Music"
              className="h-full w-auto object-contain"
            />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-xs sm:text-base font-semibold tracking-[0.14em] text-[#ffeccd] leading-tight truncate">
              VALORIA ’26
            </h1>
            <p className="text-[10px] sm:text-[11px] text-purple-200/75 leading-tight truncate">
              Digital Souvenir
            </p>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2 px-3 py-1 rounded-full bg-[#1a092e]/70 border border-amber-300/20 text-[11px] text-amber-100/80 backdrop-blur-md">
          <Sparkles className="w-3 h-3 text-amber-300" />
          <span>Drag corners or use ← → keys</span>
        </div>

        {isPortrait && status === 'ready' && (
          <div className="sm:hidden flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1a092e]/75 border border-amber-300/20 text-[10px] text-amber-100/80">
            <Sparkles className="w-2.5 h-2.5 text-amber-300" />
            <span>Swipe or double-tap</span>
          </div>
        )}
      </header>

      {/* Main Centered Book Stage */}
      <main
        onTouchStart={handleBookTouchStart}
        onTouchEnd={handleBookTouchEnd}
        className="relative flex-1 w-full flex items-center justify-center overflow-auto px-2 sm:px-4 pb-20 sm:pb-20 z-10"
      >
        {/* Fitts's Law: Generous Left/Right Edge Turn Targets on Desktop */}
        {status === 'ready' && !isPortrait && (
          <>
            <div className="hidden md:block fixed left-4 top-1/2 -translate-y-1/2 z-20">
              <MagneticButton
                onClick={goPrev}
                title="Previous Spread (Left Arrow)"
                strength={0.2}
                className={`flex w-12 h-28 rounded-2xl items-center justify-center border border-amber-200/15 bg-[#19092c]/60 hover:bg-[#281045]/85 hover:border-amber-300/45 text-amber-100/80 hover:text-[#ffeccd] backdrop-blur-md transition-opacity duration-300 cursor-pointer ${
                  isStageFocused ? 'opacity-20 hover:opacity-90' : 'opacity-80 hover:opacity-100'
                }`}
              >
                <ChevronLeft className="w-6 h-6" />
              </MagneticButton>
            </div>
            <div className="hidden md:block fixed right-4 top-1/2 -translate-y-1/2 z-20">
              <MagneticButton
                onClick={goNext}
                title="Next Spread (Right Arrow)"
                strength={0.2}
                className={`flex w-12 h-28 rounded-2xl items-center justify-center border border-amber-200/15 bg-[#19092c]/60 hover:bg-[#281045]/85 hover:border-amber-300/45 text-amber-100/80 hover:text-[#ffeccd] backdrop-blur-md transition-opacity duration-300 cursor-pointer ${
                  isStageFocused ? 'opacity-20 hover:opacity-90' : 'opacity-80 hover:opacity-100'
                }`}
              >
                <ChevronRight className="w-6 h-6" />
              </MagneticButton>
            </div>
          </>
        )}

        {/* Festive Christmas Loading Overlay (Velvet Purple, Liquid Gold & Gentle Snowfall) */}
        {status === 'loading' && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center px-4 sm:px-6">
            <div
              className="xmas-loading-card relative rounded-3xl overflow-hidden border border-amber-300/35 shadow-[0_32px_80px_rgba(0,0,0,0.85),0_0_45px_rgba(212,175,55,0.16)] flex flex-col items-center justify-center gap-3.5 sm:gap-4 px-6 py-8"
              style={{
                width: `${Math.max(300, Math.min(stageW, 640))}px`,
                minHeight: `${Math.max(370, Math.min(stageH, 470))}px`,
              }}
            >
              {/* Delicate inner holiday filigree frame */}
              <div className="pointer-events-none absolute inset-2.5 rounded-2xl border border-amber-200/18" />

              {/* Gentle falling snowflakes inside the card */}
              <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                {LOADING_FLAKES.map((f, idx) => (
                  <span
                    key={idx}
                    className="xmas-snowflake absolute -top-3 rounded-full"
                    style={{
                      left: f.left,
                      width: `${f.size}px`,
                      height: `${f.size}px`,
                      animationDuration: f.dur,
                      animationDelay: f.delay,
                      background: f.gold
                        ? 'radial-gradient(circle, #fff3c4 0%, #d4af37 100%)'
                        : 'radial-gradient(circle, #ffffff 0%, rgba(255,255,255,0.35) 100%)',
                      boxShadow: f.gold
                        ? '0 0 8px rgba(212,175,55,0.8)'
                        : '0 0 6px rgba(255,255,255,0.65)',
                    }}
                  />
                ))}
              </div>

              {/* Hanging golden Christmas ornaments in upper corners */}
              <svg
                aria-hidden="true"
                className="xmas-ornament pointer-events-none absolute top-0 left-7 sm:left-10 w-7 h-20 opacity-85"
                viewBox="0 0 28 80"
                fill="none"
              >
                <line x1="14" y1="0" x2="14" y2="52" stroke="url(#goldThreadL)" strokeWidth="1" />
                <rect x="11" y="50" width="6" height="4" rx="1" fill="#f5d57a" />
                <circle cx="14" cy="64" r="10.5" fill="url(#baubleGoldL)" stroke="#ffeccd" strokeWidth="0.8" />
                <path d="M9 61 Q14 58 19 61" stroke="#fff8e7" strokeWidth="0.9" strokeOpacity="0.65" fill="none" />
                <defs>
                  <linearGradient id="goldThreadL" x1="14" y1="0" x2="14" y2="52" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#d4af37" stopOpacity="0.2" />
                    <stop offset="1" stopColor="#ffeccd" stopOpacity="0.9" />
                  </linearGradient>
                  <radialGradient id="baubleGoldL" cx="35%" cy="30%" r="70%">
                    <stop stopColor="#fff3c4" />
                    <stop offset="0.5" stopColor="#d4af37" />
                    <stop offset="1" stopColor="#7a4c14" />
                  </radialGradient>
                </defs>
              </svg>

              <svg
                aria-hidden="true"
                className="xmas-ornament pointer-events-none absolute top-0 right-7 sm:right-10 w-7 h-24 opacity-85"
                style={{ animationDelay: '-1.8s' }}
                viewBox="0 0 28 96"
                fill="none"
              >
                <line x1="14" y1="0" x2="14" y2="66" stroke="url(#goldThreadR)" strokeWidth="1" />
                <rect x="11" y="64" width="6" height="4" rx="1" fill="#f5d57a" />
                <circle cx="14" cy="78" r="10.5" fill="url(#baubleBerryR)" stroke="#f5d57a" strokeWidth="0.85" />
                <path d="M9 75 Q14 72 19 75" stroke="#ffeccd" strokeWidth="0.9" strokeOpacity="0.6" fill="none" />
                <defs>
                  <linearGradient id="goldThreadR" x1="14" y1="0" x2="14" y2="66" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#d4af37" stopOpacity="0.2" />
                    <stop offset="1" stopColor="#ffeccd" stopOpacity="0.9" />
                  </linearGradient>
                  <radialGradient id="baubleBerryR" cx="35%" cy="30%" r="70%">
                    <stop stopColor="#f472b6" />
                    <stop offset="0.48" stopColor="#be185d" />
                    <stop offset="1" stopColor="#4c0519" />
                  </radialGradient>
                </defs>
              </svg>

              {/* Twinkling Christmas North Star Crest */}
              <div className="xmas-twinkle z-10 flex items-center gap-2 text-amber-200/90" aria-hidden="true">
                <span className="h-px w-8 bg-gradient-to-r from-transparent to-amber-300/65" />
                <svg className="w-5 h-5 drop-shadow-[0_0_10px_rgba(255,236,205,0.9)]" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 1.5l2.2 7.3L21.5 11l-7.3 2.2L12 20.5l-2.2-7.3L2.5 11l7.3-2.2L12 1.5z" />
                </svg>
                <span className="h-px w-8 bg-gradient-to-l from-transparent to-amber-300/65" />
              </div>

              {/* Official Allegro Academy Logo Badge with Holiday Halo */}
              <div className="relative z-10">
                <div className="pointer-events-none absolute -inset-2 rounded-3xl bg-amber-300/20 blur-xl" />
                <div className="relative h-16 sm:h-20 px-4 py-2 rounded-2xl bg-white/96 border border-amber-300/70 flex items-center justify-center shadow-[0_10px_30px_rgba(212,175,55,0.34)]">
                  <img
                    src={LOGO_URL}
                    alt="Allegro Academy of Music"
                    className="h-full w-auto object-contain"
                  />
                </div>
              </div>

              {/* Festive Title & Subtitle */}
              <div className="text-center z-10">
                <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.26em] text-amber-200/85 font-medium">
                  Christmas Souvenir Edition
                </p>
                <h2 className="font-display text-lg sm:text-2xl font-semibold tracking-[0.16em] text-[#ffeccd] mt-0.5 drop-shadow-[0_2px_12px_rgba(212,175,55,0.35)]">
                  VALORIA ’26
                </h2>
                <p className="text-xs text-purple-100/75 mt-1">{loadLabel}</p>
              </div>

              {/* Liquid-Gold Progress Bar with Starlight Tip */}
              <div className="w-60 max-w-[85%] z-10">
                <div className="h-2 rounded-full bg-[#0d0318]/90 border border-amber-300/30 p-[1.5px] overflow-hidden shadow-inner">
                  <div
                    className="relative h-full rounded-full bg-gradient-to-r from-[#b8860b] via-[#f5d57a] to-[#fff5dc] transition-all duration-200"
                    style={{ width: `${Math.max(8, loadProgress)}%` }}
                  >
                    <span className="absolute right-0 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_10px_#fff,0_0_16px_#f5d57a]" />
                  </div>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-amber-200/80">
                  <span className="tracking-wider uppercase text-purple-200/65">Unwrapping Pages</span>
                  <span>{loadProgress}%</span>
                </div>
              </div>

              {/* Subtle MARCO credit inside splash */}
              <div className="z-10 mt-1 text-[10px] tracking-[0.22em] uppercase text-purple-100/65">
                Developed by{' '}
                <span className="font-semibold tracking-[0.26em] text-[#f5d57a]">MARCO</span>
              </div>
            </div>
          </div>
        )}

        {/* Error Overlay */}
        {status === 'error' && (
          <div className="absolute inset-0 z-30 flex items-center justify-center px-6">
            <div className="max-w-md rounded-2xl bg-[#1a082d] border border-red-400/35 p-6 text-center shadow-2xl">
              <h2 className="font-display text-base font-semibold text-red-200">
                Could not load Souvenir PDF
              </h2>
              <p className="text-xs text-purple-200/75 mt-2">{errorMsg}</p>
            </div>
          </div>
        )}

        {/* Rubber-Band + Velocity-Tilt + Mask-Reveal Flipbook Stage */}
        <div
          className={
            rubberDir === 'left'
              ? 'animate-rubber-left'
              : rubberDir === 'right'
                ? 'animate-rubber-right'
                : ''
          }
          style={{ perspective: '1600px' }}
        >
          <div
            className={`book-stage-shadow transition-transform duration-200 ease-out flex items-center justify-center ${
              status === 'ready' ? 'animate-mask-reveal' : ''
            }`}
            style={{
              transform: `scale(${zoom}) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`,
              transformOrigin: 'center center',
              width: `${stageW}px`,
              height: `${stageH}px`,
              visibility: status === 'ready' ? 'visible' : 'hidden',
            }}
          >
            <div
              ref={bookContainerRef}
              className="w-full h-full"
              aria-label="Interactive Valoria 26 PDF Flipbook"
            />
          </div>
        </div>
      </main>

      {/* Floating Bottom Toolbar with Safe-Area Inset + Tap Pill Glide + Expandable Quick Jump */}
      <div className="fixed bottom-[max(0.45rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-40 max-w-[96vw] flex flex-col items-center">
        {/* Origin-Aware Menu (Expands directly from the Page Indicator pill!) */}
        {jumpOpen && status === 'ready' && (
          <div className="animate-origin-menu mb-2.5 w-[min(420px,92vw)] rounded-2xl bg-[#19082c]/92 border border-amber-300/30 p-4 shadow-[0_20px_50px_rgba(0,0,0,0.8)] backdrop-blur-2xl">
            <div className="flex items-center justify-between mb-3">
              <span className="font-display text-xs tracking-[0.14em] uppercase text-[#ffeccd]">
                Quick Jump • {numPages} Pages
              </span>
              <button
                type="button"
                onClick={() => setJumpOpen(false)}
                className="p-1 rounded-lg text-purple-200/70 hover:text-[#ffeccd] hover:bg-purple-800/40 transition cursor-pointer"
                title="Close Quick Jump"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Hick's Law: Curated Chapter Pills */}
            <div className="flex flex-wrap gap-1.5 mb-3.5">
              {CHAPTER_STOPS.map((ch) => {
                const target = Math.min(numPages, ch.page);
                const isActive =
                  currentPage + 1 === target || (!isPortrait && currentPage + 2 === target);
                return (
                  <button
                    key={ch.label}
                    type="button"
                    onClick={() => {
                      jumpToPage(target);
                      setJumpOpen(false);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                      isActive
                        ? 'bg-gradient-to-r from-[#d4af37] to-[#ffeccd] text-[#140424] font-semibold shadow-sm'
                        : 'bg-purple-950/70 border border-amber-200/15 text-purple-100/85 hover:border-amber-300/45 hover:text-[#ffeccd]'
                    }`}
                  >
                    {ch.label}
                  </button>
                );
              })}
            </div>

            {/* Smooth Page Scrubber */}
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-mono text-purple-200/70">1</span>
              <input
                type="range"
                min={1}
                max={Math.max(1, numPages)}
                value={currentPage + 1}
                onChange={(e) => jumpToPage(Number(e.target.value))}
                className="gold-slider flex-1"
                aria-label="Jump to page"
              />
              <span className="text-[11px] font-mono text-purple-200/70">{numPages}</span>
            </div>
          </div>
        )}

        {/* Main Floating Pill Toolbar */}
        <div
          ref={toolbarRef}
          onMouseLeave={hideGlidePill}
          className="relative flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1.5 rounded-2xl bg-[#18072b]/88 border border-amber-300/25 shadow-[0_14px_44px_rgba(0,0,0,0.78),0_0_24px_rgba(123,44,191,0.22)] backdrop-blur-xl"
        >
          {/* Tap Pill Glide Highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1.5 bottom-1.5 rounded-xl bg-amber-300/14 border border-amber-300/25 transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              left: `${glidePill.left}px`,
              width: `${glidePill.width}px`,
              opacity: glidePill.visible ? 1 : 0,
            }}
          />

          {/* Prev */}
          <MagneticButton
            onClick={goPrev}
            onMouseEnter={moveGlidePill}
            disabled={status !== 'ready'}
            title="Previous Page (Left Arrow)"
            className="relative z-10 min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-xl text-purple-100 hover:text-[#ffeccd] disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </MagneticButton>

          {/* Expandable Page Indicator Pill (Expand the Same Element -> Quick Jump Menu!) */}
          <MagneticButton
            onClick={() => setJumpOpen((o) => !o)}
            onMouseEnter={moveGlidePill}
            disabled={status !== 'ready'}
            title="Click to Quick Jump Pages"
            className={`relative z-10 min-h-[36px] sm:min-h-[40px] px-2 sm:px-3 rounded-xl inline-flex items-center gap-1 text-[11px] sm:text-sm font-medium tabular-nums whitespace-nowrap transition cursor-pointer ${
              jumpOpen ? 'bg-amber-300/20 text-[#ffeccd]' : 'text-[#ffeccd]/95 hover:text-[#ffeccd]'
            }`}
          >
            <span data-testid="page-indicator">{getPageLabel()}</span>
            <ChevronUp
              className={`w-3.5 h-3.5 text-amber-300/80 transition-transform duration-200 ${
                jumpOpen ? 'rotate-180' : ''
              }`}
            />
          </MagneticButton>

          {/* Next */}
          <MagneticButton
            onClick={goNext}
            onMouseEnter={moveGlidePill}
            disabled={status !== 'ready'}
            title="Next Page (Right Arrow)"
            className="relative z-10 min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-xl text-purple-100 hover:text-[#ffeccd] disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
          </MagneticButton>

          <div className="hidden sm:block w-px h-5 bg-amber-200/15 mx-0.5" />

          {/* Zoom Out / % / Zoom In / Reset (hidden on narrow mobile where pinch-zoom is native) */}
          <MagneticButton
            onClick={zoomOut}
            onMouseEnter={moveGlidePill}
            disabled={zoom <= 1}
            title="Zoom Out (-)"
            className="hidden sm:flex relative z-10 min-w-[38px] min-h-[40px] items-center justify-center rounded-xl text-purple-100 hover:text-[#ffeccd] disabled:opacity-30 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </MagneticButton>

          <span className="hidden md:inline-block w-11 text-center text-xs font-mono text-amber-100/85 tabular-nums">
            {Math.round(zoom * 100)}%
          </span>

          <MagneticButton
            onClick={zoomIn}
            onMouseEnter={moveGlidePill}
            disabled={zoom >= 2.5}
            title="Zoom In (+)"
            className="hidden sm:flex relative z-10 min-w-[38px] min-h-[40px] items-center justify-center rounded-xl text-purple-100 hover:text-[#ffeccd] disabled:opacity-30 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </MagneticButton>

          <MagneticButton
            onClick={resetZoom}
            onMouseEnter={moveGlidePill}
            disabled={zoom === 1}
            title="Reset Zoom (0)"
            className="hidden sm:flex relative z-10 min-w-[38px] min-h-[40px] items-center justify-center rounded-xl text-purple-100 hover:text-[#ffeccd] disabled:opacity-30 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </MagneticButton>

          <div className="w-px h-5 bg-amber-200/15 mx-0.5" />

          {/* Stage-to-Focus Toggle (Cross-Fade Icon with Blur) */}
          <MagneticButton
            onClick={() => setFocusMode((f) => !f)}
            onMouseEnter={moveGlidePill}
            title={focusMode ? 'Exit Focus Mode' : 'Stage-to-Focus Mode'}
            className={`hidden sm:flex relative z-10 min-w-[38px] min-h-[40px] items-center justify-center rounded-xl cursor-pointer ${
              focusMode ? 'text-amber-300' : 'text-purple-100 hover:text-[#ffeccd]'
            }`}
          >
            <BlurCrossfadeIcon
              active={focusMode}
              activeIcon={<EyeOff className="w-4 h-4" />}
              inactiveIcon={<Eye className="w-4 h-4" />}
            />
          </MagneticButton>

          {/* Sound Toggle (Cross-Fade Icon with Blur) */}
          <MagneticButton
            onClick={() => setSoundEnabled((s) => !s)}
            onMouseEnter={moveGlidePill}
            title={soundEnabled ? 'Mute page-flip sound' : 'Unmute page-flip sound'}
            className={`relative z-10 min-w-[34px] min-h-[36px] sm:min-w-[38px] sm:min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer ${
              soundEnabled ? 'text-purple-100 hover:text-[#ffeccd]' : 'text-purple-300/45'
            }`}
          >
            <BlurCrossfadeIcon
              active={soundEnabled}
              activeIcon={<Volume2 className="w-4 h-4" />}
              inactiveIcon={<VolumeX className="w-4 h-4" />}
            />
          </MagneticButton>

          {/* Fullscreen Toggle (Cross-Fade Icon with Blur) */}
          <MagneticButton
            onClick={toggleFullscreen}
            onMouseEnter={moveGlidePill}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
            className="relative z-10 min-w-[34px] min-h-[36px] sm:min-w-[38px] sm:min-h-[40px] flex items-center justify-center rounded-xl text-purple-100 hover:text-[#ffeccd] cursor-pointer"
          >
            <BlurCrossfadeIcon
              active={isFullscreen}
              activeIcon={<Minimize2 className="w-4 h-4" />}
              inactiveIcon={<Maximize2 className="w-4 h-4" />}
            />
          </MagneticButton>

          <div className="w-px h-5 bg-amber-200/15 mx-0.5" />

          {/* Button-to-Progress Download PDF CTA */}
          <MagneticButton
            onClick={handleDownloadPdf}
            onMouseEnter={moveGlidePill}
            title="Download Valoria '26 Souvenir PDF"
            strength={0.22}
            className="relative z-10 overflow-hidden min-h-[36px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-4 rounded-xl bg-gradient-to-r from-[#d4af37] via-[#f5d57a] to-[#ffeccd] hover:brightness-105 text-[#140424] font-semibold text-xs sm:text-sm shadow-[0_4px_20px_rgba(212,175,55,0.38)] cursor-pointer whitespace-nowrap"
          >
            {/* Inline Progress Fill Bar during Download */}
            {dlState === 'downloading' && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 bg-[#140424]/20 transition-all duration-150"
                style={{ width: `${dlProgress}%` }}
              />
            )}
            <BlurCrossfadeIcon
              active={dlState === 'done'}
              activeIcon={<Check className="w-4 h-4 stroke-[2.5]" />}
              inactiveIcon={<Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
              className="w-4 h-4 relative z-10"
            />
            <span className="relative z-10 hidden sm:inline">
              {dlState === 'downloading'
                ? `${dlProgress}%`
                : dlState === 'done'
                  ? 'Saved'
                  : 'Download PDF'}
            </span>
            <span className="relative z-10 sm:hidden">
              {dlState === 'downloading' ? `${dlProgress}%` : dlState === 'done' ? '✓' : 'PDF'}
            </span>
          </MagneticButton>
        </div>

        {/* Subtle-but-Visible MARCO Studio Signature */}
        <a
          href="https://marco.is-cool.dev"
          target="_blank"
          rel="noopener noreferrer"
          className={`mt-1.5 inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[#150626]/72 border border-amber-300/22 backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.45)] text-[10px] sm:text-[11px] tracking-[0.2em] uppercase text-purple-100/75 hover:border-amber-300/50 hover:text-amber-100 transition-all duration-300 select-none ${
            isStageFocused ? 'opacity-35 hover:opacity-95' : 'opacity-90 hover:opacity-100'
          }`}
        >
          <span>Developed by</span>
          <span className="font-semibold tracking-[0.26em] text-[#f5d57a] drop-shadow-[0_0_8px_rgba(245,213,122,0.45)]">
            MARCO
          </span>
        </a>
      </div>
    </div>
  );
}
