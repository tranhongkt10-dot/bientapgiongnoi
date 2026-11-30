// Free, in-browser facial landmark animation.
// Uses local canvas pixel warping only: no paid API and no image upload.
// This is a 2D approximation. It preserves the original image pixels and does
// not paint artificial mouth/eye shapes over the face.

type Landmark = { x: number; y: number; z?: number };

type FaceOptions = {
  dx: number;
  dy: number;
  drawWidth: number;
  drawHeight: number;
  width: number;
  height: number;
  time: number;
  audioLevel: number;
};

type FaceResult = { faceLandmarks?: Landmark[][] };
type FaceLandmarkerLike = { detect: (image: HTMLImageElement) => FaceResult };

let landmarkerPromise: Promise<FaceLandmarkerLike> | null = null;

const landmarkCache = new WeakMap<HTMLImageElement, Landmark[][]>();
const pending = new WeakSet<HTMLImageElement>();
const listeners = new WeakMap<HTMLImageElement, Array<() => void>>();

async function getLandmarker(): Promise<FaceLandmarkerLike> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const moduleUrl =
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm';
      const vision = await import(/* @vite-ignore */ moduleUrl);
      const files = await vision.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
      );

      return vision.FaceLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        numFaces: 8,
        outputFaceBlendshapes: false,
      }) as Promise<FaceLandmarkerLike>;
    })();
  }

  return landmarkerPromise;
}

export function requestFaceLandmarks(
  image: HTMLImageElement,
  onReady: () => void,
): Landmark[][] | null {
  const cached = landmarkCache.get(image);
  if (cached) return cached;

  const callbacks = listeners.get(image) || [];
  // Keep one redraw callback while detection is pending. drawFrame runs every
  // animation frame, so storing every newly-created callback would grow quickly.
  if (callbacks.length === 0) callbacks.push(onReady);
  listeners.set(image, callbacks);

  if (!pending.has(image)) {
    pending.add(image);

    void getLandmarker()
      .then((detector) => {
        if (!image.complete || !image.naturalWidth) {
          pending.delete(image);
          listeners.delete(image);
          return;
        }

        const result = detector.detect(image);
        landmarkCache.set(image, result.faceLandmarks || []);
        pending.delete(image);

        (listeners.get(image) || []).forEach((callback) => callback());
        listeners.delete(image);
      })
      .catch((error) => {
        console.error('Không tải được mô hình nhận diện khuôn mặt:', error);
        pending.delete(image);
        listeners.delete(image);
      });
  }

  return null;
}

const point = (face: Landmark[], index: number, options: FaceOptions) => {
  const landmark = face[index];
  return {
    x: options.dx + landmark.x * options.drawWidth,
    y: options.dy + landmark.y * options.drawHeight,
  };
};

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Warps a small rectangular region vertically without painting a new shape.
 * The source pixels are sampled from the same frame, so no dark ellipse,
 * colored eyelid stroke, or artificial face outline is introduced.
 */
function warpVerticalRegion(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  intensity: number,
  mode: 'expand' | 'compress',
): void {
  if (intensity <= 0.005 || halfWidth < 2 || halfHeight < 2) return;

  const canvas = ctx.canvas;
  const left = clamp(Math.floor(centerX - halfWidth), 0, canvas.width - 1);
  const top = clamp(Math.floor(centerY - halfHeight), 0, canvas.height - 1);
  const right = clamp(Math.ceil(centerX + halfWidth), left + 1, canvas.width);
  const bottom = clamp(Math.ceil(centerY + halfHeight), top + 1, canvas.height);
  const width = right - left;
  const height = bottom - top;

  if (width < 3 || height < 3) return;

  try {
    const frame = ctx.getImageData(left, top, width, height);
    const source = new Uint8ClampedArray(frame.data);
    const output = frame.data;
    const scaleAmount = mode === 'expand' ? intensity * 1.35 : intensity * 0.42;

    for (let y = 0; y < height; y += 1) {
      const absoluteY = top + y;
      const ny = (absoluteY - centerY) / halfHeight;
      if (Math.abs(ny) >= 1) continue;

      for (let x = 0; x < width; x += 1) {
        const absoluteX = left + x;
        const nx = (absoluteX - centerX) / halfWidth;
        if (Math.abs(nx) >= 1) continue;

        // Smooth spatial falloff prevents a visible rectangular patch edge.
        const xWeight = Math.pow(1 - nx * nx, 2);
        const yWeight = Math.pow(1 - ny * ny, 2);
        const weight = xWeight * yWeight;
        if (weight < 0.002) continue;

        const localScale = 1 + scaleAmount * weight;
        const sourceY = mode === 'expand'
          ? centerY + (absoluteY - centerY) / localScale
          : centerY + (absoluteY - centerY) * localScale;

        const sampleY = clamp(sourceY - top, 0, height - 1);
        const y0 = Math.floor(sampleY);
        const y1 = Math.min(height - 1, y0 + 1);
        const mix = sampleY - y0;

        const destinationIndex = (y * width + x) * 4;
        const sourceIndex0 = (y0 * width + x) * 4;
        const sourceIndex1 = (y1 * width + x) * 4;

        for (let channel = 0; channel < 4; channel += 1) {
          output[destinationIndex + channel] =
            source[sourceIndex0 + channel] * (1 - mix) +
            source[sourceIndex1 + channel] * mix;
        }
      }
    }

    ctx.putImageData(frame, left, top);
  } catch (error) {
    // Some browsers may deny canvas pixel access. Keep the original face intact.
    console.warn('Không thể biến dạng vùng khuôn mặt trên canvas:', error);
  }
}

