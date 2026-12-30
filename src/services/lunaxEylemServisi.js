import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChannelType, PermissionFlagsBits as P } from 'discord.js';
import { torimonEmbed } from '../config/torimonTema.js';
import { sunucuAyarGetir, sunucuAyarGuncelle } from './veritabaniServisi.js';
import { kageKilidi, PIN_IZNI, torimonDurumunuCikar, torimonMimarisiInsaEt } from './torimonMimariServisi.js';

/**
 * Lunax köprüsünün Discord yönetim eylemleri. Hem yerel admin API'si hem `#lunax` kanalı buradan geçer.
 * Bilerek yalnız Discord sunucu yönetimi yapar: kabuk, dosya, kod veya sır erişimi yoktur.
 *
 * Her değiştiren eylem `ctx` alır: `{ kaynak: 'api' | 'kanal', aktorId: string }`.
 */

/** Lunax Red Moon vurgu rengi (#ff2a54). */
export const LUNAX_RENK = 0xff2a54;
const LUNAX_ALT_METIN = 'Lunax Red Moon • Özel yönetim kanalı';
const VARSAYILAN_KANAL_ADI = 'lunax';
const MAKS_YETKILI = 50;

const KANAL_TURLERI = {
  text: ChannelType.GuildText, metin: ChannelType.GuildText,
  voice: ChannelType.GuildVoice, ses: ChannelType.GuildVoice,
  category: ChannelType.GuildCategory, kategori: ChannelType.GuildCategory,
  announcement: ChannelType.GuildAnnouncement, duyuru: ChannelType.GuildAnnouncement,
  forum: ChannelType.GuildForum
};
const TUR_ADLARI = {
  [ChannelType.GuildText]: 'text', [ChannelType.GuildVoice]: 'voice', [ChannelType.GuildCategory]: 'category',
  [ChannelType.GuildAnnouncement]: 'announcement', [ChannelType.GuildForum]: 'forum'
};
const KONULU_TURLER = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum]);

/** Sunucuyu ele geçirmeye yeten izinler. Sahip olmayan yetkililer bu izinleri taşıyan rollere dokunamaz. */
const YUKSEK_IZINLER = [
  P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks,
  P.BanMembers, P.KickMembers, P.ManageMessages, P.ModerateMembers
];

/** İstemciye güvenle gösterilebilen hata. `durum` HTTP kodudur. */
export class LunaxHata extends Error {
  constructor(durum, kod, mesaj) {
    super(mesaj);
    this.name = 'LunaxHata';
    this.durum = durum;
    this.kod = kod;
  }
}
const gecersiz = mesaj => new LunaxHata(400, 'gecersiz_istek', mesaj);

const DISCORD_HATALARI = {
  10003: [404, 'Kanal bulunamadı.'], 10004: [404, 'Sunucu bulunamadı.'], 10007: [404, 'Üye bulunamadı.'],
  10008: [404, 'Mesaj bulunamadı.'], 10011: [404, 'Rol bulunamadı.'], 10013: [404, 'Kullanıcı bulunamadı.'],
  50001: [403, 'Botun bu kaynağa erişimi yok.'], 50013: [403, 'Botun izni yetersiz (veya hedef botun üstünde).'],
  50035: [400, 'Discord isteği geçersiz buldu.'], 50074: [409, 'Bu kanal topluluk sunucusu için zorunlu, silinemez.'],
  30005: [409, 'Rol sınırına ulaşıldı.'], 30013: [409, 'Kanal sınırına ulaşıldı.']
};

/** Her hatayı güvenli bir `LunaxHata`ya çevirir; ham hata metni dışarı sızmaz. */
export function hatayiCevir(err) {
  if (err instanceof LunaxHata) return err;
  const eslesen = DISCORD_HATALARI[err?.code];
  if (eslesen) return new LunaxHata(eslesen[0], `discord_${err.code}`, eslesen[1]);
  return new LunaxHata(502, 'discord_hatasi', 'Discord işlemi tamamlanamadı.');
}

// ---------------------------------------------------------------- Yetki ve denetim

