
// Free, in-browser facial landmark detection.
// No paid API and no image upload.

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

type FaceResult = {
  faceLandmarks?: Landmark[][];
};

type FaceLandmarkerLike = {
  detect: (image: HTMLImageElement) => FaceResult;
};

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

  if (!callbacks.includes(onReady)) {
    callbacks.push(onReady);
  }

  listeners.set(image, callbacks);

  if (!pending.has(image)) {
    pending.add(image);

    void getLandmarker()
      .then((detector) => {
        if (!image.complete || !image.naturalWidth) {
          pending.delete(image);
          return;
        }

        const result = detector.detect(image);

        landmarkCache.set(image, result.faceLandmarks || []);
        pending.delete(image);

        (listeners.get(image) || []).forEach((callback) => callback());
        listeners.delete(image);
      })
      .catch((error) => {
        console.error(
          'Không tải được mô hình nhận diện khuôn mặt:',
          error,
        );

        pending.delete(image);
        listeners.delete(image);
      });
  }

  return null;
}

// Intentionally do not paint artificial shapes over the original face.
// This prevents black mouth marks, eye smudges and unwanted face outlines.
// Lip synchronization and natural blinking will be implemented separately.
export function drawDetectedFaceAnimation(
  _ctx: CanvasRenderingContext2D,
  _image: HTMLImageElement,
  _faces: Landmark[][],
  _options: FaceOptions,
): void {
  return;
}
