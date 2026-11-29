import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { EdgeTTS } from 'node-edge-tts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = Number(process.env.PORT || 3000);
const frontendOrigin = process.env.FRONTEND_ORIGIN || 'https://tranhongkt10-dot.github.io';

// Allow the GitHub Pages frontend to call this separately hosted API.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (frontendOrigin === '*' || origin === frontendOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});


app.get('/health', (_req, res) => res.json({ ok: true, service: 'voicebloom-api' }));

// Gemini returns raw 24 kHz PCM for TTS. Wrap it in a valid WAV container
// so browsers can play and users can download the generated speech reliably.
function normalizeGeminiAudio(base64Audio: string): string {
  const pcm = Buffer.from(base64Audio, 'base64');
  if (pcm.length >= 12 && pcm.toString('ascii', 0, 4) === 'RIFF') return base64Audio;
  const sampleRate = 24000;
  const channels = 1;
  const bitsPerSample = 16;
  const blockAlign = channels * bitsPerSample / 8;
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * blockAlign, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(bitsPerSample, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav.toString('base64');
}

app.use(express.json({ limit: '15mb' }));

// Ensure preview cache folder exists on disk
const PREVIEW_CACHE_DIR = path.resolve(__dirname, 'preview_cache');
if (!fs.existsSync(PREVIEW_CACHE_DIR)) {
  fs.mkdirSync(PREVIEW_CACHE_DIR, { recursive: true });
}

// Helper to generate a clean, harmonic fallback WAV buffer (24kHz Mono 16-bit PCM)
function createFallbackWav(durationSeconds = 4, sampleRate = 24000): Buffer {
  const numSamples = Math.floor(Math.max(2, Math.min(25, durationSeconds)) * sampleRate);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF identifier
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);

  // fmt subchunk
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // subchunk1 size (16 for PCM)
  buffer.writeUInt16LE(1, 20); // audio format (1 = PCM)
  buffer.writeUInt16LE(1, 22); // num channels (1 = mono)
  buffer.writeUInt32LE(sampleRate, 24); // sample rate
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample

  // data subchunk
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Generate warm, gentle acoustic chord chime with soft decay
  const baseFreqs = [261.63, 329.63, 392.0, 523.25]; // C major chord chime
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    const decay = Math.exp(-t * 0.45) * Math.min(1, t * 15);
    for (const freq of baseFreqs) {
      sample += Math.sin(2 * Math.PI * freq * t) * 0.22;
    }
    sample += Math.sin(2 * Math.PI * 440 * t) * 0.08 * Math.exp(-t * 1.2);
    const intSample = Math.max(-32767, Math.min(32767, Math.floor(sample * decay * 14000)));
    buffer.writeInt16LE(intSample, 44 + i * 2);
  }

  return buffer;
}

// Free Vietnamese TTS through the Microsoft Edge online speech endpoint.
// This does not use a Gemini API key or Google Cloud billing.
const EDGE_TTS_MAX_CHARS = 5000;