/** Yalnız sunucu sahibi veya açık izin listesi. Discord Administrator izni tek başına YETMEZ. */
export function lunaxYetkiliMi(userId, guild) {
  if (!userId || !guild) return false;
  if (guild.ownerId === userId) return true;
  const liste = sunucuAyarGetir(guild.id)?.lunaxYetkiliIds;
  return Array.isArray(liste) && liste.includes(userId);
}

let denetimDosyasi = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data/lunax_audit.jsonl');

/** Testlerin gerçek `data/` klasörüne yazmaması için. */
export function denetimDosyasiAyarla(yol) {
  denetimDosyasi = yol;
}

/** Tek satır JSON denetim kaydı. Yazılamazsa eylem durmaz, yalnız konsola uyarı düşer. */
export function denetimLogla({ kaynak, aktorId, guildId, eylem, hedef, sonuc, hata }) {
  const kayit = {
    tarih: new Date().toISOString(), kaynak, aktorId: aktorId ?? null, guildId: guildId ?? null,
    eylem, hedef: hedef ?? null, sonuc
  };
  if (hata) kayit.hata = String(hata).slice(0, 300);
  try {
    fs.mkdirSync(path.dirname(denetimDosyasi), { recursive: true });
    fs.appendFileSync(denetimDosyasi, `${JSON.stringify(kayit)}\n`, 'utf8');
  } catch (err) {
    console.error('[Lunax] Denetim kaydı yazılamadı:', err.message);
  }
  return kayit;
}

/** Eylemi çalıştırır; başarıyı da hatayı da denetime yazar. `is` dönüşündeki `hedef` kayda geçer. */
async function denetimli(eylem, guild, hedef, ctx, is) {
  const temel = { kaynak: ctx?.kaynak ?? 'api', aktorId: ctx?.aktorId ?? 'lunax-api', guildId: guild.id, eylem };
  try {
    const sonuc = await is();
    denetimLogla({ ...temel, hedef: hedef ?? sonuc?.id, sonuc: 'basarili' });
    return sonuc;
  } catch (err) {
    const hata = hatayiCevir(err);
    if (!(err instanceof LunaxHata)) console.error(`[Lunax] ${eylem} hatası:`, err?.code ?? '', err?.message);
    denetimLogla({ ...temel, hedef, sonuc: 'hata', hata: `${hata.kod}: ${hata.message}` });
    hata.denetlendi = true;
    throw hata;
  }
}

// ---------------------------------------------------------------- Girdi doğrulama

export const kimlikMi = x => typeof x === 'string' && /^\d{17,20}$/.test(x);

function kimlik(x, alan) {
  if (!kimlikMi(x)) throw gecersiz(`${alan} geçerli bir Discord kimliği olmalı.`);
  return x;
}

function metin(x, alan, maks, { zorunlu = false } = {}) {
  if (x === undefined && !zorunlu) return undefined;
  if (typeof x !== 'string') throw gecersiz(`${alan} metin olmalı.`);
  if (zorunlu && !x.trim()) throw gecersiz(`${alan} boş olamaz.`);
  if (x.length > maks) throw gecersiz(`${alan} en fazla ${maks} karakter olabilir.`);
  return x;
}

function mantik(x, alan) {
  if (x !== undefined && typeof x !== 'boolean') throw gecersiz(`${alan} true veya false olmalı.`);
  return x;
}

function tamsayi(x, alan, min, maks) {
  if (x === undefined) return undefined;
  if (!Number.isInteger(x) || x < min || x > maks) throw gecersiz(`${alan} ${min} ile ${maks} arasında tam sayı olmalı.`);
  return x;
}

function kimlikListesi(x, alan) {
  if (x === undefined) return undefined;
  if (!Array.isArray(x) || x.length > MAKS_YETKILI) throw gecersiz(`${alan} en fazla ${MAKS_YETKILI} kimlikten oluşan dizi olmalı.`);
  return [...new Set(x.map(id => kimlik(id, alan)))];
}

function renk(x, alan = 'color') {
  if (x === undefined) return undefined;
  if (Number.isInteger(x) && x >= 0 && x <= 0xffffff) return x;
  const m = typeof x === 'string' && x.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) throw gecersiz(`${alan} #rrggbb biçiminde olmalı.`);
  return parseInt(m[1], 16);
}

