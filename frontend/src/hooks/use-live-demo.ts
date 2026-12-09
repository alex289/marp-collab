import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { openDemoWindow, supportsDemoWindow } from "@/lib/demo-window";
import {
	hasDemoAudience,
	publishDemoShare,
	registerDemoPresenter,
	stopDemoStream,
} from "@/lib/demo-share";

export function useLiveDemo(
	deck: string | null,
	mode: "present" | "viewer" | undefined,
	onLocalDemoChange?: (active: boolean) => void,
) {
	const isPresentation = mode !== undefined;
	const isViewer = mode === "viewer";
	const presenterDemoDeck = mode === "present" ? deck : null;
	const [isDemo, setIsDemo] = useState(false);
	const isDemoRef = useRef(false);
	const ownsLocalDemoRef = useRef(false);
	const [isSharingDemo, setIsSharingDemo] = useState(false);
	// React dev tooling inspects props. Passing the PiP window would expose cross-origin frames.
	const [demoContainer, setDemoContainer] = useState<HTMLElement | null>(null);
	const demoWindowRef = useRef<Window | null>(null);
	const stopDemoShareRef = useRef<(() => void) | null>(null);
	const demoCapturePendingRef = useRef(false);
	// A pending picker or floating window may resolve after leaving the deck.
	const demoRequestRef = useRef(0);
	const onLocalDemoChangeRef = useRef(onLocalDemoChange);
	useEffect(() => {
		onLocalDemoChangeRef.current = onLocalDemoChange;
	}, [onLocalDemoChange]);
	const setSyncedDemo = useCallback((active: boolean) => {
		isDemoRef.current = active;
		if (!active) {
			ownsLocalDemoRef.current = false;
		}
		setIsDemo(active);
	}, []);
	const setLocalDemo = useCallback((active: boolean) => {
		const changed = isDemoRef.current !== active;
		isDemoRef.current = active;
		ownsLocalDemoRef.current = active;
		setIsDemo(active);
		if (changed) {
			onLocalDemoChangeRef.current?.(active);
		}
	}, []);
	const closeDemoOutput = useCallback(() => {
		demoRequestRef.current += 1;
		stopDemoShareRef.current?.();
		stopDemoShareRef.current = null;
		const current = demoWindowRef.current;
		demoWindowRef.current = null;
		current?.close();
	}, []);
	const stopDemo = useCallback(() => {
		closeDemoOutput();
		setLocalDemo(false);
	}, [closeDemoOutput, setLocalDemo]);
	const slideHasSpeakerNotesRef = useRef(false);
	const handleHasSpeakerNotesChange = useCallback((hasSpeakerNotes: boolean) => {
		slideHasSpeakerNotesRef.current = hasSpeakerNotes;
	}, []);

	const [previousDemoDeck, setPreviousDemoDeck] = useState(presenterDemoDeck);
	if (previousDemoDeck !== presenterDemoDeck) {
		setPreviousDemoDeck(presenterDemoDeck);
		setIsDemo(false);
	}
	if (!isDemo && isSharingDemo) {
		setIsSharingDemo(false);
	}
	if (!isDemo && demoContainer) {
		setDemoContainer(null);
	}

	useEffect(() => {
		isDemoRef.current = isDemo;
		if (!isDemo) {
			ownsLocalDemoRef.current = false;
			closeDemoOutput();
		}
	}, [isDemo, closeDemoOutput]);

	useEffect(() => {
		if (!isPresentation) {
			return;
		}

		const unregisterPresenter = presenterDemoDeck
			? registerDemoPresenter(presenterDemoDeck, () => {
					stopDemo();
				})
			: undefined;
		const handlePageHide = () => {
			// Only the window that actually started the local demo ends it on unload/reload.
			if (ownsLocalDemoRef.current) {
				stopDemo();
			}
		};
		if (!isViewer) {
			window.addEventListener("pagehide", handlePageHide);
		}
		return () => {
			unregisterPresenter?.();
			window.removeEventListener("pagehide", handlePageHide);
			closeDemoOutput();
		};
	}, [isPresentation, isViewer, deck, presenterDemoDeck, closeDemoOutput, stopDemo]);

	const startDemo = useCallback(async () => {
		if (demoCapturePendingRef.current) {
			return;
		}
		const request = ++demoRequestRef.current;
		if (
			presenterDemoDeck &&
			hasDemoAudience(presenterDemoDeck) &&
			navigator.mediaDevices?.getDisplayMedia
		) {
			demoCapturePendingRef.current = true;
			let stream: MediaStream;
			try {
				const options = {
					video: true,
					audio: false,
					selfBrowserSurface: "exclude",
					monitorTypeSurfaces: "exclude",
				} as const;
				stream = await navigator.mediaDevices.getDisplayMedia(options);
			} catch (error) {
				if (
					request === demoRequestRef.current &&
					!(error instanceof DOMException && error.name === "NotAllowedError")
				) {
					toast.error("Could not share the demo. Try choosing the tab or window again.");
				}
				return;
			} finally {
				demoCapturePendingRef.current = false;
			}

			if (request !== demoRequestRef.current) {
				stopDemoStream(stream);
				return;
			}
			const stop = publishDemoShare(presenterDemoDeck, stream, stopDemo);
			if (!stop) {
				toast.info("Demo sharing ended before it reached the audience window.");
				return;
			}
			stopDemoShareRef.current = stop;
			setIsSharingDemo(true);
			setLocalDemo(true);
			return;
		}

		setLocalDemo(true);
		const opened = await openDemoWindow({ compact: !slideHasSpeakerNotesRef.current });
		if (request !== demoRequestRef.current) {
			opened?.close();
			return;
		}
		if (!opened) {
			if (!supportsDemoWindow()) {
				toast.info("Floating demo controls need Chrome or Edge. Press L to end the demo.");
			}
			return;
		}

		demoWindowRef.current = opened;
		setDemoContainer(opened.document.body);
		// Closing the floating controls ends the live demo.
		opened.addEventListener(
			"pagehide",
			() => {
				if (demoWindowRef.current !== opened) {
					return;
				}
				demoWindowRef.current = null;
				setLocalDemo(false);
			},
			{ once: true },
		);
	}, [presenterDemoDeck, setLocalDemo, stopDemo]);

	const endLocalDemo = useCallback(() => {
		if (demoWindowRef.current) {
			window.focus();
		}
		stopDemo();
	}, [stopDemo]);

	return {
		presenterDemoDeck,
		isDemo,
		setIsDemo: setSyncedDemo,
		isSharingDemo,
		demoContainer,
		handleHasSpeakerNotesChange,
		startDemo,
		endLocalDemo,
	};
}
