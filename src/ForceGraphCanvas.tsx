import React from "react";

import { useRef, useCallback, useEffect, useState, useMemo } from "react";
import ForceGraph2D from "react-force-graph-2d";

export interface GraphNode {
  id: string;
  name?: string;
  label?: string;
  group?: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  [key: string]: unknown;
}

export interface GraphLink {
  source: string | GraphNode;
  target: string | GraphNode;
  value?: number;
  [key: string]: unknown;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

interface Props {
  data: GraphData;
  gravity?: number;
  chargeStrength?: number;
  linkDistance?: number;
  highlightNodeIds?: Set<string>;
  onNodeClick?: (node: GraphNode) => void;
  onBackgroundClick?: () => void;
  visibleGroups?: Set<number>;
  showLabels?: boolean;
  showEdges?: boolean;
  showTooltip?: boolean;
  /** externally-selected node id, so canvas can re-center */
  directed?: boolean;
  selectedNodeId?: string | null;
  /** Increment to trigger a simulation reset (clear pinned positions + reheat). */
  simResetTrigger?: number;
}

const GROUP_COLORS = [
  "#60a5fa", "#34d399", "#f87171", "#fbbf24", "#a78bfa",
  "#fb923c", "#38bdf8", "#4ade80", "#f472b6", "#facc15",
];

function getNodeId(node: GraphNode | string | number | undefined): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (node && typeof node === "object") return String(node.id ?? "");
  return "";
}

