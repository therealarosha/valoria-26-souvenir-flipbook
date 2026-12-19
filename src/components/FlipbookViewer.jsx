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
  BookOpen,
  Loader2,
} from 'lucide-react';
import { playPageFlipSound } from '../utils/flipSound';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PDF_URL = `${import.meta.env.BASE_URL}book.pdf`;
const DOWNLOAD_FILENAME = 'souvenir-v2.pdf';
const PORTRAIT_BREAKPOINT = 820;

export default function FlipbookViewer() {
  const viewerRef = useRef(null);
  const bookContainerRef = useRef(null);
  const pageFlipRef = useRef(null);
  const pdfDocRef = useRef(null);
  const renderedPagesRef = useRef(new Set());
  const renderingPagesRef = useRef(new Set());
  const canvasMapRef = useRef(new Map());
  const soundEnabledRef = useRef(true);

  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [errorMsg, setErrorMsg] = useState('');
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadLabel, setLoadLabel] = useState('Downloading souvenir PDF...');

  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(0); // 0-indexed page in StPageFlip
  const [pageRatio, setPageRatio] = useState(0.707); // width / height
  const [isPortrait, setIsPortrait] = useState(
    typeof window !== 'undefined' ? window.innerWidth < PORTRAIT_BREAKPOINT : false
  );
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [renderedCount, setRenderedCount] = useState(0);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  // Compute responsive single-page dimensions preserving the exact PDF aspect ratio
  const computePageSize = useCallback((ratio, portrait) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const horizMargin = portrait ? 28 : 96;
    const vertMargin = portrait ? 148 : 156;

    const maxAvailW = Math.max(240, vw - horizMargin);
    const maxAvailH = Math.max(300, vh - vertMargin);

    // In spread mode, 2 pages sit side-by-side
    const maxSingleW = portrait ? maxAvailW : maxAvailW / 2;

    let pageH = maxAvailH;
    let pageW = pageH * ratio;

    if (pageW > maxSingleW) {
      pageW = maxSingleW;
      pageH = pageW / ratio;
    }

    return {
      width: Math.max(200, Math.floor(pageW)),
      height: Math.max(260, Math.floor(pageH)),
    };
  }, []);

  // Render a single PDF page onto its high-DPI HTML5 canvas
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
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      // Crisp Retina/4K scale: render at least 1.5x display width * dpr, capped safely at 2200px wide
      const desiredPixelWidth = Math.min(2200, Math.max(1000, targetDisplayWidth * dpr * 1.45));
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
      setRenderedCount(renderedPagesRef.current.size);

      // Hide shimmer placeholder behind canvas
      const placeholder = canvas.parentElement?.querySelector('.page-shimmer');
      if (placeholder) placeholder.style.display = 'none';
    } catch (err) {
      console.warn(`Failed rendering page ${pageNum}:`, err);
    } finally {
      renderingPagesRef.current.delete(pageNum);
    }
  }, []);

  // Priority-render pages around current index, then lazily fill remaining pages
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

  // Initialize PDF.js document + StPageFlip instance
  useEffect(() => {
    let cancelled = false;
    let backgroundTimer = null;

    async function initBook() {
      try {
        setStatus('loading');
        setLoadProgress(2);
        setLoadLabel('Loading souvenir PDF...');

        const loadingTask = pdfjsLib.getDocument({
          url: PDF_URL,
          cMapPacked: true,
        });

        loadingTask.onProgress = ({ loaded, total }) => {
          if (cancelled) return;
          if (total && total > 0) {
            const pct = Math.min(72, Math.round((loaded / total) * 72));
            setLoadProgress(pct);
            const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
            const mbTotal = (total / (1024 * 1024)).toFixed(1);
            setLoadLabel(`Downloading souvenir (${mbLoaded} / ${mbTotal} MB)...`);
          }
        };

        const pdf = await loadingTask.promise;
        if (cancelled) return;

        pdfDocRef.current = pdf;
        const total = pdf.numPages;
        setNumPages(total);
        setLoadProgress(76);
        setLoadLabel('Preparing pages & cover...');

        // Inspect page 1 for exact aspect ratio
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

        // Clean any prior instance
        if (pageFlipRef.current) {
          try {
            pageFlipRef.current.destroy();
          } catch {}
          pageFlipRef.current = null;
        }
        container.innerHTML = '';
        canvasMapRef.current.clear();
        renderedPagesRef.current.clear();
        renderingPagesRef.current.clear();

        // Build real DOM page elements for StPageFlip
        const pageEls = [];
        for (let i = 1; i <= total; i++) {
          const isCover = i === 1 || i === total;
          const pageEl = document.createElement('div');
          // Inner facing pages: even pages sit on the LEFT side of a spread (gutter on right edge),
          // odd inner pages sit on the RIGHT side of a spread (gutter on left edge).
          let gutterClass = '';
          if (!isCover) {
            gutterClass = i % 2 === 0 ? 'spine-gutter-left' : 'spine-gutter-right';
          }
          pageEl.className = `flipbook-page relative ${gutterClass} ${isCover ? 'hard-cover-sheen' : ''}`;
          pageEl.setAttribute('data-density', isCover ? 'hard' : 'soft');
          pageEl.setAttribute('data-page-num', String(i));

          const shimmer = document.createElement('div');
          shimmer.className =
            'page-shimmer absolute inset-0 flex flex-col items-center justify-center bg-zinc-900 text-zinc-500 text-xs gap-2';
          shimmer.innerHTML = `<div class="w-5 h-5 rounded-full border-2 border-zinc-700 border-t-amber-400 animate-spin"></div><span>Page ${i}</span>`;
          pageEl.appendChild(shimmer);

          const canvas = document.createElement('canvas');
          pageEl.appendChild(canvas);
          canvasMapRef.current.set(i, canvas);

          pageEls.push(pageEl);
        }

        // Render cover & initial spreads before displaying the book
        const initialCount = Math.min(total, 4);
        for (let p = 1; p <= initialCount; p++) {
          if (cancelled) return;
          setLoadLabel(`Rendering page ${p} of ${initialCount}...`);
          await renderPage(p, width);
          setLoadProgress(76 + Math.round((p / initialCount) * 24));
        }
        if (cancelled) return;

        // Initialize StPageFlip with authentic paper-curl physics
        const flip = new PageFlip(container, {
          width,
          height,
          size: 'stretch',
          minWidth: 220,
          maxWidth: 1200,
          minHeight: 280,
          maxHeight: 1500,
          drawShadow: true,
          maxShadowOpacity: 0.5,
          showCover: true,
          showPageCorners: true,
          useMouseEvents: true,
          flippingTime: 800,
          usePortrait: true,
          startZIndex: 0,
          autoSize: true,
          mobileScrollSupport: false,
          clickEventForward: true,
          swipeDistance: 30,
        });

        flip.loadFromHTML(pageEls);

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
        setCurrentPage(0);
        setStatus('ready');

        // Background-render remaining pages gently without blocking UI
        let nextBgPage = initialCount + 1;
        const scheduleBgRender = () => {
          if (cancelled || nextBgPage > total) return;
          const p = nextBgPage++;
          renderPage(p, width).finally(() => {
            if (!cancelled && nextBgPage <= total) {
              backgroundTimer = window.setTimeout(scheduleBgRender, 45);
            }
          });
        };
        backgroundTimer = window.setTimeout(scheduleBgRender, 120);
      } catch (err) {
        if (!cancelled) {
          console.error('Flipbook init error:', err);
          setErrorMsg(err?.message || 'Unable to load /book.pdf');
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
  }, [computePageSize, renderPage, renderAroundPage]);

  // Update portrait flag & trigger StPageFlip resize cleanly on viewport resize
  useEffect(() => {
    let resizeTimer = null;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const portrait = window.innerWidth < PORTRAIT_BREAKPOINT;
        setIsPortrait(portrait);
        if (pageFlipRef.current) {
          try {
            pageFlipRef.current.update();
          } catch {}
        }
      }, 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Navigation actions
  const goPrev = useCallback(() => {
    if (!pageFlipRef.current) return;
    pageFlipRef.current.flipPrev('bottom');
  }, []);

  const goNext = useCallback(() => {
    if (!pageFlipRef.current) return;
    pageFlipRef.current.flipNext('bottom');
  }, []);

  const zoomIn = useCallback(() => {
    setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))));
  }, []);

  const zoomOut = useCallback(() => {
    setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))));
  }, []);

  const resetZoom = useCallback(() => {
    setZoom(1);
  }, []);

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

  // Keyboard navigation (Left/Right arrows, Zoom, Fullscreen)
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev, zoomIn, zoomOut, resetZoom, toggleFullscreen]);

  // Human-friendly page indicator (e.g. "Cover / 24", "Page 2–3 / 24", "Back Cover / 24")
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

  const { width: stagePageW, height: stagePageH } = computePageSize(pageRatio, isPortrait);
  const stageW = isPortrait ? stagePageW : stagePageW * 2;
  const stageH = stagePageH;

  return (
    <div
      ref={viewerRef}
      className="relative w-screen h-screen flex flex-col items-center justify-between overflow-hidden bg-[radial-gradient(ellipse_at_top,_#1c1926_0%,_#0d0d11_55%,_#070709_100%)] text-zinc-100 select-none"
    >
      {/* Subtle Top Header */}
      <header className="w-full px-5 py-3 flex items-center justify-between z-20 pointer-events-none">
        <div className="flex items-center gap-2.5 pointer-events-auto">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-wide text-zinc-100 leading-tight">
              Digital Souvenir
            </h1>
            <p className="text-[11px] text-zinc-400 leading-tight">
              Drag corners or use arrow keys to turn pages
            </p>
          </div>
        </div>

        {status === 'ready' && numPages > 0 && renderedCount < numPages && (
          <div className="hidden sm:flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900/75 border border-zinc-800 text-[11px] text-zinc-400 backdrop-blur-md">
            <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
            <span>
              Caching pages ({renderedCount}/{numPages})
            </span>
          </div>
        )}
      </header>

      {/* Main Centered Book Stage */}
      <main className="relative flex-1 w-full flex items-center justify-center overflow-auto px-4 pb-20">
        {/* Loading Overlay */}
        {status === 'loading' && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-zinc-950/90 backdrop-blur-md px-6">
            <div className="w-full max-w-sm rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 shadow-2xl flex flex-col items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
                <BookOpen className="w-6 h-6 animate-pulse" />
              </div>
              <div className="text-center">
                <h2 className="text-base font-semibold text-zinc-100">Opening Souvenir</h2>
                <p className="text-xs text-zinc-400 mt-1">{loadLabel}</p>
              </div>
              <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-200"
                  style={{ width: `${Math.max(4, loadProgress)}%` }}
                />
              </div>
              <span className="text-xs font-mono text-amber-300/90">{loadProgress}%</span>
            </div>
          </div>
        )}

        {/* Error Overlay */}
        {status === 'error' && (
          <div className="absolute inset-0 z-30 flex items-center justify-center px-6">
            <div className="max-w-md rounded-2xl bg-zinc-900 border border-red-500/30 p-6 text-center shadow-2xl">
              <h2 className="text-base font-semibold text-red-300">Could not load PDF</h2>
              <p className="text-xs text-zinc-400 mt-2">{errorMsg}</p>
            </div>
          </div>
        )}

        {/* Flipbook Wrapper with Zoom & Realistic Drop Shadow */}
        <div
          className="book-stage-shadow transition-transform duration-200 ease-out flex items-center justify-center"
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            width: `${stageW}px`,
            height: `${stageH}px`,
            visibility: status === 'ready' ? 'visible' : 'hidden',
          }}
        >
          <div
            ref={bookContainerRef}
            className="w-full h-full"
            aria-label="Interactive PDF Flipbook"
          />
        </div>
      </main>

      {/* Floating Bottom Toolbar */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 max-w-[96vw]">
        <div className="flex items-center gap-0.5 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 sm:py-2 rounded-2xl bg-zinc-900/85 border border-zinc-700/60 shadow-[0_12px_40px_rgba(0,0,0,0.7)] backdrop-blur-xl">
          {/* Prev / Page Indicator / Next */}
          <button
            type="button"
            onClick={goPrev}
            disabled={status !== 'ready' || currentPage <= 0}
            title="Previous Page (Left Arrow)"
            className="p-1.5 sm:p-2 rounded-xl text-zinc-200 hover:bg-zinc-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <span
            data-testid="page-indicator"
            className="px-1.5 sm:px-3 text-[11px] sm:text-sm font-medium text-zinc-200 tabular-nums whitespace-nowrap"
          >
            {getPageLabel()}
          </span>

          <button
            type="button"
            onClick={goNext}
            disabled={status !== 'ready' || currentPage >= numPages - 1}
            title="Next Page (Right Arrow)"
            className="p-1.5 sm:p-2 rounded-xl text-zinc-200 hover:bg-zinc-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
          >
            <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <div className="w-px h-5 bg-zinc-700/70 mx-0.5 sm:mx-1" />

          {/* Zoom Controls */}
          <button
            type="button"
            onClick={zoomOut}
            disabled={zoom <= 1}
            title="Zoom Out (-)"
            className="p-1.5 sm:p-2 rounded-xl text-zinc-200 hover:bg-zinc-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <span className="hidden md:inline-block w-11 text-center text-xs font-mono text-zinc-300 tabular-nums">
            {Math.round(zoom * 100)}%
          </span>

          <button
            type="button"
            onClick={zoomIn}
            disabled={zoom >= 2.5}
            title="Zoom In (+)"
            className="p-1.5 sm:p-2 rounded-xl text-zinc-200 hover:bg-zinc-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={resetZoom}
            disabled={zoom === 1}
            title="Reset Zoom (0)"
            className="hidden sm:inline-flex p-2 rounded-xl text-zinc-200 hover:bg-zinc-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-zinc-700/70 mx-0.5 sm:mx-1" />

          {/* Sound Toggle */}
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            title={soundEnabled ? 'Mute page-flip sound' : 'Unmute page-flip sound'}
            className={`p-1.5 sm:p-2 rounded-xl transition cursor-pointer ${
              soundEnabled
                ? 'text-zinc-200 hover:bg-zinc-800 hover:text-white'
                : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
            className="p-1.5 sm:p-2 rounded-xl text-zinc-200 hover:bg-zinc-800 hover:text-white transition cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <div className="w-px h-5 bg-zinc-700/70 mx-0.5 sm:mx-1" />

          {/* Prominent Download PDF Button */}
          <a
            href={PDF_URL}
            download={DOWNLOAD_FILENAME}
            title="Download original PDF"
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-amber-400 hover:bg-amber-300 active:bg-amber-500 text-zinc-950 font-semibold text-xs sm:text-sm shadow-sm transition cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span className="hidden sm:inline">Download PDF</span>
            <span className="sm:hidden">PDF</span>
          </a>
        </div>
      </div>
    </div>
  );
}