function kanalTuru(x) {
  if (x === undefined) return ChannelType.GuildText;
  const tur = typeof x === 'string' ? KANAL_TURLERI[x.toLowerCase()] : (Object.hasOwn(TUR_ADLARI, String(x)) ? x : undefined);
  if (tur === undefined) throw gecersiz('type şunlardan biri olmalı: text, voice, category, announcement, forum.');
  return tur;
}

const temizle = nesne => Object.fromEntries(Object.entries(nesne).filter(([, v]) => v !== undefined));

function degisiklikIste(nesne) {
  const temiz = temizle(nesne);
  if (!Object.keys(temiz).length) throw gecersiz('Değiştirilecek en az bir alan gerekli.');
  return temiz;
}

// ---------------------------------------------------------------- Discord yardımcıları

const botUyesi = async guild => guild.members.me ?? guild.members.fetchMe();

async function izinIste(guild, izinler) {
  const bot = await botUyesi(guild);
  const eksik = Object.entries(izinler).filter(([, bit]) => !bot.permissions.has(bit)).map(([ad]) => ad);
  if (eksik.length) throw new LunaxHata(403, 'bot_izni_eksik', `Botta eksik izin: ${eksik.join(', ')}`);
  return bot;
}

async function kanalBul(guild, id) {
  const kanal = await guild.channels.fetch(kimlik(id, 'channelId'));
  if (!kanal) throw new LunaxHata(404, 'kanal_yok', 'Kanal bulunamadı.');
  return kanal;
}

/** Yönetilebilir rolü bulur: @everyone, entegrasyon rolleri ve botun üstündeki roller reddedilir. */
async function rolBul(guild, id, ctx) {
  const rol = await guild.roles.fetch(kimlik(id, 'roleId'));
  if (!rol) throw new LunaxHata(404, 'rol_yok', 'Rol bulunamadı.');
  if (rol.id === guild.id) throw new LunaxHata(403, 'rol_korumali', '@everyone rolüne dokunulamaz.');
  if (rol.managed) throw new LunaxHata(403, 'rol_korumali', 'Bu rolü bir entegrasyon yönetiyor.');
  const bot = await botUyesi(guild);
  if (rol.position >= bot.roles.highest.position) {
    throw new LunaxHata(403, 'rol_ustte', 'Bu rol botun rolünün üstünde veya aynı sırada.');
  }
  // İzin listesindeki biri kanal üzerinden kendine yönetici rolü verememeli.
  if (ctx?.kaynak === 'kanal' && ctx.aktorId !== guild.ownerId && YUKSEK_IZINLER.some(b => rol.permissions.has(b))) {
    throw new LunaxHata(403, 'yuksek_izinli_rol', 'Yönetim izni taşıyan rollere yalnız sunucu sahibi dokunabilir.');
  }
  return rol;
}

async function kategoriDogrula(guild, id) {
  if (id === undefined || id === null) return id;
  const kat = await guild.channels.fetch(kimlik(id, 'parentId'));
  if (kat?.type !== ChannelType.GuildCategory) throw gecersiz('parentId bir kategori olmalı.');
  return id;
}

async function uyeleriDogrula(guild, idler) {
  for (const id of idler) {
    const uye = await guild.members.fetch(id);
    if (!uye) throw new LunaxHata(404, 'uye_yok', 'Üye bulunamadı.');
    if (uye.user?.bot) throw gecersiz('Botlara Lunax yetkisi verilemez.');
  }
}

/** @everyone göremez; bot, sunucu sahibi ve verilen kişiler görür, yazar, geçmişi okur. */
function ozelIzinler(guild, bot, idler) {
  const izin = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory];
  return [
    { id: guild.id, type: 0, allow: [], deny: [P.ViewChannel] },
    ...[...new Set([bot.id, guild.ownerId, ...idler])].map(id => ({ id, type: 1, allow: izin, deny: [] }))
  ];
}

const OZEL_KANAL_IZINLERI = {
  ManageChannels: P.ManageChannels, ManageRoles: P.ManageRoles, ViewChannel: P.ViewChannel,
  SendMessages: P.SendMessages, ReadMessageHistory: P.ReadMessageHistory
};

