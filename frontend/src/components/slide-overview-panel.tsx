import {
	dispatchSlideFrameKey,
	SLIDE_FRAME_BRIDGE_SCRIPT,
	useSlideFrameBridge,
} from "@/hooks/use-slide-frame-bridge";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent } from "@/components/ui/tooltip";
import type { SlideChecks, SlideDisplay } from "@/lib/marp";
import {
	parseSlidePresenterComments,
	resolvePresenterBadge,
	type PresenterUser,
} from "@/lib/presenter-comments";
import {
	editSlideDeck,
	getEditableSlideDeck,
	getSlideSections,
	type DeckBlocks,
	type SlideAction,
	type SlideEdit,
} from "@/lib/slide-blocks";
import { SplitPresentersDialog } from "./dialog/split-presenters";
import { SlideOverviewActions, type ThumbnailMenu } from "./slide-overview-actions";
import { useTheme } from "./theme-provider";
import marpitSvgPolyfillScript from "@marp-team/marpit-svg-polyfill/lib/polyfill.browser.js?raw";
import { withCspNonce } from "@/lib/csp-nonce";

type SlideOverviewPanelProps = {
	markdown: string;
	slides: SlideDisplay;
	deckFileId: string | null;
	presenterUsers?: readonly PresenterUser[];
	slideLines: readonly number[];
	activeIndex: number;
	canEdit: boolean;
	editHint: string;
	onSelectSlide: (index: number) => void;
	/** Applies the edit and returns the edited deck, or null when it was refused. */
	onEdit: (
		source: string,
		fileId: string | null,
		edit: SlideEdit,
		before: SlideChecks,
	) => DeckBlocks | null;
};

