import crypto from 'node:crypto';
import http from 'node:http';
import {
  denetimLogla, hatayiCevir, kanalDuzenle, kanalOlustur, kanalSil, kimlikMi, LunaxHata, lunaxGelenKutusu,
  lunaxKanaliEsitle, mesajGonder, rolDuzenle, rolOlustur, rolSil, sunucuYapisiGetir, torimonKurulumu, uyeRolDegistir
} from './lunaxEylemServisi.js';

const ADRES = '127.0.0.1';
const VARSAYILAN_PORT = 3095;
const MIN_TOKEN = 24;
const MAKS_GOVDE = 128 * 1024;
const CTX = Object.freeze({ kaynak: 'api', aktorId: 'lunax-api' });

const ozet = metin => crypto.createHash('sha256').update(metin, 'utf8').digest();

/** Özetler eşit uzunlukta olduğu için `timingSafeEqual` uzunluk farkında hata fırlatmaz. */
function tokenDogruMu(gelen, beklenenOzet) {
  return typeof gelen === 'string' && crypto.timingSafeEqual(ozet(gelen), beklenenOzet);
}

const G = '/admin/guilds/:guildId';
/** [yöntem, yol, işlev(guild, parametreler, gövde, sorgu)] */
const ROTALAR = [
  ['GET', `${G}/structure`, g => sunucuYapisiGetir(g)],
  ['POST', `${G}/channels`, async (g, _p, b) => ({ channel: await kanalOlustur(g, b, CTX) })],
  ['PATCH', `${G}/channels/:channelId`, async (g, p, b) => ({ channel: await kanalDuzenle(g, p.channelId, b, CTX) })],
  ['DELETE', `${G}/channels/:channelId`, async (g, p, b) => ({ deleted: await kanalSil(g, p.channelId, b, CTX) })],
  ['POST', `${G}/roles`, async (g, _p, b) => ({ role: await rolOlustur(g, b, CTX) })],
  ['PATCH', `${G}/roles/:roleId`, async (g, p, b) => ({ role: await rolDuzenle(g, p.roleId, b, CTX) })],
  ['DELETE', `${G}/roles/:roleId`, async (g, p, b) => ({ deleted: await rolSil(g, p.roleId, b, CTX) })],
  ['POST', `${G}/members/:userId/roles`, async (g, p, b) => ({ member: await uyeRolDegistir(g, p.userId, b, CTX) })],
  ['POST', `${G}/messages`, async (g, _p, b) => ({ message: await mesajGonder(g, b, CTX) })],
  ['POST', `${G}/lunax-channel`, async (g, _p, b) => ({ channel: await lunaxKanaliEsitle(g, b, CTX) })],
  ['POST', `${G}/torimon-setup`, (g, _p, b) => torimonKurulumu(g, b, CTX)],
  ['GET', `${G}/lunax-inbox`, (g, _p, _b, sorgu) => lunaxGelenKutusu(g, { limit: limitOku(sorgu) })]
].map(([yontem, yol, is]) => ({
  yontem, is, desen: new RegExp(`^${yol.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`)
}));

function limitOku(sorgu) {
  const ham = sorgu.get('limit');
  if (ham === null) return 20;
  if (!/^\d{1,3}$/.test(ham)) throw new LunaxHata(400, 'gecersiz_istek', 'limit 1 ile 100 arasında tam sayı olmalı.');
  return Number(ham);
}

function yanitla(res, durum, govde) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(durum, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(govde));
}

async function govdeOku(req) {
  const buyuk = () => new LunaxHata(413, 'govde_buyuk', 'İstek gövdesi en fazla 128 KB olabilir.');
  if (Number(req.headers['content-length']) > MAKS_GOVDE) throw buyuk();
  const parcalar = [];
  let boyut = 0;
  // `for await` erken çıkışta soketi kapatır ve 413 yanıtı kaybolur; bu yüzden fazlası saklanmadan akıtılır.
  await new Promise((tamam, hata) => {
    req.on('data', p => {
      boyut += p.length;
      if (boyut > MAKS_GOVDE) { parcalar.length = 0; hata(buyuk()); } else parcalar.push(p);
    });
    req.on('end', tamam);
    req.on('error', () => hata(new LunaxHata(400, 'gecersiz_istek', 'İstek gövdesi okunamadı.')));
  });
  if (!boyut) return {};
  let govde;
  try { govde = JSON.parse(Buffer.concat(parcalar).toString('utf8')); } catch { /* aşağıda reddedilir */ }
  if (!govde || typeof govde !== 'object' || Array.isArray(govde)) {
    throw new LunaxHata(400, 'gecersiz_json', 'Gövde geçerli bir JSON nesnesi olmalı.');
  }
  return govde;
}