const kanalOzeti = k => ({
  id: k.id, name: k.name, type: TUR_ADLARI[k.type] ?? String(k.type), parentId: k.parentId ?? null,
  position: k.rawPosition ?? k.position ?? 0, topic: k.topic ?? null
});
const rolOzeti = r => ({
  id: r.id, name: r.name, color: `#${(r.colors?.primaryColor ?? 0).toString(16).padStart(6, '0')}`,
  position: r.position, hoist: Boolean(r.hoist), mentionable: Boolean(r.mentionable), managed: Boolean(r.managed)
});

const sebep = (ctx, ek) => `Lunax (${ctx?.kaynak ?? 'api'}:${ctx?.aktorId ?? 'lunax-api'})${ek ? `: ${ek}` : ''}`.slice(0, 480);

// ---------------------------------------------------------------- Okuma

export async function sunucuYapisiGetir(guild) {
  await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
  const ayar = sunucuAyarGetir(guild.id) ?? {};
  const kanallar = [...guild.channels.cache.values()].filter(k => !k.isThread?.()).map(kanalOzeti)
    .sort((a, b) => a.position - b.position);
  return {
    guild: { id: guild.id, name: guild.name, ownerId: guild.ownerId, memberCount: guild.memberCount ?? null },
    channels: kanallar,
    roles: [...guild.roles.cache.values()].map(rolOzeti).sort((a, b) => b.position - a.position),
    lunax: { channelId: ayar.lunaxKanalId ?? null, allowedUserIds: [...(ayar.lunaxYetkiliIds ?? [])] }
  };
}

export async function lunaxGelenKutusu(guild, { limit = 20 } = {}) {
  tamsayi(limit, 'limit', 1, 100);
  const kanalId = sunucuAyarGetir(guild.id)?.lunaxKanalId;
  if (!kanalId) throw new LunaxHata(404, 'lunax_kanali_yok', '#lunax kanalı kurulmamış.');
  const kanal = await kanalBul(guild, kanalId);
  const mesajlar = await kanal.messages.fetch({ limit });
  return {
    channelId: kanal.id,
    messages: [...mesajlar.values()].map(m => ({
      id: m.id, authorId: m.author.id, authorName: m.author.username ?? null, bot: Boolean(m.author.bot),
      authorized: !m.author.bot && lunaxYetkiliMi(m.author.id, guild),
      content: m.content ?? '', attachmentCount: m.attachments?.size ?? 0,
      createdAt: m.createdTimestamp ? new Date(m.createdTimestamp).toISOString() : null
    }))
  };
}

// ---------------------------------------------------------------- Kanallar

export function kanalOlustur(guild, girdi, ctx) {
  return denetimli('kanal_olustur', guild, undefined, ctx, async () => {
    const name = metin(girdi.name, 'name', 100, { zorunlu: true });
    const type = kanalTuru(girdi.type);
    const topic = metin(girdi.topic, 'topic', 1024);
    const ozel = mantik(girdi.private, 'private') ?? false;
    const idler = kimlikListesi(girdi.allowedUserIds, 'allowedUserIds') ?? [];
    if (idler.length && !ozel) throw gecersiz('allowedUserIds yalnız private: true ile kullanılır.');
    if (topic !== undefined && !KONULU_TURLER.has(type)) throw gecersiz('Bu kanal türünde topic kullanılamaz.');
    const parent = await kategoriDogrula(guild, girdi.parentId);
    if (parent && type === ChannelType.GuildCategory) throw gecersiz('Kategori başka kategorinin içine konamaz.');
    const bot = await izinIste(guild, ozel ? OZEL_KANAL_IZINLERI : { ManageChannels: P.ManageChannels });
    if (idler.length) await uyeleriDogrula(guild, idler);
    const kanal = await guild.channels.create(temizle({
      name, type, topic, parent: parent ?? undefined,
      permissionOverwrites: ozel ? ozelIzinler(guild, bot, idler) : undefined, reason: sebep(ctx)
    }));
    return kanalOzeti(kanal);
  });
}

