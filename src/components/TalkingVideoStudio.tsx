import React, { useCallback, useEffect, useRef, useState } from 'react';
import { drawDetectedFaceAnimation, requestFaceLandmarks } from '../utils/faceAnimation';
import { ImagePlus, Film, Play, Pause, Download, Trash2, Users, Eye, Mic2, Info, ExternalLink } from 'lucide-react';

type Character = {
  id: string;
  name: string;
  imageUrl: string;
  start: number;
  end: number;
  mouthX: number;
  mouthY: number;
  eyeY: number;
  eyeLeftX: number;
  eyeRightX: number;
};

type Props = {
  generatedAudioUrl: string | null;
  generatedText: string;
  onGenerateScript: (script: string) => void;
  isGenerating: boolean;
  error?: string | null;
};


/**
 * The dialogue TTS endpoint returns one mixed audio track. Until it exposes
 * exact per-line timestamps, estimate turn boundaries from each speaker's
 * share of the spoken words. This prevents both detected faces moving at once.
 * The first speaker in the script maps to the leftmost face; the second to right.
 */
function getActiveSpeakerFaceIndex(script: string, time: number, duration: number): number | undefined {
  const matches = Array.from(script.matchAll(/(?:^|\s\|\s)([^:|]+):\s*/g));
  if (matches.length < 2 || !Number.isFinite(duration) || duration <= 0) return undefined;

  const speakers = Array.from(new Set(matches.map((match) => (match[1] || '').trim())));
  if (speakers.length < 2) return undefined;

  const segments = matches.map((match, index) => {
    const contentStart = (match.index || 0) + match[0].length;
    const contentEnd = index + 1 < matches.length ? (matches[index + 1].index || script.length) : script.length;
    const words = (script.slice(contentStart, contentEnd).match(/[\p{L}\p{N}]+/gu) || []).length;
    return { speaker: (match[1] || '').trim(), weight: Math.max(1, words) };
  });
  const totalWeight = segments.reduce((sum, segment) => sum + segment.weight, 0);
  let cursor = (Math.max(0, Math.min(time, duration)) / duration) * totalWeight;

  for (const segment of segments) {
    if (cursor < segment.weight) return speakers.indexOf(segment.speaker);
    cursor -= segment.weight;
  }
  return speakers.indexOf(segments[segments.length - 1].speaker);
}

const makeCharacter = (file: File, index: number): Character => ({
  id: `character-${Date.now()}-${index}`,
  name: file.name.replace(/\.[^.]+$/, '') || `Nhân vật ${index + 1}`,
  imageUrl: URL.createObjectURL(file),
  start: 0,
  end: 999,
  mouthX: 50,
  mouthY: 68,
  eyeY: 39,
  eyeLeftX: 40,
  eyeRightX: 60,
});

