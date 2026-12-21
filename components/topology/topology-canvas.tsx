'use client'
// Open Backup UI v1.6.0

import { useI18n } from '@/components/providers/i18n-provider'
import { topologyText, topologyName } from '@/lib/topology/presentation'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, type Node, type NodeProps, type Edge, type ReactFlowInstance } from '@xyflow/react'
import { useTheme } from 'next-themes'
import { Box, BriefcaseBusiness, Database, Loader2 } from 'lucide-react'
import type { TopologyEntity, TopologyGraph } from '@/lib/topology/model'

type EntityNode = Node<{ entity: TopologyEntity; dimmed: boolean; active: boolean; onSelect: (id: string) => void }, 'entity'>
const icons = { workload: Box, job: BriefcaseBusiness, repository: Database }
const colors = { workload: 'var(--ops-active)', job: 'var(--job-tone)', repository: 'var(--ops-success)' }

const TopologyNode = memo(function TopologyNode({ data }: NodeProps<EntityNode>) {
  const { t: localText, formatNumber: number } = useI18n()

  const { entity, dimmed } = data
  const Icon = icons[entity.kind]
  return (
    <button type="button" aria-label={`${topologyText(localText, entity.kind)}: ${topologyName(localText, entity)}. ${topologyText(localText, entity.status, number)}`} aria-pressed={data.active}
      onClick={event => { event.stopPropagation(); data.onSelect(entity.id) }} className={`topology-node text-left ${data.active ? 'is-selected' : ''} ${dimmed ? 'is-dimmed' : ''}`} style={{ borderTopColor: colors[entity.kind] }}>
      {entity.kind !== 'workload' && <Handle type="target" position={Position.Left} />}
      <div className="flex items-center gap-3">
        <span className="rounded-lg bg-muted p-2" style={{ color: colors[entity.kind] }}><Icon size={18} /></span>
        <div className="min-w-0"><div className="truncate font-semibold text-sm" title={topologyName(localText, entity)}>{topologyName(localText, entity)}</div>
          <div className="truncate text-xs text-muted-foreground">{topologyText(localText, entity.subtitle)}</div></div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
        <span className={`size-1.5 rounded-full ${entity.health === 'attention' ? 'bg-ops-warning' : entity.health === 'healthy' ? 'bg-ops-success' : 'bg-muted-foreground'}`} />
        {topologyText(localText, entity.status, number)}
      </div>
      {entity.kind !== 'repository' && <Handle type="source" position={Position.Right} />}
    </button>
  )
})

const nodeTypes = { entity: TopologyNode }