export function kanalDuzenle(guild, channelId, girdi, ctx) {
  return denetimli('kanal_duzenle', guild, channelId, ctx, async () => {
    const kanal = await kanalBul(guild, channelId);
    const degisen = degisiklikIste({
      name: girdi.name === undefined ? undefined : metin(girdi.name, 'name', 100, { zorunlu: true }),
      topic: girdi.topic === null ? null : metin(girdi.topic, 'topic', 1024),
      parent: await kategoriDogrula(guild, girdi.parentId),
      position: tamsayi(girdi.position, 'position', 0, 500),
      rateLimitPerUser: tamsayi(girdi.rateLimitPerUser, 'rateLimitPerUser', 0, 21600)
    });
    if (degisen.topic !== undefined && !KONULU_TURLER.has(kanal.type)) throw gecersiz('Bu kanal türünde topic kullanılamaz.');
    if (degisen.parent && kanal.type === ChannelType.GuildCategory) throw gecersiz('Kategori başka kategorinin içine konamaz.');
    await izinIste(guild, { ManageChannels: P.ManageChannels });
    return kanalOzeti(await kanal.edit({ ...degisen, reason: sebep(ctx) }));
  });
}

export function kanalSil(guild, channelId, girdi, ctx) {
  return denetimli('kanal_sil', guild, channelId, ctx, async () => {
    const kanal = await kanalBul(guild, channelId);
    if (girdi.confirmName !== kanal.name) throw new LunaxHata(400, 'onay_uyusmadi', 'confirmName kanal adıyla birebir aynı olmalı.');
    const neden = metin(girdi.reason, 'reason', 300);
    await izinIste(guild, { ManageChannels: P.ManageChannels });
    await kanal.delete(sebep(ctx, neden));
    if (sunucuAyarGetir(guild.id)?.lunaxKanalId === kanal.id) sunucuAyarGuncelle(guild.id, { lunaxKanalId: null });
    return { id: kanal.id, name: kanal.name };
  });
}

// ---------------------------------------------------------------- Roller

export function rolOlustur(guild, girdi, ctx) {
  return denetimli('rol_olustur', guild, undefined, ctx, async () => {
    const name = metin(girdi.name, 'name', 100, { zorunlu: true });
    const primaryColor = renk(girdi.color);
    const secenek = temizle({
      name, colors: primaryColor === undefined ? undefined : { primaryColor },
      hoist: mantik(girdi.hoist, 'hoist'), mentionable: mantik(girdi.mentionable, 'mentionable'),
      reason: sebep(ctx, metin(girdi.reason, 'reason', 300))
    });
    await izinIste(guild, { ManageRoles: P.ManageRoles });
    // İzinsiz açılır; verilmezse Discord @everyone izinlerini kopyalar.
    return rolOzeti(await guild.roles.create({ ...secenek, permissions: [] }));
  });
}

export function rolDuzenle(guild, roleId, girdi, ctx) {
  return denetimli('rol_duzenle', guild, roleId, ctx, async () => {
    const primaryColor = renk(girdi.color);
    const degisen = degisiklikIste({
      name: girdi.name === undefined ? undefined : metin(girdi.name, 'name', 100, { zorunlu: true }),
      colors: primaryColor === undefined ? undefined : { primaryColor },
      hoist: mantik(girdi.hoist, 'hoist'), mentionable: mantik(girdi.mentionable, 'mentionable'),
      position: tamsayi(girdi.position, 'position', 1, 250)
    });
    const rol = await rolBul(guild, roleId, ctx);
    const bot = await izinIste(guild, { ManageRoles: P.ManageRoles });
    if (degisen.position >= bot.roles.highest.position) throw new LunaxHata(403, 'rol_ustte', 'Rol botun rolünün üstüne taşınamaz.');
    return rolOzeti(await rol.edit({ ...degisen, reason: sebep(ctx) }));
  });
}

export function rolSil(guild, roleId, girdi, ctx) {
  return denetimli('rol_sil', guild, roleId, ctx, async () => {
    const rol = await rolBul(guild, roleId, ctx);
    if (girdi.confirmName !== rol.name) throw new LunaxHata(400, 'onay_uyusmadi', 'confirmName rol adıyla birebir aynı olmalı.');
    const neden = metin(girdi.reason, 'reason', 300);
    await izinIste(guild, { ManageRoles: P.ManageRoles });
    await rol.delete(sebep(ctx, neden));
    return { id: rol.id, name: rol.name };
  });
}

