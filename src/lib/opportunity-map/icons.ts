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
