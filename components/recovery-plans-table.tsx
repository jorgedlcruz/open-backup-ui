"use client"
// Open Backup UI v1.6.0

import { Trans } from '@/components/providers/i18n-provider'
import * as React from "react"
import { SortableTableHead } from '@/components/ui/sortable-table-head'
import { sortableColumns } from '@/lib/table-sort'

import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
  getSortedRowModel,
  SortingState,
} from "@tanstack/react-table"
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table"
import { VRORecoveryPlan } from "@/lib/types/veeam"

interface RecoveryPlansTableProps {
  data: VRORecoveryPlan[]
  loading?: boolean
}

const getResultColor = (result?: string) => {
  if (!result) return 'text-muted-foreground'
  
  const resultLower = result.toLowerCase()
  if (resultLower.includes('success') || resultLower.includes('complete')) {
    return 'text-ops-success font-medium'
  }
  if (resultLower.includes('warning')) {
    return 'text-ops-warning font-medium'
  }
  if (resultLower.includes('error') || resultLower.includes('malware')) {
    return 'text-ops-danger font-medium'
  }
  return 'text-muted-foreground'
}

const getStateColor = (state: string) => {
  switch (state.toLowerCase()) {
    case 'ready':
      return 'text-ops-success font-medium'
    case 'running':
      return 'text-ops-active font-medium'
    case 'failovercomplete':
    case 'failbackcomplete':
      return 'text-ops-success font-medium'
    case 'halted':
      return 'text-ops-danger font-medium'
    case 'disabled':
      return 'text-muted-foreground'
    default:
      return 'text-foreground'
  }
}

const columns: ColumnDef<VRORecoveryPlan>[] = [
  {
    accessorKey: "name",
    header: "Plan Name",
    cell: ({ row }) => <div className="font-medium">{row.getValue("name")}</div>,
  },
  {
    accessorKey: "planType",
    header: "Type",
  },
  {
    accessorKey: "stateName",
    header: "State",
    cell: ({ row }) => {
      const state = row.getValue("stateName") as string
      return <div className={getStateColor(state)}><Trans>{state}</Trans></div>
    },
  },
  {
    accessorKey: "planMode",
    header: "Mode",
    cell: ({ row }) => {
      const mode = row.getValue("planMode") as string
      return (
        <span className={mode === 'Enabled' ? 'text-ops-success' : 'text-muted-foreground'}>
          <Trans>{mode}</Trans>
        </span>
      )
    },
  },
  {
    accessorKey: "lastTestResult",
    header: "Last Test",
    cell: ({ row }) => {
      const result = row.getValue("lastTestResult") as string
      const time = row.original.lastTestTime
      return (
        <div>
          <div className={getResultColor(result)}><Trans>{result || 'None'}</Trans></div>
          {time && <div className="text-xs text-muted-foreground">{new Date(time).toLocaleString()}</div>}
        </div>
      )
    },
  },
  {
    accessorKey: "lastCheckResult",
    header: "Last Check",
    cell: ({ row }) => {
      const result = row.getValue("lastCheckResult") as string
      const time = row.original.lastCheckTime
      return (
        <div>
          <div className={getResultColor(result)}><Trans>{result || 'None'}</Trans></div>
          {time && <div className="text-xs text-muted-foreground">{new Date(time).toLocaleString()}</div>}
        </div>
      )
    },
  },
  {
    accessorKey: "progress",
    header: "Progress",
    cell: ({ row }) => {
      const progress = row.getValue("progress") as number
      const isRunning = row.original.isRunning
      
      if (!isRunning && !progress) return <span className="text-muted-foreground">-</span>
      
      return (
        <div className="flex items-center gap-2">
          <div className="w-24 bg-muted rounded-full h-2">
            <div 
              className="bg-chart-2 h-2 rounded-full transition-all"
              style={{ width: `${progress || 0}%` }}
            />
          </div>
          <span className="text-sm">{progress || 0}%</span>
        </div>
      )
    },
  },
  {
    accessorKey: "nearestFailoverScheduleTime",
    header: "Next Failover",
    cell: ({ row }) => {
      const date = row.getValue("nearestFailoverScheduleTime") as string
      return date ? new Date(date).toLocaleString() : <span className="text-muted-foreground"><Trans>Not scheduled</Trans></span>
    },
  },
]

export function RecoveryPlansTable({ data, loading = false }: RecoveryPlansTableProps) {
  const [sorting, setSorting] = React.useState<SortingState>([])

  const table = useReactTable({
    data,
    columns: sortableColumns(columns, sorting, data),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    state: {
      sorting,
    },
  })

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="text-muted-foreground"><Trans>Loading recovery plans...</Trans></div>
      </div>
    )
  }

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center p-8 border rounded-lg">
        <div className="text-muted-foreground"><Trans>No recovery plans found</Trans></div>
      </div>
    )
  }

  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <SortableTableHead key={header.id} header={header}/>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