export function uyeRolDegistir(guild, userId, girdi, ctx) {
  return denetimli('uye_rol', guild, `${userId}:${girdi.roleId ?? ''}:${girdi.action ?? ''}`.slice(0, 100), ctx, async () => {
    kimlik(userId, 'userId');
    if (!['add', 'remove'].includes(girdi.action)) throw gecersiz('action "add" veya "remove" olmalı.');
    const neden = metin(girdi.reason, 'reason', 300);
    const rol = await rolBul(guild, girdi.roleId, ctx);
    await izinIste(guild, { ManageRoles: P.ManageRoles });
    const uye = await guild.members.fetch(userId);
    if (!uye) throw new LunaxHata(404, 'uye_yok', 'Üye bulunamadı.');
    await uye.roles[girdi.action](rol.id, sebep(ctx, neden));
    return { userId, roleId: rol.id, roleName: rol.name, action: girdi.action };
  });
}

// ---------------------------------------------------------------- Mesajlar

function httpsAdresi(x, alan) {
  if (x === undefined) return undefined;
  metin(x, alan, 2000);
  let adres;
  try { adres = new URL(x); } catch { throw gecersiz(`${alan} geçerli bir adres olmalı.`); }
  if (adres.protocol !== 'https:') throw gecersiz(`${alan} https:// ile başlamalı.`);
  return adres.href;
}

/** Yalnız bilinen embed alanlarını geçirir. */
function embedDogrula(e) {
  if (e === undefined) return undefined;
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw gecersiz('embed nesne olmalı.');
  const alanlar = e.fields ?? [];
  if (!Array.isArray(alanlar) || alanlar.length > 25) throw gecersiz('embed.fields en fazla 25 öğeli dizi olmalı.');
  const gorsel = (x, alan) => {
    const url = httpsAdresi(typeof x === 'object' && x ? x.url : x, alan);
    return url && { url };
  };
  const altMetin = metin(typeof e.footer === 'object' && e.footer ? e.footer.text : e.footer, 'embed.footer', 2048);
  const sonuc = temizle({
    title: metin(e.title, 'embed.title', 256), description: metin(e.description, 'embed.description', 4096),
    url: httpsAdresi(e.url, 'embed.url'), color: renk(e.color, 'embed.color') ?? LUNAX_RENK,
    footer: altMetin ? { text: altMetin } : undefined,
    image: gorsel(e.image, 'embed.image'), thumbnail: gorsel(e.thumbnail, 'embed.thumbnail'),
    fields: alanlar.length ? alanlar.map(f => ({
      name: metin(f?.name, 'embed.fields.name', 256, { zorunlu: true }),
      value: metin(f?.value, 'embed.fields.value', 1024, { zorunlu: true }),
      inline: mantik(f.inline, 'embed.fields.inline') ?? false
    })) : undefined
  });
  if (!sonuc.title && !sonuc.description && !sonuc.fields && !sonuc.image) throw gecersiz('embed boş olamaz.');
  const toplam = [sonuc.title, sonuc.description, altMetin, ...(sonuc.fields ?? []).flatMap(f => [f.name, f.value])]
    .reduce((t, s) => t + (s?.length ?? 0), 0);
  if (toplam > 6000) throw gecersiz('embed toplamı en fazla 6000 karakter olabilir.');
  return sonuc;
}

export function mesajGonder(guild, girdi, ctx) {
  return denetimli('mesaj_gonder', guild, typeof girdi.channelId === 'string' ? girdi.channelId.slice(0, 30) : undefined, ctx, async () => {
    const content = metin(girdi.content, 'content', 2000);
    const embed = embedDogrula(girdi.embed);
    const sabitle = mantik(girdi.pin, 'pin') ?? false;
    if (!content?.trim() && !embed) throw gecersiz('content veya embed gerekli.');
    const kanal = await kanalBul(guild, girdi.channelId);
    if (!kanal.isTextBased() || typeof kanal.send !== 'function') throw gecersiz('Bu kanala mesaj gönderilemez.');
    if (sabitle) await izinIste(guild, { PinMessages: PIN_IZNI });
    const mesaj = await kanal.send(temizle({
      content: content?.trim() ? content : undefined, embeds: embed ? [embed] : undefined, allowedMentions: { parse: [] }
    }));
    // Mesaj gittiyse sabitleme hatası isteği düşürmez; tekrar deneme çift mesaj üretirdi.
    let pinned = false;
    if (sabitle) pinned = await sabitleDene(mesaj);
    return { id: mesaj.id, channelId: kanal.id, pinned };
  });
}

