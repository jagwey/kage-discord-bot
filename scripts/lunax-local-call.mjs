/**
 * VM üzerinde Lunax yönetim API'sine tek istek atar.
 * Stdin: {"method":"GET","path":"/admin/health","body":{}}   Stdout: {"status":200,"data":{...}}
 * Token yalnız istek başlığında kullanılır, hiçbir çıktıya yazılmaz.
 */
import 'dotenv/config';

const bitir = (kod, hata) => {
  process.stdout.write(`${JSON.stringify({ status: 0, data: { ok: false, error: hata } })}\n`);
  process.exitCode = kod;
};

async function calistir() {
  const parcalar = [];
  for await (const p of process.stdin) parcalar.push(p);

  let istek;
  try { istek = JSON.parse(Buffer.concat(parcalar).toString('utf8')); } catch { return bitir(2, 'gecersiz_json'); }
  const method = String(istek?.method ?? 'GET').toUpperCase();
  const yol = istek?.path;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) return bitir(2, 'gecersiz_yontem');
  if (typeof yol !== 'string' || !yol.startsWith('/admin/')) return bitir(2, 'gecersiz_yol');

  const token = process.env.LUNAX_ADMIN_TOKEN?.trim();
  if (!token) return bitir(3, 'token_yok');
  const port = Number(process.env.LUNAX_ADMIN_PORT) || 3095;

  try {
    const govdeli = method !== 'GET';
    const yanit = await fetch(`http://127.0.0.1:${port}${yol}`, {
      method,
      headers: { 'X-Lunax-Admin-Token': token, ...(govdeli && { 'Content-Type': 'application/json' }) },
      body: govdeli ? JSON.stringify(istek.body ?? {}) : undefined,
      redirect: 'error',
      // Torimon kurulumu Discord hız sınırları yüzünden dakikalar sürebilir.
      signal: AbortSignal.timeout(180_000)
    });
    const data = await yanit.json().catch(() => ({ ok: false, error: 'json_olmayan_yanit' }));
    process.stdout.write(`${JSON.stringify({ status: yanit.status, data })}\n`);
    if (!yanit.ok) process.exitCode = 1;
  } catch (err) {
    // Hata nesnesi istek başlıklarını taşıyabilir; yalnız kodu yazılır.
    bitir(1, err?.name === 'TimeoutError' ? 'zaman_asimi' : `baglanti_hatasi${err?.cause?.code ? `:${err.cause.code}` : ''}`);
  }
}

await calistir();
