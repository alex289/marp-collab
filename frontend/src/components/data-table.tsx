import {
	createSortedRowModel,
	columnVisibilityFeature,
	flexRender,
	rowSortingFeature,
	sortFn_alphanumeric,
	sortFn_datetime,
	sortFn_text,
	tableFeatures,
	useTable,
	type ColumnDef,
	type OnChangeFn,
	type RowData,
	type SortingState,
	type TableOptions,
} from "@tanstack/react-table";
import { cn } from "@/lib/utils";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";

const dataTableFeatures = tableFeatures({
	columnVisibilityFeature,
	rowSortingFeature,
	sortedRowModel: createSortedRowModel(),
	sortFns: {
		alphanumeric: sortFn_alphanumeric,
		datetime: sortFn_datetime,
		text: sortFn_text,
	},
});

export type DataTableFeatures = typeof dataTableFeatures;

type DataTableProps<TData extends RowData> = {
	columns: ColumnDef<DataTableFeatures, TData>[];
	comfortable?: boolean;
	data: TData[];
	emptyMessage?: string;
	getRowId?: TableOptions<DataTableFeatures, TData>["getRowId"];
	label: string;
	onSortingChange?: OnChangeFn<SortingState>;
	sorting?: SortingState;
};

export function DataTable<TData extends RowData>({
	columns,
	comfortable = false,
	data,
	emptyMessage = "No results",
	getRowId,
	label,
	onSortingChange,
	sorting,
}: DataTableProps<TData>) {
	const table = useTable({
		features: dataTableFeatures,
		columns,
		data,
		enableMultiSort: false,
		enableSortingRemoval: false,
		getRowId,
		...(sorting && onSortingChange
			? {
					onSortingChange,
					state: { sorting },
				}
			: {}),
	});

	return (
		<div className="overflow-hidden rounded-lg border bg-card shadow-xs">
			<Table aria-label={label}>
				<TableHeader>
					{table.getHeaderGroups().map((headerGroup) => (
						<TableRow key={headerGroup.id}>
							{headerGroup.headers.map((header) => {
								const canSort = header.column.getCanSort();
								const sortDirection = header.column.getIsSorted();

								return (
									<TableHead
										key={header.id}
										className={cn(comfortable && "h-12", canSort ? "p-0" : comfortable && "px-4")}
										aria-sort={
											canSort
												? sortDirection === "asc"
													? "ascending"
													: sortDirection === "desc"
														? "descending"
														: "none"
												: undefined
										}
									>
										{header.isPlaceholder ? null : canSort ? (
											<button
												type="button"
												className={cn(
													"flex h-full w-full items-center gap-2 px-3 text-left outline-none transition-colors duration-150 ease-ui hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
													sortDirection ? "text-foreground" : "hover:text-foreground",
													comfortable && "px-4",
												)}
												onClick={header.column.getToggleSortingHandler()}
											>
												{flexRender(header.column.columnDef.header, header.getContext())}
												{sortDirection === "asc" ? (
													<ArrowUpIcon className="size-3" aria-hidden="true" />
												) : sortDirection === "desc" ? (
													<ArrowDownIcon className="size-3" aria-hidden="true" />
												) : (
													<ArrowUpDownIcon
														className="size-3 text-muted-foreground"
														aria-hidden="true"
													/>
												)}
											</button>
										) : (
											flexRender(header.column.columnDef.header, header.getContext())
										)}
									</TableHead>
								);
							})}
						</TableRow>
					))}
				</TableHeader>
				<TableBody>
					{table.getRowModel().rows.length > 0 ? (
						table.getRowModel().rows.map((row) => (
							<TableRow key={row.id}>
								{row.getVisibleCells().map((cell) => (
									<TableCell key={cell.id} className={cn(comfortable && "px-4 py-3")}>
										{flexRender(cell.column.columnDef.cell, cell.getContext())}
									</TableCell>
								))}
							</TableRow>
						))
					) : (
						<TableRow>
							<TableCell
								colSpan={columns.length}
								className="h-24 text-center text-muted-foreground"
							>
								{emptyMessage}
							</TableCell>
						</TableRow>
					)}
				</TableBody>
			</Table>
		</div>
	);
}
