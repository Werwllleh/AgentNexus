/**
 * 100% процедурный 3D-Canvas рендерер фирменного орбитального логотипа AgentNexus.
 *
 * Особенности:
 * - Полностью прозрачный фон (0% артефактов растровых вырезок, идеально на любой теме).
 * - Бесшовные гладкие 3D-трубки орбит (отрисовка сглаженными 3D-quad сегментами без стыков и пунктира)
 *   с динамическим локальным свечением от пролетающих мимо шаров-молекул.
 * - Честная 3D-перспектива и Z-сортировка (painter's algorithm): орбиты и 3D-шары реально
 *   облетают центральную неоновую монограмму AN сзади и спереди.
 * - Объёмные 3D-шары (молекулы) со сферическим освещением, specular-бликом и гладким плазменным шлейфом.
 * - Чёткая кибер-монограмма "AN" с двойным неоновым контуром и деликатной переливающейся искрой.
 */

export type OrbitalVariant = 'hero' | 'badge' | 'loader';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface ProjPt {
  sx: number;
  sy: number;
  scale: number;
  z: number;
}

interface OrbitSpec {
  rollZ: number;
  tiltX: number;
  radius: number;
  speed: number;
  phase: number;
  tone: 'cyan' | 'amber';
  ballRadius: number;
  tailArc: number;
}

interface DustSpec {
  rollZ: number;
  tiltX: number;
  radius: number;
  speed: number;
  phase: number;
  size: number;
  tone: 'cyan' | 'amber';
}

export interface RenderOrbitalParams {
  ctx: CanvasRenderingContext2D;
  size: number;
  timeSec: number;
  variant: OrbitalVariant;
  animated: boolean;
  /** Интерактивный наклон камеры от мыши [-1..1] (только для hero) */
  pointerX?: number;
  pointerY?: number;
}

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// 4 фирменные орбиты AgentNexus (гармоничная 3D-композиция)
const HERO_ORBITS: OrbitSpec[] = [
  {
    rollZ: -84 * DEG,
    tiltX: 67 * DEG,
    radius: 0.415,
    speed: 0.98,
    phase: -1.15,
    tone: 'cyan',
    ballRadius: 0.044,
    tailArc: 0.95,
  },
  {
    rollZ: -134 * DEG,
    tiltX: 66 * DEG,
    radius: 0.408,
    speed: -0.84,
    phase: 2.35,
    tone: 'cyan',
    ballRadius: 0.042,
    tailArc: 0.9,
  },
  {
    rollZ: -42 * DEG,
    tiltX: 66 * DEG,
    radius: 0.408,
    speed: 0.92,
    phase: -0.35,
    tone: 'amber',
    ballRadius: 0.043,
    tailArc: 0.92,
  },
  {
    rollZ: 7 * DEG,
    tiltX: 68 * DEG,
    radius: 0.415,
    speed: -0.76,
    phase: 2.95,
    tone: 'amber',
    ballRadius: 0.041,
    tailArc: 0.88,
  },
];

// 3 высококонтрастные орбиты для компактного лоадера (14..36px)
const LOADER_ORBITS: OrbitSpec[] = [
  {
    rollZ: -34 * DEG,
    tiltX: 65 * DEG,
    radius: 0.40,
    speed: 2.35,
    phase: 0.2,
    tone: 'cyan',
    ballRadius: 0.074,
    tailArc: 1.15,
  },
  {
    rollZ: 34 * DEG,
    tiltX: 65 * DEG,
    radius: 0.40,
    speed: -2.05,
    phase: 2.4,
    tone: 'amber',
    ballRadius: 0.074,
    tailArc: 1.15,
  },
  {
    rollZ: 90 * DEG,
    tiltX: 67 * DEG,
    radius: 0.39,
    speed: 1.75,
    phase: 4.5,
    tone: 'cyan',
    ballRadius: 0.064,
    tailArc: 1.0,
  },
];

