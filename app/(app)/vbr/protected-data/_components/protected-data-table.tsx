"use client"
// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'

import { GridColumnChoice,GridViewMenu } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'

import { SortableTableHead } from '@/components/ui/sortable-table-head'
import { sortableColumns } from '@/lib/table-sort'
import * as React from "react"

import {
ColumnDef,
ColumnFiltersState,
SortingState,
VisibilityState,
flexRender,
getCoreRowModel,
getFilteredRowModel,
getPaginationRowModel,
getSortedRowModel,
useReactTable,
} from "@tanstack/react-table"
import { AlertTriangle,CheckCircle2,Shield,SlidersHorizontal } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
DropdownMenu,
DropdownMenuCheckboxItem,
DropdownMenuContent,
DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Table,TableBody,TableCell,TableHeader,TableRow } from "@/components/ui/table"
import { VeeamProtectedWorkload } from "@/lib/types/veeam"
import { useRouter } from "next/navigation"

interface DataTableProps {
    data: VeeamProtectedWorkload[]
    loading?: boolean
}

export function ProtectedDataTable({ data, loading }: DataTableProps) {
  const { t: uiText } = useI18n()

    const [sorting, setSorting] = React.useState<SortingState>([])
    const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([])
    const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({})
    const [rowSelection, setRowSelection] = React.useState({})
    const [globalFilter, setGlobalFilter] = React.useState("")
    const router = useRouter()

    const handleWorkloadClick = React.useCallback((workload: VeeamProtectedWorkload) => {
        const params = new URLSearchParams()
        if (workload.backupId) params.append("backupId", workload.backupId)
        if (workload.id) params.append("objectId", workload.id)
        else if (workload.objectId) params.append("objectId", workload.objectId)

        if (workload.name) params.append("name", workload.name)

        router.push(`/vbr/protected-data/restore-points?${params.toString()}`)
    }, [router])

    const columns = React.useMemo<ColumnDef<VeeamProtectedWorkload>[]>(() => [
        {
            accessorKey: "name",
            header: "Workload Name",
            cell: ({ row }) => (
                <div
                    className="font-medium hover:underline text-primary cursor-pointer truncate max-w-[300px]"
                    onClick={() => handleWorkloadClick(row.original)}
                >
                    {row.getValue("name")}
                </div>
            ),
        },
        {
            accessorKey: "type",
            header: "Type",
            cell: ({ row }) => (
                <Badge variant="outline" className="font-normal capitalize">
                    {uiText(row.getValue<string>("type") || "Unknown")}
                </Badge>
            ),
        },
        {
            accessorKey: "platformName",
            header: "Platform",
            cell: ({ row }) => (
                <div className="text-muted-foreground text-sm">{row.getValue("platformName")}</div>
            ),
        },
        {
            id: "restorePointsCount",
            accessorFn: (row) => Number(row.restorePointsCount || 0),
            header: "Points",
            cell: ({ row }) => {
                const count = row.getValue("restorePointsCount") as number;
                return (
                    <div className="flex items-center justify-center font-mono text-sm">
                        <Shield className="w-3 h-3 mr-1 text-primary/70" />
                        {count}
                    </div>
                )
            },
        },
        {
            accessorKey: "lastRunFailed",
            header: "Last Job Status",
            cell: ({ row }) => {
                const failed = row.getValue("lastRunFailed") as boolean;
                if (failed === true) {
                    return (
                        <Badge variant="destructive" className="gap-1">
                            <AlertTriangle className="w-3 h-3" /> {uiText("Failed")}
                        </Badge>
                    )
                }
                // If failed is false explicitly, it's a success
                if (failed === false) {
                    return (
                        <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200 gap-1">
                            <CheckCircle2 className="w-3 h-3" /> {uiText("Protected")}
                        </Badge>
                    )
                }
                return <span className="text-muted-foreground">-</span>
            },
        },
    ], [handleWorkloadClick, uiText])

    const table = useReactTable({
        data,
        columns: sortableColumns(columns, sorting, data),
        onSortingChange: setSorting,
        onColumnFiltersChange: setColumnFilters,
        getCoreRowModel: getCoreRowModel(),
        getPaginationRowModel: getPaginationRowModel(),
        getSortedRowModel: getSortedRowModel(),
        getFilteredRowModel: getFilteredRowModel(),
        onColumnVisibilityChange: setColumnVisibility,
        onRowSelectionChange: setRowSelection,
        onGlobalFilterChange: setGlobalFilter,
        globalFilterFn: "includesString",
        state: {
            sorting,
            columnFilters,
            columnVisibility,
            rowSelection,
            globalFilter,
        },
        initialState: {
            pagination: {
                pageSize: 10
            }
        }
    })

    // Loading Skeleton
    if (loading) {
        return (
            <div className="space-y-4">
                <div className="flex items-center justify-between">
                    <div className="h-10 w-[250px] bg-muted animate-pulse rounded-md" />
                    <div className="h-10 w-[100px] bg-muted animate-pulse rounded-md" />
                </div>
                <div className="rounded-md border p-4 space-y-4">
                    {[1, 2, 3, 4, 5].map(i => (
                        <div key={i} className="h-12 w-full bg-muted/50 animate-pulse rounded-md" />
                    ))}
                </div>
            </div>
        )
    }

    return (
        <div className="w-full space-y-4">
            {/* Filters Toolbar */}
            <FilterWorkspace label="Grid filters" search={<><Input
                        placeholder={uiText("Filter protected data...")}
                        value={globalFilter ?? ""}
                        onChange={(event) => setGlobalFilter(event.target.value)}
                        className="h-8 w-[150px] lg:w-[250px]"
                    /></>} onClear={()=>{table.resetColumnFilters();table.setGlobalFilter('')}} filters={null} actions={<><GridViewMenu><fieldset className="grid-column-fields"><legend>{uiText("Visible columns")}</legend>
                        {table
                            .getAllColumns()
                            .filter((column) => column.getCanHide())
                            .map((column) => {
                                return (
                                    <GridColumnChoice
                                        key={typeof column.columnDef.header === "string" ? uiText(column.columnDef.header) : column.id}
                                        className="capitalize"
                                        checked={column.getIsVisible()}
                                        onCheckedChange={(value) =>
                                            column.toggleVisibility(!!value)
                                        }
                                    >
                                        {column.id}
                                    </GridColumnChoice>
                                )
                            })}
                    </fieldset></GridViewMenu><DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="sm" className="h-8 border-dashed">
                                <SlidersHorizontal className="mr-2 h-4 w-4" />
                                {uiText("Status")}
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                            <DropdownMenuCheckboxItem
                                checked={(table.getColumn("lastRunFailed")?.getFilterValue() as boolean) === false}
                                onCheckedChange={(val) => table.getColumn("lastRunFailed")?.setFilterValue(val ? false : undefined)}
                            >
                                {uiText("Protected (Success)")}
                            </DropdownMenuCheckboxItem>
                            <DropdownMenuCheckboxItem
                                checked={(table.getColumn("lastRunFailed")?.getFilterValue() as boolean) === true}
                                onCheckedChange={(val) => table.getColumn("lastRunFailed")?.setFilterValue(val ? true : undefined)}
                            >
                                {uiText("Failed")}
                            </DropdownMenuCheckboxItem>
                        </DropdownMenuContent>
                    </DropdownMenu></>}>
{/* Table */}
<div className="rounded-md border bg-card shadow-sm">
                <Table>
                    <TableHeader>
                        {table.getHeaderGroups().map((headerGroup) => (
                            <TableRow key={headerGroup.id} className="hover:bg-transparent">
                                {headerGroup.headers.map((header) => {
                                    return (
                                        <SortableTableHead key={header.id} header={header}/>
                                    )
                                })}
                            </TableRow>
                        ))}
                    </TableHeader>
                    <TableBody>
                        {table.getRowModel().rows?.length ? (
                            table.getRowModel().rows.map((row) => (
                                <TableRow
                                    key={row.id}
                                    data-state={row.getIsSelected() && "selected"}
                                    className="hover:bg-muted/50"
                                >
                                    {row.getVisibleCells().map((cell) => (
                                        <TableCell key={cell.id} className="py-3">
                                            {flexRender(
                                                cell.column.columnDef.cell,
                                                cell.getContext()
                                            )}
                                        </TableCell>
                                    ))}
                                </TableRow>
                            ))
                        ) : (
                            <TableRow>
                                <TableCell
                                    colSpan={columns.length}
                                    className="h-32 text-center text-muted-foreground"
                                >
                                    {uiText("No protected workloads found.")}
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
{/* Pagination */}
<div className="flex items-center justify-end space-x-2 py-4">
                <div className="flex-1 text-sm text-muted-foreground">
                    {table.getFilteredRowModel().rows.length} {uiText("protected workloads")}
                </div>
                <div className="space-x-2">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => table.previousPage()}
                        disabled={!table.getCanPreviousPage()}
                    >
                        {uiText("Previous")}
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => table.nextPage()}
                        disabled={!table.getCanNextPage()}
                    >
                        {uiText("Next")}
                    </Button>
                </div>
            </div>
</FilterWorkspace></div>
    )
}