// Marpit's child selectors require slides to stay direct children of the container.
// The grid pairs each slide with its sibling number badge.
const staticSrcDoc = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style id="overview-styles"></style>
    <script>
      ${marpitSvgPolyfillScript}
    </script>
    <script>
      var port = null;
      var revision = 0;
      var canReorder = false;
      var activeIndex = -1;
      var selected = null;
      var slides = [];
      var metas = [];
      var labels = [];
      var presenterBadges = [];
      var sectionHeaders = [];
      var hoveredPresenter = -1;
      var pressIndex = -1;
      var pointerId = null;
      var pressTarget = null;
      var pressY = 0;
      var pressScrollY = 0;
      var dragging = false;
      var dragAllowed = false;

      function post(message) {
        if (port) port.postMessage(Object.assign({ revision: revision }, message));
      }

      function activate(index, range) {
        post({ type: selected ? 'overview-slide-select' : 'overview-slide-click', index: index, range: range });
      }

      function clearPresenterHover() {
        if (hoveredPresenter === -1) return;
        hoveredPresenter = -1;
        post({ type: 'overview-presenter-leave' });
      }

      function showPresenterTooltip(index) {
        var badge = presenterBadges[index];
        if (!badge || dragging) return;
        var rect = badge.getBoundingClientRect();
        hoveredPresenter = index;
        post({
          type: 'overview-presenter-hover',
          index: index,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        });
      }

      function createPresenterBadge(index, presenter) {
        var badge = document.createElement('span');
        badge.id = 'thumb-presenter-' + index;
        badge.className = 'thumb-presenter';
        badge.setAttribute('role', 'img');
        badge.setAttribute('aria-label', 'Presenter: ' + presenter.name);
        badge.setAttribute('data-index', String(index));
        badge.style.backgroundImage = presenter.background;

        var srText = document.createElement('span');
        srText.className = 'sr-only';
        srText.textContent = 'Presenter: ' + presenter.name;
        badge.appendChild(srText);

        var initials = document.createElement('span');
        initials.className = 'thumb-presenter-initials';
        initials.setAttribute('aria-hidden', 'true');
        initials.textContent = presenter.initials;
        badge.appendChild(initials);

        if (presenter.image) {
          var img = document.createElement('img');
          img.className = 'thumb-presenter-image';
          img.alt = '';
          img.referrerPolicy = 'no-referrer';
          img.draggable = false;
          img.addEventListener('load', function () {
            badge.classList.add('has-image');
          });
          img.addEventListener('error', function () {
            img.remove();
          });
          img.src = presenter.image;
          if (img.complete && img.naturalWidth > 0) {
            badge.classList.add('has-image');
          }
          badge.appendChild(img);
        }

        badge.addEventListener('pointerenter', function () {
          showPresenterTooltip(index);
        });
        badge.addEventListener('pointerleave', function () {
          if (hoveredPresenter === index) clearPresenterHover();
        });

        return badge;
      }

      function paintPresenters(presenters) {
        clearPresenterHover();
        presenterBadges = [];
        metas.forEach(function (meta, index) {
          var existing = meta.querySelector('.thumb-presenter');
          if (existing) existing.remove();
          var label = labels[index];
          var presenter = presenters && presenters[index];
          if (!presenter) {
            presenterBadges.push(null);
            if (label) label.removeAttribute('aria-describedby');
            return;
          }
          var badge = createPresenterBadge(index, presenter);
          meta.appendChild(badge);
          presenterBadges.push(badge);
          if (label) label.setAttribute('aria-describedby', badge.id);
        });
      }

      function build(html, sections, presenters) {
        var stage = document.getElementById('stage');
        stage.innerHTML = html;

        var grid = stage.querySelector('div.marpit') || stage;
        grid.classList.add('thumb-grid');

        slides = Array.from(grid.querySelectorAll(':scope > svg[data-marpit-svg], :scope > section'));
        metas = [];
        labels = [];
        presenterBadges = [];
        sectionHeaders = [];

        slides.forEach(function (slide, index) {
          var section = sections[index];
          if (section) {
            var header = document.createElement('button');
            header.type = 'button';
            header.className = 'section-header';
            header.dataset.start = String(index);
            header.dataset.end = String(section.end);
            header.textContent = section.name;
            header.addEventListener('click', function () {
              post({ type: selected ? 'overview-section-select' : 'overview-slide-click', index: index });
            });
            sectionHeaders.push(header);
            grid.insertBefore(header, slide);
          }

          // Thumbnail artwork is separate from the controls around it.
          slide.querySelectorAll('a, [tabindex]').forEach(function (element) {
            element.setAttribute('tabindex', '-1');
          });
          slide.addEventListener('click', function (event) { event.preventDefault(); });
          slide.classList.add('thumb-slide');
          slide.setAttribute('data-index', String(index));
          var meta = document.createElement('div');
          meta.className = 'thumb-meta';
          var label = document.createElement('button');
          label.type = 'button';
          label.className = 'thumb-label';
          label.setAttribute('data-index', String(index));
          if (canReorder) label.setAttribute('aria-keyshortcuts', 'Shift+F10');
          label.textContent = String(index + 1);
          label.addEventListener('click', function (e) {
            if (e.detail === 0) activate(index, e.shiftKey);
          });
          label.addEventListener('focus', function () {
            if (label.matches(':focus-visible')) showPresenterTooltip(index);
          });
          label.addEventListener('blur', function () {
            if (hoveredPresenter === index) clearPresenterHover();
          });
          meta.appendChild(label);
          metas.push(meta);
          labels.push(label);
          grid.insertBefore(meta, slide);
        });
        paintPresenters(presenters);
      }

      function paintActive() {
        var selectedSet = new Set(selected);
        slides.forEach(function (slide, index) {
          slide.classList.toggle('is-active', index === activeIndex);
          slide.classList.toggle('is-selected', selectedSet.has(index));
        });
        labels.forEach(function (label, index) {
          label.classList.toggle('is-active', index === activeIndex);
          label.setAttribute('aria-label', (selected ? 'Select slide ' : 'Jump to slide ') + (index + 1));
          if (selected) label.setAttribute('aria-pressed', String(selectedSet.has(index)));
          else label.removeAttribute('aria-pressed');
          if (index === activeIndex) label.setAttribute('aria-current', 'true');
          else label.removeAttribute('aria-current');
        });
        sectionHeaders.forEach(function (header) {
          header.setAttribute('aria-label', (selected ? 'Select section ' : 'Jump to section ') + header.textContent);
          if (!selected) {
            header.removeAttribute('aria-pressed');
            return;
          }
          var start = Number(header.dataset.start);
          var end = Number(header.dataset.end);
          var count = 0;
          for (var index = start; index < end; index++) {
            if (selectedSet.has(index)) count++;
          }
          header.setAttribute('aria-pressed', count === 0 ? 'false' : (
            count === end - start ? 'true' : 'mixed'
          ));
        });
      }

      function revealActive() {
        var target = slides[activeIndex];
        if (!target) return;

        var rect = target.getBoundingClientRect();
        if (rect.top >= 0 && rect.bottom <= window.innerHeight) return;

        target.scrollIntoView({ block: 'nearest' });
      }

      function elementWithIndex(node) {
        while (node && node !== document.body) {
          var index = node.getAttribute && node.getAttribute('data-index');
          if (
            index !== null &&
            (slides[index] === node || labels[index] === node || presenterBadges[index] === node)
          ) {
            return node;
          }
          node = node.parentNode;
        }
        return null;
      }

      function openContextMenu(element, x, y, keyboard) {
        post({
          type: 'overview-slide-contextmenu',
          index: Number(element.dataset.index),
          x: x,
          y: y,
          keyboard: keyboard,
        });
      }

      document.addEventListener('contextmenu', function (e) {
        if (!canReorder) return;
        var element = elementWithIndex(e.target);
        if (!element) return;
        e.preventDefault();
        openContextMenu(element, e.clientX, e.clientY, false);
      });

      // Ignore the dragged slide's rectangle because it moves with the pointer.
      function slotFromPoint(y) {
        for (var i = 0; i < slides.length; i++) {
          if (dragging && i === pressIndex) continue;
          var rect = slides[i].getBoundingClientRect();
          if (y < rect.top + rect.height / 2) return i;
        }
        return slides.length;
      }

      function paintDropSlot(slot) {
        var moving = selected && selected.includes(pressIndex) ? selected : [pressIndex];
        var target = slot - moving.filter(function (index) { return index < slot; }).length;
        var settled = moving.every(function (index, position) { return index === target + position; });
        // Moving down into a section boundary lands at the end of the section
        // above it, so the line is drawn above that section's name.
        var endOfSection = slot === slides.length || (
          target > moving[0] &&
          sectionHeaders.some(function (header) { return Number(header.dataset.start) === slot; })
        );

        slides.forEach(function (slide, index) {
          slide.classList.toggle('drop-before', !settled && !endOfSection && index === slot);
          slide.classList.toggle('drop-after', !settled && endOfSection && index === slot - 1);
        });
      }

      function liftDragged(offset) {
        var slide = slides[pressIndex];
        if (slide) slide.style.setProperty('--drag-offset', offset + 'px');
      }

      function clearDrag() {
        document.body.classList.remove('is-dragging');
        slides.forEach(function (slide) {
          slide.classList.remove('drop-before', 'drop-after', 'is-dragged');
          slide.style.removeProperty('--drag-offset');
        });
        metas.forEach(function (meta) {
          meta.classList.remove('is-dragged-meta');
        });
        labels.forEach(function (label) {
          label.classList.remove('is-dragged-label');
        });
        if (pointerId !== null && pressTarget?.hasPointerCapture(pointerId)) {
          pressTarget.releasePointerCapture(pointerId);
        }
        pointerId = null;
        pressTarget = null;
        pressIndex = -1;
        dragging = false;
        dragAllowed = false;
      }

      document.addEventListener('pointerdown', function (e) {
        clearPresenterHover();
        if (!e.isPrimary || e.button !== 0 || pointerId !== null) return;

        var element = elementWithIndex(e.target);
        if (!element) return;

        pointerId = e.pointerId;
        pressTarget = element;
        pressTarget.setPointerCapture(pointerId);
        pressIndex = Number(element.getAttribute('data-index'));
        pressY = e.clientY;
        pressScrollY = window.scrollY;
        dragging = false;
        // Touch drags would fight the panel's own scrolling, so on touch the
        // number badge is the only drag handle.
        dragAllowed =
          canReorder && (e.pointerType !== 'touch' || element.classList.contains('thumb-label'));
      });

      document.addEventListener(
        'pointermove',
        function (e) {
          if (e.pointerId !== pointerId || !dragAllowed) return;

          if (!dragging) {
            if (Math.abs(e.clientY - pressY) < 6) return;
            dragging = true;
            document.body.classList.add('is-dragging');
            slides[pressIndex].classList.add('is-dragged');
            metas[pressIndex].classList.add('is-dragged-meta');
            labels[pressIndex].classList.add('is-dragged-label');
          }

          e.preventDefault();

          if (e.clientY < 48) window.scrollBy(0, -14);
          else if (e.clientY > window.innerHeight - 48) window.scrollBy(0, 14);

          // Read slide geometry before writing the lifted transform to avoid forced reflow.
          var nextSlot = slotFromPoint(e.clientY);
          liftDragged(e.clientY - pressY + (window.scrollY - pressScrollY));
          paintDropSlot(nextSlot);
        },
        { passive: false }
      );

      document.addEventListener('pointerup', function (e) {
        if (e.pointerId !== pointerId) return;

        var from = pressIndex;
        var slot = dragging ? slotFromPoint(e.clientY) : -1;
        var wasDragging = dragging;
        clearDrag();

        if (!wasDragging) {
          var released = elementWithIndex(document.elementFromPoint(e.clientX, e.clientY));
          if (Number(released?.dataset.index) === from) activate(from, e.shiftKey);
          return;
        }

        if (e.clientX >= 0 && e.clientX < window.innerWidth && e.clientY >= 0 && e.clientY < window.innerHeight) {
          post({ type: 'overview-slide-move', from: from, slot: slot });
        }
      });

      function cancelPointer(e) {
        if (e.pointerId === pointerId) clearDrag();
      }

      document.addEventListener('pointercancel', cancelPointer);
      document.addEventListener('lostpointercapture', cancelPointer);
      document.addEventListener('pointerleave', clearPresenterHover);
      window.addEventListener('scroll', clearPresenterHover, { passive: true });
      window.addEventListener('resize', clearPresenterHover);
      window.addEventListener('blur', function () {
        clearDrag();
        clearPresenterHover();
      });

      // Native image dragging would intercept the slide reorder gesture.
      document.addEventListener('dragstart', function (e) {
        e.preventDefault();
      });

      // Forward keys because events inside the iframe never reach page-level shortcuts.
      function forwardKey(event) {
        if (canReorder && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
          var element = elementWithIndex(event.target);
          if (element) {
            event.preventDefault();
            if (event.type === 'keydown' && !event.repeat) {
              var rect = element.getBoundingClientRect();
              openContextMenu(element, rect.right, rect.bottom, true);
            }
            return;
          }
        }
        if (event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter')) return;
        post(slideFrameKeyMessage(event, false));
      }

      window.addEventListener('keydown', forwardKey);
      window.addEventListener('keyup', forwardKey);

      var lastOverviewCss = null;

      function handlePortMessage(e) {
        if (!e.data) return;

        if (e.data.type === 'overview-update') {
          revision = e.data.revision;
          clearDrag();
          clearPresenterHover();
          canReorder = e.data.canReorder;
          activeIndex = e.data.activeIndex;
          selected = e.data.selected;
          if (typeof e.data.css === 'string' && e.data.css !== lastOverviewCss) {
            lastOverviewCss = e.data.css;
            document.getElementById('overview-styles').textContent = e.data.css;
          }
          document.body.classList.toggle('can-reorder', canReorder);
          build(e.data.html, e.data.sections, e.data.presenters);
          paintActive();
          revealActive();
          return;
        }

        if (e.data.type === 'overview-set-presenters' && e.data.revision === revision) {
          paintPresenters(e.data.presenters);
          return;
        }

        if (e.data.type === 'overview-set-state' && e.data.revision === revision) {
          var activeChanged = activeIndex !== e.data.activeIndex;
          activeIndex = e.data.activeIndex;
          selected = e.data.selected;
          paintActive();
          if (activeChanged && !dragging) revealActive();
        }

        if (e.data.type === 'overview-focus-slide' && e.data.revision === revision) {
          labels[e.data.index]?.focus({ preventScroll: true });
        }
      }

      ${SLIDE_FRAME_BRIDGE_SCRIPT}
      listenForSlideFramePort(handlePortMessage);
    </script>
  </head>
  <body><div id="stage"></div></body>
</html>`;

export const SlideOverviewPanel = ({
	markdown,
	slides,
	deckFileId,
	presenterUsers = [],
	slideLines,
	activeIndex,
	canEdit,
	editHint,
	onSelectSlide,
	onEdit,
}: SlideOverviewPanelProps) => {
	const { resolvedTheme } = useTheme();
	const iframeRef = useRef<HTMLIFrameElement>(null);
	const revision = useRef(0);
	const lastSentPresentersKey = useRef("");
	const lastSentCssRef = useRef<{ load: number; css: string } | null>(null);
	const [selection, setSelection] = useState<{
		key: string;
		indices: number[];
		anchor: number | null;
	} | null>(null);
	const [thumbnailMenu, setThumbnailMenu] = useState<(ThumbnailMenu & { key: string }) | null>(
		null,
	);
	const [splitDialogOpen, setSplitDialogOpen] = useState(false);
	const [presenterTooltip, setPresenterTooltip] = useState<{
		key: string;
		index: number;
		name: string;
		x: number;
		y: number;
		width: number;
		height: number;
	} | null>(null);

	const isMarkdown = deckFileId !== null;
	const rendered = "slideSource" in slides ? slides : null;
	const baseUrl = typeof window === "undefined" ? undefined : window.location.href;
	const slidePresenters = useMemo(
		() =>
			rendered
				? rendered.comments.map((comments) => {
						const presenter = parseSlidePresenterComments(comments).presenter;
						return resolvePresenterBadge(presenter, presenterUsers, baseUrl);
					})
				: [],
		[rendered, presenterUsers, baseUrl],
	);
	const slidePresentersKey = useMemo(() => JSON.stringify(slidePresenters), [slidePresenters]);

	const deck = useMemo(
		() => rendered && getEditableSlideDeck(markdown, rendered.slideSource),
		[markdown, rendered],
	);
	const sections = useMemo(() => (deck ? getSlideSections(deck) : []), [deck]);
	const slideCount = slideLines.length;
	const editable = canEdit && deck !== null;
	// Identify slides by content so an open menu or form cannot retarget after a remote edit.
	const slideKey = (indices: number[], blocks = deck?.blocks) =>
		JSON.stringify([deckFileId, indices.map((index) => blocks?.[index] ?? null)]);
	const currentSelection =
		editable && selection && selection.key === slideKey(selection.indices) ? selection : null;
	if (selection && !currentSelection) {
		setSelection(null);
	}
	const selected = currentSelection?.indices ?? null;
	const currentThumbnailMenu =
		editable && thumbnailMenu && thumbnailMenu.key === slideKey([thumbnailMenu.index])
			? thumbnailMenu
			: null;
	if (thumbnailMenu && !currentThumbnailMenu) {
		setThumbnailMenu(null);
	}
	const currentPresenterTooltip =
		presenterTooltip &&
		!currentThumbnailMenu?.open &&
		presenterTooltip.key ===
			`${deckFileId}:${presenterTooltip.index}:${slidePresenters[presenterTooltip.index]?.name ?? ""}`
			? presenterTooltip
			: null;
	if (presenterTooltip && !currentPresenterTooltip) {
		setPresenterTooltip(null);
	}
	const presenterTooltipAnchor = useMemo(
		() =>
			currentPresenterTooltip && {
				getBoundingClientRect: () =>
					new DOMRect(
						currentPresenterTooltip.x,
						currentPresenterTooltip.y,
						currentPresenterTooltip.width,
						currentPresenterTooltip.height,
					),
			},
		[currentPresenterTooltip],
	);

	function changeSelection(indices: number[] | null, anchor: number | null = null) {
		setSelection(indices && { key: slideKey(indices), indices, anchor });
	}

	function applyAction(action: SlideAction) {
		if (!editable || !deck || !rendered) {
			return;
		}
		const edit = editSlideDeck(deck, action);
		const next = edit && onEdit(markdown, deckFileId, edit, rendered);
		if (!edit || !next) {
			return;
		}
		setThumbnailMenu(null);

		if (selected && action.type === "move") {
			const indices = action.indices.map((_, offset) => edit.index + offset);
			setSelection({ key: slideKey(indices, next.blocks), indices, anchor: edit.index });
		} else {
			setSelection(null);
		}
	}

	const frameState = useRef({
		activeIndex,
		selected,
		presenters: slidePresenters,
		presentersKey: slidePresentersKey,
	});
	useEffect(() => {
		frameState.current = {
			activeIndex,
			selected,
			presenters: slidePresenters,
			presentersKey: slidePresentersKey,
		};
	}, [activeIndex, selected, slidePresenters, slidePresentersKey]);

	const { port, load, connect } = useSlideFrameBridge((event) => {
		const payload = event.data;
		if (payload?.revision !== revision.current) {
			return;
		}

		if (dispatchSlideFrameKey(payload)) {
			return;
		}

		if (payload.type === "overview-presenter-leave") {
			setPresenterTooltip(null);
			return;
		}

		if (
			payload.type === "overview-slide-move" &&
			Number.isInteger(payload.from) &&
			slideLines[payload.from] !== undefined &&
			Number.isInteger(payload.slot)
		) {
			const indices = selected?.includes(payload.from) ? selected : [payload.from];
			applyAction({ type: "move", indices, slot: payload.slot });
			return;
		}

		const index: number = payload.index;
		if (!Number.isInteger(index) || slideLines[index] === undefined) {
			return;
		}

		if (payload.type === "overview-presenter-hover") {
			const frame = iframeRef.current;
			const presenter = slidePresenters[index];
			const { left, top, width, height } = payload;
			if (
				!frame ||
				!presenter ||
				!Number.isFinite(left) ||
				!Number.isFinite(top) ||
				!Number.isFinite(width) ||
				!Number.isFinite(height) ||
				width <= 0 ||
				height <= 0 ||
				left + width < 0 ||
				top + height < 0 ||
				left > frame.clientWidth ||
				top > frame.clientHeight
			) {
				setPresenterTooltip(null);
				return;
			}
			const rect = frame.getBoundingClientRect();
			setPresenterTooltip({
				key: `${deckFileId}:${index}:${presenter.name}`,
				index,
				name: presenter.name,
				x: rect.left + left,
				y: rect.top + top,
				width,
				height,
			});
			return;
		}

		if (payload.type === "overview-slide-contextmenu") {
			setPresenterTooltip(null);
			const frame = iframeRef.current;
			const { x, y } = payload;
			if (
				!editable ||
				!frame ||
				!Number.isFinite(x) ||
				!Number.isFinite(y) ||
				x < 0 ||
				y < 0 ||
				x > frame.clientWidth ||
				y > frame.clientHeight
			) {
				return;
			}
			const rect = frame.getBoundingClientRect();
			setThumbnailMenu({
				key: slideKey([index]),
				index,
				x: rect.left + x,
				y: rect.top + y,
				keyboard: payload.keyboard === true,
				open: true,
			});
			return;
		}

		if (payload.type === "overview-slide-click") {
			onSelectSlide(index);
			return;
		}
		if (
			!editable ||
			(payload.type !== "overview-slide-select" && payload.type !== "overview-section-select")
		) {
			return;
		}
		setSelection((previous) => {
			if (!previous || previous.key !== slideKey(previous.indices)) {
				return previous;
			}
			const next = new Set(previous.indices);
			let anchor = index;
			if (payload.type === "overview-section-select") {
				const section = sections.find(({ start }) => start === index);
				if (!section) {
					return previous;
				}
				const group = Array.from(
					{ length: section.end - section.start },
					(_, offset) => index + offset,
				);
				if (group.every((item) => next.has(item))) {
					for (const item of group) {
						next.delete(item);
					}
				} else {
					for (const item of group) {
						next.add(item);
					}
				}
			} else if (payload.range && previous.anchor !== null) {
				anchor = previous.anchor;
				for (let item = Math.min(index, anchor); item <= Math.max(index, anchor); item += 1) {
					next.add(item);
				}
			} else if (!next.delete(index)) {
				next.add(index);
			}
			const indices = [...next].sort((a, b) => a - b);
			return { key: slideKey(indices), indices, anchor };
		});
	});

	useEffect(() => {
		if (!load || !rendered || !port.current) {
			return;
		}

		// Match index.css because srcDoc cannot read the parent's custom properties.
		// The frame needs the page's color scheme for its background to stay transparent.
		const isDark = resolvedTheme === "dark";
		const pageShadow = isDark ? "0 1px 6px rgb(0 0 0 / 0.55)" : "0 1px 4px rgb(0 0 0 / 0.18)";
		const liftShadow = isDark ? "0 10px 24px rgb(0 0 0 / 0.7)" : "0 10px 24px rgb(0 0 0 / 0.35)";
		const accent = isDark ? "oklch(0.72 0.15 250)" : "oklch(0.52 0.18 255)";
		const muted = isDark ? "oklch(0.65 0 0)" : "oklch(0.45 0 0)";
		const badgeRing = isDark ? "rgb(255 255 255 / 0.14)" : "rgb(0 0 0 / 0.12)";
		const {
			activeIndex: frameActiveIndex,
			selected: frameSelected,
			presenters,
			presentersKey,
		} = frameState.current;
		lastSentPresentersKey.current = presentersKey;

		const fullCss = `
      html, body {
        margin: 0;
        min-height: 100%;
        background: transparent;
        color-scheme: ${resolvedTheme};
        overflow-x: hidden;
        overflow-y: auto;
        font-family: system-ui, -apple-system, sans-serif;
      }
      *, *::before, *::after { box-sizing: border-box; }
      /* Thumbnails are a navigation surface, not readable text — a drag across
         them must reorder slides, never smear a text selection over the deck. */
      body, body * {
        -webkit-user-select: none;
        user-select: none;
        -webkit-user-drag: none;
      }
      ${rendered.css}
      .thumb-grid {
        display: grid;
        grid-template-columns: 1.6rem minmax(0, 1fr);
        align-items: start;
        gap: 10px 6px;
        width: 100%;
        padding: 10px 12px 28px 8px;
      }
      .thumb-grid > .thumb-slide {
        /* Slide artwork renders as in the preview, whatever the app theme. */
        color-scheme: light;
        grid-column: 2;
        width: 100% !important;
        height: auto !important;
        max-width: 100%;
        border: 0;
        border-radius: 3px;
        box-shadow: ${pageShadow};
        outline: 2px solid transparent;
        outline-offset: 2px;
        cursor: pointer;
        transition: outline-color 120ms ease;
      }
      .thumb-grid > .thumb-slide * { pointer-events: none; }
      .thumb-grid > .thumb-slide.is-selected { box-shadow: 0 0 0 3px ${accent}; }
      .thumb-grid > .thumb-slide.is-active { outline-color: ${accent}; }
      .thumb-grid > .thumb-slide.drop-before { box-shadow: 0 -4px 0 -1px ${accent}, ${pageShadow}; }
      .thumb-grid > .thumb-slide.drop-after { box-shadow: 0 4px 0 -1px ${accent}, ${pageShadow}; }
      /* The picked-up slide leaves its slot behind and rides the cursor, so the
         gap it came from stays visible as the drop indicator moves. Listed last
         so the lift wins over any drop-indicator shadow. */
      .thumb-grid > .thumb-slide.is-dragged {
        transform: translateY(var(--drag-offset, 0px)) scale(1.04) rotate(-1deg);
        transform-origin: center;
        transition: none;
        position: relative;
        z-index: 2;
        opacity: 0.92;
        outline-color: ${accent};
        box-shadow: ${liftShadow};
      }
      body.is-dragging .thumb-meta { opacity: 0.45; }
      body.is-dragging .thumb-meta.is-dragged-meta { opacity: 1; }
      body.is-dragging .thumb-label.is-dragged-label {
        color: ${accent};
        font-weight: 600;
      }
      .section-header, .thumb-label {
        border: 0;
        background: transparent;
        color: ${muted};
        font-family: inherit;
        cursor: pointer;
      }
      .section-header:focus-visible, .thumb-label:focus-visible {
        outline: 2px solid ${accent};
        outline-offset: 1px;
      }
      .section-header {
        grid-column: 1 / -1;
        padding: 6px 4px 5px;
        border-bottom: 1px solid color-mix(in srgb, ${muted} 35%, transparent);
        text-align: left;
        font-size: 11px;
        font-weight: 500;
        overflow-wrap: anywhere;
      }
      .thumb-meta {
        grid-column: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 4px;
        width: 100%;
      }
      .thumb-label {
        display: grid;
        place-items: center;
        min-height: 24px;
        width: 100%;
        padding: 0;
        border-radius: 4px;
        font-size: 10px;
        font-variant-numeric: tabular-nums;
      }
      .thumb-presenter {
        position: relative;
        display: grid;
        place-items: center;
        width: 20px;
        height: 20px;
        border-radius: 9999px;
        overflow: hidden;
        color: #fff;
        font-size: 11px;
        font-weight: 600;
        line-height: 1;
        cursor: pointer;
        box-shadow: 0 0 0 1px ${badgeRing};
      }
      .thumb-presenter-initials { pointer-events: none; }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
      .thumb-presenter-image {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        opacity: 0;
        pointer-events: none;
      }
      .thumb-presenter.has-image .thumb-presenter-image { opacity: 1; }
      .thumb-label[aria-pressed] {
        border: 1px solid color-mix(in srgb, ${muted} 50%, transparent);
      }
      .thumb-label[aria-pressed="true"] {
        color: ${accent};
        border-color: ${accent};
        background: color-mix(in srgb, ${accent} 15%, transparent);
        font-weight: 600;
      }
      @media (prefers-reduced-motion: reduce) {
        .thumb-grid > .thumb-slide { transition: none; }
      }
      .thumb-label.is-active { color: ${accent}; font-weight: 600; }
      body.can-reorder .thumb-label { cursor: grab; touch-action: none; }
      body.can-reorder .thumb-presenter { cursor: grab; }
      body.is-dragging, body.is-dragging .thumb-label, body.is-dragging .thumb-presenter { cursor: grabbing; }
    `;
		const shouldSendCss =
			lastSentCssRef.current?.load !== load || lastSentCssRef.current.css !== fullCss;
		if (shouldSendCss) {
			lastSentCssRef.current = { load, css: fullCss };
		}

		port.current.postMessage({
			type: "overview-update",
			revision: ++revision.current,
			activeIndex: frameActiveIndex,
			selected: frameSelected,
			presenters,
			canReorder: editable,
			sections: Object.fromEntries(
				sections.filter(({ name }) => name).map((section) => [section.start, section]),
			),
			html: rendered.html,
			...(shouldSendCss ? { css: fullCss } : {}),
		});
	}, [load, rendered, resolvedTheme, editable, sections, port]);

	useEffect(() => {
		if (!load || !rendered || lastSentPresentersKey.current === slidePresentersKey) {
			return;
		}
		lastSentPresentersKey.current = slidePresentersKey;
		port.current?.postMessage({
			type: "overview-set-presenters",
			revision: revision.current,
			presenters: frameState.current.presenters,
		});
	}, [load, rendered, slidePresentersKey, port]);

	useEffect(() => {
		if (!load) {
			return;
		}
		port.current?.postMessage({
			type: "overview-set-state",
			revision: revision.current,
			activeIndex,
			selected,
		});
	}, [load, activeIndex, selected, port]);

	return (
		<SidebarGroup className="h-full min-h-0">
			<SidebarGroupLabel className="flex shrink-0 items-center gap-2 pb-2 pl-0">
				{!selected && (
					<>
						<LayoutGrid className="size-4" />
						<span>Slides</span>
						{isMarkdown ? (
							<span className="text-muted-foreground tabular-nums">{slideCount}</span>
						) : null}
					</>
				)}
				{isMarkdown && editable && rendered && (
					<SlideOverviewActions
						key={deckFileId}
						slideKey={(index) => slideKey([index])}
						slideCount={slideCount}
						activeIndex={Math.max(0, activeIndex)}
						sections={sections}
						selected={selected}
						thumbnailMenu={currentThumbnailMenu}
						iframeRef={iframeRef}
						onCloseThumbnailMenu={() =>
							setThumbnailMenu((menu) => (menu?.open ? { ...menu, open: false } : menu))
						}
						onFocusThumbnail={(index) =>
							port.current?.postMessage({
								type: "overview-focus-slide",
								revision: revision.current,
								index,
							})
						}
						onChangeSelection={changeSelection}
						onAction={applyAction}
						onSplitPresenters={() => setSplitDialogOpen(true)}
					/>
				)}
			</SidebarGroupLabel>
			{rendered && (
				<SplitPresentersDialog
					open={splitDialogOpen && editable}
					onOpenChange={setSplitDialogOpen}
					slides={rendered}
					presenterUsers={presenterUsers}
					onSplit={(presenters) =>
						applyAction({
							type: "assign-presenters",
							index: Math.max(0, activeIndex),
							current: rendered.comments.map(
								(comments) => parseSlidePresenterComments(comments).presenter,
							),
							presenters,
						})
					}
				/>
			)}
			<SidebarGroupContent className="flex min-h-0 flex-1 flex-col">
				{!isMarkdown ? (
					<p className="px-2 text-xs text-muted-foreground">
						Slides are available for Markdown decks
					</p>
				) : !rendered ? (
					<p className="px-2 text-xs text-muted-foreground">
						This deck can&apos;t be rendered right now. Fix the Marp error in the preview to see
						thumbnails.
					</p>
				) : (
					<>
						<iframe
							ref={iframeRef}
							title="Slide overview"
							srcDoc={withCspNonce(staticSrcDoc)}
							className="min-h-0 w-full flex-1"
							sandbox="allow-scripts"
							onLoad={connect}
						/>
						<Tooltip
							open={currentPresenterTooltip !== null}
							disableHoverablePopup
							onOpenChange={(open) => {
								if (!open) {
									setPresenterTooltip(null);
								}
							}}
						>
							{currentPresenterTooltip ? (
								<TooltipContent
									anchor={presenterTooltipAnchor}
									side="bottom"
									align="start"
									sideOffset={6}
								>
									Presenter: {currentPresenterTooltip.name}
								</TooltipContent>
							) : null}
						</Tooltip>
						<p className="shrink-0 px-2 pt-2 text-xs text-center text-muted-foreground">
							{!canEdit
								? editHint
								: !editable
									? "Edit this deck’s slide breaks in the source"
									: selected
										? "Click to select. Shift-click for a range. Drag to move."
										: "Click to jump. Drag to move. Right-click for actions."}
						</p>
					</>
				)}
			</SidebarGroupContent>
		</SidebarGroup>
	);
};