export default function TopologyCanvas({ graph, selectedId, highlightedIds, highlightedLinkIds, onSelect }: {
  graph: TopologyGraph; selectedId: string | null; highlightedIds: Set<string>; highlightedLinkIds: Set<string>; onSelect: (id: string | null) => void
}) {
  const { t: localText, formatNumber: number } = useI18n()

  const { resolvedTheme } = useTheme()
  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(new Map())
  const [layoutError, setLayoutError] = useState(false)
  const [layingOut, setLayingOut] = useState(true)
  const container = useRef<HTMLDivElement>(null)
  const instance = useRef<ReactFlowInstance<EntityNode> | null>(null)
  useEffect(() => {
    if (!container.current) return
    const observer = new ResizeObserver(() => { void instance.current?.fitView({ padding: 0.15, maxZoom: 1 }) })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [layingOut])
  useEffect(() => {
    let cancelled = false
    setLayingOut(true)
    setLayoutError(false)
    async function layout() {
      try {
        const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
        const elk = new ELK()
        const result = await elk.layout({
          id: 'protection',
          layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.separateConnectedComponents': 'false',
            'elk.spacing.nodeNode': '28', 'elk.layered.spacing.nodeNodeBetweenLayers': '110',
            'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX' },
          children: graph.entities.map(entity => ({ id: entity.id, width: 244, height: 110 })),
          edges: graph.links.map(link => ({ id: link.id, sources: [link.source], targets: [link.target] })),
        })
        if (!cancelled) setPositions(new Map(result.children?.map(n => [n.id, { x: n.x || 0, y: n.y || 0 }]) || []))
      } catch {
        // Keep the view usable if automatic layout fails.
        const rows = { workload: 0, job: 0, repository: 0 }
        const columns = { workload: 0, job: 1, repository: 2 }
        if (!cancelled) {
          setLayoutError(true)
          setPositions(new Map(graph.entities.map(e => [e.id, { x: columns[e.kind] * 360, y: rows[e.kind]++ * 138 }])))
        }
      } finally { if (!cancelled) setLayingOut(false) }
    }
    void layout()
    return () => { cancelled = true }
  }, [graph])

  const nodes: EntityNode[] = useMemo(() => graph.entities.map(entity => ({
    id: entity.id, type: 'entity', width: 244, height: 110, measured: { width: 244, height: 110 }, position: positions.get(entity.id) || { x: 0, y: 0 },
    data: { entity, dimmed: !!selectedId && !highlightedIds.has(entity.id), active: selectedId === entity.id, onSelect },
    ariaLabel: localText('{kind}: {name}. {status}. Press Enter to inspect.', { kind: topologyText(localText, entity.kind), name: topologyName(localText, entity), status: topologyText(localText, entity.status, number) }),
    domAttributes: { 'aria-roledescription': localText('Item') },
  })), [graph, positions, selectedId, highlightedIds, onSelect, localText, number])
  const edges: Edge[] = useMemo(() => graph.links.map(link => ({
    ...link, type: 'smoothstep',
    ariaLabel: localText('Connection from {source} to {target}', { source: topologyName(localText, graph.entities.find(entity => entity.id === link.source)!), target: topologyName(localText, graph.entities.find(entity => entity.id === link.target)!) }),
    domAttributes: { 'aria-roledescription': localText('Connection') },
    style: { stroke: selectedId && highlightedLinkIds.has(link.id) ? 'var(--ops-accent)' : 'var(--muted-foreground)', strokeWidth: selectedId && highlightedLinkIds.has(link.id) ? 2.5 : 1.5,
      opacity: selectedId && !highlightedLinkIds.has(link.id) ? 0.1 : 0.65 },
    focusable: false,
  })), [graph, selectedId, highlightedLinkIds, localText])

  if (layingOut) return <div className="flex h-full items-center justify-center gap-2 text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin" />{localText("Arranging protection paths…")}</div>
  return (
    <div ref={container} className="h-full w-full" aria-label={localText("Protection relationship map")}>
      {layoutError && <p className="absolute z-10 bg-background p-2 text-xs" role="status">{localText("Automatic layout unavailable. Using a column layout.")}</p>}
      <ReactFlow<EntityNode> key={graph.entities.map(e => e.id).join('|')} nodes={nodes} edges={edges} nodeTypes={nodeTypes}
        onInit={flow => { instance.current = flow; void flow.fitView({ padding: 0.15, maxZoom: 1 }) }}
        onNodeClick={(_, node) => onSelect(node.id)} onPaneClick={() => onSelect(null)}
        elementsSelectable={false} nodesFocusable={false} nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null}
        fitView fitViewOptions={{ padding: 0.15, maxZoom: 1 }} minZoom={0.08} maxZoom={1.6}
        colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
        ariaLabelConfig={{
          'controls.ariaLabel': localText('Map controls'),
          'controls.zoomIn.ariaLabel': localText('Zoom in'),
          'controls.zoomOut.ariaLabel': localText('Zoom out'),
          'controls.fitView.ariaLabel': localText('Fit view'),
          'minimap.ariaLabel': localText('Minimap'),
          'handle.ariaLabel': localText('Connection point'),
          'node.a11yDescription.default': localText('Press Enter or Space to inspect this item.'),
          'node.a11yDescription.keyboardDisabled': localText('Press Enter or Space to inspect this item.'),
          'edge.a11yDescription.default': localText('Backup relationship'),
        }}>
        <Background gap={22} size={1} color="var(--border)" />
        <Controls showInteractive={false} />
        <MiniMap nodeColor={node => colors[(node.data.entity as TopologyEntity).kind]} pannable zoomable className="!hidden sm:!block" />
      </ReactFlow>
    </div>
  )
}
