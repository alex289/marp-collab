import {
	dispatchSlideFrameKey,
	SLIDE_FRAME_BRIDGE_SCRIPT,
	useSlideFrameBridge,
} from "@/hooks/use-slide-frame-bridge";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, MinusIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SlideDisplay } from "@/lib/marp";
import { SLIDE_FRAME_CONTENT_SCRIPT } from "@/lib/slide-frame-content";
import { useTheme } from "./theme-provider";
import marpitSvgPolyfillScript from "@marp-team/marpit-svg-polyfill/lib/polyfill.browser.js?raw";
import { toast } from "sonner";
import { withCspNonce } from "@/lib/csp-nonce";

type PreviewPaneProps = {
	slides: SlideDisplay;
	label: string | null;
	projectId: string;
	selectedFileId: string | null;
	// Null when the editor is on another file. This scroll target stays local.
	followSlideIndex: number | null;
	// Receives the zero-based slide index on double-click.
	onSlideDoubleClick?: (index: number) => void;
};

// Push content over a MessagePort to preserve scroll position across edits.
const staticSrcDoc = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style id="marp-styles"></style>
    <script>
      ${marpitSvgPolyfillScript}
    </script>
    <script>
      var zoom = 1;
      var MIN_ZOOM = 0.5;
      var MAX_ZOOM = 4;
      var lastNotifiedZoom = null;

      function applyZoom() {
        var el = document.querySelector('div.marpit');
        if (el) el.style.transform = 'scale(' + zoom + ')';
        // Each content update calls this, so report zoom only when it changes.
        if (zoom !== lastNotifiedZoom) {
          lastNotifiedZoom = zoom;
          if (port) {
            port.postMessage({ type: 'marp-zoom-changed', zoom: zoom });
          }
        }
      }

      function resetZoom() {
        zoom = 1;
        var el = document.querySelector('div.marpit');
        if (el) el.style.transformOrigin = '';
        applyZoom();
        window.scrollTo(0, 0);
      }

      var currentSlide = null;
      function markCurrentSlide() {
        var active = document.querySelector('[data-current-slide]');
        if (active) active.removeAttribute('data-current-slide');
        var slides = document.querySelectorAll('div.marpit > svg[data-marpit-svg], body > section');
        var slide = slides[currentSlide];
        if (slide) slide.setAttribute('data-current-slide', '');
        return slide;
      }

      function scrollToSlide(index) {
        currentSlide = index;
        var target = markCurrentSlide();
        if (target) target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
      }

      window.addEventListener('wheel', function (e) {
        if (!e.ctrlKey) return;
        e.preventDefault();

        var el = document.querySelector('div.marpit');
        if (el) {
          var rect = el.getBoundingClientRect();
          var originX = ((e.clientX - rect.left) / rect.width) * 100;
          var originY = ((e.clientY - rect.top) / rect.height) * 100;
          el.style.transformOrigin = originX + '% ' + originY + '%';
        }

        var delta = -e.deltaY * 0.005;
        zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * (1 + delta)));
        applyZoom();
      }, { passive: false });

      function slideIndexFromTarget(target) {
        var slides = document.querySelectorAll('div.marpit > svg[data-marpit-svg], body > section');
        for (var i = 0; i < slides.length; i++) {
          if (slides[i] === target || slides[i].contains(target)) return i;
        }
        return -1;
      }

      window.addEventListener('dblclick', function (e) {
        if (zoom !== 1) {
          e.preventDefault();
          resetZoom();
          return;
        }
        var index = slideIndexFromTarget(e.target);
        if (index === -1) return;
        if (port) {
          port.postMessage({ type: 'marp-slide-doubleclick', index: index });
        }
      });

      // Forward keys because events inside the iframe never reach page-level shortcuts.
      function forwardKey(event) {
        if (port) port.postMessage(slideFrameKeyMessage(event, false));
      }

      window.addEventListener('keydown', forwardKey);
      window.addEventListener('keyup', forwardKey);

      ${SLIDE_FRAME_CONTENT_SCRIPT}
      var updateSlides = null;
      var port = null;
      var lastHtml = null;
      var lastCss = null;

      function handlePortMessage(e) {
        if (!e.data) return;
        if (e.data.type === 'marp-zoom') {
          if (e.data.action === 'reset') {
            resetZoom();
            return;
          }
          var factor = e.data.action === 'in' ? 1.2 : 1 / 1.2;
          zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
          applyZoom();
          return;
        }
        if (e.data.type === 'marp-scroll-to-slide') {
          scrollToSlide(e.data.index);
          return;
        }
        if (e.data.type !== 'marp-update') return;
        var hasNewCss = typeof e.data.css === 'string' && e.data.css !== lastCss;
        var hasNewHtml = e.data.html !== lastHtml;
        if (!e.data.scrollToTop && !hasNewHtml && !hasNewCss) return;
        // Re-parsing unchanged styles would reload embedded theme fonts on every keystroke.
        if (hasNewCss) {
          lastCss = e.data.css;
          document.getElementById('marp-styles').textContent = e.data.css;
        }
        if (hasNewHtml) {
          lastHtml = e.data.html;
          // The body doesn't exist yet when this script runs.
          updateSlides = updateSlides || createSlideUpdater(document.body);
          updateSlides(e.data.html);
        }
        markCurrentSlide();
        if (e.data.scrollToTop) {
          resetZoom();
          return;
        }
        applyZoom();
      }

      ${SLIDE_FRAME_BRIDGE_SCRIPT}
      listenForSlideFramePort(handlePortMessage, null, true);
    </script>
  </head>
  <body></body>
