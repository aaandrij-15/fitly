// Безкоштовна примірка: публічний сервіс IDM-VTON на Hugging Face (одяг на верх тіла).
// Працює без ключа; свій токен Hugging Face (необов'язково) дає більший щоденний ліміт.
import { fileToJpeg } from './images.js';

const ROOT = 'https://yisol-idm-vton.hf.space';
let fnIndex = null;

export function getHfToken() { return localStorage.getItem('fitly_hf_token') || ''; }
export function setHfToken(t) { localStorage.setItem('fitly_hf_token', (t || '').trim()); }

const headers = (extra = {}) => {
  const t = getHfToken();
  return t ? { ...extra, Authorization: `Bearer ${t}` } : extra;
};

async function dataUrlBlob(dataUrl) { return (await fetch(dataUrl)).blob(); }

export async function tryOn(personDataUrl, garmentDataUrl, description, onStatus = () => {}) {
  onStatus('Підключаюсь до примірочної…');
  if (fnIndex === null) {
    const cfg = await (await fetch(ROOT + '/config', { headers: headers() })).json();
    fnIndex = cfg.dependencies.findIndex((d) => d.api_name === 'tryon');
    if (fnIndex < 0) throw new Error('Сервіс примірки змінився — скажи про це, я перероблю');
  }
  onStatus('Завантажую фото…');
  const fd = new FormData();
  fd.append('files', await dataUrlBlob(personDataUrl), 'person.jpg');
  fd.append('files', await dataUrlBlob(garmentDataUrl), 'garment.jpg');
  const up = await fetch(ROOT + '/upload', { method: 'POST', body: fd, headers: headers() });
  if (!up.ok) throw new Error('Примірочна зараз недоступна. Спробуй трохи пізніше.');
  const [p, g] = await up.json();
  const F = (path) => ({ path, orig_name: path.split('/').pop(), meta: { _type: 'gradio.FileData' } });

  const session = Math.random().toString(36).slice(2);
  const join = await fetch(ROOT + '/queue/join', {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      data: [{ background: F(p), layers: [], composite: null }, F(g), description || 'clothing', true, true, 30, 42],
      event_data: null, fn_index: fnIndex, trigger_id: null, session_hash: session,
    }),
  });
  if (!join.ok) throw new Error('Примірочна зараз зайнята. Спробуй за хвилину.');

  const res = await fetch(`${ROOT}/queue/data?session_hash=${session}`, { headers: headers() });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const started = Date.now();
  while (Date.now() - started < 300000) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (!line.startsWith('data:')) continue;
      const m = JSON.parse(line.slice(5));
      if (m.msg === 'estimation') onStatus(m.rank > 0 ? `Черга в примірочній: ${m.rank}…` : 'Твоя черга…');
      if (m.msg === 'process_starts') onStatus('Одягаю річ на тебе… (≈20–40 с)');
      if (m.msg === 'process_completed') {
        reader.cancel();
        if (!m.success) {
          const err = String(m.output?.error || '');
          if (/quota|GPU/i.test(err)) throw new Error('Безкоштовний ліміт примірок на сьогодні вичерпано. Спробуй завтра або додай свій токен Hugging Face у профілі.');
          if (/IndexError|pose|keypoint/i.test(err)) throw new Error('Не бачу людину на фото. Потрібне фото, де ти стоїш прямо, видно плечі й тулуб.');
          throw new Error('Примірка не вдалася: ' + (err || 'невідома помилка'));
        }
        const url = m.output.data[0].url || `${ROOT}/file=${m.output.data[0].path}`;
        const blob = await (await fetch(url, { headers: headers() })).blob();
        return fileToJpeg(blob, 1400, 0.92);
      }
    }
  }
  throw new Error('Примірка задовго триває. Спробуй ще раз.');
}

// Штани/низ: OOTDiffusion (Hugging Face) — вміє lower-body. Повільніший і «дорожчий» за ліміт (~90 с GPU).
const OOTD = 'https://levihsu-ootdiffusion.hf.space/gradio_api';
let ootdFn = null;
export async function tryOnLower(personDataUrl, garmentDataUrl, onStatus = () => {}) {
  if (ootdFn === null) {
    const cfg = await (await fetch('https://levihsu-ootdiffusion.hf.space/config', { headers: headers() })).json();
    ootdFn = cfg.dependencies.findIndex((d) => d.api_name === 'process_dc');
    if (ootdFn < 0) throw new Error('Сервіс примірки штанів змінився');
  }
  onStatus('Завантажую фото для штанів…');
  const fd = new FormData();
  fd.append('files', await dataUrlBlob(personDataUrl), 'person.jpg');
  fd.append('files', await dataUrlBlob(garmentDataUrl), 'garment.jpg');
  const up = await fetch(OOTD + '/upload', { method: 'POST', body: fd, headers: headers() });
  if (!up.ok) throw new Error('Примірка штанів зараз недоступна');
  const [p, g] = await up.json();
  const F = (path) => ({ path, orig_name: path.split('/').pop(), meta: { _type: 'gradio.FileData' } });
  const session = Math.random().toString(36).slice(2);
  await fetch(OOTD + '/queue/join', {
    method: 'POST', headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ data: [F(p), F(g), 'Lower-body', 1, 20, 2, 42], event_data: null, fn_index: ootdFn, trigger_id: null, session_hash: session }),
  });
  const res = await fetch(`${OOTD}/queue/data?session_hash=${session}`, { headers: headers() });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const started = Date.now();
  while (Date.now() - started < 300000) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!line.startsWith('data:')) continue;
      const m = JSON.parse(line.slice(5));
      if (m.msg === 'estimation') onStatus(m.rank > 0 ? `Черга на штани: ${m.rank}…` : 'Твоя черга…');
      if (m.msg === 'process_starts') onStatus('Одягаю штани… (≈1–2 хв)');
      if (m.msg === 'process_completed') {
        reader.cancel();
        if (!m.success) {
          const err = String(m.output?.error || '');
          if (/quota|GPU/i.test(err)) throw new Error('Безкоштовний ліміт на сьогодні вичерпано (штани забирають його найбільше). Спробуй завтра або додай токен Hugging Face у профілі.');
          throw new Error('Примірка штанів не вдалася: ' + (err || 'невідома помилка'));
        }
        const out = m.output.data[0];
        const first = Array.isArray(out) ? out[0] : out;
        const file = first?.image || first;
        const url = file.url || `${OOTD}/file=${file.path}`;
        const blob = await (await fetch(url, { headers: headers() })).blob();
        return fileToJpeg(blob, 1400, 0.92);
      }
    }
  }
  throw new Error('Примірка штанів задовго триває');
}
