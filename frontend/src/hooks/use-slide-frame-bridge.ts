import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";

const CONNECT_MESSAGE = "init-port";
const HELLO_MESSAGE = "slide-frame-hello";
const LINK_MESSAGE = "slide-frame-link";
const KEYBOARD_MESSAGE = "presentation-key";

/**
 * Proves that the document answering on a port is one of our srcdoc frames. A slide link can
 * navigate a sandboxed frame to another page, and that page receives the next `init-port`
 * because the opaque sandbox origin cannot be targeted. It cannot read this value, so the
 * parent never trusts or feeds its port.
 */
const FRAME_NONCE = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
	byte.toString(16).padStart(2, "0"),
).join("");

const OPENABLE_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function openSlideLink(href: unknown) {
	if (typeof href !== "string") {
		return;
	}
	let url: URL;
	try {
		url = new URL(href, window.location.href);
	} catch {
		return;
	}
	if (OPENABLE_LINK_PROTOCOLS.has(url.protocol)) {
		window.open(url.href, "_blank", "noopener,noreferrer");
	}
}

/** Shared transport for slide documents running in opaque-origin sandboxes. */
export function useSlideFrameBridge(
	onMessage: (event: MessageEvent) => void,
	onConnect?: (port: MessagePort) => void,
) {
	const port = useRef<MessagePort | null>(null);
	const pending = useRef<MessagePort | null>(null);
	const handler = useRef(onMessage);
	const connectHandler = useRef(onConnect);
	const [load, setLoad] = useState(0);

	useEffect(() => {
		handler.current = onMessage;
		connectHandler.current = onConnect;
	}, [onMessage, onConnect]);

	useEffect(
		() => () => {
			port.current?.close();
			port.current = null;
			pending.current?.close();
			pending.current = null;
		},
		[],
	);

	const connect = useCallback((event: SyntheticEvent<HTMLIFrameElement>) => {
		const frame = event.currentTarget.contentWindow;
		if (!frame) {
			return;
		}

		// Every load replaces the document, including navigations away from the srcdoc.
		port.current?.close();
		port.current = null;
		pending.current?.close();
		const { port1, port2 } = new MessageChannel();
		pending.current = port1;
		port1.onmessage = (message) => {
			if (port.current === port1) {
				if (message.data?.type === LINK_MESSAGE) {
					openSlideLink(message.data.href);
					return;
				}
				handler.current(message);
				return;
			}
			if (
				pending.current === port1 &&
				message.data?.type === HELLO_MESSAGE &&
				message.data.nonce === FRAME_NONCE
			) {
				pending.current = null;
				port.current = port1;
				connectHandler.current?.(port1);
				setLoad((previous) => previous + 1);
			}
		};
		// An opaque sandbox has no addressable origin. Send the port only to this iframe.
		frame.postMessage({ type: CONNECT_MESSAGE }, "*", [port2]);
	}, []);

	return { port, load, connect };
}

export const SLIDE_FRAME_BRIDGE_SCRIPT = `
  function listenForSlideFramePort(handleMessage, onConnect, forwardLinks) {
    // Following a slide link would replace this document inside the preview. Open it from
    // the parent instead, or not at all for frames that use clicks for their own actions.
    document.addEventListener('click', function (event) {
      var link = event.target && event.target.closest
        ? event.target.closest('a[href], a[*|href]')
        : null;
      // SVG links, such as those in math, expose \`href\` as an object rather than a string.
      var href = link ? link.getAttribute('href') || link.getAttribute('xlink:href') || '' : '';
      if (!link || href.charAt(0) === '#') return;
      event.preventDefault();
      if (!forwardLinks || !port) return;
      try {
        href = new URL(href, document.baseURI).href;
      } catch (error) {
        return;
      }
      port.postMessage({ type: '${LINK_MESSAGE}', href: href });
    }, true);
    window.addEventListener('message', function (event) {
      if (event.source !== window.parent ||
          !event.data || event.data.type !== '${CONNECT_MESSAGE}' || !event.ports[0]) return;
      if (port) port.close();
      port = event.ports[0];
      port.onmessage = handleMessage;
      port.postMessage({ type: '${HELLO_MESSAGE}', nonce: '${FRAME_NONCE}' });
      if (onConnect) onConnect();
    });
  }

  function slideFrameKeyMessage(event, includeRepeat) {
    return {
      type: '${KEYBOARD_MESSAGE}',
      eventType: event.type,
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      repeat: includeRepeat && event.repeat,
    };
  }
`;

export function dispatchSlideFrameKey(data: unknown): boolean {
	if (!data || typeof data !== "object") {
		return false;
	}
	const payload = data as Partial<KeyboardEvent> & { eventType?: unknown };
	if (payload.type !== KEYBOARD_MESSAGE) {
		return false;
	}

	if (
		(payload.eventType === "keydown" || payload.eventType === "keyup") &&
		typeof payload.key === "string" &&
		typeof payload.code === "string"
	) {
		document.dispatchEvent(
			new KeyboardEvent(payload.eventType, {
				key: payload.key,
				code: payload.code,
				ctrlKey: payload.ctrlKey === true,
				shiftKey: payload.shiftKey === true,
				altKey: payload.altKey === true,
				metaKey: payload.metaKey === true,
				repeat: payload.repeat === true,
				bubbles: true,
				cancelable: true,
			}),
		);
	}
	return true;
}