function blinkAmount(time: number, faceIndex: number): number {
  // A short, soft blink approximately every 3.6–4.4 seconds per detected face.
  const cycle = 4.1 + (faceIndex % 3) * 0.43;
  const phase = (time + faceIndex * 1.37) % cycle;
  // Brief, gentle closure; avoid the exaggerated full-eye collapse.
  return smoothstep(0.10, 0.17, phase) *
    (1 - smoothstep(0.19, 0.27, phase)) * 0.62;
}

export function drawDetectedFaceAnimation(
  ctx: CanvasRenderingContext2D,
  _image: HTMLImageElement,
  faces: Landmark[][],
  options: FaceOptions,
): void {
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex += 1) {
    const face = faces[faceIndex];
    if (face.length < 468) continue;

    // Audio RMS controls the amount of mouth movement. A gentle syllable
    // envelope adds articulation between louder and quieter parts of speech.
    // Speech RMS from browser audio can be quite low; use a lower noise gate
    // and stronger gain so ordinary Vietnamese speech produces visible motion.
    const audio = clamp((options.audioLevel - 0.0018) * 34, 0, 1);
    const syllable = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(options.time * 10.5 + faceIndex * 0.8));
    const speaking = audio * syllable;

    const upperLip = point(face, 13, options);
    const lowerLip = point(face, 14, options);
    const leftCorner = point(face, 61, options);
    const rightCorner = point(face, 291, options);
    const mouthWidth = Math.max(
      6,
      Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y),
    );
    const mouthCenterX = (leftCorner.x + rightCorner.x) / 2;
    const mouthCenterY = (upperLip.y + lowerLip.y) / 2;

    // Animate only narrow bands along the original lip edges.
    // Keep the central mouth area (including any visible teeth) untouched:
    // this avoids stretching or synthesizing teeth and reduces facial artifacts.
    // The movement is intentionally subtle because this is pixel-based 2D animation.
    warpVerticalRegion(
      ctx,
      mouthCenterX,
      upperLip.y,
      mouthWidth * 0.56,
      mouthWidth * 0.105,
      speaking * 0.62,
      'compress',
    );
    warpVerticalRegion(
      ctx,
      mouthCenterX,
      lowerLip.y,
      mouthWidth * 0.56,
      mouthWidth * 0.105,
      speaking * 0.72,
      'expand',
    );

    const blink = blinkAmount(options.time, faceIndex);
    if (blink > 0.005) {
      const eyePairs = [
        [33, 133, 159, 145],
        [362, 263, 386, 374],
      ] as const;

      for (const [outerA, outerB, upper, lower] of eyePairs) {
        const a = point(face, outerA, options);
        const b = point(face, outerB, options);
        const u = point(face, upper, options);
        const l = point(face, lower, options);
        const eyeCenterX = (a.x + b.x) / 2;
        const eyeCenterY = (u.y + l.y) / 2;
        const eyeWidth = Math.max(4, Math.hypot(b.x - a.x, b.y - a.y));

        // Compress the existing eye texture vertically to simulate a blink.
        // No skin-colored line or dark mask is painted over the eye.
        warpVerticalRegion(
          ctx,
          eyeCenterX,
          eyeCenterY,
          eyeWidth * 0.68,
          eyeWidth * 0.24,
          blink,
          'compress',
        );
      }
    }
  }
}
