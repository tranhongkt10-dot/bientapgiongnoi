import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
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

// Create the Gemini client lazily so the health endpoint can start even
// before the owner adds GEMINI_API_KEY in the Render dashboard.
function getAI() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY chưa được cấu hình trên máy chủ.');
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'voicebloom-api' },
    },
  });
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

app.post('/api/enhance-text', async (req, res) => {
  const { action, text = '', theme } = req.body;

  try {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is missing.');
    }

    let prompt = '';
    if (action === 'add-vocal-bursts') {
      prompt = `Take this text and subtly enhance it with Gemini 3.8 Flash TTS vocal burst tags like <laugh>, <gasp>, <breath>, <sigh>, |mhm|, |yeah| to make it sound deeply realistic, emotive, and human. Keep the original language (e.g. Vietnamese if input is Vietnamese). Return ONLY the enhanced text, nothing else.
Input text: "${text}"`;
    } else if (action === 'generate-poem') {
      prompt = `Write a short, heart-melting 2 to 4-sentence poetic message or lullaby on the theme of "${theme || 'mẹ yêu con, tình mẫu tử thiết tha'}". Use natural emotional phrasing suitable for high quality text-to-speech reading. Include 1 or 2 subtle vocal tags like <breath> or <sigh> if appropriate. Language: Vietnamese. Return ONLY the text, nothing else.`;
    } else {
      prompt = `Polish and improve this text for expressive Text-to-Speech narration with warm emotional delivery. Return ONLY the improved text:\n"${text}"`;
    }

    const response = await getAI().models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
    });

    const output = response.text?.trim() || text;
    return res.json({ result: output, fromFallback: false });
  } catch (err: any) {
    console.warn('Enhance text fallback activated due to:', err?.message?.slice(0, 100));

    // Intelligent local fallback so the user always gets enhanced text
    if (action === 'add-vocal-bursts') {
      let enhanced = text.trim();
      if (!enhanced) {
        enhanced = 'Này con yêu ơi <breath>, mẹ yêu con nhất trên đời. <sigh>';
      } else {
        // Add breath at commas or periods if missing
        if (!enhanced.includes('<breath>') && !enhanced.includes('<sigh>') && !enhanced.includes('<laugh>')) {
          if (enhanced.includes(',')) {
            enhanced = enhanced.replace(',', ', <breath>');
          } else if (enhanced.includes('.')) {
            enhanced = enhanced.replace('.', '. <breath>');
          } else {
            enhanced = `${enhanced} <breath>`;
          }
        }
      }
      return res.json({ result: enhanced, fromFallback: true });
    } else if (action === 'generate-poem') {
      const lullabies = [
        'Này con yêu ơi con biết không, mẹ yêu con yêu con nhất trên đời. <breath> Dù mai này khôn lớn, đi đến muôn trùng phương xa, vòng tay mẹ vẫn luôn ở đây chở che cho con.',
        'À ơi con ngủ cho ngoan, lời ru của mẹ chứa chan ân tình. <breath> Trăng khuya soi bóng thanh bình, mong con khôn lớn an lành mỗi mai. <sigh>',
        'Con là tia nắng bình minh, sưởi ấm lòng mẹ lung linh nụ cười. <breath> Dẫu cho bão táp muôn nơi, bên con mẹ thấy một trời bình yên.',
        'Gió mùa thu mẹ ru con ngủ, năm canh chày thức đủ vừa năm. <breath> Hỡi chàng chàng hỡi hãy yên lòng, dẫu ngàn gian khổ mẹ tròn chở che. <sigh>',
      ];
      const picked = lullabies[Math.floor(Math.random() * lullabies.length)];
      return res.json({ result: picked, fromFallback: true });
    }

    return res.json({ result: text, fromFallback: true });
  }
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
