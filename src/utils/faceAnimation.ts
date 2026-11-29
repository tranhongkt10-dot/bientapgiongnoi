// Free, in-browser facial landmark animation. No paid API and no image upload.
type Landmark = { x: number; y: number; z?: number };
type FaceOptions = {
  dx: number; dy: number; drawWidth: number; drawHeight: number;
  width: number; height: number; time: number; audioLevel: number;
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

export function requestFaceLandmarks(image: HTMLImageElement, onReady: () => void): Landmark[][] | null {
  const cached = landmarkCache.get(image);
  if (cached) return cached;
  const callbacks = listeners.get(image) || [];
  if (callbacks.length === 0) callbacks.push(onReady);
  listeners.set(image, callbacks);
  if (!pending.has(image)) {
    pending.add(image);
    void getLandmarker().then((detector) => {
      if (!image.complete || !image.naturalWidth) return;
      const result = detector.detect(image);
      landmarkCache.set(image, result.faceLandmarks || []);
      pending.delete(image);
      (listeners.get(image) || []).forEach((callback) => callback());
      listeners.delete(image);
    }).catch((error) => {
      console.error('Không tải được mô hình nhận diện khuôn mặt:', error);
      pending.delete(image);
    });
  }
  return null;
}

const point = (face: Landmark[], index: number, options: FaceOptions) => {
  const p = face[index];
  return { x: options.dx + p.x * options.drawWidth, y: options.dy + p.y * options.drawHeight };
};

function averageColor(ctx: CanvasRenderingContext2D, x: number, y: number): string {
  try {
    const px = ctx.getImageData(Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y)), 1, 1).data;
    return `rgb(${px[0]}, ${px[1]}, ${px[2]})`;
  } catch {
    return '#dcae98';
  }
}

export function drawDetectedFaceAnimation(
  _ctx: CanvasRenderingContext2D,
  _image: HTMLImageElement,
  _faces: Landmark[][],
  _options: FaceOptions,
): void {
  // Không vẽ hình elip lên miệng.
  // Không tô hoặc vẽ đè lên mắt.
  // Không tạo đường viền giả quanh khuôn mặt.
  // Giữ nguyên hình ảnh gốc để tránh các vệt đen.
}
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  faces: Landmark[][],
  options: FaceOptions,
): void {
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex += 1) {
    const face = faces[faceIndex];
    if (face.length < 468) continue;

    // Face landmarks: real lip contour and eye contours, not manually placed dots.
    const upperLip = point(face, 13, options);
    const lowerLip = point(face, 14, options);
    const leftCorner = point(face, 61, options);
    const rightCorner = point(face, 291, options);
    const mouthWidth = Math.max(5, Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y));
    const mouthCenterX = (leftCorner.x + rightCorner.x) / 2;
    const mouthCenterY = (upperLip.y + lowerLip.y) / 2;
    const speaking = Math.max(0, Math.min(1, options.audioLevel * 5.5));
    const syllable = 0.5 + 0.5 * Math.sin(options.time * 13 + faceIndex * 0.7);
    const opening = mouthWidth * (0.035 + speaking * (0.08 + syllable * 0.16));

    // A soft mouth cavity follows the detected lip contour; teeth/tongue tint keeps it from
    // looking like a black marker dot. This is a 2D approximation, not neural lip reconstruction.
    ctx.save();
    ctx.translate(mouthCenterX, mouthCenterY);
    ctx.rotate(Math.atan2(rightCorner.y - leftCorner.y, rightCorner.x - leftCorner.x));
    ctx.fillStyle = 'rgba(72, 25, 34, 0.78)';
    ctx.beginPath();
    ctx.ellipse(0, 0, mouthWidth * 0.43, opening, 0, 0, Math.PI * 2);
    ctx.fill();
    if (opening > mouthWidth * 0.07) {
      ctx.fillStyle = 'rgba(255, 238, 220, 0.88)';
      ctx.beginPath();
      ctx.ellipse(0, -opening * 0.23, mouthWidth * 0.27, Math.max(1, opening * 0.16), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(145, 54, 68, 0.72)';
      ctx.beginPath();
      ctx.ellipse(0, opening * 0.43, mouthWidth * 0.19, Math.max(1, opening * 0.16), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const blinkWave = Math.sin(options.time * 1.65 + faceIndex * 1.9);
    const blinking = blinkWave > 0.985;
    if (blinking) {
      const eyePairs = [[33, 133, 159, 145], [362, 263, 386, 374]];
      for (const [outerA, outerB, upper, lower] of eyePairs) {
        const a = point(face, outerA, options);
        const b = point(face, outerB, options);
        const u = point(face, upper, options);
        const l = point(face, lower, options);
        const cx = (a.x + b.x) / 2;
        const cy = (u.y + l.y) / 2;
        const skin = averageColor(ctx, cx, cy + 8);
        ctx.save();
        ctx.strokeStyle = skin;
        ctx.lineWidth = Math.max(3, Math.hypot(b.x - a.x, b.y - a.y) * 0.22);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(a.x, cy);
        ctx.quadraticCurveTo(cx, cy + 2, b.x, cy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Very subtle whole-face bob during speech; the original photograph remains intact.
    const bob = Math.sin(options.time * 5 + faceIndex) * Math.min(1.5, speaking * 1.5);
    const leftCheek = point(face, 234, options);
    const rightCheek = point(face, 454, options);
    const faceCenterX = (leftCheek.x + rightCheek.x) / 2;
    const faceCenterY = (leftCheek.y + rightCheek.y) / 2;
    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(faceCenterX, faceCenterY + bob, Math.abs(rightCheek.x - leftCheek.x) * 0.48, Math.abs(rightCheek.x - leftCheek.x) * 0.58, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}
