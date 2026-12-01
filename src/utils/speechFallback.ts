import { VoiceOption, DialogueLine } from '../types';
import { AVAILABLE_VOICES } from '../data/voices';

/**
 * Clean text for SpeechSynthesis by removing XML-like tags like <breath>, <laugh>, |mhm|
 */
export function cleanTextForSpeech(rawText: string): string {
  return rawText
    .replace(/<[^>]+>/g, ' ')
    .replace(/\|[^|]+\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Configure voice parameters for Web Speech API based on role, gender, region and childhood
 */
export function getSpeechParams(voice?: VoiceOption) {
  let pitch = 1.0;
  let rate = 1.0;

  if (!voice) return { pitch, rate };

  if (voice.isChild || voice.role === 'kids' || voice.category === 'youth') {
    pitch = 1.45;
    rate = 1.05;
  } else if (voice.role === 'mc') {
    pitch = voice.gender === 'female' ? 1.15 : 0.98;
    rate = 1.06;
  } else if (voice.role === 'editor') {
    pitch = voice.gender === 'female' ? 1.06 : 0.92;
    rate = 1.02;
  } else if (voice.role === 'storyteller') {
    pitch = voice.gender === 'female' ? 1.02 : 0.85;
    rate = 0.9;
  } else if (voice.role === 'maternal') {
    pitch = 1.08;
    rate = 0.92;
  } else if (voice.region === 'mientay') {
    pitch = voice.gender === 'female' ? 1.12 : 0.95;
    rate = 1.02;
  } else if (voice.region === 'hue') {
    pitch = 1.05;
    rate = 0.92;
  } else if (voice.gender === 'male') {
    pitch = 0.88;
    rate = 0.98;
  } else {
    pitch = 1.1;
    rate = 1.0;
  }

  return { pitch, rate };
}

/**
 * Find best Vietnamese voice in browser SpeechSynthesis
 */
export function getBestVietnameseVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;

  const voices = window.speechSynthesis.getVoices();
  const viVoice = voices.find(
    (v) =>
      v.lang.toLowerCase().startsWith('vi') ||
      v.name.toLowerCase().includes('vietnam') ||
      v.name.toLowerCase().includes('vietnamese')
  );
  return viVoice || null;
}

/**
 * Chrome may return an empty voice list on the first call. Wait briefly for
 * voiceschanged before deciding that the device has no Vietnamese voice.
 */
export function waitForVietnameseVoice(timeoutMs = 4000): Promise<SpeechSynthesisVoice | null> {
  const currentVoice = getBestVietnameseVoice();
  if (currentVoice || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve(currentVoice);
  }

  return new Promise((resolve) => {
    const synthesis = window.speechSynthesis;
    let finished = false;
    const finish = () => {
      if (finished) return;
      const voice = getBestVietnameseVoice();
      if (voice) {
        finished = true;
        clearTimeout(timer);
        synthesis.removeEventListener('voiceschanged', check);
        resolve(voice);
      }
    };
    const check = () => finish();
    const timer = window.setTimeout(() => {
      if (finished) return;
      finished = true;
      synthesis.removeEventListener('voiceschanged', check);
      resolve(getBestVietnameseVoice());
    }, timeoutMs);

    synthesis.addEventListener('voiceschanged', check);
    // Re-check after subscribing to avoid missing an event during setup.
    finish();
  });
}

/**
 * Generate a client-side WAV Blob (24kHz Mono 16-bit PCM) for instant fallback audio playback & download
 */
export function generateClientFallbackWav(durationSeconds = 4): Blob {
  const sampleRate = 24000;
  const numSamples = Math.floor(Math.max(2, Math.min(25, durationSeconds)) * sampleRate);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // Write ASCII string helper
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF Chunk
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');

  // fmt subchunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // 16 for PCM
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample

  // data subchunk
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  // Gentle acoustic melodic harmonic chime
  const chord = [261.63, 329.63, 392.0, 523.25];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    const decay = Math.exp(-t * 0.45) * Math.min(1, t * 15);
    for (const freq of chord) {
      sample += Math.sin(2 * Math.PI * freq * t) * 0.22;
    }
    sample += Math.sin(2 * Math.PI * 440 * t) * 0.08 * Math.exp(-t * 1.2);
    const int16 = Math.max(-32767, Math.min(32767, Math.floor(sample * decay * 14000)));
    view.setInt16(44 + i * 2, int16, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

// Global active dialogue controller to allow cancel/stop
let activeDialogueCancel: (() => void) | null = null;

export function stopAnyActiveSpeech() {
  if (activeDialogueCancel) {
    activeDialogueCancel();
    activeDialogueCancel = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Speak single speaker text using SpeechSynthesis with custom voice tone
 */
export function speakSingleText(
  rawText: string,
  voiceObj?: VoiceOption,
  onStart?: () => void,
  onEnd?: () => void
): () => void {
  stopAnyActiveSpeech();

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return () => {};
  }

  const cleaned = cleanTextForSpeech(rawText);
  if (!cleaned) {
    onEnd?.();
    return () => {};
  }

  const utterance = new SpeechSynthesisUtterance(cleaned);
  const viVoice = getBestVietnameseVoice();
  // Never let the browser silently substitute an English/foreign default voice.
  if (!viVoice) {
    onEnd?.();
    return () => {};
  }
  utterance.voice = viVoice;
  utterance.lang = 'vi-VN';

  const { pitch, rate } = getSpeechParams(voiceObj);
  utterance.pitch = pitch;
  utterance.rate = rate;

  utterance.onstart = () => {
    onStart?.();
  };
  utterance.onend = () => {
    onEnd?.();
  };
  utterance.onerror = () => {
    onEnd?.();
  };

  window.speechSynthesis.speak(utterance);

  return () => {
    window.speechSynthesis.cancel();
  };
}

/**
 * Speak multi-line dialogue sequentially with alternating speaker voice characteristics
 */
export function speakDialogueLines(
  lines: DialogueLine[],
  onStart?: () => void,
  onEnd?: () => void,
  onLineChange?: (lineIndex: number) => void
): () => void {
  stopAnyActiveSpeech();

  if (typeof window === 'undefined' || !('speechSynthesis' in window) || lines.length === 0) {
    onEnd?.();
    return () => {};
  }

  const vietnameseVoice = getBestVietnameseVoice();
  // Do not fall back to the operating system's default (often English) voice.
  if (!vietnameseVoice) {
    onEnd?.();
    return () => {};
  }

  let isCancelled = false;
  let currentIndex = 0;

  const cancelFn = () => {
    isCancelled = true;
    window.speechSynthesis.cancel();
  };
  activeDialogueCancel = cancelFn;

  onStart?.();

  const speakNext = () => {
    if (isCancelled || currentIndex >= lines.length) {
      activeDialogueCancel = null;
      onEnd?.();
      return;
    }

    const currentLine = lines[currentIndex];
    const cleaned = cleanTextForSpeech(currentLine.text);

    if (!cleaned) {
      currentIndex++;
      speakNext();
      return;
    }

    onLineChange?.(currentIndex);

    const voiceObj = AVAILABLE_VOICES.find(
      (v) => v.id === currentLine.voiceName || v.voiceName === currentLine.voiceName
    );

    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.voice = vietnameseVoice;
    utterance.lang = 'vi-VN';

    const { pitch, rate } = getSpeechParams(voiceObj);
    utterance.pitch = pitch;
    utterance.rate = rate;

    utterance.onend = () => {
      currentIndex++;
      // Brief natural pause between dialogue turns
      setTimeout(speakNext, 350);
    };

    utterance.onerror = () => {
      currentIndex++;
      speakNext();
    };

    window.speechSynthesis.speak(utterance);
  };

  speakNext();

  return cancelFn;
}


/**
 * Record browser speech audio captured from the current Chrome tab and encode it
 * as a real mono PCM WAV file. The caller must obtain getDisplayMedia() from a
 * direct user gesture and ask the user to share this tab's audio.
 */
export async function recordSpeechToWav(
  displayStream: MediaStream,
  startSpeech: (onEnd: () => void) => () => void
): Promise<Blob> {
  const audioTracks = displayStream.getAudioTracks();
  if (!audioTracks.length) {
    displayStream.getTracks().forEach((track) => track.stop());
    throw new Error('Chưa nhận được âm thanh tab Chrome. Hãy chọn đúng tab VoiceBloom và bật “Chia sẻ âm thanh tab”, rồi thử lại.');
  }
  if (typeof MediaRecorder === 'undefined') {
    displayStream.getTracks().forEach((track) => track.stop());
    throw new Error('Trình duyệt này chưa hỗ trợ ghi âm tab. Hãy dùng Chrome phiên bản mới nhất.');
  }

  const audioStream = new MediaStream(audioTracks);
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : '';
  let recorder: MediaRecorder;
  try {
    recorder = mimeType
      ? new MediaRecorder(audioStream, { mimeType })
      : new MediaRecorder(audioStream);
  } catch {
    displayStream.getTracks().forEach((track) => track.stop());
    throw new Error('Chrome không khởi tạo được bộ ghi âm tab trên thiết bị này.');
  }

  const chunks: Blob[] = [];
  return new Promise<Blob>((resolve, reject) => {
    let cancelSpeech: (() => void) | null = null;
    let settled = false;
    let stopTimer: number | undefined;
    let maxTimer: number | undefined;

    const cleanup = () => {
      if (stopTimer !== undefined) window.clearTimeout(stopTimer);
      if (maxTimer !== undefined) window.clearTimeout(maxTimer);
      displayStream.getTracks().forEach((track) => track.stop());
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cancelSpeech?.();
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore recorder shutdown errors while reporting the original failure.
      }
      cleanup();
      reject(new Error(message));
    };

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    recorder.onerror = () => fail('Ghi âm tab Chrome bị lỗi. Bạn hãy thử lại và giữ tab VoiceBloom đang mở.');

    recorder.onstop = async () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        const recordedBlob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (!recordedBlob.size) {
          throw new Error('Chrome không thu được tiếng. Hãy kiểm tra đã bật “Chia sẻ âm thanh tab” chưa.');
        }

        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextClass) throw new Error('Trình duyệt không hỗ trợ chuyển bản ghi sang WAV.');
        const audioContext = new AudioContextClass();
        try {
          const decoded = await audioContext.decodeAudioData(await recordedBlob.arrayBuffer());
          if (!decoded.length) throw new Error('Bản ghi không có dữ liệu âm thanh.');
          const sampleRate = decoded.sampleRate;
          const samples = new Float32Array(decoded.length);
          for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
            const channelData = decoded.getChannelData(channel);
            for (let i = 0; i < decoded.length; i++) {
              samples[i] += channelData[i] / decoded.numberOfChannels;
            }
          }

          const dataSize = samples.length * 2;
          const buffer = new ArrayBuffer(44 + dataSize);
          const view = new DataView(buffer);
          const writeString = (offset: number, value: string) => {
            for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
          };
          writeString(0, 'RIFF');
          view.setUint32(4, 36 + dataSize, true);
          writeString(8, 'WAVE');
          writeString(12, 'fmt ');
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, 1, true);
          view.setUint32(24, sampleRate, true);
          view.setUint32(28, sampleRate * 2, true);
          view.setUint16(32, 2, true);
          view.setUint16(34, 16, true);
          writeString(36, 'data');
          view.setUint32(40, dataSize, true);
          for (let i = 0; i < samples.length; i++) {
            const value = Math.max(-1, Math.min(1, samples[i]));
            view.setInt16(44 + i * 2, value < 0 ? value * 32768 : value * 32767, true);
          }
          resolve(new Blob([buffer], { type: 'audio/wav' }));
        } finally {
          await audioContext.close();
        }
      } catch (error: any) {
        reject(new Error(error?.message || 'Không thể chuyển bản ghi thành file WAV.'));
      }
    };

    try {
      recorder.start(250);
      cancelSpeech = startSpeech(() => {
        if (stopTimer !== undefined) window.clearTimeout(stopTimer);
        stopTimer = window.setTimeout(() => {
          if (recorder.state !== 'inactive') recorder.stop();
        }, 700);
      });
      maxTimer = window.setTimeout(() => {
        fail('Bản đọc kéo dài quá lâu nên đã dừng ghi âm. Hãy chia văn bản thành đoạn ngắn hơn.');
      }, 180000);
    } catch {
      fail('Không thể bắt đầu ghi âm tab Chrome.');
    }
  });
}
