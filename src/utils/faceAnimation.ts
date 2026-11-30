// Free, in-browser facial landmark detection and lip-only animation.
// Uses original image pixels; it does not paint artificial mouth or eye shapes.
// This is a 2D approximation, not phoneme-accurate generative lip-sync.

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
  activeFaceIndex?: number;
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
      const moduleUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm';
      const vision = await import(/* @vite-ignore */ moduleUrl);
      const files = await vision.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
      );
      return vision.FaceLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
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

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

function point(face: Landmark[], index: number, options: FaceOptions) {
  const landmark = face[index];
  return {
    x: options.dx + landmark.x * options.drawWidth,
    y: options.dy + landmark.y * options.drawHeight,
  };
}

/**
 * Moves only a narrow band around a detected lip edge. The transform samples
 * from the current original frame, with a smooth falloff to avoid patch edges.
 */
function warpLipBand(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  intensity: number,
  direction: 'lift' | 'lower',
): void {
  if (intensity < 0.015 || halfWidth < 3 || halfHeight < 2) return;
  const canvas = ctx.canvas;
  const left = clamp(Math.floor(centerX - halfWidth), 0, canvas.width - 1);
  const top = clamp(Math.floor(centerY - halfHeight), 0, canvas.height - 1);
  const right = clamp(Math.ceil(centerX + halfWidth), left + 1, canvas.width);
  const bottom = clamp(Math.ceil(centerY + halfHeight), top + 1, canvas.height);
  const width = right - left;
  const height = bottom - top;
  if (width < 4 || height < 3) return;

  try {
    const frame = ctx.getImageData(left, top, width, height);
    const source = new Uint8ClampedArray(frame.data);
    const output = frame.data;
    const amount = Math.min(0.9, intensity) * 0.9;

    for (let y = 0; y < height; y += 1) {
      const ny = (top + y - centerY) / halfHeight;
      if (Math.abs(ny) >= 1) continue;
      for (let x = 0; x < width; x += 1) {
        const nx = (left + x - centerX) / halfWidth;
        if (Math.abs(nx) >= 1) continue;
        const weight = Math.pow(1 - nx * nx, 2) * Math.pow(1 - ny * ny, 2);
        if (weight < 0.01) continue;

        const localScale = 1 + amount * weight;
        const sourceY = direction === 'lift'
          ? centerY + (top + y - centerY) * localScale
          : centerY + (top + y - centerY) / localScale;
        const sampleY = clamp(sourceY - top, 0, height - 1);
        const y0 = Math.floor(sampleY);
        const y1 = Math.min(height - 1, y0 + 1);
        const mix = sampleY - y0;
        const dst = (y * width + x) * 4;
        const src0 = (y0 * width + x) * 4;
        const src1 = (y1 * width + x) * 4;
        for (let channel = 0; channel < 4; channel += 1) {
          output[dst + channel] =
            source[src0 + channel] * (1 - mix) +
            source[src1 + channel] * mix;
        }
      }
    }
    ctx.putImageData(frame, left, top);
  } catch (error) {
    // Preserve the source frame if the browser blocks pixel access.
    console.warn('Không thể hoạt họa viền môi trên canvas:', error);
  }
}

export function drawDetectedFaceAnimation(
  ctx: CanvasRenderingContext2D,
  _image: HTMLImageElement,
  faces: Landmark[][],
  options: FaceOptions,
): void {
  // RMS from the audio analyser is often small for Vietnamese speech.
  // Apply a noise gate and gain so ordinary speech produces visible lip motion.
  const audio = clamp((options.audioLevel - 0.002) * 48, 0, 1);
  if (audio < 0.015) return;

  // Sort faces by horizontal position so index 0 is the leftmost face and
  // index 1 is the rightmost face, independent of MediaPipe detection order.
  const orderedFaces = [...faces].sort((a, b) => (a[1]?.x ?? 0) - (b[1]?.x ?? 0));
  const speakingFaces = options.activeFaceIndex === undefined
    ? orderedFaces
    : orderedFaces.filter((_face, index) => index === options.activeFaceIndex);

  for (const face of speakingFaces) {
    if (face.length <= 291) continue;

    const upperLip = point(face, 13, options);
    const lowerLip = point(face, 14, options);
    const leftCorner = point(face, 61, options);
    const rightCorner = point(face, 291, options);
    const mouthWidth = Math.max(8, Math.hypot(
      rightCorner.x - leftCorner.x,
      rightCorner.y - leftCorner.y,
    ));
    const centerX = (leftCorner.x + rightCorner.x) / 2;

    // Audio envelope plus a restrained syllable rhythm; no teeth are generated.
    const syllable = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(options.time * 11.5));
    const movement = audio * syllable;

    // Separate upper/lower lip-edge bands. Keep the central mouth interior
    // mostly untouched to reduce tooth stretching and dark mouth artifacts.
    warpLipBand(ctx, centerX, upperLip.y, mouthWidth * 0.58, mouthWidth * 0.14,
      movement * 0.95, 'lift');
    warpLipBand(ctx, centerX, lowerLip.y, mouthWidth * 0.58, mouthWidth * 0.14,
      movement * 0.95, 'lower');
  }

  // Eye warping is intentionally disabled in this iteration because the
  // previous full-eye compression produced circular-looking artifacts.
  // Natural eyelid-only blinking needs a separate, landmark-safe implementation.
}