async function sabitleDene(mesaj) {
  try {
    await mesaj.pin('Lunax');
    return true;
  } catch (err) {
    console.warn('[Lunax] Mesaj sabitlenemedi:', err?.code ?? err?.message);
    return false;
  }
}

// ---------------------------------------------------------------- Özel #lunax kanalı

export function lunaxRehberEmbed() {
  return torimonEmbed({
    renk: LUNAX_RENK,
    baslik: 'Lunax yönetim kanalı',
    aciklama: 'Bu kanalda yalnız sunucu sahibi ve izin listesindeki kişiler emir verebilir. Administrator izni tek başına yetmez.',
    alanlar: [
      { name: 'Hızlı komutlar', value: '`yardım` · `kanallar` · `roller` · `yapı` · `torimon önizle`' },
      { name: 'Doğal emir örnekleri', value: '• duyurular adında bir metin kanalı aç\n• Beta Tester rolünün rengini #ff2a54 yap\n• eski-sohbet kanalını sil' },
      { name: 'Silme onayı', value: 'Kanal ve rol silme, 60 saniye geçerli bir onay düğmesi ister. Düğmeye yalnız emri veren basabilir.' },
      { name: 'Sınırlar', value: 'Yalnız Discord sunucu yönetimi yapılır. Bilgisayar, dosya, kod ve şifre istekleri reddedilir.' }
    ],
    altMetin: LUNAX_ALT_METIN
  });
}

const kuyruklar = new Map();
/** Aynı sunucudaki kanal eşitlemelerini sıraya koyar; eş zamanlı iki istek iki kanal açamaz. */
function sirayla(guildId, is) {
  const sonraki = (kuyruklar.get(guildId) ?? Promise.resolve()).then(is);
  const bitis = sonraki.catch(() => null).then(() => { if (kuyruklar.get(guildId) === bitis) kuyruklar.delete(guildId); });
  kuyruklar.set(guildId, bitis);
  return sonraki;
}

/** Kayıtlı kanalı, yoksa daha önce açılmış ve hâlâ @everyone'a kapalı aynı adlı kanalı bulur. */
async function lunaxKanaliniBul(guild, ad) {
  await guild.channels.fetch();
  const kayitli = guild.channels.cache.get(sunucuAyarGetir(guild.id)?.lunaxKanalId);
  if (kayitli) return kayitli;
  return [...guild.channels.cache.values()].find(k => k.type === ChannelType.GuildText && k.name === ad
    && (BigInt(k.permissionOverwrites.cache.get(guild.id)?.deny.bitfield ?? 0n) & P.ViewChannel) === P.ViewChannel);
}

/**
 * `#lunax` kanalını açar veya izinlerini listeyle eşitler.
 * `mode` verilmezse `set`; `allowedUserIds` verilmezse mevcut liste korunur.
 * `olustur: false` kanal yoksa yalnız listeyi günceller.
 */