export default function ForceGraphCanvas({
  data,
  gravity = 0.1,
  chargeStrength = -120,
  linkDistance = 80,
  highlightNodeIds,
  onNodeClick,
  onBackgroundClick,
  visibleGroups,
  showLabels = true,
  showEdges = true,
  selectedNodeId,
  directed = false,
  simResetTrigger = 0,
}: Props) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fgRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pendingFitRef = useRef(true);
  const [dims, setDims] = useState({ width: 800, height: 600 });
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null);

  // Build adjacency map for neighbor lookups
  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>();
    data.links.forEach((l) => {
      const src = getNodeId(l.source as GraphNode | string);
      const tgt = getNodeId(l.target as GraphNode | string);
      if (!map.has(src)) map.set(src, new Set());
      if (!map.has(tgt)) map.set(tgt, new Set());
      map.get(src)!.add(tgt);
      map.get(tgt)!.add(src);
    });
    return map;
  }, [data.links]);

  // Neighbor set for hovered node
  const hoverNeighbors = useMemo(() => {
    if (!hoverNodeId) return null;
    const neighbors = adjacency.get(hoverNodeId);
    if (!neighbors) return new Set([hoverNodeId]);
    return new Set([hoverNodeId, ...neighbors]);
  }, [hoverNodeId, adjacency]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      setDims({ width, height });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Update physics forces when sliders change
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const charge = fg.d3Force("charge");
    if (charge?.strength) charge.strength(chargeStrength);
    const center = fg.d3Force("center");
    if (center?.strength) center.strength(gravity);
    const link = fg.d3Force("link");
    if (link?.distance) link.distance(linkDistance);
    fg.d3ReheatSimulation();
  }, [gravity, chargeStrength, linkDistance]);

  // Memoize the value, not the function — passing a fresh {nodes, links} object on every
  // render makes react-force-graph treat the data as new and re-init the simulation,
  // which causes the whole canvas to jump on hover state changes.
  const filteredData = useMemo<GraphData>(() => {
    if (!visibleGroups || visibleGroups.size === 0) return data;
    const nodeIds = new Set(
      data.nodes.filter((n) => !n.group || visibleGroups.has(n.group)).map((n) => n.id)
    );
    return {
      nodes: data.nodes.filter((n) => nodeIds.has(n.id)),
      links: data.links.filter((l) => {
        const src = getNodeId(l.source as GraphNode | string);
        const tgt = getNodeId(l.target as GraphNode | string);
        return nodeIds.has(src) && nodeIds.has(tgt);
      }),
    };
  }, [data, visibleGroups]);

  // A1: Hover highlight
  const handleNodeHover = useCallback((node: GraphNode | null) => {
    setHoverNodeId(node ? node.id : null);
    if (containerRef.current) {
      containerRef.current.style.cursor = node ? "pointer" : "default";
    }
  }, []);

  // A2: Click → center camera
  const handleNodeClick = useCallback((node: GraphNode) => {
    onNodeClick?.(node);
    const fg = fgRef.current;
    if (fg && node.x !== undefined && node.y !== undefined) {
      fg.centerAt(node.x, node.y, 400);
    }
  }, [onNodeClick]);

  // A3: Background click → deselect
  const handleBackgroundClick = useCallback(() => {
    onBackgroundClick?.();
  }, [onBackgroundClick]);

  // Center on externally-selected node (e.g. clicking neighbor in sidebar)
  useEffect(() => {
    if (!selectedNodeId || !fgRef.current) return;
    const node = data.nodes.find((n) => n.id === selectedNodeId);
    if (node && node.x !== undefined && node.y !== undefined) {
      fgRef.current.centerAt(node.x, node.y, 400);
    }
  }, [selectedNodeId, data.nodes]);

  // Reset simulation when trigger increments.
  // - Zero velocities so reheat doesn't compound prior momentum.
  // - Mark pendingFit so the camera refits after the simulation actually settles
  //   (handled in onEngineStop). This prevents visible drift from rapid R presses.
  useEffect(() => {
    if (simResetTrigger === 0) return;
    const fg = fgRef.current;
    if (!fg) return;
    data.nodes.forEach((n) => {
      const m = n as Record<string, unknown>;
      delete m.fx;
      delete m.fy;
      m.vx = 0;
      m.vy = 0;
    });
    pendingFitRef.current = true;
    fg.d3ReheatSimulation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simResetTrigger]);

  // Fires when the d3 simulation settles. Refit the camera if a reset is pending,
  // collapsing any transient drift across rapid R presses into a single final fit.
  const handleEngineStop = useCallback(() => {
    if (!pendingFitRef.current) return;
    pendingFitRef.current = false;
    fgRef.current?.zoomToFit?.(400, 60);
  }, []);

  const nodeCanvasObject = useCallback(
    (node: GraphNode, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const label = node.name ?? node.label ?? node.id;
      const color = node.color as string | undefined ?? GROUP_COLORS[(node.group ?? 0) % GROUP_COLORS.length];
      const isSearchHighlighted = node.id === selectedNodeId || highlightNodeIds?.has(node.id);
      const x = node.x ?? 0;
      const y = node.y ?? 0;

      // Dim if hovering another node and this isn't a neighbor
      const isDimmed = hoverNeighbors && !hoverNeighbors.has(node.id);
      const alpha = isDimmed ? 0.15 : 1;

      // Node size: use node.size if available, or default
      const baseR = (node.size as number) ?? 5;
      const r = isSearchHighlighted ? baseR + 3 : baseR;

      ctx.globalAlpha = alpha;

      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();

      if (isSearchHighlighted) {
        ctx.strokeStyle = "#173f38";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (node.id === hoverNodeId) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      if (showLabels) {
        const fontSize = Math.max(8, 12 / globalScale);
        ctx.font = `${fontSize}px Inter, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = isDimmed ? "rgba(46,68,64,0.2)" : "#233e38";
        ctx.fillText(label, x, y + r + fontSize);
      }

      ctx.globalAlpha = 1;
    },
    [highlightNodeIds, hoverNeighbors, hoverNodeId, showLabels, selectedNodeId]
  );

  const linkColor = useCallback(
    (link: GraphLink) => {
      if (!hoverNeighbors || !hoverNodeId) return "#a1afa9";
      const src = getNodeId(link.source as GraphNode | string);
      const tgt = getNodeId(link.target as GraphNode | string);
      const isConnected = (src === hoverNodeId || tgt === hoverNodeId);
      return isConnected ? "#60a5fa" : "rgba(51,65,85,0.1)";
    },
    [hoverNeighbors, hoverNodeId]
  );

  const linkWidth = useCallback(
    (link: GraphLink) => {
      if (!hoverNeighbors || !hoverNodeId) return link.value ? Math.min(link.value, 5) : 1;
      const src = getNodeId(link.source as GraphNode | string);
      const tgt = getNodeId(link.target as GraphNode | string);
      const isConnected = (src === hoverNodeId || tgt === hoverNodeId);
      return isConnected ? 2 : 0.3;
    },
    [hoverNeighbors, hoverNodeId]
  );

  return (
    <div ref={containerRef} className="w-full h-full">
      <ForceGraph2D
        ref={fgRef}
        graphData={filteredData as Parameters<typeof ForceGraph2D>[0]["graphData"]}
        width={dims.width}
        height={dims.height}
        backgroundColor="rgba(0,0,0,0)"
        linkDirectionalArrowLength={directed ? 4 : 0}
        linkDirectionalArrowRelPos={0.85}
        warmupTicks={30}
        nodeCanvasObject={nodeCanvasObject as Parameters<typeof ForceGraph2D>[0]["nodeCanvasObject"]}
        nodeCanvasObjectMode={() => "replace"}
        linkColor={showEdges ? linkColor as Parameters<typeof ForceGraph2D>[0]["linkColor"] : () => "rgba(0,0,0,0)"}
        linkWidth={showEdges ? linkWidth as Parameters<typeof ForceGraph2D>[0]["linkWidth"] : () => 0}
        onNodeClick={(node) => handleNodeClick(node as GraphNode)}
        onNodeHover={(node) => handleNodeHover(node as GraphNode | null)}
        onBackgroundClick={handleBackgroundClick}
        nodeLabel={() => ""}
        cooldownTicks={100}
        onEngineStop={handleEngineStop}
        nodeId="id"
      />
    </div>
  );
}