export const TalkingVideoStudio: React.FC<Props> = ({ generatedAudioUrl, generatedText, onGenerateScript, isGenerating, error: generationError }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const frameRef = useRef<number | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const charactersRef = useRef<Character[]>([]);
  const videoUrlRef = useRef('');
  const uploadedAudioUrlRef = useRef('');
  const [characters, setCharacters] = useState<Character[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [audioUrl, setAudioUrl] = useState(generatedAudioUrl || '');
  const [scriptText, setScriptText] = useState('Người dẫn: Xin chào các bạn!\nHọc sinh: Chúng mình cùng bắt đầu nhé!');
  const [audioName, setAudioName] = useState(generatedAudioUrl ? 'Âm thanh vừa tạo trong VoiceBloom' : '');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [videoUrl, setVideoUrl] = useState('');
  const [error, setError] = useState('');
  const [hint, setHint] = useState('Tải ảnh và âm thanh lên. Hệ thống sẽ tự nhận diện khuôn mặt để tạo hoạt ảnh.');

  // Meta AI is opened as an external service; VoiceBloom does not call a private Meta API.
  const openMetaAI = () => {
    const prompt = [
      'Hãy tạo video từ ảnh nhân vật tôi tải lên. Giữ nguyên khuôn mặt, trang phục và đặc điểm nhận dạng của nhân vật.',
      'Tạo video ngang tỷ lệ 16:9, chuyển động tự nhiên, nhân vật nói chuyện với khẩu hình khớp lời thoại, hình ảnh rõ nét, không tự ý thêm chữ hoặc phụ đề.',
      scriptText.trim() ? `Kịch bản tiếng Việt:\\n${scriptText.trim()}` : 'Tạo chuyển động nhân vật tự nhiên, không thêm lời thoại.'
    ].join('\\n\\n');

    window.open('https://www.meta.ai/', '_blank', 'noopener,noreferrer');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(prompt)
        .then(() => setHint('Đã mở Meta AI và sao chép hướng dẫn cùng kịch bản. Hãy dán vào Meta AI rồi tải ảnh nhân vật lên.'))
        .catch(() => setHint('Đã mở Meta AI. Hãy sao chép kịch bản và dán vào Meta AI, sau đó tải ảnh nhân vật lên.'));
    } else {
      setHint('Đã mở Meta AI. Hãy sao chép kịch bản và dán vào Meta AI, sau đó tải ảnh nhân vật lên.');
    }
  };

  const selected = characters.find((item) => item.id === selectedId) || characters[0];
  charactersRef.current = characters;
  videoUrlRef.current = videoUrl;

  useEffect(() => {
    if (generatedAudioUrl) {
      setAudioUrl(generatedAudioUrl);
      setAudioName('Âm thanh vừa tạo trong VoiceBloom');
    }
  }, [generatedAudioUrl]);

  useEffect(() => () => {
    charactersRef.current.forEach((character) => URL.revokeObjectURL(character.imageUrl));
    imageCacheRef.current.clear();
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    if (uploadedAudioUrlRef.current) URL.revokeObjectURL(uploadedAudioUrlRef.current);
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    audioContextRef.current?.close();
  }, []);

  const updateCharacter = (id: string, patch: Partial<Character>) => {
    setCharacters((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item));
  };

  const addImages = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []).filter((file) => file.type.startsWith('image/'));
    if (!files.length) return;
    const additions = files.map((file, index) => makeCharacter(file, characters.length + index));
    setCharacters((items) => [...items, ...additions]);
    if (!selectedId && additions[0]) setSelectedId(additions[0].id);
    setError('');
    event.target.value = '';
  };

  const removeCharacter = (id: string) => {
    setCharacters((items) => {
      const removed = items.find((item) => item.id === id);
      if (removed) URL.revokeObjectURL(removed.imageUrl);
      const next = items.filter((item) => item.id !== id);
      if (selectedId === id) setSelectedId(next[0]?.id || '');
      return next;
    });
  };

  const chooseAudio = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (uploadedAudioUrlRef.current) URL.revokeObjectURL(uploadedAudioUrlRef.current);
    const nextAudioUrl = URL.createObjectURL(file);
    uploadedAudioUrlRef.current = nextAudioUrl;
    setAudioUrl(nextAudioUrl);
    setAudioName(file.name);
    setVideoUrl((old) => { if (old) URL.revokeObjectURL(old); return ''; });
    event.target.value = '';
  };

  const getActiveCharacter = (time: number) =>
    characters.find((item) => time >= item.start && time < item.end) || characters[0];

  const drawFrame = useCallback((time: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 0, width, height);

    const character = getActiveCharacter(time);
    if (!character) {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '28px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Tải ảnh nhân vật để xem trước', width / 2, height / 2);
      return;
    }

    let image = imageCacheRef.current.get(character.imageUrl);
    if (!image) {
      image = new Image();
      imageCacheRef.current.set(character.imageUrl, image);
      image.onload = () => drawFrame(time);
      image.src = character.imageUrl;
      return;
    }
    if (!image.complete || !image.naturalWidth) return;

    const scale = Math.max(width / image.width, height / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    const dx = (width - drawWidth) / 2;
    const dy = (height - drawHeight) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    ctx.drawImage(image, dx, dy, drawWidth, drawHeight);

    const level = analyserRef.current ? (() => {
      const data = new Uint8Array(analyserRef.current!.frequencyBinCount);
      analyserRef.current!.getByteTimeDomainData(data);
      let sum = 0;
      for (const value of data) {
        const sample = (value - 128) / 128;
        sum += sample * sample;
      }
      return Math.sqrt(sum / Math.max(1, data.length));
    })() : 0;
    const landmarks = requestFaceLandmarks(image, () => drawFrame(audioRef.current?.currentTime || 0));
    if (landmarks) {
      const audioDuration = audioRef.current?.duration || 0;
      const activeFaceIndex = getActiveSpeakerFaceIndex(generatedText, time, audioDuration);
      drawDetectedFaceAnimation(ctx, image, landmarks, {
        dx, dy, drawWidth, drawHeight, width, height, time, audioLevel: level, activeFaceIndex,
      });
    } else {
      ctx.fillStyle = 'rgba(255,255,255,.92)';
      ctx.font = '18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Đang nhận diện khuôn mặt…', width / 2, height - 28);
    }
    ctx.restore();
  }, [characters, generatedText]);

  useEffect(() => {
    let running = true;
    const render = () => {
      if (!running) return;
      drawFrame(audioRef.current?.currentTime || 0);
      frameRef.current = requestAnimationFrame(render);
    };
    render();
    return () => {
      running = false;
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [drawFrame]);

  const ensureAudioAnalyser = async () => {
    const audio = audioRef.current;
    if (!audio) throw new Error('Chưa có âm thanh để phát.');
    if (!audioContextRef.current) {
      const AudioContextClass = window.AudioContext;
      const context = new AudioContextClass();
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      const source = context.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(context.destination);
      const destination = context.createMediaStreamDestination();
      analyser.connect(destination);
      audioContextRef.current = context;
      analyserRef.current = analyser;
      audioSourceRef.current = source;
      audioDestinationRef.current = destination;
    }
    if (audioContextRef.current.state === 'suspended') await audioContextRef.current.resume();
  };

  const togglePlayback = async () => {
    try {
      if (!audioRef.current || !audioUrl) throw new Error('Hãy chọn file âm thanh MP3 hoặc WAV.');
      await ensureAudioAnalyser();
      if (audioRef.current.paused) {
        await audioRef.current.play();
        setIsPlaying(true);
      } else {
        audioRef.current.pause();
        setIsPlaying(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không phát được âm thanh.');
    }
  };

  const exportVideo = async () => {
    setError('');
    if (!characters.length) return setError('Bạn cần tải lên ít nhất một ảnh nhân vật.');
    if (!audioUrl || !audioRef.current) return setError('Bạn cần chọn âm thanh trước khi xuất video.');
    const canvas = canvasRef.current;
    if (!canvas || typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      return setError('Trình duyệt này chưa hỗ trợ xuất video. Hãy dùng Chrome hoặc Edge bản mới.');
    }
    try {
      await ensureAudioAnalyser();
      const audio = audioRef.current;
      audio.pause();
      audio.currentTime = 0;
      const videoStream = canvas.captureStream(24);
      const audioStream = audioDestinationRef.current?.stream;
      if (!audioStream?.getAudioTracks().length) throw new Error('Không tạo được luồng âm thanh. Hãy tải lại trang và thử bằng Chrome hoặc Edge mới nhất.');
      audioStream.getAudioTracks().forEach((track) => videoStream.addTrack(track));
      const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error('Không tìm thấy định dạng WebM được trình duyệt hỗ trợ.');
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(videoStream, { mimeType });
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType });
        setVideoUrl((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
        setIsExporting(false);
        setIsPlaying(false);
        videoStream.getTracks().forEach((track) => track.stop());
        setHint('Đã tạo video WebM. Bạn có thể xem trước hoặc tải về.');
      };
      recorder.start(250);
      setIsExporting(true);
      setIsPlaying(true);
      await audio.play();
      audio.onended = () => {
        if (recorder.state !== 'inactive') recorder.stop();
        setIsPlaying(false);
      };
      setHint('Đang ghi video theo thời lượng âm thanh. Không đóng trang trong lúc xuất.');
    } catch (err) {
      setIsExporting(false);
      setError(err instanceof Error ? err.message : 'Không thể xuất video trên trình duyệt này.');
    }
  };

  const stopExport = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    audioRef.current?.pause();
    setIsPlaying(false);
  };

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-sky-500/30 bg-slate-900/80 p-5 space-y-3">
        <div>
          <h3 className="text-base font-bold text-white">Viết kịch bản và tạo lời thoại</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">Nhập mỗi lượt nói trên một dòng theo mẫu: Tên nhân vật: lời thoại. Dòng đầu dùng giọng nhân vật bên trái, dòng thứ hai dùng giọng nhân vật bên phải; các lượt sau tự luân phiên theo tên đã nhập.</p>
        </div>
        <textarea
          value={scriptText}
          onChange={(event) => setScriptText(event.target.value)}
          rows={6}
          placeholder={'Người dẫn: Xin chào các bạn!\nHọc sinh: Chúng mình cùng bắt đầu nhé!'}
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm leading-relaxed text-white outline-none focus:border-sky-500"
        />
        <button
          type="button"
          onClick={() => onGenerateScript(scriptText)}
          disabled={isGenerating || !scriptText.trim()}
          className="inline-flex items-center justify-center rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isGenerating ? 'Đang tạo lời thoại…' : 'Tạo lời thoại bằng AI'}
        </button>
        <button
          type="button"
          onClick={openMetaAI}
          className="ml-2 inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-4 py-2.5 text-sm font-semibold text-indigo-200 hover:bg-indigo-500/25"
        >
          <ExternalLink className="h-4 w-4" /> Mở Meta AI tạo video
        </button>
        <p className="mt-2 text-[11px] text-indigo-200/80">Mở Meta AI ở trang riêng và tự động sao chép hướng dẫn cùng kịch bản. Bạn tải ảnh nhân vật lên Meta AI rồi dán nội dung để tạo video.</p>
        <p className="text-[11px] text-slate-500">Sau khi tạo thành công, âm thanh sẽ tự đưa vào video. Chế độ giọng trình duyệt chỉ phát trực tiếp, không tạo file âm thanh để ghép video.</p>
      </div>

      <div className="rounded-2xl border border-rose-500/30 bg-gradient-to-r from-slate-900 to-slate-900/70 p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-rose-500/15 p-3 text-rose-300"><Film className="h-6 w-6" /></div>
          <div><h2 className="text-xl font-bold text-white">Video nhân vật biết nói</h2><p className="text-sm text-slate-400">Biến ảnh tĩnh thành video có chuyển động miệng và mắt</p></div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-400">
            <ImagePlus className="h-4 w-4" /> Thêm ảnh nhân vật
            <input type="file" accept="image/*" multiple className="hidden" onChange={addImages} />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-700">
            <Mic2 className="h-4 w-4" /> Chọn âm thanh
            <input type="file" accept="audio/*" className="hidden" onChange={chooseAudio} />
          </label>
        </div>
        <p className="mt-3 text-xs text-slate-400">Âm thanh có thể lấy từ bản MP3 vừa tạo hoặc tải file riêng. Ảnh được xử lý ngay trên thiết bị.</p>
      </div>

      {(generationError || error) && <div className="rounded-xl border border-red-500/40 bg-red-950/30 p-3 text-sm text-red-200">{generationError || error}</div>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,.7fr)]">
        <div className="space-y-3">
          <div className="overflow-hidden rounded-2xl border border-slate-700 bg-black">
            <canvas ref={canvasRef} width={1280} height={720} className="aspect-video w-full" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3">
            <div className="min-w-0"><p className="text-sm font-semibold text-white">Âm thanh</p><p className="truncate text-xs text-slate-400">{audioName || 'Chưa chọn âm thanh'}</p></div>
            <button onClick={togglePlayback} disabled={!audioUrl || isExporting} className="inline-flex items-center gap-2 rounded-lg bg-slate-700 px-3 py-2 text-sm text-white disabled:opacity-40">{isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{isPlaying ? 'Tạm dừng' : 'Nghe thử'}</button>
            {audioUrl && <a href={audioUrl} download="voicebloom-loi-thoai.wav" className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-600"><Download className="h-4 w-4" />Tải âm thanh</a>}
            <audio ref={audioRef} src={audioUrl || undefined} onEnded={() => setIsPlaying(false)} className="hidden" />
          </div>
          {generatedText && <p className="rounded-xl bg-slate-900/70 p-3 text-xs leading-relaxed text-slate-400">Lời thoại: {generatedText.slice(0, 320)}{generatedText.length > 320 ? '…' : ''}</p>}
        </div>

        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between"><h3 className="font-semibold text-white">Danh sách nhân vật</h3><span className="text-xs text-slate-400">{characters.length} ảnh</span></div>
          {!characters.length && <p className="rounded-xl border border-dashed border-slate-700 p-4 text-sm text-slate-400">Chưa có ảnh. Bạn có thể dùng ảnh chân dung rõ mặt, nhìn tương đối thẳng về phía trước.</p>}
          {characters.map((character, index) => (
            <div key={character.id} className={`rounded-xl border p-3 ${selected?.id === character.id ? 'border-rose-500/60 bg-rose-500/5' : 'border-slate-700 bg-slate-950/50'}`}>
              <div className="flex items-center gap-3">
                <button onClick={() => setSelectedId(character.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <img src={character.imageUrl} alt={character.name} className="h-12 w-12 rounded-lg object-cover" />
                  <span className="min-w-0"><span className="block truncate text-sm font-semibold text-white">{character.name || `Nhân vật ${index + 1}`}</span><span className="text-xs text-slate-400">Nhấn để chỉnh vị trí khuôn mặt</span></span>
                </button>
                <button onClick={() => removeCharacter(character.id)} title="Xóa nhân vật" className="rounded-lg p-2 text-slate-400 hover:bg-red-500/10 hover:text-red-300"><Trash2 className="h-4 w-4" /></button>
              </div>
              {selected?.id === character.id && (
                <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
                  <label className="block text-xs text-slate-300">Tên nhân vật<input value={character.name} onChange={(e) => updateCharacter(character.id, { name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
                  <p className="text-xs font-semibold text-rose-300">Căn chỉnh vị trí (theo phần trăm khung hình)</p>
                  {([
                    ['Miệng – ngang', 'mouthX', 0, 100],
                    ['Miệng – dọc', 'mouthY', 0, 100],
                    ['Mắt – cao/thấp', 'eyeY', 0, 100],
                    ['Mắt trái – ngang', 'eyeLeftX', 0, 100],
                    ['Mắt phải – ngang', 'eyeRightX', 0, 100],
                  ] as const).map(([label, key, min, max]) => (
                    <label key={key} className="block text-xs text-slate-400">{label}: {character[key]}%<input type="range" min={min} max={max} value={character[key]} onChange={(e) => updateCharacter(character.id, { [key]: Number(e.target.value) })} className="mt-1 w-full accent-rose-500" /></label>
                  ))}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs text-slate-400">Bắt đầu (giây)<input type="number" min="0" step="0.1" value={character.start} onChange={(e) => updateCharacter(character.id, { start: Math.max(0, Number(e.target.value)) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-white" /></label>
                    <label className="text-xs text-slate-400">Kết thúc (giây)<input type="number" min="0.1" step="0.1" value={character.end === 999 ? 999 : character.end} onChange={(e) => updateCharacter(character.id, { end: Math.max(0.1, Number(e.target.value)) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-white" /></label>
                  </div>
                </div>
              )}
            </div>
          ))}
          <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-3 text-xs text-slate-400"><div className="mb-1 flex items-center gap-2 text-slate-200"><Eye className="h-4 w-4 text-rose-300" />Mẹo căn chỉnh</div>Hệ thống tự nhận diện tối đa nhiều khuôn mặt trong ảnh. Miệng và mắt được hoạt họa theo vị trí khuôn mặt; có thể cần ảnh rõ mặt, nhìn thẳng.</div>
          <button onClick={exportVideo} disabled={isExporting || !characters.length || !audioUrl} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 px-4 py-3 font-bold text-white shadow-lg shadow-rose-900/20 disabled:cursor-not-allowed disabled:opacity-40"><Film className="h-4 w-4" />{isExporting ? 'Đang xuất video…' : 'Tạo video WebM'}</button>
          {isExporting && <button onClick={stopExport} className="w-full rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200">Dừng xuất video</button>}
          {videoUrl && <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">Video đã sẵn sàng</p><video src={videoUrl} controls className="w-full rounded-lg" /><a href={videoUrl} download="voicebloom-talking-video.webm" className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white"><Download className="h-4 w-4" />Tải video WebM</a></div>}
          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-500"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />Hoạt ảnh 2D miễn phí dựa trên điểm khuôn mặt MediaPipe chạy trong trình duyệt. Ảnh và âm thanh không được tải lên máy chủ VoiceBloom. Cần kết nối Internet lần đầu để tải mô hình nhận diện.</p>
        </div>
      </div>
      <p className="text-xs text-slate-500">{hint}</p>
    </section>
  );
};
