// Reads an invoice file with Gemini through Google AI Studio's free tier, straight from the page,
// with an API key the owner made at aistudio.google.com. Here the key is kept only in this browser (localStorage), never
// in the code; the Android app keeps its own. Vertex AI was dropped: on the free trial it refuses every model.

const KEY = 'kanibar-gemini-key';
const url = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

function apiKey() {
  let k = localStorage.getItem(KEY);
  if (!k) {
    k = (window.prompt('הדבק כאן את המפתח מ-Google AI Studio (aistudio.google.com ← Get API key):') || '').trim();
    if (!k) throw Object.assign(new Error('אין מפתח לקריאה.'), { fatal: true });
    localStorage.setItem(KEY, k);
  }
  return k;
}

/** What is asked and the answer's shape: reading.json (raise its v when it changes), after the same prompt as the
 *  server's (cloud/prompt.json). The Android app reads with the same two files (android, Gemini.kt). */
let ask = null;
async function getAsk() {
  if (!ask) {
    const [r, p] = await Promise.all(['reading.json', 'cloud/prompt.json'].map(async (f) => {
      const a = await fetch(f, { cache: 'no-cache' });
      if (!a.ok) throw new Error(`${f}: ${a.status}`);
      return a.json();
    }));
    ask = { v: r.v, models: r.models, schema: r.schema, prompt: p.prompt + r.more.join('\n') };
  }
  return ask;
}
/** The version of the prompt and shape: a reading the phone made with another one is not used. */
export const readingVersion = async () => (await getAsk()).v;

function base64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The reading's fields, or throws; an error with fatal set means every reading would fail the same way. */
export async function readInvoice(token, mimeType, bytes) {
  const { prompt, schema, models } = await getAsk();
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType, data: base64(bytes) } }] }],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
  });
  const key = apiKey();
  let last = '', denied = null, slow = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await fetch(url(model), { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body })
        .catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
      if (r.ok) {
        const c = (await r.json()).candidates?.[0];
        if (!c || (c.finishReason && c.finishReason !== 'STOP')) throw new Error('לא נקרא: ' + (c?.finishReason ?? 'אין תשובה'));
        const text = (c.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim().replace(/^```(json)?|```$/g, '').trim();
        return JSON.parse(text);
      }
      const detail = (await r.text().catch(() => '')).slice(0, 300);
      last = `${model}: ${r.status} ${detail}`;
      if (r.status === 401 || /API_KEY_INVALID|API key not valid/.test(detail)) {
        localStorage.removeItem(KEY);
        throw Object.assign(new Error('המפתח לא תקין. לחץ שוב והדבק מפתח חדש.'), { fatal: true });
      }
      // A key of a paid project (prepaid credits, billing): never used, so nothing is ever charged. It is forgotten,
      // and the next reading asks again for a key of a free project.
      if (r.status === 402 || /prepayment|credits are depleted|billing/i.test(detail)) {
        localStorage.removeItem(KEY);
        throw Object.assign(new Error('המפתח הזה שייך לפרויקט בתשלום ב-AI Studio, ולא אשתמש בו. במסך Get API key בחר מפתח של פרויקט שכתוב לידו Free (חינמי), ונסה שוב.'), { fatal: true });
      }
      if (r.status === 403 || r.status === 402) { denied = detail; break; } // not open to this account: the next model
      if (r.status === 404) break; // this model is not available: the next one
      if (r.status === 429) slow = last;
      if (r.status === 429 || r.status >= 500 || r.status === 0) { await new Promise((ok) => setTimeout(ok, 5000 * 2 ** attempt)); continue; }
      throw new Error(last);
    }
  }
  // No model open at all: every reading would fail the same way, so stop.
  if (denied) throw Object.assign(new Error('גוגל לא מאשרת את הקריאה: ' + denied.replace(/\s+/g, ' ').slice(0, 160)), { fatal: true });
  // Google asked to slow down on the way: that is the reason (the import waits and tries again), not what came after.
  throw new Error(slow || last || 'הקריאה נכשלה');
}