</html>`;

export const PreviewPane = ({
	slides,
	label,
	projectId,
	selectedFileId,
	followSlideIndex,
	onSlideDoubleClick,
}: PreviewPaneProps) => {
	const { resolvedTheme } = useTheme();
	const prevFileKeyRef = useRef<string | null>(null);
	const lastSentCssRef = useRef<{ load: number; css: string } | null>(null);
	const copyTimeoutRef = useRef<number | undefined>(undefined);
	const [zoomPercent, setZoomPercent] = useState(100);
	const [copiedLabel, setCopiedLabel] = useState(false);

	useEffect(() => () => window.clearTimeout(copyTimeoutRef.current), []);
	const { port, load, connect } = useSlideFrameBridge((event) => {
		const payload = event.data;
		if (payload?.type === "marp-zoom-changed" && typeof payload.zoom === "number") {
			setZoomPercent(Math.round(payload.zoom * 100));
			return;
		}
		if (payload?.type === "marp-slide-doubleclick" && typeof payload.index === "number") {
			onSlideDoubleClick?.(payload.index);
			return;
		}
		dispatchSlideFrameKey(payload);
	});

	const sendZoom = (action: "in" | "out" | "reset") => {
		port.current?.postMessage({ type: "marp-zoom", action });
	};

	const copyLabel = async () => {
		if (!label) {
			return;
		}

		try {
			await navigator.clipboard.writeText(label);
			setCopiedLabel(true);
			window.clearTimeout(copyTimeoutRef.current);
			copyTimeoutRef.current = window.setTimeout(() => setCopiedLabel(false), 1200);
		} catch {
			toast.error("Failed to copy file name to clipboard");
		}
	};

	useEffect(() => {
		if (!load || !port.current) {
			return;
		}

		const fileKey = `${projectId}/${selectedFileId}`;
		const scrollToTop = prevFileKeyRef.current !== fileKey;
		prevFileKeyRef.current = fileKey;

		// Match --canvas in index.css because srcDoc cannot read the parent's custom properties.
		const bg = resolvedTheme === "dark" ? "oklch(0.13 0 0)" : "oklch(0.925 0 0)";
		const pageShadow =
			resolvedTheme === "dark" ? "0 4px 16px rgb(0 0 0 / 0.5)" : "0 2px 8px rgb(0 0 0 / 0.14)";
		const fullCss = `
      html, body {
        margin: 0;
        min-height: 100%;
        box-sizing: border-box;
        background: ${bg};
        overflow: auto;
      }
      *, *::before, *::after {
        box-sizing: inherit;
      }
      ${slides.css}
      div.marpit {
        display: flex;
        flex-direction: column;
        gap: 24px;
        align-items: center;
        width: 100%;
        padding: 24px;
        box-sizing: border-box;
      }
      div.marpit > svg[data-marpit-svg],
      body > section {
        flex: 0 0 auto;
        border: 0;
        border-radius: 4px;
        scroll-margin-top: 24px;
        box-shadow: ${pageShadow};
        height: auto !important;
        max-width: 100%;
        width: 100% !important;
      }
      div.marpit > svg[data-current-slide], body > section[data-current-slide] {
        outline: 2px solid ${resolvedTheme === "dark" ? "oklch(0.78 0.115 242)" : "oklch(0.49 0.13 242)"};
        outline-offset: 4px;
      }
    `;
		const shouldSendCss =
			lastSentCssRef.current?.load !== load || lastSentCssRef.current.css !== fullCss;
		if (shouldSendCss) {
			lastSentCssRef.current = { load, css: fullCss };
		}

		port.current.postMessage({
			type: "marp-update",
			scrollToTop,
			...(shouldSendCss ? { css: fullCss } : {}),
			html: slides.html,
		});
	}, [load, slides, resolvedTheme, projectId, selectedFileId, port]);

	useEffect(() => {
		if (!load || !port.current) {
			return;
		}

		port.current.postMessage({ type: "marp-scroll-to-slide", index: followSlideIndex });
	}, [load, followSlideIndex, port]);

	return (
		<div className="relative flex h-full min-h-0 flex-col overflow-hidden border-l border-border bg-canvas">
			<div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3">
				<div className="flex min-w-0 items-center gap-1 text-xs">
					{label ? (
						<span className="truncate font-medium text-foreground">
							<span className="sr-only">Active file: </span>
							{label}
						</span>
					) : (
						<span className="truncate text-muted-foreground">No file selected</span>
					)}
					{label && (
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label="Copy file name"
										onClick={copyLabel}
									>
										{copiedLabel ? <Check className="text-status-success" /> : <Copy />}
									</Button>
								}
							/>
							<TooltipContent>{copiedLabel ? "Copied" : "Copy file name"}</TooltipContent>
						</Tooltip>
					)}
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label="Zoom out"
									onClick={() => sendZoom("out")}
								>
									<MinusIcon />
								</Button>
							}
						/>
						<TooltipContent>Zoom out</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant="ghost"
									size="xs"
									aria-label="Reset zoom"
									onClick={() => sendZoom("reset")}
									className="font-mono tabular-nums"
								>
									{zoomPercent}%
								</Button>
							}
						/>
						<TooltipContent>Reset zoom</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label="Zoom in"
									onClick={() => sendZoom("in")}
								>
									<PlusIcon />
								</Button>
							}
						/>
						<TooltipContent>Zoom in</TooltipContent>
					</Tooltip>
				</div>
			</div>

			<iframe
				title="Marp preview"
				srcDoc={withCspNonce(staticSrcDoc)}
				className="min-h-0 w-full flex-1"
				sandbox="allow-scripts"
				onLoad={connect}
			/>
		</div>
	);
};