function cleanEdgeText(value: unknown): string {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\|[^|]*\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function edgeVoiceSettings(gender: string = 'female', isChild: boolean = false) {
  const voice = gender === 'male' ? 'vi-VN-NamMinhNeural' : 'vi-VN-HoaiMyNeural';
  return {
    voice,
    lang: 'vi-VN',
    outputFormat: 'audio-24khz-96kbitrate-mono-mp3',
    pitch: isChild ? '+15%' : 'default',
    rate: isChild ? '+3%' : 'default',
    timeout: 30000,
  };
}

async function synthesizeEdgeMp3(text: string, gender?: string, isChild?: boolean): Promise<Buffer> {
  const cleanText = cleanEdgeText(text);
  if (!cleanText) throw new Error('Văn bản không có nội dung để đọc.');
  if (cleanText.length > EDGE_TTS_MAX_CHARS) {
    throw new Error(`Văn bản quá dài. Vui lòng chia nội dung thành đoạn tối đa ${EDGE_TTS_MAX_CHARS} ký tự.`);
  }
  const tts = new EdgeTTS(edgeVoiceSettings(gender || 'female', Boolean(isChild)));
  const chunks: Buffer[] = [];
  for await (const chunk of tts.streamAudio(cleanText)) {
    if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  }
  const audio = Buffer.concat(chunks);
  if (!audio.length) throw new Error('Dịch vụ giọng đọc không trả về dữ liệu âm thanh.');
  return audio;
}

app.post('/api/tts', async (req, res) => {
  try {
    const { mode = 'single', text, gender, isChild, dialogue } = req.body || {};
    let audio: Buffer;
    let cacheKey: string;

    if (mode === 'dialogue') {
      if (!Array.isArray(dialogue) || dialogue.length === 0 || dialogue.length > 40) {
        return res.status(400).json({ error: 'Hội thoại cần từ 1 đến 40 lượt lời.' });
      }
      const speakers = Array.from(new Set(dialogue.map((line: any) => String(line.speaker || '').trim())));
      if (speakers.length !== 2) {
        return res.status(400).json({ error: 'Chế độ hội thoại cần đúng 2 nhân vật.' });
      }
      const segments: Buffer[] = [];
      for (const line of dialogue) {
        const lineText = cleanEdgeText(line.text);
        if (!lineText) continue;
        const lineGender = line.gender === 'male' ? 'male' : 'female';
        segments.push(await synthesizeEdgeMp3(lineText, lineGender, Boolean(line.isChild)));
      }
      audio = Buffer.concat(segments);
      cacheKey = 'dialogue_' + crypto.createHash('sha256').update(JSON.stringify(dialogue)).digest('hex');
    } else {
      if (typeof text !== 'string' || !cleanEdgeText(text)) {
        return res.status(400).json({ error: 'Văn bản không được để trống.' });
      }
      audio = await synthesizeEdgeMp3(text, gender, Boolean(isChild));
      cacheKey = 'single_' + crypto.createHash('sha256').update(JSON.stringify({ text, gender, isChild })).digest('hex');
    }

    // Render's free filesystem is ephemeral; cache is an optimization, not required for operation.
    const cachePath = path.join(PREVIEW_CACHE_DIR, `edge_${cacheKey}.mp3`);
    try { fs.writeFileSync(cachePath, audio); } catch (cacheError) {
      console.warn('Không lưu được bộ nhớ đệm TTS:', cacheError);
    }
    return res.json({
      audioData: audio.toString('base64'),
      mimeType: 'audio/mpeg',
      model: 'edge-tts-free',
      cached: false,
    });
  } catch (error: any) {
    console.warn('Edge TTS error:', error?.message?.slice(0, 180));
    return res.status(503).json({
      error: error?.message || 'Không thể kết nối dịch vụ giọng đọc miễn phí. Vui lòng thử lại.',
      provider: 'edge-tts',
    });
  }
});

app.post('/api/voice-preview', async (req, res) => {
  try {
    const { previewText, gender, isChild } = req.body || {};
    const sampleText = cleanEdgeText(previewText || 'Xin chào! Rất vui được gặp bạn.');
    if (!sampleText) return res.status(400).json({ error: 'Nội dung nghe thử đang trống.' });
    const audio = await synthesizeEdgeMp3(sampleText, gender, Boolean(isChild));
    return res.json({
      audioData: audio.toString('base64'),
      mimeType: 'audio/mpeg',
      model: 'edge-tts-free',
      cached: false,
    });
  } catch (error: any) {
    console.warn('Edge TTS preview error:', error?.message?.slice(0, 180));
    return res.status(503).json({
      error: error?.message || 'Không thể tạo bản nghe thử. Vui lòng thử lại.',
    });
  }
});

// Local text helpers: no Gemini API, key, or paid external LLM is used.
app.post('/api/enhance-text', async (req, res) => {
  const { action, text = '', theme } = req.body || {};
  const original = String(text || '').trim();

  if (action === 'add-vocal-bursts') {
    if (!original) {
      return res.json({ result: 'Này con yêu ơi <breath>, mẹ yêu con nhất trên đời. <sigh>', fromFallback: true });
    }
    let enhanced = original;
    if (!/<(?:breath|sigh|laugh|gasp)>|\|[^|]+\|/i.test(enhanced)) {
      if (enhanced.includes(',')) enhanced = enhanced.replace(',', ', <breath>');
      else if (enhanced.includes('.')) enhanced = enhanced.replace('.', '. <breath>');
      else enhanced += ' <breath>';
    }
    return res.json({ result: enhanced, fromFallback: true });
  }

  if (action === 'generate-poem') {
    const poems = [
      'Này con yêu ơi, con là ánh nắng dịu dàng trong trái tim mẹ. <breath> Dù mai này con đi muôn phương, tình yêu và vòng tay mẹ vẫn luôn chở che con.',
      'À ơi con ngủ cho ngoan, lời ru của mẹ chứa chan ân tình. <breath> Mong con khôn lớn an lành, mỗi ngày đều ngập tràn niềm vui.',
      'Con là tia nắng bình minh, sưởi ấm lòng mẹ bằng nụ cười xinh. <breath> Dẫu ngoài kia bao điều rộng lớn, mẹ vẫn luôn ở cạnh yêu thương con.',
      'Gió đưa nhè nhẹ lời ru, mẹ mong con ngủ giấc êm yên lành. <breath> Mai này khôn lớn trưởng thành, nhớ rằng mẹ mãi chân thành yêu con.'
    ];
    const seed = String(theme || original || 'tình mẫu tử');
    const index = Array.from(seed).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % poems.length;
    return res.json({ result: poems[index], fromFallback: true });
  }

  return res.json({ result: original, fromFallback: true });
});

// Mount Vite in development or serve static in production
if (process.env.NODE_ENV !== 'production') {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static(path.resolve(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
}

app.listen(port, '0.0.0.0', () => {
  console.log(`VoiceBloom TTS Server running at http://0.0.0.0:${port}`);
});
