// Icons: the original ships no icon library — every glyph is an inline react-native-svg
// primitive set (24×24, stroke currentColor, round caps). The geometry below is extracted
// verbatim from the original icon module (todos/web-beautified/entry-…js, the e.*Icon factory
// block around lines 109000–111400), including each icon's original default size.
import Svg, { Circle, Ellipse, Line, Path, Polyline, Rect } from 'react-native-svg';
import { cssInterop } from 'nativewind';

// The original registers its Svg with NativeWind (entry module 775) so colour classes such as
// text-content-tertiary reach currentColor.
cssInterop(Svg, { className: 'style' });

type Element =
  | { kind: 'path'; d: string }
  | { kind: 'circle'; cx: string; cy: string; r: string }
  | { kind: 'ellipse'; cx: string; cy: string; rx: string; ry: string }
  | { kind: 'line'; x1: string; y1: string; x2: string; y2: string }
  | { kind: 'polyline'; points: string }
  | { kind: 'rect'; x: string; y: string; width: string; height: string; rx: string };

interface IconDef { size: number; elements: Element[]; filled?: boolean; stroke?: number }

const ICONS = {
  search: { size: 12, elements: [
    { kind: 'circle', cx: '11', cy: '11', r: '8' },
    { kind: 'line', x1: '21', y1: '21', x2: '16.65', y2: '16.65' },
  ] },
  plus: { size: 14, stroke: 2.5, elements: [
    { kind: 'line', x1: '12', y1: '5', x2: '12', y2: '19' },
    { kind: 'line', x1: '5', y1: '12', x2: '19', y2: '12' },
  ] },
  kanban: { size: 16, elements: [
    { kind: 'path', d: 'M6 5v11' },
    { kind: 'path', d: 'M12 5v6' },
    { kind: 'path', d: 'M18 5v14' },
  ] },
  clock: { size: 12, elements: [
    { kind: 'circle', cx: '12', cy: '12', r: '9' },
    { kind: 'path', d: 'M12 7v5l3.5 2' },
  ] },
  grid: { size: 15, elements: [
    { kind: 'rect', x: '3', y: '3', width: '7', height: '7', rx: '1' },
    { kind: 'rect', x: '14', y: '3', width: '7', height: '7', rx: '1' },
    { kind: 'rect', x: '3', y: '14', width: '7', height: '7', rx: '1' },
    { kind: 'rect', x: '14', y: '14', width: '7', height: '7', rx: '1' },
  ] },
  puzzle: { size: 12, elements: [
    { kind: 'path', d: 'M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.6 2.6 0 0 1 0 5.2H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.6 2.6 0 0 1 5.2 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5Z' },
  ] },
  usage: { size: 14, elements: [
    { kind: 'path', d: 'M6 20v-8' },
    { kind: 'path', d: 'M12 20V4' },
    { kind: 'path', d: 'M18 20v-5' },
  ] },
  folder: { size: 12, elements: [
    { kind: 'path', d: 'M4 20a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2z' },
  ] },
  database: { size: 14, stroke: 1.75, elements: [
    { kind: 'ellipse', cx: '12', cy: '5', rx: '9', ry: '3' },
    { kind: 'path', d: 'M3 5v14a9 3 0 0 0 18 0V5' },
    { kind: 'path', d: 'M3 12a9 3 0 0 0 18 0' },
  ] },
  machine: { size: 16, elements: [
    { kind: 'rect', x: '2', y: '3', width: '20', height: '8', rx: '2' },
    { kind: 'rect', x: '2', y: '13', width: '20', height: '8', rx: '2' },
    { kind: 'line', x1: '6', y1: '7', x2: '6.01', y2: '7' },
    { kind: 'line', x1: '6', y1: '17', x2: '6.01', y2: '17' },
  ] },
  layers: { size: 16, elements: [
    { kind: 'path', d: 'M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z' },
    { kind: 'path', d: 'm22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65' },
    { kind: 'path', d: 'm22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65' },
  ] },
  restore: { size: 12, elements: [
    { kind: 'path', d: 'M3 12a9 9 0 1 0 3-6.7L3 8' },
    { kind: 'path', d: 'M3 3v5h5' },
  ] },
  key: { size: 12, elements: [
    { kind: 'circle', cx: '7.5', cy: '15.5', r: '4.5' },
    { kind: 'path', d: 'M10.7 12.3 21 2' },
    { kind: 'path', d: 'M15 7l3 3' },
  ] },
  settings: { size: 12, elements: [
    { kind: 'circle', cx: '12', cy: '12', r: '3' },
    { kind: 'path', d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' },
  ] },
  person: { size: 12, elements: [
    { kind: 'circle', cx: '12', cy: '8', r: '4' },
    { kind: 'path', d: 'M6 20v-1a6 6 0 0 1 12 0v1' },
  ] },
  pencil: { size: 12, elements: [
    { kind: 'path', d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' },
    { kind: 'path', d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' },
  ] },
  chevronDown: { size: 12, elements: [{ kind: 'path', d: 'm6 9 6 6 6-6' }] },
  chevronUp: { size: 12, elements: [{ kind: 'path', d: 'm18 15-6-6-6 6' }] },
  chevronRight: { size: 14, elements: [{ kind: 'polyline', points: '9 18 15 12 9 6' }] },
  x: { size: 12, elements: [
    { kind: 'path', d: 'M18 6 6 18' },
    { kind: 'path', d: 'm6 6 12 12' },
  ] },
  // EllipsisIcon (filled, not stroked)
  // StopIcon (filled) and ArrowUpIcon — the composer's stop and send glyphs.
  stop: { size: 14, filled: true, elements: [{ kind: 'rect', x: '4', y: '4', width: '16', height: '16', rx: '4' }] },
  arrowUp: { size: 13, stroke: 2.5, elements: [{ kind: 'path', d: 'M12 19V5M5 12l7-7 7 7' }] },
  more: { size: 14, filled: true, elements: [
    { kind: 'circle', cx: '5', cy: '12', r: '1.6' },
    { kind: 'circle', cx: '12', cy: '12', r: '1.6' },
    { kind: 'circle', cx: '19', cy: '12', r: '1.6' },
  ] },
  check: { size: 14, stroke: 2.5, elements: [{ kind: 'path', d: 'M20 6 9 17l-5-5' }] },
  // Shell additions (sidebar, workspace, search, board), same source block.
  users: { size: 16, elements: [
    { kind: 'path', d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' },
    { kind: 'circle', cx: '9', cy: '7', r: '4' },
    { kind: 'path', d: 'M22 21v-2a4 4 0 0 0-3-3.87' },
    { kind: 'path', d: 'M16 3.13a4 4 0 0 1 0 7.75' },
  ] },
  menu: { size: 16, elements: [
    { kind: 'line', x1: '3', y1: '6', x2: '21', y2: '6' },
    { kind: 'line', x1: '3', y1: '12', x2: '21', y2: '12' },
    { kind: 'line', x1: '3', y1: '18', x2: '21', y2: '18' },
  ] },
  panelExpand: { size: 16, elements: [
    { kind: 'rect', x: '3', y: '3', width: '18', height: '18', rx: '2' },
    { kind: 'path', d: 'M9 3v18' },
    { kind: 'path', d: 'm14 9 3 3-3 3' },
  ] },
  panelCollapse: { size: 16, elements: [
    { kind: 'rect', x: '3', y: '3', width: '18', height: '18', rx: '2' },
    { kind: 'path', d: 'M9 3v18' },
    { kind: 'path', d: 'm16 15-3-3 3-3' },
  ] },
  // PanelIcon (module 1441), right side, closed state.
  panelRight: { size: 16, stroke: 1.8, elements: [
    { kind: 'rect', x: '3', y: '3', width: '18', height: '18', rx: '2' },
    { kind: 'path', d: 'M15 3v18' },
  ] },
  messageSquare: { size: 16, elements: [{ kind: 'path', d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }] },
  expand: { size: 16, elements: [
    { kind: 'polyline', points: '9 3 3 3 3 9' },
    { kind: 'line', x1: '3', y1: '3', x2: '10', y2: '10' },
    { kind: 'polyline', points: '15 21 21 21 21 15' },
    { kind: 'line', x1: '21', y1: '21', x2: '14', y2: '14' },
  ] },
  shrink: { size: 16, elements: [
    { kind: 'polyline', points: '4 10 10 10 10 4' },
    { kind: 'line', x1: '3', y1: '3', x2: '10', y2: '10' },
    { kind: 'polyline', points: '20 14 14 14 14 20' },
    { kind: 'line', x1: '21', y1: '21', x2: '14', y2: '14' },
  ] },
  question: { size: 13, elements: [
    { kind: 'circle', cx: '12', cy: '12', r: '10' },
    { kind: 'path', d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' },
    { kind: 'path', d: 'M12 17h.01' },
  ] },
  lightbulb: { size: 12, elements: [
    { kind: 'path', d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1.3.5 2.6 1.5 3.5.8.8 1.3 1.5 1.5 2.5' },
    { kind: 'path', d: 'M9 18h6' },
    { kind: 'path', d: 'M10 21h4' },
  ] },
  sparkles: { size: 14, elements: [{ kind: 'path', d: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z' }] },
  document: { size: 11, elements: [
    { kind: 'path', d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' },
    { kind: 'path', d: 'M14 2v6h6' },
    { kind: 'path', d: 'M8 13h8M8 17h8' },
  ] },
  hash: { size: 16, elements: [
    { kind: 'path', d: 'M4 9h16' },
    { kind: 'path', d: 'M4 15h16' },
    { kind: 'path', d: 'M10 3 8 21' },
    { kind: 'path', d: 'M16 3l-2 18' },
  ] },
  hand: { size: 14, elements: [
    { kind: 'path', d: 'M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2' },
    { kind: 'path', d: 'M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2' },
    { kind: 'path', d: 'M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8' },
    { kind: 'path', d: 'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15' },
  ] },
  play: { size: 14, filled: true, elements: [{ kind: 'path', d: 'M8 5v14l11-7z' }] },
  arrowTool: { size: 18, elements: [
    { kind: 'path', d: 'M6 18 16.5 7.5' },
    { kind: 'path', d: 'M9 7h8v8' },
  ] },
  sync: { size: 12, elements: [
    { kind: 'path', d: 'M12 13V7' },
    { kind: 'path', d: 'm15 10-3 3-3-3' },
    { kind: 'rect', x: '2', y: '3', width: '20', height: '14', rx: '2' },
    { kind: 'path', d: 'M12 17v4' },
    { kind: 'path', d: 'M8 21h8' },
  ] },
  messages: { size: 16, elements: [
    { kind: 'path', d: 'M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z' },
    { kind: 'path', d: 'M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1' },
  ] },
  listChecks: { size: 14, elements: [
    { kind: 'path', d: 'm3 17 2 2 4-4' },
    { kind: 'path', d: 'm3 7 2 2 4-4' },
    { kind: 'path', d: 'M13 6h8' },
    { kind: 'path', d: 'M13 12h8' },
    { kind: 'path', d: 'M13 18h8' },
  ] },
  // Project / todo pages
  pin: { size: 12, elements: [
    { kind: 'path', d: 'M12 17v5' },
    { kind: 'path', d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' },
  ] },
  list: { size: 15, elements: [
    { kind: 'path', d: 'M3 6h18' },
    { kind: 'path', d: 'M3 12h18' },
    { kind: 'path', d: 'M3 18h18' },
  ] },
  copy: { size: 12, elements: [
    { kind: 'rect', x: '9', y: '9', width: '13', height: '13', rx: '2' },
    { kind: 'path', d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' },
  ] },
  trash: { size: 13, elements: [
    { kind: 'polyline', points: '3 6 5 6 21 6' },
    { kind: 'path', d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' },
    { kind: 'path', d: 'M10 11v6M14 11v6' },
    { kind: 'path', d: 'M9 6V4h6v2' },
  ] },
  tag: { size: 14, elements: [
    { kind: 'path', d: 'M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z' },
    { kind: 'circle', cx: '7.5', cy: '7.5', r: '1.5' },
  ] },
  duplicate: { size: 13, elements: [
    { kind: 'line', x1: '15', y1: '12', x2: '15', y2: '18' },
    { kind: 'line', x1: '12', y1: '15', x2: '18', y2: '15' },
    { kind: 'rect', x: '8', y: '8', width: '14', height: '14', rx: '2' },
    { kind: 'path', d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' },
  ] },
  alertTriangle: { size: 14, elements: [
    { kind: 'path', d: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' },
    { kind: 'line', x1: '12', y1: '9', x2: '12', y2: '13' },
    { kind: 'line', x1: '12', y1: '17', x2: '12.01', y2: '17' },
  ] },
  todoMention: { size: 15, elements: [
    { kind: 'path', d: 'M3 5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
    { kind: 'path', d: 'M9 12l2 2 4-4' },
  ] },
  kebab: { size: 14, filled: true, elements: [
    { kind: 'circle', cx: '12', cy: '5', r: '1.6' },
    { kind: 'circle', cx: '12', cy: '12', r: '1.6' },
    { kind: 'circle', cx: '12', cy: '19', r: '1.6' },
  ] },
  circleSlash: { size: 14, elements: [
    { kind: 'circle', cx: '12', cy: '12', r: '9' },
    { kind: 'path', d: 'M15.5 8.5 8.5 15.5' },
  ] },
  filter: { size: 12, elements: [{ kind: 'path', d: 'M22 3H2l8 9.46V19l4 2v-8.54L22 3z' }] },
  sort: { size: 12, elements: [
    { kind: 'path', d: 'M7 4v16' },
    { kind: 'path', d: 'M3 8l4-4 4 4' },
    { kind: 'path', d: 'M17 20V4' },
    { kind: 'path', d: 'M13 16l4 4 4-4' },
  ] },
  image: { size: 16, elements: [
    { kind: 'rect', x: '3', y: '3', width: '18', height: '18', rx: '2' },
    { kind: 'circle', cx: '8.5', cy: '8.5', r: '1.5' },
    { kind: 'polyline', points: '21 15 16 10 5 21' },
  ] },
  // settings/team area
  orgChart: { size: 15, elements: [
    { kind: 'rect', x: '9', y: '2', width: '6', height: '6', rx: '1' },
    { kind: 'rect', x: '2', y: '16', width: '6', height: '6', rx: '1' },
    { kind: 'rect', x: '16', y: '16', width: '6', height: '6', rx: '1' },
    { kind: 'path', d: 'M12 8v4' },
    { kind: 'path', d: 'M5 16v-2a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v2' },
  ] },
  plug: { size: 14, elements: [
    { kind: 'path', d: 'M12 22v-5' },
    { kind: 'path', d: 'M9 8V2' },
    { kind: 'path', d: 'M15 8V2' },
    { kind: 'path', d: 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z' },
  ] },
  brain: { size: 14, elements: [
    { kind: 'path', d: 'M12 18V5' },
    { kind: 'path', d: 'M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4' },
    { kind: 'path', d: 'M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5' },
    { kind: 'path', d: 'M17.997 5.125a4 4 0 0 1 2.526 5.77' },
    { kind: 'path', d: 'M18 18a4 4 0 0 0 2-7.464' },
    { kind: 'path', d: 'M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517' },
    { kind: 'path', d: 'M6 18a4 4 0 0 1-2-7.464' },
    { kind: 'path', d: 'M6.003 5.125a4 4 0 0 0-2.526 5.77' },
  ] },
  wrench: { size: 14, elements: [
    { kind: 'path', d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z' },
  ] },
  infoCircle: { size: 14, elements: [
    { kind: 'circle', cx: '12', cy: '12', r: '10' },
    { kind: 'line', x1: '12', y1: '11', x2: '12', y2: '16' },
    { kind: 'line', x1: '12', y1: '7.5', x2: '12.01', y2: '7.5' },
  ] },
  chief: { size: 12, elements: [
    { kind: 'path', d: 'M7 17V13C3.5 13 3 10 5 8 5 5 8 3 12 3s7 2 7 5c2 2 1.5 5-2 5v4' },
    { kind: 'rect', x: '7', y: '17', width: '10', height: '3', rx: '.75' },
  ] },
  pi: { size: 12, filled: true, elements: [
    { kind: 'path', d: 'M2 2h15v10h-5V7H2ZM2 7h5v5h5v5H7v5H2ZM17 12h5v10h-5Z' },
  ] },
  // Todo-run glyphs (HistoryIcon, ChangesIcon, ArrowUpRightIcon, EyeIcon, FileIcon,
  // ChevronsUpDownIcon, ChevronsDownUpIcon).
  history: { size: 14, elements: [
    { kind: 'path', d: 'M3 12a9 9 0 1 0 3-6.7L3 8' },
    { kind: 'path', d: 'M3 3v5h5' },
    { kind: 'path', d: 'M12 7v5l3 2' },
  ] },
  changes: { size: 16, elements: [
    { kind: 'circle', cx: '18', cy: '18', r: '3' },
    { kind: 'circle', cx: '6', cy: '6', r: '3' },
    { kind: 'path', d: 'M13 6h3a2 2 0 0 1 2 2v7' },
    { kind: 'path', d: 'M11 18H8a2 2 0 0 1-2-2V9' },
  ] },
  arrowUpRight: { size: 12, elements: [
    { kind: 'path', d: 'M7 17 17 7' },
    { kind: 'path', d: 'M9 7h8v8' },
  ] },
  eye: { size: 13, elements: [
    { kind: 'path', d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z' },
    { kind: 'circle', cx: '12', cy: '12', r: '3' },
  ] },
  file: { size: 16, elements: [
    { kind: 'path', d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' },
    { kind: 'path', d: 'M14 2v6h6' },
  ] },
  chevronsUpDown: { size: 12, elements: [
    { kind: 'path', d: 'm7 15 5 5 5-5' },
    { kind: 'path', d: 'm7 9 5-5 5 5' },
  ] },
  chevronsDownUp: { size: 12, elements: [
    { kind: 'path', d: 'm7 20 5-5 5 5' },
    { kind: 'path', d: 'm7 4 5 5 5-5' },
  ] },
  // Repository browser (GitBranchIcon ~109963, DownloadIcon ~109939, FolderOpenIcon ~109986,
  // BackIcon ~109145, ForwardIcon ~109163).
  gitBranch: { size: 14, elements: [
    { kind: 'line', x1: '6', y1: '3', x2: '6', y2: '15' },
    { kind: 'circle', cx: '18', cy: '6', r: '3' },
    { kind: 'circle', cx: '6', cy: '18', r: '3' },
    { kind: 'path', d: 'M18 9a9 9 0 0 1-9 9' },
  ] },
  download: { size: 18, elements: [
    { kind: 'path', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' },
    { kind: 'polyline', points: '7 10 12 15 17 10' },
    { kind: 'line', x1: '12', y1: '15', x2: '12', y2: '3' },
  ] },
  folderOpen: { size: 14, elements: [
    { kind: 'path', d: 'm6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2' },
  ] },
  back: { size: 16, elements: [{ kind: 'polyline', points: '15 18 9 12 15 6' }] },
  forward: { size: 16, elements: [{ kind: 'polyline', points: '9 18 15 12 9 6' }] },
} satisfies Record<string, IconDef>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  // Overrides currentColor (for glyphs on a coloured fill).
  color?: string;
}

export function Icon({ name, size, strokeWidth, className, color }: IconProps) {
  const icon: IconDef = ICONS[name];
  const stroke = strokeWidth ?? icon.stroke ?? 2;
  const paint = color ?? 'currentColor';
  const box = size ?? icon.size;
  return (
    <Svg
      width={box}
      height={box}
      viewBox="0 0 24 24"
      fill={icon.filled ? paint : 'none'}
      stroke={icon.filled ? 'none' : paint}
      strokeWidth={icon.filled ? 0 : stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {icon.elements.map((element, index) => {
        switch (element.kind) {
          case 'path': return <Path key={index} d={element.d} />;
          case 'circle': return <Circle key={index} cx={element.cx} cy={element.cy} r={element.r} />;
          case 'ellipse': return <Ellipse key={index} cx={element.cx} cy={element.cy} rx={element.rx} ry={element.ry} />;
          case 'line': return <Line key={index} x1={element.x1} y1={element.y1} x2={element.x2} y2={element.y2} />;
          case 'polyline': return <Polyline key={index} points={element.points} />;
          case 'rect': return <Rect key={index} x={element.x} y={element.y} width={element.width} height={element.height} rx={element.rx} />;
        }
      })}
    </Svg>
  );
}
