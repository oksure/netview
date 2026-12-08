import React from "react";

import { useRef, useCallback, useEffect, useState, useMemo } from "react";
import ForceGraph2D from "react-force-graph-2d";
import { forceX, forceY } from "d3-force-3d";
import { createLayoutCamera, createLayoutStore, geometryFitsViewport, normalizeLayoutSnapshot, visibleLabelIds } from "./layout.js";

export interface GraphNode {
  id: string;
  name?: string;
  label?: string;
  group?: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number;
  fy?: number;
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

export type LayoutMode = "force" | "circle" | "columns";

export interface LayoutSnapshot {
  version: 1;
  nodes: {id: string; x: number; y: number; pinned: boolean; forceX?: number; forceY?: number}[];
  camera: {x: number; y: number; k: number} | null;
}

export interface Props {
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
  directed?: boolean;
  /** Externally selected node; camera changes never reset node positions. */
  selectedNodeId?: string | null;
  mode?: LayoutMode;
  frozen?: boolean;
  fitTrigger?: number;
  unpinTrigger?: number;
  pinTrigger?: number;
  onPinsChange?: (count: number) => void;
  /** Mount-only replay; the owning workspace key is the reset boundary. */
  initialLayout?: unknown;
  layoutRef?: React.MutableRefObject<(() => LayoutSnapshot) | null>;
  /** Theme colours resolved from CSS tokens; node colour comes from the node type. */
  palette?: GraphPalette;
}

export interface GraphPalette {
  typeColor: (type: string) => string | undefined;
  link: string; linkDim: string; linkActive: string;
  label: string; labelDim: string; halo: string;
  selected: string; hover: string; pin: string; font: string;
}

const DEFAULT_PALETTE: GraphPalette = {
  typeColor: () => undefined,
  link: "rgba(71,84,103,0.28)", linkDim: "rgba(71,84,103,0.07)", linkActive: "#2851d6",
  label: "#1d2939", labelDim: "rgba(29,41,57,0.22)", halo: "#f8f9fb",
  selected: "#0e1420", hover: "#ffffff", pin: "#c2410c", font: "sans-serif",
};

const GROUP_COLORS = [
  "#60a5fa", "#34d399", "#f87171", "#fbbf24", "#a78bfa",
  "#fb923c", "#38bdf8", "#4ade80", "#f472b6", "#facc15",
];

// How far the toolbar, legend and buttons laid over the canvas reach in from each edge.
function overlayInsets(container: HTMLElement | null) {
  const insets = {top: 0, right: 0, bottom: 0, left: 0};
  const frame = container?.getBoundingClientRect();
  if (!container || !frame || frame.width <= 0 || frame.height <= 0) return insets;
  for (const element of container.parentElement?.querySelectorAll<HTMLElement>("[data-overlay]") ?? []) {
    const r = element.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= frame.top || r.top >= frame.bottom || r.right <= frame.left || r.left >= frame.right) continue;
    if (r.top - frame.top < frame.bottom - r.bottom) insets.top = Math.max(insets.top, r.bottom - frame.top);
    else insets.bottom = Math.max(insets.bottom, frame.bottom - r.top);
  }
  // Never let the overlays leave less than half of the height for the graph.
  const spare = frame.height * 0.5;
  if (insets.top + insets.bottom > spare) {
    const scale = spare / (insets.top + insets.bottom);
    insets.top *= scale; insets.bottom *= scale;
  }
  return insets;
}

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
  showTooltip = true,
  selectedNodeId,
  directed = false,
  mode = "force",
  frozen = false,
  fitTrigger = 0,
  unpinTrigger = 0,
  pinTrigger = 0,
  onPinsChange,
  initialLayout,
  layoutRef,
  palette = DEFAULT_PALETTE,
}: Props) {
  const [restoredLayout] = useState(() => normalizeLayoutSnapshot(initialLayout));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fgRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef(createLayoutCamera(restoredLayout?.camera));
  const camera = cameraRef.current;
  // Replay opens at the saved positions, without a browser-dependent warmup.
  // Physics controls, a drag or a changed node set resume the simulation; pan and a selection
  // that keeps the same nodes do not.
  const [replayHeld, setReplayHeld] = useState(Boolean(restoredLayout?.nodes.length));
  const physicsRef = useRef({gravity, chargeStrength, linkDistance, mode, frozen});
  const previousModeRef = useRef(mode);
  const triggersRef = useRef({ fitTrigger, unpinTrigger, pinTrigger });
  const pinsCallbackRef = useRef(onPinsChange);
  pinsCallbackRef.current = onPinsChange;
  const pinCountRef = useRef(-1);
  const storeRef = useRef<ReturnType<typeof createLayoutStore> | null>(null);
  if (!storeRef.current) storeRef.current = createLayoutStore(restoredLayout);
  const store = storeRef.current;
  const labelIdsRef = useRef(new Set<string>());
  const [dims, setDims] = useState({ width: 0, height: 0 });
  const hasDimensions = dims.width > 0 && dims.height > 0;
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null);
  // An animated fit must not be cut short by the per-frame "keep everything visible" check.
  const animatingUntil = useRef(0);
  const dimsRef = useRef(dims);
  dimsRef.current = dims;
  // Fit the graph into the part of the canvas that the toolbar, legend and buttons
  // (elements marked data-overlay) leave free, so no node ends up under them.
  // Camera moves are one app-owned animation of centre and zoom together. Two library tweens
  // (zoom and centerAt) running at once interleave differently from browser to browser, and
  // nothing could stop them when the user grabbed the canvas half way.
  const cameraFrame = useRef(0);
  const cancelCamera = useCallback(() => {
    if (cameraFrame.current) cancelAnimationFrame(cameraFrame.current);
    cameraFrame.current = 0;
  }, []);
  const moveCamera = useCallback((target: {x: number; y: number; k: number}, ms: number) => {
    const fg = fgRef.current;
    if (!fg) return;
    cancelCamera();
    const start = performance.now();
    animatingUntil.current = start + ms + 60;
    if (ms <= 0) { fg.zoom(target.k); fg.centerAt(target.x, target.y); return; }
    const from = {...fg.centerAt(), k: fg.zoom()};
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms), e = 1 - (1 - t) * (1 - t);
      fg.zoom(from.k * Math.pow(target.k / from.k, e));
      fg.centerAt(from.x + (target.x - from.x) * e, from.y + (target.y - from.y) * e);
      cameraFrame.current = t < 1 ? requestAnimationFrame(step) : 0;
    };
    cameraFrame.current = requestAnimationFrame(step);
  }, [cancelCamera]);
  useEffect(() => cancelCamera, [cancelCamera]);

  const smoothFit = useCallback((ms: number) => {
    const fg = fgRef.current, box = fg?.getGraphBbox?.();
    const {width, height} = dimsRef.current;
    if (!fg || !box || width <= 0 || height <= 0) return;
    const insets = overlayInsets(containerRef.current), pad = Math.min(32, width * 0.06, height * 0.06);
    const left = insets.left + pad, right = insets.right + pad, top = insets.top + pad, bottom = insets.bottom + pad;
    const areaW = Math.max(40, width - left - right), areaH = Math.max(40, height - top - bottom);
    const k = Math.min(4, Math.max(0.02, Math.min(areaW / Math.max(1, box.x[1] - box.x[0]), areaH / Math.max(1, box.y[1] - box.y[0]))));
    // centerAt names the graph point at the screen centre; shift it so the box centres in the free area.
    const x = (box.x[0] + box.x[1]) / 2 + (width / 2 - (left + areaW / 2)) / k;
    const y = (box.y[0] + box.y[1]) / 2 + (height / 2 - (top + areaH / 2)) / k;
    moveCamera({x, y, k}, ms);
  }, [moveCamera]);
  // Fit now and keep fitting while the layout settles, until the user pans or zooms.
  const refit = useCallback((ms: number) => {
    camera.reset();
    camera.pendingFit = false;
    smoothFit(ms);
  }, [camera, smoothFit]);

  const publishPins = useCallback(() => {
    const count = store.pins.size;
    if (count === pinCountRef.current) return;
    pinCountRef.current = count;
    pinsCallbackRef.current?.(count);
  }, [store]);

  useEffect(() => {
    if (!layoutRef) return;
    const snapshot = () => {
      return store.snapshot(camera.snapshot(fgRef.current)) as LayoutSnapshot;
    };
    layoutRef.current = snapshot;
    return () => {
      if (layoutRef.current === snapshot) layoutRef.current = null;
    };
  }, [layoutRef, store, camera]);

  // D3 receives private, canonical objects so selection and scope reentry retain pins.
  // The owning Workspace key, not the selected node, is the dataset reset boundary.
  const layoutData = useMemo<GraphData>(
    () => store.prepare(data, mode, frozen),
    [data, mode, frozen, store]
  );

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
      if (width <= 0 || height <= 0) return;
      setDims(previous => {
        if (previous.width === width && previous.height === height) return previous;
        camera.resize();
        return { width, height };
      });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [camera]);

  // Update physics without touching positions or user pins. Gravity pulls each free node
  // toward the origin on its own. d3's forceCenter would instead translate the whole
  // cloud so that the mean of all nodes, pinned ones included, sits at the origin; the
  // pins snap back every tick, so the free nodes would drift away from them for good.
  const reheatRef = useRef<{layoutData: GraphData | null; physics: string}>({layoutData: null, physics: ""});
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const charge = fg.d3Force("charge");
    if (charge?.strength) charge.strength(chargeStrength);
    if (fg.d3Force("center")) fg.d3Force("center", null);
    const pull = gravity * 0.4;
    const x = fg.d3Force("x"), y = fg.d3Force("y");
    if (x?.strength) x.strength(pull); else fg.d3Force("x", forceX(0).strength(pull));
    if (y?.strength) y.strength(pull); else fg.d3Force("y", forceY(0).strength(pull));
    const link = fg.d3Force("link");
    if (link?.distance) link.distance(linkDistance);
    const previous = physicsRef.current;
    if (previous.gravity !== gravity || previous.chargeStrength !== chargeStrength ||
        previous.linkDistance !== linkDistance || previous.mode !== mode || previous.frozen !== frozen) {
      setReplayHeld(false);
      physicsRef.current = {gravity, chargeStrength, linkDistance, mode, frozen};
    }
    if (previousModeRef.current !== mode) {
      camera.reset();
      previousModeRef.current = mode;
    }
    // Reheat only when the graph or the physics changed, never because a pin or a drag
    // released the replay hold: a full reheat would shake every settled node.
    const physics = [gravity, chargeStrength, linkDistance, mode, frozen, hasDimensions].join();
    const seen = reheatRef.current;
    if (seen.layoutData !== layoutData || seen.physics !== physics) {
      const before = new Set(seen.layoutData?.nodes.map(node => node.id) ?? []);
      // A different node set (new focus, expanded neighbours) is a new picture: fit it again,
      // and let the simulation place the new nodes instead of keeping the restored layout frozen.
      if (seen.layoutData && (before.size !== layoutData.nodes.length || layoutData.nodes.some(node => !before.has(node.id)))) {
        setReplayHeld(false);
        refit(400);
      }
      reheatRef.current = {layoutData, physics};
      fg.d3ReheatSimulation();
    }
    publishPins();
  }, [gravity, chargeStrength, linkDistance, layoutData, mode, frozen, publishPins, hasDimensions, replayHeld, camera, refit]);

  // Memoize the value, not the function — passing a fresh {nodes, links} object on every
  // render makes react-force-graph treat the data as new and re-init the simulation,
  // which causes the whole canvas to jump on hover state changes.
  const filteredData = useMemo<GraphData>(() => {
    if (!visibleGroups || visibleGroups.size === 0) return layoutData;
    const nodeIds = new Set(
      layoutData.nodes.filter((n) => n.group === undefined || visibleGroups.has(n.group)).map((n) => n.id)
    );
    return {
      nodes: layoutData.nodes.filter((n) => nodeIds.has(n.id)),
      links: layoutData.links.filter((l) => {
        const src = getNodeId(l.source as GraphNode | string);
        const tgt = getNodeId(l.target as GraphNode | string);
        return nodeIds.has(src) && nodeIds.has(tgt);
      }),
    };
  }, [layoutData, visibleGroups]);

  // Selection highlights a node without replacing a deliberately panned camera.
  const handleNodeClick = useCallback((node: GraphNode) => {
    onNodeClick?.(node);
  }, [onNodeClick]);

  // A3: Background click → deselect
  const handleBackgroundClick = useCallback(() => {
    onBackgroundClick?.();
  }, [onBackgroundClick]);

  // Commands are edge-triggered; changing selection must not replay a pin command.
  useEffect(() => {
    if (fitTrigger === triggersRef.current.fitTrigger) return;
    triggersRef.current.fitTrigger = fitTrigger;
    refit(400);
  }, [fitTrigger, refit]);

  useEffect(() => {
    if (unpinTrigger === triggersRef.current.unpinTrigger) return;
    triggersRef.current.unpinTrigger = unpinTrigger;
    store.unpinAll();
    setReplayHeld(false);
    publishPins();
    fgRef.current?.d3ReheatSimulation();
  }, [unpinTrigger, store, publishPins]);

  useEffect(() => {
    if (pinTrigger === triggersRef.current.pinTrigger) return;
    triggersRef.current.pinTrigger = pinTrigger;
    if (!selectedNodeId) return;
    store.togglePin(selectedNodeId);
    setReplayHeld(false);
    publishPins();
  }, [pinTrigger, selectedNodeId, store, publishPins]);

  // While a node is dragged the engine must keep ticking so its neighbours follow; force-graph
  // would otherwise stop on the next frame because alpha is already below d3AlphaMin.
  // A drag is local: nodes more than two hops away are held where they are until the layout
  // has settled again, so the far side of the graph does not swing round to make room.
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const heldRef = useRef(new Set<string>());
  const reheatedRef = useRef(false);
  const releaseHeld = useCallback(() => {
    for (const id of heldRef.current) {
      const node = store.nodes.get(id) as GraphNode | undefined;
      if (node && !store.pins.has(id) && physicsRef.current.mode === "force" && !physicsRef.current.frozen) {
        delete node.fx;
        delete node.fy;
      }
    }
    heldRef.current.clear();
  }, [store]);
  const handleNodeDrag = useCallback((node: GraphNode) => {
    if (draggingRef.current) return;
    draggingRef.current = true;
    reheatedRef.current = false;
    setDragging(true);
    releaseHeld();
    if (physicsRef.current.mode !== "force" || physicsRef.current.frozen) return;
    setReplayHeld(false);
    const near = new Set([node.id]);
    let ring = [node.id];
    for (let hop = 0; hop < 2; hop++) {
      const next: string[] = [];
      for (const id of ring) for (const k of adjacency.get(id) ?? []) if (!near.has(k)) { near.add(k); next.push(k); }
      ring = next;
    }
    for (const other of layoutData.nodes) {
      if (near.has(other.id) || other.fx !== undefined) continue;
      other.fx = other.x;
      other.fy = other.y;
      heldRef.current.add(other.id);
    }
  }, [releaseHeld, adjacency, layoutData]);
  const handleNodeDragEnd = useCallback((node: GraphNode) => {
    draggingRef.current = false;
    setDragging(false);
    // A drag let go before its first reheat leaves no engine run to release the held nodes.
    if (!reheatedRef.current) releaseHeld();
    // No reheat here: the layout is already warm from the drag and cools from 0.3 or below
    // (see the drag warmth below). A full reheat would throw the neighbourhood around.
    store.pin(node);
    setReplayHeld(false);
    publishPins();
  }, [store, publishPins, releaseHeld]);

  const labelText = useCallback((node: GraphNode) => {
    const label = String(node.name ?? node.label ?? node.id);
    const limit = node.id === selectedNodeId || node.id === hoverNodeId ? 48 : 24;
    return label.length > limit ? `${label.slice(0, limit - 3)}...` : label;
  }, [selectedNodeId, hoverNodeId]);

  const prepareLabels = useCallback((ctx: CanvasRenderingContext2D, scale: number) => {
    // Kapsule applies canvas dimensions asynchronously. Fit on the first actual
    // frame at the measured size, not the old 800x600 viewport or engine cooldown.
    const pixelRatio = window.devicePixelRatio || 1;
    const ready = dims.width > 0 && dims.height > 0 &&
        Math.abs(ctx.canvas.width / pixelRatio - dims.width) < 2 &&
        Math.abs(ctx.canvas.height / pixelRatio - dims.height) < 2;
    if (ready) camera.restore(fgRef.current);
    if (ready && camera.pendingFit &&
        filteredData.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y))) {
      camera.pendingFit = false;
      smoothFit(0);
    }
    if (!showLabels) {
      labelIdsRef.current = new Set();
      return;
    }
    const priority = new Set(highlightNodeIds);
    if (selectedNodeId) priority.add(selectedNodeId);
    if (hoverNodeId) priority.add(hoverNodeId);
    ctx.font = `${11 / Math.max(scale, 0.01)}px ${palette.font}`;
    labelIdsRef.current = visibleLabelIds(filteredData.nodes, scale,
      (node: GraphNode) => ctx.measureText(labelText(node)).width * scale, priority);
  }, [filteredData.nodes, highlightNodeIds, selectedNodeId, hoverNodeId, labelText, dims, camera, palette, smoothFit, showLabels]);

  const fitGeometry = useCallback(() => smoothFit(0), [smoothFit]);

  const keepGeometryVisible = useCallback((ctx: CanvasRenderingContext2D, scale: number) => {
    const fg = fgRef.current, ratio = window.devicePixelRatio || 1;
    if (!fg || !camera.automaticFit || performance.now() < animatingUntil.current || dims.width <= 0 || dims.height <= 0 ||
        Math.abs(ctx.canvas.width / ratio - dims.width) >= 2 ||
        Math.abs(ctx.canvas.height / ratio - dims.height) >= 2) return;
    if (!geometryFitsViewport(filteredData.nodes, dims.width, dims.height, scale,
        (x: number, y: number) => fg.graph2ScreenCoords(x, y), overlayInsets(containerRef.current))) fitGeometry();
  }, [dims, filteredData.nodes, fitGeometry, camera]);

  const runningRef = useRef(true);
  const handleEngineTick = useCallback(() => {
    runningRef.current = true;
    if (hotRef.current && !draggingRef.current) { hotRef.current = false; setHot(false); }
  }, []);
  const handleEngineStop = useCallback(() => {
    runningRef.current = false;
    if (!draggingRef.current) releaseHeld();
    if (camera.automaticFit) smoothFit(300);
  }, [camera, smoothFit, releaseHeld]);

  // Picking a node elsewhere (list, panel, search, back) brings it into view when it is
  // off screen or under the toolbar, keeping the zoom; a node already in view stays put.
  const selectedRef = useRef(selectedNodeId);
  useEffect(() => {
    if (selectedRef.current === selectedNodeId) return;
    selectedRef.current = selectedNodeId;
    const fg = fgRef.current, node = filteredData.nodes.find(n => n.id === selectedNodeId);
    if (!fg || !node || camera.automaticFit || !Number.isFinite(node.x) || !Number.isFinite(node.y)) return;
    const {x, y} = fg.graph2ScreenCoords(node.x, node.y), margin = 56;
    if (x < margin || x > dims.width - margin || y < margin + 40 || y > dims.height - margin)
      moveCamera({x: node.x, y: node.y, k: fg.zoom()}, 450);
  }, [selectedNodeId, filteredData, camera, dims, moveCamera]);

  // Read-only probe for browser tests: graph and screen positions, pins, camera, engine state.
  useEffect(() => {
    const probe = {
      nodes: () => filteredData.nodes.map(n => {
        const screen = fgRef.current?.graph2ScreenCoords(n.x ?? 0, n.y ?? 0) ?? {x: NaN, y: NaN};
        const r = (Number(n.size ?? 5) + (n.id === selectedNodeId || highlightNodeIds?.has(n.id) ? 3 : 0)) * (fgRef.current?.zoom() ?? 1);
        return {id: n.id, label: String(n.label ?? n.name ?? n.id), x: n.x, y: n.y, sx: screen.x, sy: screen.y, r, pinned: store.pins.has(n.id)};
      }),
      links: () => filteredData.links.map(l => [getNodeId(l.source as GraphNode | string), getNodeId(l.target as GraphNode | string)]),
      camera: () => fgRef.current ? {...fgRef.current.centerAt(), k: fgRef.current.zoom()} : null,
      running: () => runningRef.current,
      animating: () => cameraFrame.current !== 0 || performance.now() < animatingUntil.current,
      dragging: () => draggingRef.current,
      size: () => ({...dims}),
    };
    (window as unknown as {__netviewGraph?: typeof probe}).__netviewGraph = probe;
    return () => {
      const w = window as unknown as {__netviewGraph?: typeof probe};
      if (w.__netviewGraph === probe) delete w.__netviewGraph;
    };
  }, [filteredData, store, dims, selectedNodeId, highlightNodeIds]);

  const stopAutomaticFit = useCallback(() => {
    camera.stop();
    cancelCamera();
    animatingUntil.current = 0;
  }, [camera, cancelCamera]);

  // Pointer handling for nodes is computed here, not by force-graph. The library finds the node
  // under the pointer by reading colours back from a hidden canvas that it repaints at most every
  // 800 ms, so a press right after the layout or the camera moved hit an old position and panned
  // instead (Firefox, mostly), and browsers that blur canvas read-back for privacy (Firefox with
  // resistFingerprinting) could not select a node at all. Distance in graph space has neither
  // problem. Presses on bare canvas still go to the library for panning and background clicks.
  const pressRef = useRef<null | {node: GraphNode; pointerId: number; x: number; y: number; dx: number; dy: number; touch: boolean; moved: boolean}>(null);
  // Pointers the library owns (a finger that went down on bare canvas): a later finger on a node
  // must not turn a pinch into a node drag.
  const backgroundPointersRef = useRef(new Set<number>());
  const [tooltip, setTooltip] = useState<null | {x: number; y: number; text: string; left: boolean; up: boolean}>(null);
  const physicsLive = mode === "force" && !frozen;

  const localPoint = useCallback((e: {clientX: number; clientY: number}) => {
    const r = containerRef.current?.getBoundingClientRect();
    return {x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0)};
  }, []);

  const nodeAt = useCallback((sx: number, sy: number, touch: boolean): GraphNode | null => {
    const fg = fgRef.current;
    if (!fg) return null;
    const g = fg.screen2GraphCoords(sx, sy), k = fg.zoom() || 1;
    // Generous for fingers, but not so wide that a pan starting next to a node grabs it instead;
    // never smaller on screen than a comfortable target, however far zoomed out.
    const slack = (touch ? 10 : 3) / k, floor = (touch ? 14 : 7) / k;
    let best: GraphNode | null = null, bestGap = Infinity;
    for (const node of filteredData.nodes) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
      const r = Number(node.size ?? 5) + (node.id === selectedNodeId || highlightNodeIds?.has(node.id) ? 3 : 0);
      const d = Math.hypot((node.x as number) - g.x, (node.y as number) - g.y);
      if (d > Math.max(r + slack, floor)) continue;
      if (d - r < bestGap) { best = node; bestGap = d - r; }
    }
    return best;
  }, [filteredData.nodes, selectedNodeId, highlightNodeIds]);

  const setHover = useCallback((node: GraphNode | null, at?: {x: number; y: number}) => {
    setHoverNodeId(previous => previous === (node?.id ?? null) ? previous : node?.id ?? null);
    if (containerRef.current) containerRef.current.style.cursor = node ? "pointer" : "";
    setTooltip(node && at && showTooltip && !showLabels ? {x: at.x, y: at.y, text: String(node.name ?? node.label ?? node.id),
      left: at.x > dimsRef.current.width / 2, up: at.y > dimsRef.current.height / 2} : null);
  }, [showTooltip, showLabels]);

  const endPress = useCallback((pointerId: number, click: boolean) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== pointerId) return false;
    pressRef.current = null;
    try { containerRef.current?.releasePointerCapture(pointerId); } catch { /* already released */ }
    if (press.moved) handleNodeDragEnd(press.node);
    else if (click) handleNodeClick(press.node);
    if (containerRef.current) containerRef.current.style.cursor = "";
    return true;
  }, [handleNodeDragEnd, handleNodeClick]);

  // The view can change under a resting mouse (keyboard back, jump): drop a hover on a node that left it,
  // or every other node would stay dimmed until the mouse moves.
  useEffect(() => {
    if (hoverNodeId != null && !filteredData.nodes.some(n => n.id === hoverNodeId)) setHover(null);
  }, [filteredData.nodes, hoverNodeId, setHover]);

  // After a zoom or pan under a resting mouse, the node under it may be a different one (or none).
  const mouseAtRef = useRef<{x: number; y: number} | null>(null);
  const refreshHover = useCallback(() => {
    const at = mouseAtRef.current;
    if (!at || hoverNodeId == null || pressRef.current) return;
    const node = nodeAt(at.x, at.y, false);
    if (node?.id !== hoverNodeId) setHover(node, at);
  }, [hoverNodeId, nodeAt, setHover]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    stopAutomaticFit();
    const press = pressRef.current;
    // A second finger turns a node press into nothing more than what has been done so far.
    if (press) { if (press.pointerId !== e.pointerId) endPress(press.pointerId, false); return; }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = localPoint(e), touch = e.pointerType !== "mouse";
    const node = touch && backgroundPointersRef.current.size ? null : nodeAt(p.x, p.y, touch);
    if (!node) { if (touch) backgroundPointersRef.current.add(e.pointerId); return; }
    const g = fgRef.current.screen2GraphCoords(p.x, p.y);
    pressRef.current = {node, pointerId: e.pointerId, x: p.x, y: p.y, dx: (node.x ?? 0) - g.x, dy: (node.y ?? 0) - g.y, touch, moved: false};
    // Keep the press away from d3-zoom (no pan) and from force-graph's click handling.
    e.stopPropagation();
    e.preventDefault();
    try { containerRef.current?.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ }
    setTooltip(null);
  }, [stopAutomaticFit, endPress, localPoint, nodeAt]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current, p = localPoint(e);
    if (press && press.pointerId === e.pointerId) {
      e.stopPropagation();
      // A mouse whose button is already up missed its pointerup (released outside the window,
      // focus switched away): end the press here instead of dragging on with no button held.
      if (e.pointerType === "mouse" && e.buttons === 0) { endPress(e.pointerId, false); return; }
      if (!press.moved) {
        if (Math.hypot(p.x - press.x, p.y - press.y) < (press.touch ? 8 : 4)) return;
        press.moved = true;
        handleNodeDrag(press.node);
        if (containerRef.current) containerRef.current.style.cursor = "grabbing";
      }
      const g = fgRef.current.screen2GraphCoords(p.x, p.y), node = press.node;
      node.fx = node.x = g.x + press.dx;
      node.fy = node.y = g.y + press.dy;
      return;
    }
    if (press || e.pointerType !== "mouse" || e.buttons) return;
    mouseAtRef.current = p;
    setHover(nodeAt(p.x, p.y, false), p);
  }, [localPoint, handleNodeDrag, nodeAt, setHover, endPress]);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    backgroundPointersRef.current.delete(e.pointerId);
    if (endPress(e.pointerId, true)) e.stopPropagation();
  }, [endPress]);
  const handlePointerCancel = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    backgroundPointersRef.current.delete(e.pointerId);
    if (endPress(e.pointerId, false)) e.stopPropagation();
  }, [endPress]);

  // d3-zoom listens for mousedown and touchstart, which follow pointerdown; keep a node press from them.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const block = (e: Event) => { if (pressRef.current) e.stopPropagation(); };
    el.addEventListener("mousedown", block, true);
    el.addEventListener("touchstart", block, {capture: true, passive: true});
    return () => {
      el.removeEventListener("mousedown", block, true);
      el.removeEventListener("touchstart", block, true);
    };
  }, []);

  // While a node is held, every frame reheats the layout (alpha 1) and a steep decay (0.7) brings
  // that to 0.3 before the tick uses it: force-graph's own drag ran at alphaTarget 0.3, which it
  // does not expose. At release nothing reheats; the steep decay stays for the one tick that may
  // still carry a reheat, so the cool-down always starts at 0.3 or below and then follows the
  // normal decay, whatever frame the finger or button came up in.
  const [hot, setHot] = useState(false);
  const hotRef = useRef(false);
  useEffect(() => {
    if (!dragging || !physicsLive) return;
    hotRef.current = true;
    setHot(true);
    let frame = 0;
    const warm = () => { reheatedRef.current = true; fgRef.current?.d3ReheatSimulation(); frame = requestAnimationFrame(warm); };
    // Start once the steep decay is in place: the first reheat must not tick at the normal decay.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(warm); });
    return () => {
      cancelAnimationFrame(frame);
      if (!reheatedRef.current) { hotRef.current = false; setHot(false); }
    };
  }, [dragging, physicsLive]);

  const nodeCanvasObject = useCallback(
    (node: GraphNode, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const label = labelText(node);
      const color = palette.typeColor(String(node.type ?? "")) ?? node.color as string | undefined ?? GROUP_COLORS[(node.group ?? 0) % GROUP_COLORS.length];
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
        ctx.strokeStyle = palette.selected;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (node.id === hoverNodeId) {
        ctx.strokeStyle = palette.hover;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      if (store.pins.has(node.id)) {
        ctx.beginPath();
        ctx.arc(x, y, r + 3 / globalScale, 0, 2 * Math.PI);
        ctx.strokeStyle = palette.pin;
        ctx.lineWidth = 1.5 / globalScale;
        ctx.setLineDash([2 / globalScale, 2 / globalScale]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (showLabels && labelIdsRef.current.has(node.id)) {
        const fontSize = 11 / Math.max(globalScale, 0.01);
        ctx.font = `${fontSize}px ${palette.font}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.lineWidth = 3 / globalScale;
        ctx.strokeStyle = palette.halo;
        ctx.strokeText(label, x, y + r + 3 / globalScale);
        ctx.fillStyle = isDimmed ? palette.labelDim : palette.label;
        ctx.fillText(label, x, y + r + 3 / globalScale);
      }

      ctx.globalAlpha = 1;
    },
    [highlightNodeIds, hoverNeighbors, hoverNodeId, showLabels, selectedNodeId, labelText, store, palette]
  );

  const linkColor = useCallback(
    (link: GraphLink) => {
      if (!hoverNeighbors || !hoverNodeId) return palette.link;
      const src = getNodeId(link.source as GraphNode | string);
      const tgt = getNodeId(link.target as GraphNode | string);
      const isConnected = (src === hoverNodeId || tgt === hoverNodeId);
      return isConnected ? palette.linkActive : palette.linkDim;
    },
    [hoverNeighbors, hoverNodeId, palette]
  );

  const linkWidth = useCallback(
    (link: GraphLink) => {
      const base = link.value ?? 1;
      if (!hoverNeighbors || !hoverNodeId) return base;
      const src = getNodeId(link.source as GraphNode | string);
      const tgt = getNodeId(link.target as GraphNode | string);
      const isConnected = (src === hoverNodeId || tgt === hoverNodeId);
      return isConnected ? Math.max(base, 1.4) + 0.4 : 0.3;
    },
    [hoverNeighbors, hoverNodeId]
  );

  return (
    <div ref={containerRef} className="w-full h-full" style={{ width: "100%", height: "100%", minHeight: 0, position: "relative", touchAction: "none" }}
      onPointerDownCapture={handlePointerDown} onPointerMoveCapture={handlePointerMove}
      onPointerUpCapture={handlePointerUp} onPointerCancelCapture={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
      onPointerLeave={() => { if (!pressRef.current) setHover(null); }} onWheelCapture={stopAutomaticFit}>
      {hasDimensions && <ForceGraph2D
        ref={fgRef}
        graphData={filteredData as Parameters<typeof ForceGraph2D>[0]["graphData"]}
        width={dims.width}
        height={dims.height}
        backgroundColor="rgba(0,0,0,0)"
        linkDirectionalArrowLength={link => ((link as GraphLink).directed ?? directed) ? 4 : 0}
        linkDirectionalArrowRelPos={0.85}
        warmupTicks={mode === "force" && !frozen && !replayHeld ? 30 : 0}
        onRenderFramePre={prepareLabels}
        onRenderFramePost={keepGeometryVisible}
        nodeVal={(node) => Math.pow((Number(node.size ?? 5) + 3) / 4, 2)}
        nodeCanvasObject={nodeCanvasObject as Parameters<typeof ForceGraph2D>[0]["nodeCanvasObject"]}
        nodeCanvasObjectMode={() => "replace"}
        linkColor={showEdges ? linkColor as Parameters<typeof ForceGraph2D>[0]["linkColor"] : () => "rgba(0,0,0,0)"}
        linkWidth={showEdges ? linkWidth as Parameters<typeof ForceGraph2D>[0]["linkWidth"] : () => 0}
        // Nodes are found, clicked, hovered and dragged by the handlers on the wrapper above.
        enablePointerInteraction={false}
        enableNodeDrag={false}
        autoPauseRedraw={!dragging}
        onBackgroundClick={handleBackgroundClick}
        // Run until the layout has actually converged (alpha below d3AlphaMin), not for a
        // fixed tick count: a half-settled layout keeps moving the next time anything nudges it.
        cooldownTicks={mode === "force" && !frozen && !replayHeld ? 1200 : 0}
        d3AlphaMin={dragging ? 0 : 0.004}
        d3AlphaDecay={hot ? 0.7 : 0.0228}
        onEngineStop={handleEngineStop}
        onZoomEnd={refreshHover}
        onEngineTick={handleEngineTick}
        minZoom={0.02}
        maxZoom={12}
        nodeId="id"
      />}
      {tooltip && showTooltip && !showLabels && !dragging && <div className="graphTooltip" role="tooltip" style={{left: tooltip.x, top: tooltip.y,
        transform: `translate(${tooltip.left ? "calc(-100% - 12px)" : "12px"}, ${tooltip.up ? "calc(-100% - 12px)" : "12px"})`}}>{tooltip.text}</div>}
    </div>
  );
}
