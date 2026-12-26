/**
 * Dependency-free SDF icon generation for opportunity family markers.
 *
 * MapLibre tints SDF images with `icon-color`, which lets one small white shape
 * carry lifecycle colour while keeping the family readable by silhouette.
 */
import { FAMILY_ICON_IDS, type CategoryFamily } from './constants';

export interface FamilyIconImage {
  id: string;
  family: CategoryFamily;
  image: ImageData;
}

type IconShape = 'triangle' | 'diamond' | 'hexagon' | 'circle' | 'square';

const ICON_SIZE = 32;
const SHAPE_PADDING = 4;

const FAMILY_SHAPE: Record<CategoryFamily, IconShape> = {
  acquisition: 'triangle',
  survey: 'diamond',
  energy: 'hexagon',
  service: 'circle',
  other: 'square'
};

/** Canonical family order for legends and deterministic output. */
export const FAMILY_ORDER: CategoryFamily[] = ['acquisition', 'survey', 'energy', 'service', 'other'];

function drawShape(context: CanvasRenderingContext2D, shape: IconShape): void {
  const center = ICON_SIZE / 2;
  const radius = center - SHAPE_PADDING;

  context.clearRect(0, 0, ICON_SIZE, ICON_SIZE);
  context.fillStyle = '#ffffff';
  context.beginPath();

  switch (shape) {
    case 'triangle': {
      context.moveTo(center, SHAPE_PADDING);
      context.lineTo(ICON_SIZE - SHAPE_PADDING, ICON_SIZE - SHAPE_PADDING);
      context.lineTo(SHAPE_PADDING, ICON_SIZE - SHAPE_PADDING);
      break;
    }
    case 'diamond': {
      context.moveTo(center, SHAPE_PADDING);
      context.lineTo(ICON_SIZE - SHAPE_PADDING, center);
      context.lineTo(center, ICON_SIZE - SHAPE_PADDING);
      context.lineTo(SHAPE_PADDING, center);
      break;
    }
    case 'hexagon': {
      for (let index = 0; index < 6; index += 1) {
        const angle = (Math.PI / 3) * index - Math.PI / 2;
        const x = center + Math.cos(angle) * radius;
        const y = center + Math.sin(angle) * radius;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      break;
    }
    case 'circle': {
      context.arc(center, center, radius, 0, Math.PI * 2);
      break;
    }
    case 'square': {
      const side = radius * 1.55;
      context.rect(center - side / 2, center - side / 2, side, side);
      break;
    }
  }

  context.closePath();
  context.fill();
}

/**
 * Fallback used only when a 2D canvas context is unavailable: a soft circular
 * alpha mask, generated directly into RGBA data.
 */
function createFallbackImageData(): ImageData {
  const data = new Uint8ClampedArray(ICON_SIZE * ICON_SIZE * 4);
  const center = ICON_SIZE / 2;
  const radius = center - SHAPE_PADDING;
  for (let y = 0; y < ICON_SIZE; y += 1) {
    for (let x = 0; x < ICON_SIZE; x += 1) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      if (distance > radius) continue;
      const offset = (y * ICON_SIZE + x) * 4;
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      data[offset + 3] = 255;
    }
  }
  return new ImageData(data, ICON_SIZE, ICON_SIZE);
}

/**
 * Rasterizes one SDF image per category family. Called on the client after the
 * map style is ready; images are lost on `setStyle`, so callers re-install them
 * on every `style.load`.
 */
export function createFamilyIconImages(): FamilyIconImage[] {
  if (typeof document === 'undefined') return [];

  const canvas = document.createElement('canvas');
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const fallback = context ? null : createFallbackImageData();

  return FAMILY_ORDER.map((family) => {
    let image: ImageData;
    if (context && !fallback) {
      drawShape(context, FAMILY_SHAPE[family]);
      image = context.getImageData(0, 0, ICON_SIZE, ICON_SIZE);
    } else {
      image = fallback as ImageData;
    }
    return { id: FAMILY_ICON_IDS[family], family, image };
  });
}

export const INTEL_ICON_IDS = {
  vesselArrow: 'om-intel-vessel-arrow',
  vesselStandby: 'om-intel-vessel-standby',
  fleetZone: 'om-intel-fleet-zone',
  eventPin: 'om-intel-event-pin'
} as const;

export interface IntelIconImage {
  id: string;
  image: ImageData;
}

function drawIntelIcon(context: CanvasRenderingContext2D, id: string): void {
  const c = ICON_SIZE / 2;
  context.clearRect(0, 0, ICON_SIZE, ICON_SIZE);
  context.fillStyle = '#ffffff';
  context.strokeStyle = '#ffffff';
  context.lineJoin = 'round';
  context.lineCap = 'round';

  switch (id) {
    case INTEL_ICON_IDS.vesselArrow: {
      // North-pointing vessel heading chevron (rotated by COG in MapLibre).
      context.beginPath();
      context.moveTo(c, 3);
      context.lineTo(ICON_SIZE - 6, ICON_SIZE - 5);
      context.lineTo(c, ICON_SIZE - 11);
      context.lineTo(6, ICON_SIZE - 5);
      context.closePath();
      context.fill();
      break;
    }
    case INTEL_ICON_IDS.vesselStandby: {
      // Hollow rounded diamond with inner anchor dot for standby vessels.
      context.lineWidth = 3.2;
      context.beginPath();
      context.moveTo(c, 5);
      context.lineTo(ICON_SIZE - 5, c);
      context.lineTo(c, ICON_SIZE - 5);
      context.lineTo(5, c);
      context.closePath();
      context.stroke();
      context.beginPath();
      context.arc(c, c, 3.2, 0, Math.PI * 2);
      context.fill();
      break;
    }
    case INTEL_ICON_IDS.fleetZone: {
      // Hollow square bracket frame representing a fleet activity area/report.
      context.lineWidth = 3.4;
      context.strokeRect(6, 6, ICON_SIZE - 12, ICON_SIZE - 12);
      break;
    }
    case INTEL_ICON_IDS.eventPin: {
      // Light hollow diamond outline for company news/events (calm context layer).
      context.lineWidth = 3;
      context.beginPath();
      context.moveTo(c, 6);
      context.lineTo(ICON_SIZE - 6, c);
      context.lineTo(c, ICON_SIZE - 6);
      context.lineTo(6, c);
      context.closePath();
      context.stroke();
      break;
    }
  }
}

/**
 * Rasterizes SDF icons that separate vessels (heading chevron / standby diamond),
 * fleet activity zones (hollow square) and corporate events (hollow diamond)
 * by geometry instead of rainbow circle colors.
 */
export function createIntelIconImages(): IntelIconImage[] {
  if (typeof document === 'undefined') return [];

  const canvas = document.createElement('canvas');
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const fallback = context ? null : createFallbackImageData();

  return Object.values(INTEL_ICON_IDS).map((id) => {
    let image: ImageData;
    if (context && !fallback) {
      drawIntelIcon(context, id);
      image = context.getImageData(0, 0, ICON_SIZE, ICON_SIZE);
    } else {
      image = fallback as ImageData;
    }
    return { id, image };
  });
}