// Космические микро-частицы вокруг логотипа в hero-режиме
const HERO_DUST: DustSpec[] = [
  { rollZ: -20 * DEG, tiltX: 52 * DEG, radius: 0.468, speed: 0.24, phase: 0.5, size: 0.015, tone: 'cyan' },
  { rollZ: 45 * DEG, tiltX: 58 * DEG, radius: 0.476, speed: -0.21, phase: 2.2, size: 0.012, tone: 'amber' },
  { rollZ: -65 * DEG, tiltX: 48 * DEG, radius: 0.462, speed: 0.19, phase: 3.8, size: 0.013, tone: 'cyan' },
  { rollZ: 110 * DEG, tiltX: 55 * DEG, radius: 0.472, speed: -0.27, phase: 5.1, size: 0.014, tone: 'cyan' },
  { rollZ: 15 * DEG, tiltX: 62 * DEG, radius: 0.456, speed: 0.31, phase: 1.5, size: 0.011, tone: 'amber' },
  { rollZ: -115 * DEG, tiltX: 50 * DEG, radius: 0.466, speed: -0.18, phase: 4.3, size: 0.010, tone: 'cyan' },
];

const PALETTE = {
  cyan: {
    back: [18, 56, 138] as const,
    mid: [32, 146, 236] as const,
    front: [96, 226, 250] as const,
    hot: [224, 250, 255] as const,
    glow: 'rgba(56, 189, 248, ',
    specular: 'rgba(224, 249, 255, ',
    ballCore: '#ffffff',
    ballMid: '#7dd3fc',
    ballRim: '#0ea5e9',
    ballEdge: '#0c4a6e',
  },
  amber: {
    back: [132, 42, 16] as const,
    mid: [244, 114, 34] as const,
    front: [253, 200, 74] as const,
    hot: [255, 248, 220] as const,
    glow: 'rgba(251, 146, 60, ',
    specular: 'rgba(255, 246, 212, ',
    ballCore: '#fffef7',
    ballMid: '#fed7aa',
    ballRim: '#f97316',
    ballEdge: '#7c2d12',
  },
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function mixRgbArr(
  c1: readonly [number, number, number],
  c2: readonly [number, number, number],
  t: number
): [number, number, number] {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

function rgbStr(c: readonly [number, number, number], alpha = 1): string {
  if (alpha >= 0.999) return `rgb(${c[0]},${c[1]},${c[2]})`;
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha.toFixed(3)})`;
}

/** Кратчайшая угловая дистанция по окружности [0..PI] */
function angularDist(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d < -Math.PI) d += TAU;
  if (d > Math.PI) d -= TAU;
  return Math.abs(d);
}

/** Вычисляет 3D-позицию точки на орбите с учётом глобального наклона камеры */
function sampleOrbit3D(
  orbit: { rollZ: number; tiltX: number; radius: number },
  theta: number,
  camRotX: number,
  camRotY: number
): Vec3 {
  const lx = orbit.radius * Math.cos(theta);
  const ly = orbit.radius * Math.sin(theta);

  const cosTX = Math.cos(orbit.tiltX);
  const sinTX = Math.sin(orbit.tiltX);
  const y1 = ly * cosTX;
  const z1 = ly * sinTX;

  const cosRZ = Math.cos(orbit.rollZ);
  const sinRZ = Math.sin(orbit.rollZ);
  let x = lx * cosRZ - y1 * sinRZ;
  let y = lx * sinRZ + y1 * cosRZ;
  let z = z1;

  if (camRotY !== 0) {
    const cy = Math.cos(camRotY);
    const sy = Math.sin(camRotY);
    const nx = x * cy + z * sy;
    const nz = -x * sy + z * cy;
    x = nx;
    z = nz;
  }
  if (camRotX !== 0) {
    const cx = Math.cos(camRotX);
    const sx = Math.sin(camRotX);
    const ny = y * cx - z * sx;
    const nz = y * sx + z * cx;
    y = ny;
    z = nz;
  }

  return { x, y, z };
}

function project(p: Vec3, cx: number, cy: number, size: number): ProjPt {
  const fov = 3.15;
  const persp = fov / (fov - p.z);
  return {
    sx: cx + p.x * size * persp,
    sy: cy + p.y * size * persp,
    scale: persp,
    z: p.z,
  };
}

/**
 * Рисует абсолютно бесшовный гладкий 3D-сегмент орбиты в виде трапециевидной ленты (ribbon quad).
 * Расширение вершин на 0.45px вдоль касательной + непрозрачный предварительно смешанный цвет
 * полностью устраняют любые sub-pixel швы (anti-aliasing seams) и пунктир на Canvas 2D.
 */
function drawSmoothTubeSegment(
  ctx: CanvasRenderingContext2D,
  p0: ProjPt,
  p1: ProjPt,
  n0x: number,
  n0y: number,
  n1x: number,
  n1y: number,
  halfW0: number,
  halfW1: number,
  fillStyle: string,
  specFillStyle: string | null
) {
  // Единичный вектор касательной сегмента для 0.45px нахлёста, убирающего AA-швы
  const dx = p1.sx - p0.sx;
  const dy = p1.sy - p0.sy;
  const segLen = Math.hypot(dx, dy) || 1;
  const padX = (dx / segLen) * 0.48;
  const padY = (dy / segLen) * 0.48;

  const x0 = p0.sx - padX;
  const y0 = p0.sy - padY;
  const x1 = p1.sx + padX;
  const y1 = p1.sy + padY;

  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  ctx.moveTo(x0 + n0x * halfW0, y0 + n0y * halfW0);
  ctx.lineTo(x1 + n1x * halfW1, y1 + n1y * halfW1);
  ctx.lineTo(x1 - n1x * halfW1, y1 - n1y * halfW1);
  ctx.lineTo(x0 - n0x * halfW0, y0 - n0y * halfW0);
  ctx.closePath();
  ctx.fill();

  // Внутренний непрерывный стеклянный блик вдоль «верхнего» ребра трубки (непрозрачный смешанный цвет!)
  if (specFillStyle) {
    const hiOffset0 = halfW0 * 0.2;
    const hiOffset1 = halfW1 * 0.2;
    const hiHalf0 = halfW0 * 0.3;
    const hiHalf1 = halfW1 * 0.3;
    ctx.fillStyle = specFillStyle;
    ctx.beginPath();
    ctx.moveTo(x0 + n0x * (hiOffset0 + hiHalf0), y0 + n0y * (hiOffset0 + hiHalf0));
    ctx.lineTo(x1 + n1x * (hiOffset1 + hiHalf1), y1 + n1y * (hiOffset1 + hiHalf1));
    ctx.lineTo(x1 + n1x * (hiOffset1 - hiHalf1), y1 + n1y * (hiOffset1 - hiHalf1));
    ctx.lineTo(x0 + n0x * (hiOffset0 - hiHalf0), y0 + n0y * (hiOffset0 - hiHalf0));
    ctx.closePath();
    ctx.fill();
  }
}

/** Рисует объёмный 3D-шар (молекулу) с мягким ореолом, сферическим освещением и бликом */
function drawSphere3D(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  depth: number,
  tone: 'cyan' | 'amber',
  isSmall: boolean
) {
  const pal = PALETTE[tone];
  const r = Math.max(1.2, radius * (0.76 + 0.38 * depth));
  const alpha = 0.65 + 0.35 * depth;

  ctx.save();
  ctx.globalAlpha = alpha;

  // 1. Внешнее неоновое свечение
  const haloR = r * (isSmall ? 2.2 : 2.9);
  const halo = ctx.createRadialGradient(sx, sy, r * 0.2, sx, sy, haloR);
  halo.addColorStop(0, `${pal.glow}${(0.65 * (0.65 + 0.35 * depth)).toFixed(3)})`);
  halo.addColorStop(0.45, `${pal.glow}${(0.22 * (0.6 + 0.4 * depth)).toFixed(3)})`);
  halo.addColorStop(1, `${pal.glow}0)`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(sx, sy, haloR, 0, TAU);
  ctx.fill();

  // 2. Объёмная 3D-сфера со смещённым источником света (верх-лево)
  const lightX = sx - r * 0.34;
  const lightY = sy - r * 0.34;
  const body = ctx.createRadialGradient(lightX, lightY, r * 0.05, sx, sy, r);
  body.addColorStop(0, pal.ballCore);
  body.addColorStop(0.28, pal.ballMid);
  body.addColorStop(0.74, pal.ballRim);
  body.addColorStop(1, pal.ballEdge);

  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TAU);
  ctx.fill();

  // 3. Острый зеркальный блик + тонкий рефлекс снизу-справа
  if (!isSmall && r >= 2.5) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.ellipse(sx - r * 0.3, sy - r * 0.32, r * 0.25, r * 0.14, -36 * DEG, 0, TAU);
    ctx.fill();

    // Нижний рефлекс света от орбиты
    ctx.fillStyle = `${pal.glow}0.38)`;
    ctx.beginPath();
    ctx.arc(sx + r * 0.28, sy + r * 0.3, r * 0.24, 0, TAU);
    ctx.fill();
  }

  ctx.restore();
}

/** Рисует безупречно читаемую неоновую кибер-монограмму "AN" с двойным контуром и деликатной искрой */
function drawCenterMonogramAN(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  timeSec: number,
  animated: boolean
) {
  const s = size * 0.245;
  const halfW = s * 0.56;
  const halfH = s * 0.38;
  const strokeMain = Math.max(1.4, s * 0.125);
  const strokeInner = Math.max(0.65, s * 0.048);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Мягкое фоновое сияние за монограммой
  const pulse = animated ? 0.88 + 0.12 * Math.sin(timeSec * 2.3) : 0.95;
  const glowR = s * 0.95;
  const bgGlow = ctx.createRadialGradient(0, 0, s * 0.04, 0, 0, glowR);
  bgGlow.addColorStop(0, `rgba(168, 85, 247, ${(0.34 * pulse).toFixed(3)})`);
  bgGlow.addColorStop(0.5, `rgba(56, 189, 248, ${(0.18 * pulse).toFixed(3)})`);
  bgGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = bgGlow;
  ctx.beginPath();
  ctx.arc(0, 0, glowR, 0, TAU);
  ctx.fill();

  // Чёткая футуристичная лигатура "AN":
  // A: левая наклонная ножка вверх -> вершина -> правая наклонная вниз + перекладина
  // N: левая стойка вверх (с лёгким наклоном в унисон с A) -> диагональ вниз -> правая стойка вверх
  const drawLetterPaths = () => {
    ctx.beginPath();
    // Буква A
    ctx.moveTo(-halfW, halfH);
    ctx.lineTo(-halfW * 0.44, -halfH);
    ctx.lineTo(halfW * 0.04, halfH);
    // Перекладина A
    ctx.moveTo(-halfW * 0.72, halfH * 0.3);
    ctx.lineTo(-halfW * 0.2, halfH * 0.3);

    // Буква N (справа от A, с единым технологичным ритмом углов)
    ctx.moveTo(halfW * 0.16, halfH);
    ctx.lineTo(halfW * 0.26, -halfH);
    ctx.lineTo(halfW * 0.84, halfH);
    ctx.lineTo(halfW * 0.96, -halfH);
  };

  // Градиент слева (неоновая маджента/фиолет) направо (электрический циан)
  const neonGrad = ctx.createLinearGradient(-halfW, halfH * 0.3, halfW, -halfH * 0.3);
  neonGrad.addColorStop(0, '#e879f9');
  neonGrad.addColorStop(0.36, '#a855f7');
  neonGrad.addColorStop(0.68, '#6366f1');
  neonGrad.addColorStop(1, '#38bdf8');

  // Слой 1: Внешняя неоновая трубка с мягким свечением
  ctx.save();
  ctx.shadowColor = 'rgba(139, 92, 246, 0.85)';
  ctx.shadowBlur = Math.max(4, s * 0.26);
  ctx.strokeStyle = neonGrad;
  ctx.lineWidth = strokeMain * 1.15;
  drawLetterPaths();
  ctx.stroke();
  ctx.restore();

  // Слой 2: Тёмно-космическая сердцевина (эффект полого двойного неона!)
  ctx.strokeStyle = '#141733';
  ctx.lineWidth = strokeMain * 0.52;
  drawLetterPaths();
  ctx.stroke();

  // Слой 3: Тонкий яркий световой сердечник по центру линий
  const coreGrad = ctx.createLinearGradient(-halfW, 0, halfW, 0);
  coreGrad.addColorStop(0, '#fae8ff');
  coreGrad.addColorStop(0.5, '#e0e7ff');
  coreGrad.addColorStop(1, '#cffafe');
  ctx.strokeStyle = coreGrad;
  ctx.lineWidth = strokeInner;
  ctx.globalAlpha = 0.85;
  drawLetterPaths();
  ctx.stroke();

  // Слой 4: Деликатная хрустальная 4-лучевая звезда-искра на стыке A и N
  const sparkScale = animated ? 0.72 + 0.36 * (0.5 + 0.5 * Math.sin(timeSec * 3.0)) : 0.9;
  const sparkR = s * 0.165 * sparkScale;
  const sx = halfW * 0.1;
  const sy = -halfH * 0.04;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.globalAlpha = 0.94;
  const sparkGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, sparkR * 1.3);
  sparkGlow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  sparkGlow.addColorStop(0.35, 'rgba(165, 243, 252, 0.7)');
  sparkGlow.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.fillStyle = sparkGlow;
  ctx.beginPath();
  ctx.arc(0, 0, sparkR * 1.3, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  const thin = sparkR * 0.11;
  ctx.moveTo(0, -sparkR);
  ctx.quadraticCurveTo(thin, -thin, sparkR, 0);
  ctx.quadraticCurveTo(thin, thin, 0, sparkR);
  ctx.quadraticCurveTo(-thin, thin, -sparkR, 0);
  ctx.quadraticCurveTo(-thin, -thin, 0, -sparkR);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

/** Рисует энергетическое неоновое 3D-ядро для компактного лоадера */
function drawLoaderCore(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  timeSec: number,
  animated: boolean
) {
  const pulse = animated ? 0.92 + 0.12 * Math.sin(timeSec * 3.6) : 1;
  const r = Math.max(2.1, size * 0.095 * pulse);

  ctx.save();
  const halo = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 2.5);
  halo.addColorStop(0, 'rgba(168, 85, 247, 0.55)');
  halo.addColorStop(0.55, 'rgba(56, 189, 248, 0.22)');
  halo.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 2.5, 0, TAU);
  ctx.fill();

  const core = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.28, r * 0.1, cx, cy, r);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.38, '#e879f9');
  core.addColorStop(0.72, '#818cf8');
  core.addColorStop(1, '#38bdf8');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
  ctx.restore();
}

type DrawItem = {
  z: number;
  draw: () => void;
};

/**
 * Рисует кристально чёткий, высококонтрастный фирменный сквиркл-значок для шапки (TopBar / AdminPanel / headers).
 * Тёмная космическая подложка с тонкой циан-каймой обеспечивает идеальную читаемость на любой теме (24–40px).
 */
function drawBadgeIcon(ctx: CanvasRenderingContext2D, size: number) {
  const s = size;
  const cx = s / 2;
  const cy = s / 2;
  const r = s * 0.24;
  const pad = Math.max(0.75, s * 0.025);

  const roundRect = (x: number, y: number, w: number, h: number, rad: number) => {
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  };

  ctx.save();

  // 1. Тёмно-космический сквиркл с мягким глубинным градиентом
  roundRect(pad, pad, s - pad * 2, s - pad * 2, r);
  const bg = ctx.createRadialGradient(cx, cy * 0.85, s * 0.05, cx, cy, s * 0.72);
  bg.addColorStop(0, '#172554');
  bg.addColorStop(0.58, '#0B1120');
  bg.addColorStop(1, '#060913');
  ctx.fillStyle = bg;
  ctx.fill();

  // Деликатная светящаяся кайма
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
  ctx.lineWidth = Math.max(0.9, s * 0.032);
  ctx.stroke();

  // 2. Две сочные контрастные 3D-орбиты (циан и янтарь)
  const strokeW = Math.max(1.8, s * 0.078);
  const rx = s * 0.34;
  const ry = s * 0.16;

  // Циан-орбита (-36°)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-36 * DEG);
  const cyanGrad = ctx.createLinearGradient(-rx, 0, rx, 0);
  cyanGrad.addColorStop(0, '#2563eb');
  cyanGrad.addColorStop(0.5, '#38bdf8');
  cyanGrad.addColorStop(1, '#67e8f9');
  ctx.strokeStyle = cyanGrad;
  ctx.lineWidth = strokeW;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // Янтарная орбита (+36°)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(36 * DEG);
  const amberGrad = ctx.createLinearGradient(-rx, 0, rx, 0);
  amberGrad.addColorStop(0, '#ea580c');
  amberGrad.addColorStop(0.5, '#fb923c');
  amberGrad.addColorStop(1, '#fde047');
  ctx.strokeStyle = amberGrad;
  ctx.lineWidth = strokeW;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // 3. Неоновое ядро по центру
  const coreR = Math.max(2.6, s * 0.125);
  const coreGlow = ctx.createRadialGradient(cx, cy, coreR * 0.2, cx, cy, coreR * 2.1);
  coreGlow.addColorStop(0, 'rgba(168, 85, 247, 0.55)');
  coreGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = coreGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 2.1, 0, TAU);
  ctx.fill();

  const coreGrad = ctx.createRadialGradient(cx - coreR * 0.25, cy - coreR * 0.25, 0, cx, cy, coreR);
  coreGrad.addColorStop(0, '#ffffff');
  coreGrad.addColorStop(0.45, '#c084fc');
  coreGrad.addColorStop(1, '#38bdf8');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR, 0, TAU);
  ctx.fill();

  // 4. Два ярких 3D-шара-молекулы на орбитах
  const ballR = Math.max(2.0, s * 0.088);
  const bx1 = cx + rx * Math.cos(-36 * DEG);
  const by1 = cy + rx * Math.sin(-36 * DEG);
  drawSphere3D(ctx, bx1, by1, ballR, 0.95, 'cyan', true);

  const bx2 = cx - rx * Math.cos(36 * DEG);
  const by2 = cy - rx * Math.sin(36 * DEG);
  drawSphere3D(ctx, bx2, by2, ballR, 0.95, 'amber', true);

  ctx.restore();
}

/**
 * Основная функция отрисовки одного кадра 3D-орбитального логотипа на Canvas.
 */
export function renderBrandOrbitalFrame({
  ctx,
  size,
  timeSec,
  variant,
  animated,
  pointerX = 0,
  pointerY = 0,
}: RenderOrbitalParams): void {
  ctx.clearRect(0, 0, size, size);

  if (variant === 'badge') {
    drawBadgeIcon(ctx, size);
    return;
  }

  const cx = size / 2;
  const cy = size / 2;
  const isLoader = variant === 'loader';
  const isHero = variant === 'hero';
  const orbits = isLoader ? LOADER_ORBITS : HERO_ORBITS;
  const isBadge = (variant as string) === 'badge';
  const segCount = isHero ? 88 : isBadge ? 56 : 40;
  const t = animated ? timeSec : 0;

  // Глобальный 3D-наклон сцены (центр 0,0,0 строго закреплён в cx,cy!)
  const camRotX = isHero ? Math.sin(t * 0.55) * 0.045 + pointerY * 0.2 : 0;
  const camRotY = isHero ? Math.cos(t * 0.42) * 0.055 + pointerX * 0.22 : 0;

  // Деликатное внутреннее космическое гало для hero
  if (isHero) {
    const auraR = size * 0.49;
    const aura = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, auraR);
    aura.addColorStop(0, 'rgba(99, 102, 241, 0.20)');
    aura.addColorStop(0.42, 'rgba(56, 189, 248, 0.11)');
    aura.addColorStop(0.72, 'rgba(251, 146, 60, 0.06)');
    aura.addColorStop(1, 'rgba(11, 15, 25, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, auraR, 0, TAU);
    ctx.fill();
  }

  const drawQueue: DrawItem[] = [];
  const baseRingWidth = isLoader
    ? Math.max(1.35, size * 0.056)
    : isBadge
      ? Math.max(1.35, size * 0.036)
      : Math.max(2.3, size * 0.030);

  // 1. Центральный объект строго в z = 0
  drawQueue.push({
    z: 0,
    draw: () => {
      if (isLoader) {
        drawLoaderCore(ctx, cx, cy, size, t, animated);
      } else {
        drawCenterMonogramAN(ctx, cx, cy, size, t, animated);
      }
    },
  });

  // 2. Бесшовные 3D-орбиты, динамическое свечение от шара + сами 3D-шары
  for (const orbit of orbits) {
    const pal = PALETTE[orbit.tone];
    const pts: ProjPt[] = [];
    const thetas: number[] = [];

    for (let i = 0; i < segCount; i++) {
      const theta = (i / segCount) * TAU;
      thetas.push(theta);
      pts.push(project(sampleOrbit3D(orbit, theta, camRotX, camRotY), cx, cy, size));
    }

    // Вычисляем плавные единичные 2D-нормали в каждом узле (для бесшовных quad-лент!)
    const normals: Array<{ nx: number; ny: number }> = [];
    const halfWidths: number[] = [];
    const ballTheta = orbit.phase + t * orbit.speed;
    const dir = orbit.speed >= 0 ? -1 : 1; // направление хвоста позади шара

    for (let i = 0; i < segCount; i++) {
      const prev = pts[(i - 1 + segCount) % segCount];
      const next = pts[(i + 1) % segCount];
      const tx = next.sx - prev.sx;
      const ty = next.sy - prev.sy;
      const len = Math.hypot(tx, ty) || 1;
      normals.push({ nx: -ty / len, ny: tx / len });

      const depth = clamp((pts[i].z + orbit.radius) / (2 * orbit.radius), 0, 1);
      // Динамическое лёгкое утолщение/подсветка орбиты в хвосте пролетающего шара
      let energyBoost = 0;
      if (animated) {
        let diff = (thetas[i] - ballTheta) * dir;
        diff = ((diff % TAU) + TAU) % TAU; // 0 прямо у шара, растёт вдоль хвоста
        if (diff < orbit.tailArc) {
          energyBoost = Math.pow(1 - diff / orbit.tailArc, 2.0);
        }
      }
      const w = baseRingWidth * (0.50 + 0.68 * depth + 0.34 * energyBoost) * pts[i].scale;
      halfWidths.push(w * 0.5);
    }

    // 2a. Добавляем бесшовные 3D-quad сегменты орбиты в Z-буфер
    for (let i = 0; i < segCount; i++) {
      const iNext = (i + 1) % segCount;
      const p0 = pts[i];
      const p1 = pts[iNext];
      const zMid = (p0.z + p1.z) * 0.5;
      const depth = clamp((zMid + orbit.radius) / (2 * orbit.radius), 0, 1);
      const thMid = thetas[i] + Math.PI / segCount;

      // Локальная подсветка орбиты светом шара и его плазменным шлейфом
      let energy = 0;
      if (animated) {
        let diff = (thMid - ballTheta) * dir;
        diff = ((diff % TAU) + TAU) % TAU;
        if (diff < orbit.tailArc) {
          energy = Math.pow(1 - diff / orbit.tailArc, 1.85);
        }
        // Мягкое локальное свечение и чуть впереди шара
        const prox = angularDist(thMid, ballTheta);
        if (prox < 0.28) {
          energy = Math.max(energy, Math.pow(1 - prox / 0.28, 2.0) * 0.85);
        }
      }

      const baseRgb = depth < 0.5
        ? mixRgbArr(pal.back, pal.mid, depth * 2)
        : mixRgbArr(pal.mid, pal.front, (depth - 0.5) * 2);
      const finalRgb = energy > 0.01 ? mixRgbArr(baseRgb, pal.hot, energy * 0.72) : baseRgb;
      // Полностью непрозрачный цвет тела трубки — 0% наложений и 0% субпиксельных швов!
      const fill = rgbStr(finalRgb, 1);
      const specStrength = !isLoader ? clamp(0.14 + 0.42 * depth + energy * 0.38, 0, 0.92) : 0;
      const specFill = specStrength > 0.08
        ? rgbStr(mixRgbArr(finalRgb, pal.hot, specStrength), 1)
        : null;

      const n0 = normals[i];
      const n1 = normals[iNext];
      const hw0 = halfWidths[i];
      const hw1 = halfWidths[iNext];

      drawQueue.push({
        z: zMid,
        draw: () => {
          drawSmoothTubeSegment(
            ctx,
            p0,
            p1,
            n0.nx,
            n0.ny,
            n1.nx,
            n1.ny,
            hw0,
            hw1,
            fill,
            specFill
          );
        },
      });
    }

    // 2b. Сам 3D-шар (молекула) в общем Z-буфере
    const ball3D = sampleOrbit3D(orbit, ballTheta, camRotX, camRotY);
    const ballProj = project(ball3D, cx, cy, size);
    const ballDepth = clamp((ball3D.z + orbit.radius) / (2 * orbit.radius), 0, 1);

    drawQueue.push({
      z: ball3D.z + 0.015,
      draw: () => {
        drawSphere3D(
          ctx,
          ballProj.sx,
          ballProj.sy,
          orbit.ballRadius * size * ballProj.scale,
          ballDepth,
          orbit.tone,
          isLoader
        );
      },
    });
  }

  // 3. Космические микро-частицы вокруг логотипа (в hero-режиме)
  if (isHero) {
    for (const dust of HERO_DUST) {
      const th = dust.phase + t * dust.speed;
      const p3 = sampleOrbit3D(dust, th, camRotX, camRotY);
      const proj = project(p3, cx, cy, size);
      const depth = clamp((p3.z + dust.radius) / (2 * dust.radius), 0, 1);
      const twinkle = animated ? 0.56 + 0.44 * Math.sin(t * 2.1 + dust.phase * 3) : 0.85;

      drawQueue.push({
        z: p3.z,
        draw: () => {
          ctx.save();
          ctx.globalAlpha = twinkle * (0.45 + 0.55 * depth);
          drawSphere3D(ctx, proj.sx, proj.sy, dust.size * size * proj.scale, depth, dust.tone, true);
          ctx.restore();
        },
      });
    }
  }

  // 4. Сортируем 3D-сцену от дальнего (z < 0) к ближнему (z > 0) и рендерим!
  drawQueue.sort((a, b) => a.z - b.z);
  for (let i = 0; i < drawQueue.length; i++) {
    drawQueue[i].draw();
  }
}