async function isle(client, tokenOzeti, req, res) {
  if (!tokenDogruMu(req.headers['x-lunax-admin-token'], tokenOzeti)) {
    throw new LunaxHata(401, 'yetkisiz', 'Geçersiz veya eksik token.');
  }
  const url = new URL(req.url, `http://${ADRES}`);
  if (url.pathname === '/admin/health') {
    if (req.method !== 'GET') throw new LunaxHata(405, 'yontem_yok', 'Bu yol yalnız GET destekler.');
    return yanitla(res, 200, {
      ok: true, ready: client.isReady(), guildCount: client.guilds.cache.size, uptimeSeconds: Math.floor(process.uptime())
    });
  }

  const eslesen = ROTALAR.map(r => ({ ...r, m: url.pathname.match(r.desen) })).filter(r => r.m);
  if (!eslesen.length) throw new LunaxHata(404, 'yol_yok', 'Bilinmeyen yol.');
  const rota = eslesen.find(r => r.yontem === req.method);
  if (!rota) throw new LunaxHata(405, 'yontem_yok', 'Bu yol bu yöntemi desteklemiyor.');

  const p = rota.m.groups;
  try {
    for (const [ad, deger] of Object.entries(p)) {
      if (!kimlikMi(deger)) throw new LunaxHata(400, 'gecersiz_istek', `${ad} geçerli bir Discord kimliği olmalı.`);
    }
    if (!client.isReady()) throw new LunaxHata(503, 'bot_hazir_degil', 'Bot henüz Discord\'a bağlı değil.');
    const guild = client.guilds.cache.get(p.guildId);
    if (!guild) throw new LunaxHata(404, 'sunucu_yok', 'Bot bu sunucuda değil.');
    const govde = rota.yontem === 'GET' ? {} : await govdeOku(req);
    yanitla(res, 200, { ok: true, ...await rota.is(guild, p, govde, url.searchParams) });
  } catch (err) {
    // Eyleme ulaşamayan değişiklik istekleri de (bozuk gövde, bilinmeyen sunucu) denetime düşer.
    if (rota.yontem !== 'GET' && !err.denetlendi) {
      const hata = hatayiCevir(err);
      denetimLogla({
        ...CTX, guildId: p.guildId.slice(0, 30), eylem: `${rota.yontem} ${url.pathname}`.slice(0, 200),
        sonuc: 'hata', hata: `${hata.kod}: ${hata.message}`
      });
    }
    throw err;
  }
}

/**
 * Yalnız 127.0.0.1'i dinleyen yönetim API'sini başlatır. Token yoksa veya kısaysa hiç açılmaz.
 * Bu API'nin çökmesi botu düşürmez.
 * @returns {import('node:http').Server | null}
 */
export function lunaxAdminSunucusunuBaslat(client, { token = process.env.LUNAX_ADMIN_TOKEN, port } = {}) {
  const temizToken = typeof token === 'string' ? token.trim() : '';
  if (temizToken.length < MIN_TOKEN) {
    console.warn(`[Lunax] LUNAX_ADMIN_TOKEN yok veya ${MIN_TOKEN} karakterden kısa: yönetim API'si başlatılmadı.`);
    return null;
  }
  const tokenOzeti = ozet(temizToken);
  const dinlenenPort = port ?? (Number(process.env.LUNAX_ADMIN_PORT) || VARSAYILAN_PORT);

  const sunucu = http.createServer((req, res) => {
    isle(client, tokenOzeti, req, res).catch(err => {
      if (!(err instanceof LunaxHata)) console.error('[Lunax] API hatası:', err?.code ?? '', err?.message);
      const hata = hatayiCevir(err);
      // Gövde okunmadan reddedildiyse bağlantı yeniden kullanılmaz.
      if (!req.complete) res.setHeader('Connection', 'close');
      yanitla(res, hata.durum, { ok: false, error: hata.kod, message: hata.message });
    });
  });
  sunucu.requestTimeout = 15_000;
  sunucu.headersTimeout = 10_000;
  // bot.js yakalanmayan hatada süreci kapatır; dolu port botu düşürmemeli.
  sunucu.on('error', err => console.error('[Lunax] Yönetim API\'si dinleyemiyor:', err.code ?? err.message));
  try {
    sunucu.listen(dinlenenPort, ADRES, () => {
      console.log(`[Lunax] Yönetim API'si ${ADRES}:${sunucu.address().port} üzerinde dinlemede.`);
    });
  } catch (err) {
    console.error('[Lunax] Yönetim API\'si başlatılamadı:', err.code ?? err.message);
    return null;
  }
  return sunucu;
}
