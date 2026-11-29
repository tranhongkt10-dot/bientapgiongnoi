import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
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

app.use(express.json({ limit: '15mb' }));

// Free Vietnamese TTS through the Microsoft Edge online speech endpoint.
// This does not use a Gemini API key or Google Cloud billing.
const EDGE_TTS_MAX_CHARS = 20000;
const EDGE_TTS_CHUNK_CHARS = 4500;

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
    // Child profiles need a lighter, less hurried cadence. Keep the male
    // child profile slightly brighter while avoiding an exaggerated, squeaky pitch.
    pitch: isChild ? (gender === 'male' ? '+20%' : '+15%') : 'default',
    rate: isChild ? (gender === 'male' ? '-2%' : '+1%') : 'default',
    timeout: 30000,
  };
}

async function synthesizeEdgeMp3(text: string, gender?: string, isChild?: boolean): Promise<Buffer> {
  const cleanText = cleanEdgeText(text);
  if (!cleanText) throw new Error('Văn bản không có nội dung để đọc.');
  if (cleanText.length > EDGE_TTS_MAX_CHARS) {
    throw new Error(`Văn bản vượt quá giới hạn ${EDGE_TTS_MAX_CHARS} ký tự cho mỗi lần tạo.`);
  }

  // Split long narration into manageable pieces without requiring FFmpeg.
  const textParts: string[] = [];
  let remaining = cleanText;
  while (remaining.length > EDGE_TTS_CHUNK_CHARS) {
    let splitAt = remaining.lastIndexOf(' ', EDGE_TTS_CHUNK_CHARS);
    if (splitAt < EDGE_TTS_CHUNK_CHARS * 0.6) splitAt = EDGE_TTS_CHUNK_CHARS;
    textParts.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) textParts.push(remaining);

  const audioParts: Buffer[] = [];
  for (const part of textParts) {
    const tts = new EdgeTTS(edgeVoiceSettings(gender || 'female', Boolean(isChild)));
    const chunks: Buffer[] = [];
    for await (const chunk of tts.streamAudio(part)) {
      if (Buffer.isBuffer(chunk)) chunks.push(chunk);
    }
    const partAudio = Buffer.concat(chunks);
    if (!partAudio.length) throw new Error('Dịch vụ giọng đọc không trả về dữ liệu âm thanh.');
    audioParts.push(partAudio);
  }
  return Buffer.concat(audioParts);
}

app.post('/api/tts', async (req, res) => {
  try {
    const { mode = 'single', text, gender, isChild, dialogue } = req.body || {};
    let audio: Buffer;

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
    } else {
      if (typeof text !== 'string' || !cleanEdgeText(text)) {
        return res.status(400).json({ error: 'Văn bản không được để trống.' });
      }
      audio = await synthesizeEdgeMp3(text, gender, Boolean(isChild));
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