export function lunaxKanaliEsitle(guild, girdi = {}, ctx, { olustur = true } = {}) {
  return denetimli('lunax_kanali', guild, undefined, ctx, () => sirayla(guild.id, async () => {
    const istenenAd = girdi.name === undefined ? undefined : metin(girdi.name, 'name', 100, { zorunlu: true });
    const mode = girdi.mode ?? 'set';
    if (!['set', 'add', 'remove'].includes(mode)) throw gecersiz('mode "set", "add" veya "remove" olmalı.');
    const verilen = kimlikListesi(girdi.allowedUserIds, 'allowedUserIds');
    if (!verilen && girdi.mode !== undefined) throw gecersiz('mode kullanmak için allowedUserIds gerekli.');

    const eski = sunucuAyarGetir(guild.id)?.lunaxYetkiliIds ?? [];
    let liste = eski;
    if (verilen && mode === 'set') liste = verilen;
    if (verilen && mode === 'add') liste = [...new Set([...eski, ...verilen])];
    if (verilen && mode === 'remove') liste = eski.filter(id => !verilen.includes(id));
    liste = liste.filter(id => id !== guild.ownerId);
    if (liste.length > MAKS_YETKILI) throw gecersiz(`En fazla ${MAKS_YETKILI} yetkili olabilir.`);
    await uyeleriDogrula(guild, liste.filter(id => !eski.includes(id)));

    // Yetki geri alma hemen geçerli olur: Discord izinleri yazılamasa bile kişi artık emir veremez.
    const kalan = eski.filter(id => liste.includes(id));
    if (kalan.length !== eski.length) sunucuAyarGuncelle(guild.id, { lunaxYetkiliIds: kalan });

    let kanal = await lunaxKanaliniBul(guild, istenenAd ?? VARSAYILAN_KANAL_ADI);
    if (!kanal && !olustur) {
      sunucuAyarGuncelle(guild.id, { lunaxYetkiliIds: liste });
      return { id: null, name: null, created: false, allowedUserIds: liste };
    }
    const bot = await izinIste(guild, OZEL_KANAL_IZINLERI);
    const permissionOverwrites = ozelIzinler(guild, bot, liste);
    const created = !kanal;
    if (created) {
      kanal = await guild.channels.create({
        name: istenenAd ?? VARSAYILAN_KANAL_ADI, type: ChannelType.GuildText,
        topic: 'Lunax özel yönetim kanalı', permissionOverwrites, reason: sebep(ctx)
      });
    } else {
      await kanal.permissionOverwrites.set(permissionOverwrites, sebep(ctx));
      if (istenenAd && istenenAd !== kanal.name) kanal = await kanal.edit({ name: istenenAd, reason: sebep(ctx) });
    }
    sunucuAyarGuncelle(guild.id, { lunaxKanalId: kanal.id, lunaxYetkiliIds: liste });

    let guidePinned;
    if (created) {
      try {
        guidePinned = await sabitleDene(await kanal.send({ embeds: [lunaxRehberEmbed()], allowedMentions: { parse: [] } }));
      } catch (err) {
        guidePinned = false;
        console.warn('[Lunax] Rehber gönderilemedi:', err?.code ?? err?.message);
      }
    }
    return temizle({ id: kanal.id, name: kanal.name, created, allowedUserIds: liste, guidePinned });
  }));
}

// ---------------------------------------------------------------- Torimon kurulumu

/** Varsayılan yalnız önizlemedir; gerçek kurulum için açıkça `dryRun: false` gerekir. */
export function torimonKurulumu(guild, girdi = {}, ctx) {
  const dryRun = girdi.dryRun ?? true;
  return denetimli(dryRun === false ? 'torimon_kur' : 'torimon_onizle', guild, undefined, ctx, async () => {
    mantik(dryRun, 'dryRun');
    if (dryRun) {
      const d = await torimonDurumunuCikar(guild);
      return {
        dryRun: true, locked: d.kilit, missingPermissions: d.eksikIzinler, pinPermission: d.pinIzni, community: d.topluluk,
        roles: { create: d.rolYeni, existing: d.rolVar },
        categories: { create: d.kategoriYeni, existing: d.kategoriVar },
        channels: { create: d.kanalYeni, existing: d.kanalVar }
      };
    }
    await guild.channels.fetch();
    const kilit = kageKilidi(guild, sunucuAyarGetir(guild.id) ?? {});
    if (kilit) throw new LunaxHata(409, 'kurulum_kilitli', kilit);
    await izinIste(guild, {
      ManageRoles: P.ManageRoles, ManageChannels: P.ManageChannels, ViewChannel: P.ViewChannel,
      SendMessages: P.SendMessages, ReadMessageHistory: P.ReadMessageHistory, EmbedLinks: P.EmbedLinks
    });
    const { rapor, saglik } = await torimonMimarisiInsaEt(guild, {});
    return { dryRun: false, report: rapor, health: saglik };
  });
}
