import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

type MotionMode = 'natural' | 'wave' | 'present';

export const Student3DPreview: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [motion, setMotion] = useState<MotionMode>('natural');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dbeafe');
    scene.fog = new THREE.Fog('#dbeafe', 8, 18);

    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    camera.position.set(0, 1.65, 7.4);
    camera.lookAt(0, 1.35, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8da4c4, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
    keyLight.position.set(-3, 6, 5);
    keyLight.castShadow = true;
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffd7c2, 1.1);
    fillLight.position.set(4, 2, 3);
    scene.add(fillLight);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(5, 64),
      new THREE.MeshStandardMaterial({ color: '#bfdbfe', roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    scene.add(floor);

    const student = new THREE.Group();
    scene.add(student);
    const body = new THREE.Group();
    student.add(body);

    const skin = new THREE.MeshStandardMaterial({ color: '#f2c6a5', roughness: 0.82 });
    const hair = new THREE.MeshStandardMaterial({ color: '#3b2925', roughness: 0.92 });
    const shirt = new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.78 });
    const collar = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: '#202638', roughness: 0.5 });
    const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 });
    const iris = new THREE.MeshStandardMaterial({ color: '#3b241c', roughness: 0.35 });
    const shoe = new THREE.MeshStandardMaterial({ color: '#253047', roughness: 0.8 });

    const sphere = (parent: THREE.Object3D, material: THREE.Material, scale: [number, number, number], position: [number, number, number]) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), material);
      mesh.scale.set(...scale);
      mesh.position.set(...position);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Chibi-style school student: procedural geometry, no external model or paid service.
    sphere(body, shirt, [0.64, 0.72, 0.38], [0, 1.03, 0]);
    sphere(body, collar, [0.22, 0.16, 0.13], [0, 1.61, 0.12]);
    sphere(body, shirt, [0.16, 0.28, 0.09], [0, 1.36, 0.34]);

    const head = new THREE.Group();
    head.position.set(0, 2.16, 0.02);
    body.add(head);
    sphere(head, skin, [0.73, 0.82, 0.62], [0, 0, 0]);
    sphere(head, hair, [0.73, 0.42, 0.62], [0, 0.43, -0.035]);
    sphere(head, hair, [0.22, 0.28, 0.18], [-0.42, 0.42, 0.48]);
    sphere(head, hair, [0.22, 0.25, 0.18], [0.02, 0.48, 0.57]);
    sphere(head, hair, [0.23, 0.28, 0.18], [0.43, 0.39, 0.47]);

    const eyeGroups: THREE.Group[] = [];
    for (const x of [-0.27, 0.27]) {
      const eye = new THREE.Group();
      eye.position.set(x, 0.06, 0.545);
      head.add(eye);
      sphere(eye, white, [0.115, 0.145, 0.055], [0, 0, 0]);
      sphere(eye, iris, [0.062, 0.086, 0.035], [0, -0.005, 0.048]);
      sphere(eye, dark, [0.029, 0.047, 0.02], [0, -0.008, 0.075]);
      sphere(eye, white, [0.021, 0.025, 0.014], [-0.018, 0.035, 0.091]);
      eyeGroups.push(eye);
    }
    const mouth = sphere(head, dark, [0.105, 0.018, 0.025], [0, -0.27, 0.59]);
    sphere(head, skin, [0.09, 0.055, 0.035], [0, -0.17, 0.58]);

    const armPivots: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.53, 1.42, 0);
      body.add(pivot);
      const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.43, 5, 12), shirt);
      upperArm.position.y = -0.27;
      upperArm.castShadow = true;
      pivot.add(upperArm);
      const hand = sphere(pivot, skin, [0.16, 0.16, 0.15], [0, -0.59, 0]);
      hand.castShadow = true;
      armPivots.push(pivot);
    }

    for (const x of [-0.27, 0.27]) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.47, 5, 12), dark);
      leg.position.set(x, 0.37, 0);
      leg.castShadow = true;
      body.add(leg);
      sphere(body, shoe, [0.23, 0.12, 0.31], [x, 0.08, 0.12]);
    }

    const resize = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    let frame = 0;
    let active = true;
    const animate = () => {
      if (!active) return;
      frame += 1;
      const t = frame / 60;
      const mode = (host as HTMLDivElement & { __motionMode?: MotionMode }).__motionMode || 'natural';
      body.position.y = Math.sin(t * 1.8) * 0.035;
      body.rotation.z = Math.sin(t * 0.8) * 0.025;
      head.rotation.y = Math.sin(t * 0.7) * 0.09;
      head.rotation.x = Math.sin(t * 1.1) * 0.025;
      const blink = Math.pow(Math.max(0, Math.sin(t * 1.7 - 1.1)), 36);
      eyeGroups.forEach((eye) => { eye.scale.y = 1 - blink * 0.92; });
      // Gentle mouth movement is a visual preview only; audio synchronization is the next integration step.
      mouth.scale.y = 0.018 + (0.012 * (0.5 + 0.5 * Math.sin(t * 7)));
      if (mode === 'wave') {
        armPivots[1].rotation.z = -0.9 + Math.sin(t * 5) * 0.22;
        armPivots[0].rotation.z = 0.08;
      } else if (mode === 'present') {
        armPivots[0].rotation.z = 0.45 + Math.sin(t * 2.5) * 0.12;
        armPivots[1].rotation.z = -0.45 - Math.sin(t * 2.5) * 0.12;
      } else {
        armPivots[0].rotation.z = 0.08 + Math.sin(t * 1.3) * 0.035;
        armPivots[1].rotation.z = -0.08 - Math.sin(t * 1.3) * 0.035;
      }
      renderer.render(scene, camera);
      requestAnimationFrame(animate);
    };
    animate();

    return () => {
      active = false;
      observer.disconnect();
      renderer.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const material = object.material;
          if (Array.isArray(material)) material.forEach((item) => item.dispose());
          else material.dispose();
        }
      });
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    if (hostRef.current) (hostRef.current as HTMLDivElement & { __motionMode?: MotionMode }).__motionMode = motion;
  }, [motion]);

  return (
    <section className="overflow-hidden rounded-2xl border border-sky-300/40 bg-sky-50 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200 px-4 py-3">
        <div>
          <h3 className="font-bold text-slate-800">Nhân vật học sinh 3D – bản thử nghiệm</h3>
          <p className="text-xs text-slate-600">Mô hình 3D mẫu dựng trực tiếp trong trình duyệt</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMotion('natural')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${motion === 'natural' ? 'bg-sky-600 text-white' : 'bg-white text-slate-700'}`}>Tự nhiên</button>
          <button type="button" onClick={() => setMotion('wave')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${motion === 'wave' ? 'bg-sky-600 text-white' : 'bg-white text-slate-700'}`}>Vẫy tay</button>
          <button type="button" onClick={() => setMotion('present')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${motion === 'present' ? 'bg-sky-600 text-white' : 'bg-white text-slate-700'}`}>Thuyết trình</button>
        </div>
      </div>
      <div ref={hostRef} className="h-[360px] w-full sm:h-[440px]" />
      <p className="px-4 pb-3 text-xs text-slate-600">Bản mẫu đang kiểm tra hình dáng và chuyển động cơ bản. Khẩu hình theo âm thanh và xuất video 3D sẽ được nối ở bước kế tiếp.</p>
    </section>
  );
};
