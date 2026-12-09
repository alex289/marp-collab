import { useEffect, useState } from "react";

export default function useIsUserOffline() {
	const [isUserOffline, setIsUserOffline] = useState(!navigator.onLine);

	useEffect(() => {
		const handleOnline = () => {
			setIsUserOffline(false);
		};
		const handleOffline = () => {
			setIsUserOffline(true);
		};

		window.addEventListener("online", handleOnline);
		window.addEventListener("offline", handleOffline);

		return () => {
			window.removeEventListener("online", handleOnline);
			window.removeEventListener("offline", handleOffline);
		};
	}, []);

	return isUserOffline;
}
