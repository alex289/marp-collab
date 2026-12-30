import { Meter } from "@base-ui/react/meter";
import { formatBytes, getStorageLevel } from "@/lib/account";
import { cn } from "@/lib/utils";

const LEVEL_CLASS = {
	ok: "bg-primary",
	high: "bg-status-warning",
	critical: "bg-destructive",
};

export function StorageMeter({
	usedBytes,
	limitBytes,
	label,
	className,
}: {
	usedBytes: number;
	limitBytes: number;
	label: string;
	className?: string;
}) {
	return (
		<Meter.Root
			value={Math.min(usedBytes, limitBytes)}
			max={limitBytes}
			getAriaValueText={() => `${formatBytes(usedBytes)} of ${formatBytes(limitBytes)} used`}
			aria-label={label}
			className={cn("flex flex-col gap-2", className)}
		>
			<Meter.Track className="h-2 overflow-hidden rounded-full bg-muted">
				<Meter.Indicator
					className={cn(
						"rounded-full transition-[width] duration-300 ease-ui",
						usedBytes > 0 && "min-w-1",
						LEVEL_CLASS[getStorageLevel(usedBytes, limitBytes)],
					)}
				/>
			</Meter.Track>
			<p className="text-xs text-muted-foreground tabular-nums">
				<span className="font-medium text-foreground">{formatBytes(usedBytes)}</span> of{" "}
				{formatBytes(limitBytes)} used
			</p>
		</Meter.Root>
	);
}
