import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags } from 'discord.js';
import { torimonEmbed } from '../config/torimonTema.js';
import { akilliAiUret } from './aiRouterServisi.js';
import {
  denetimLogla, hatayiCevir, kanalDuzenle, kanalOlustur, kanalSil, kimlikMi, LUNAX_RENK, LunaxHata, lunaxRehberEmbed,
  lunaxYetkiliMi, mesajGonder, rolDuzenle, rolOlustur, rolSil, sunucuYapisiGetir, torimonKurulumu, uyeRolDegistir
} from './lunaxEylemServisi.js';

/**
 * Özel `#lunax` kanalı: yetkili kişinin yazdığı Discord yönetim emirlerini yürütür.
 * Yapay zeka yalnız aşağıdaki ARACLAR listesinden tek bir araç seçebilir; adları kod çözer, kod doğrular.
 */

const ONAY_ONEKI = 'lunax_onay:';
const ONAY_SURESI = 60_000;
const MAKS_EMIR = 1500;
const SESSIZ = { parse: [], repliedUser: false };

const kart = (baslik, aciklama) => torimonEmbed({
  renk: LUNAX_RENK, baslik, aciklama: String(aciklama).slice(0, 4000), altMetin: 'Lunax Red Moon'
});
const guvenli = ad => String(ad).replace(/[`\n]/g, ' ').slice(0, 100);
const yanitla = (message, embed, components) => message.reply({
  embeds: [embed], ...(components && { components }), allowedMentions: SESSIZ
});

// ---------------------------------------------------------------- Kapsam dışı istekler

/** Yapay zekaya hiç gönderilmeden reddedilen, Discord yönetimiyle ilgisiz istekler. */
const KAPSAM_DISI = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[
  'shell', 'bash', 'powershell', 'cmd\\.exe', 'sudo', 'ssh', 'rm\\s+-rf', 'npm\\s+\\w+', 'git\\s+(?:pull|push|clone|reset)',
  'terminal(?:de|i|den)?\\s+(?:komut|çalıştır|aç)\\p{L}*', 'komut\\s+satırı\\p{L}*', 'process\\.env', 'eval\\s*\\(',
  '(?:bot|discord|api|admin|lunax)\\s*token\\p{L}*', 'api\\s*(?:key|anahtar)\\p{L}*',
  '(?:kod|script|betik)\\p{L}*\\s+(?:yaz|çalıştır|değiştir|düzenle)\\p{L}*',
  'dosya\\p{L}*\\s+(?:oku|yaz|sil|aç|göster|indir|listele)\\p{L}*', 'bilgisayar\\p{L}*\\s+(?:aç|kapat|yeniden)\\p{L}*'
].join('|')})(?![\\p{L}\\p{N}])|\\.env(?![\\p{L}\\p{N}])`, 'iu');

const RED_METNI = 'Burada yalnız Discord sunucu yönetimi yapabilirim. Bilgisayar, dosya, kod ve şifre isteklerini yerine getirmem.';

// ---------------------------------------------------------------- Araçlar

function adiCoz(ogeler, metin, tur) {
  const ham = String(metin).trim();
  const id = ham.match(/^<(?:#|@&)(\d{17,20})>$/)?.[1] ?? (kimlikMi(ham) ? ham : null);
  if (id) {
    const oge = ogeler.find(o => o.id === id);
    if (oge) return oge;
  }
  const sade = s => s.replace(/^[#@]/, '').trim().toLocaleLowerCase('tr');
  const bulunan = ogeler.filter(o => sade(o.name) === sade(ham));
  if (!bulunan.length) throw new LunaxHata(404, 'hedef_yok', `"${guvenli(ham)}" adında bir ${tur} bulamadım.`);
  if (bulunan.length > 1) throw new LunaxHata(409, 'hedef_belirsiz', `"${guvenli(ham)}" adında birden fazla ${tur} var. Etiketle veya kimliğini yaz.`);
  return bulunan[0];
}

async function kanalCoz(guild, metin, tur = 'kanal') {
  await guild.channels.fetch();
  const hepsi = [...guild.channels.cache.values()];
  return adiCoz(tur === 'kategori' ? hepsi.filter(k => k.type === ChannelType.GuildCategory) : hepsi, metin, tur);
}
async function rolCoz(guild, metin) {
  await guild.roles.fetch();
  return adiCoz([...guild.roles.cache.values()], metin, 'rol');
}
const kategoriKimligi = async (guild, ad) => (ad === undefined ? undefined : (await kanalCoz(guild, ad, 'kategori')).id);
function uyeKimligi(metin) {
  const id = String(metin).match(/^<@!?(\d{17,20})>$/)?.[1] ?? metin;
  if (!kimlikMi(id)) throw new LunaxHata(400, 'uye_gerekli', 'Üyeyi etiketle veya kimliğini yaz.');
  return id;
}

/** Her araç: izinli alanlar ve türleri (`!` zorunlu), çalıştırıcı. Listede olmayan araç veya alan reddedilir. */
const ARACLAR = {
  kanal_olustur: {
    alanlar: { ad: 'string!', tur: 'string', kategori: 'string', konu: 'string', ozel: 'boolean' },
    async calistir(guild, a, ctx) {
      const k = await kanalOlustur(guild, {
        name: a.ad, type: a.tur, topic: a.konu, private: a.ozel, parentId: await kategoriKimligi(guild, a.kategori)
      }, ctx);
      return `<#${k.id}> açıldı.`;
    }
  },
  kanal_duzenle: {
    alanlar: { kanal: 'string!', yeni_ad: 'string', konu: 'string', kategori: 'string', sira: 'number', yavas_mod_saniye: 'number' },
    async calistir(guild, a, ctx) {
      const hedef = await kanalCoz(guild, a.kanal);
      const k = await kanalDuzenle(guild, hedef.id, {
        name: a.yeni_ad, topic: a.konu, parentId: await kategoriKimligi(guild, a.kategori),
        position: a.sira, rateLimitPerUser: a.yavas_mod_saniye
      }, ctx);
      return `<#${k.id}> güncellendi.`;
    }
  },
  kanal_sil: { alanlar: { kanal: 'string!' }, yikici: true, coz: (guild, a) => kanalCoz(guild, a.kanal), sil: kanalSil, tur: 'kanal' },
  rol_olustur: {
    alanlar: { ad: 'string!', renk: 'string', ayri_goster: 'boolean', etiketlenebilir: 'boolean' },
    async calistir(guild, a, ctx) {
      const r = await rolOlustur(guild, { name: a.ad, color: a.renk, hoist: a.ayri_goster, mentionable: a.etiketlenebilir }, ctx);
      return `<@&${r.id}> rolü açıldı.`;
    }
  },
  rol_duzenle: {
    alanlar: { rol: 'string!', yeni_ad: 'string', renk: 'string', ayri_goster: 'boolean', etiketlenebilir: 'boolean', sira: 'number' },
    async calistir(guild, a, ctx) {
      const hedef = await rolCoz(guild, a.rol);
      const r = await rolDuzenle(guild, hedef.id, {
        name: a.yeni_ad, color: a.renk, hoist: a.ayri_goster, mentionable: a.etiketlenebilir, position: a.sira
      }, ctx);
      return `<@&${r.id}> rolü güncellendi.`;
    }
  },
  rol_sil: { alanlar: { rol: 'string!' }, yikici: true, coz: (guild, a) => rolCoz(guild, a.rol), sil: rolSil, tur: 'rol' },
  uye_rol: {
    alanlar: { uye: 'string!', rol: 'string!', islem: 'string!' },
    async calistir(guild, a, ctx) {
      const action = { ver: 'add', al: 'remove' }[a.islem];
      const hedef = await rolCoz(guild, a.rol);
      const s = await uyeRolDegistir(guild, uyeKimligi(a.uye), { roleId: hedef.id, action }, ctx);
      return `<@${s.userId}> üyesi${action === 'add' ? 'ne' : 'nden'} <@&${s.roleId}> rolü ${action === 'add' ? 'verildi' : 'alındı'}.`;
    }
  },
  mesaj_gonder: {
    alanlar: { kanal: 'string!', metin: 'string', baslik: 'string', aciklama: 'string', sabitle: 'boolean' },
    async calistir(guild, a, ctx) {
      const hedef = await kanalCoz(guild, a.kanal);
      const embed = a.baslik || a.aciklama ? { title: a.baslik, description: a.aciklama } : undefined;
      const m = await mesajGonder(guild, { channelId: hedef.id, content: a.metin, embed, pin: a.sabitle }, ctx);
      const pinNotu = a.sabitle ? (m.pinned ? ' ve sabitlendi' : ', ancak sabitlenemedi') : '';
      return `Mesaj <#${m.channelId}> kanalına gönderildi${pinNotu}.`;
    }
  },
  yapi: { alanlar: {}, calistir: guild => yapiMetni(guild) },
  torimon_onizle: { alanlar: {}, calistir: (guild, _a, ctx) => torimonMetni(guild, ctx) }
};

const SISTEM = `Sen bir Discord sunucu yönetim emri ayrıştırıcısısın. Türkçe emri TEK bir JSON nesnesine çevir, başka hiçbir şey yazma.
Biçim: {"arac":"<ad>","girdi":{...}}
Araçlar ve alanları (! zorunlu, yalnız emirde geçen alanları yaz):
${Object.entries(ARACLAR).map(([ad, t]) => `- ${ad}: ${Object.entries(t.alanlar).map(([a, tur]) => `${a} (${tur})`).join(', ') || 'alan yok'}`).join('\n')}
Kurallar:
- kanal_olustur.tur: text, voice, category, announcement veya forum. uye_rol.islem: "ver" veya "al". renk: "#rrggbb".
- Kanal, rol ve üye adlarını veya etiketlerini emirde yazıldığı gibi aktar, tahmin etme.
- Emir belirsizse, birden fazla işlem istiyorsa, Discord sunucu yönetimi değilse ya da dosya, kod, bilgisayar veya şifre istiyorsa: {"arac":"red","girdi":{}}`;

/** Model çıktısını sıkı doğrular. Bilinmeyen araç, fazla alan veya yanlış tür kabul edilmez. */
function aracCagrisiCoz(ham) {
  const govde = String(ham ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let cagri;
  try { cagri = JSON.parse(govde); } catch { return null; }
  if (!cagri || typeof cagri !== 'object' || Array.isArray(cagri)) return null;
  if (cagri.arac === 'red') return { arac: 'red' };
  if (typeof cagri.arac !== 'string' || !Object.hasOwn(ARACLAR, cagri.arac)) return null;
  const { alanlar } = ARACLAR[cagri.arac];
  const ham2 = cagri.girdi ?? {};
  if (typeof ham2 !== 'object' || Array.isArray(ham2)) return null;
  const girdi = Object.fromEntries(Object.entries(ham2).filter(([, v]) => v !== null));
  for (const [ad, deger] of Object.entries(girdi)) {
    if (!Object.hasOwn(alanlar, ad) || typeof deger !== alanlar[ad].replace('!', '')) return null;
  }
  if (Object.entries(alanlar).some(([ad, tur]) => tur.endsWith('!') && girdi[ad] === undefined)) return null;
  if (cagri.arac === 'uye_rol' && !['ver', 'al'].includes(girdi.islem)) return null;
  return { arac: cagri.arac, girdi };
}

async function emriAyristir(emir, userId) {
  const { metin } = await akilliAiUret({
    prompt: emir, system: SISTEM, userId, userName: 'Yetkili',
    // Özel bağlam zinciri herkese açık sağlayıcıya düşmez; ham sistem Kage kişiliğini ve ortak hafızayı katmaz.
    gorevTipi: 'ozel_baglam', sistemKaynagi: 'ham',
    ogrenilenIsle: (_u, _n, ham) => ({ temizMetin: ham, ogrenilenler: [] })
  });
  return aracCagrisiCoz(metin);
}

// ---------------------------------------------------------------- Hızlı komutlar

/** Discord sınırına sığmayan satırları sessizce kesmez, kaç satırın kaldığını yazar. */
function satirlar(liste, sinir = 1800) {
  const secilen = [];
  let boy = 0;
  for (const s of liste) {
    if (boy + s.length > sinir) return `${secilen.join('\n')}\n… ve ${liste.length - secilen.length} satır daha`;
    secilen.push(s);
    boy += s.length + 1;
  }
  return secilen.join('\n') || 'Yok';
}

function kanalSatirlari(kanallar) {
  const satir = k => `${{ voice: '🔊', category: '📁', forum: '💬', announcement: '📣' }[k.type] ?? '#'} ${guvenli(k.name)} \`${k.id}\``;
  const kategoriler = kanallar.filter(k => k.type === 'category');
  const bagsiz = kanallar.filter(k => k.type !== 'category' && !kategoriler.some(c => c.id === k.parentId));
  return [...bagsiz.map(satir), ...kategoriler.flatMap(c => [satir(c), ...kanallar.filter(k => k.parentId === c.id).map(k => `  ${satir(k)}`)])];
}
const rolSatirlari = roller => roller.map(r => `• ${guvenli(r.name)} \`${r.id}\``);

async function yapiMetni(guild) {
  const y = await sunucuYapisiGetir(guild);
  return `**Kanallar (${y.channels.length})**\n${satirlar(kanalSatirlari(y.channels))}\n\n**Roller (${y.roles.length})**\n${satirlar(rolSatirlari(y.roles))}`;
}

async function torimonMetni(guild, ctx) {
  const d = await torimonKurulumu(guild, { dryRun: true }, ctx);
  const eksik = [...d.roles.create, ...d.categories.create, ...d.channels.create];
  return [
    d.locked && `⚠️ ${d.locked}`,
    d.missingPermissions.length && `⚠️ Botta eksik izin: ${d.missingPermissions.join(', ')}`,
    `**Açılacaklar (${eksik.length})**\n${satirlar(eksik.map(x => `• ${guvenli(x)}`))}`,
    'Bu yalnız önizleme, hiçbir şey değişmedi. Kurmak için `/torimon-kurulum` kullan.'
  ].filter(Boolean).join('\n\n');
}

const HIZLI = {
  'yardım': async () => lunaxRehberEmbed(),
  kanallar: async guild => {
    const { channels } = await sunucuYapisiGetir(guild);
    return kart(`Kanallar (${channels.length})`, satirlar(kanalSatirlari(channels), 3800));
  },
  roller: async guild => {
    const { roles } = await sunucuYapisiGetir(guild);
    return kart(`Roller (${roles.length})`, satirlar(rolSatirlari(roles), 3800));
  },
  'yapı': async guild => kart('Sunucu yapısı', await yapiMetni(guild)),
  'torimon önizle': async (guild, ctx) => kart('Torimon önizleme', await torimonMetni(guild, ctx))
};
const ES_ANLAM = { yardim: 'yardım', yapi: 'yapı', 'torimon onizle': 'torimon önizle' };

// ---------------------------------------------------------------- Silme onayı

const bekleyenler = new Map();

async function silmeOnayiIste(message, arac, girdi) {
  const { guild } = message;
  const tanim = ARACLAR[arac];
  const hedef = await tanim.coz(guild, girdi);
  const id = crypto.randomBytes(6).toString('hex');
  const kayit = {
    arac, guildId: guild.id, userId: message.author.id, hedefId: hedef.id, hedefAd: hedef.name, bitis: Date.now() + ONAY_SURESI
  };
  bekleyenler.set(id, kayit);

  const satir = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${ONAY_ONEKI}${id}:evet`).setLabel('Evet, Sil').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`${ONAY_ONEKI}${id}:iptal`).setLabel('İptal').setStyle(ButtonStyle.Secondary)
  );
  try {
    const mesaj = await yanitla(message, kart(
      `${tanim.tur === 'kanal' ? 'Kanal' : 'Rol'} silinsin mi?`,
      `**${guvenli(hedef.name)}** (\`${hedef.id}\`) kalıcı olarak silinecek. Bu işlem geri alınamaz.\n\nOnay 60 saniye geçerli.`
    ), [satir]);
    setTimeout(() => {
      if (bekleyenler.delete(id)) mesaj?.edit?.({ embeds: [kart('Süre doldu', 'Hiçbir şey silinmedi.')], components: [] })?.catch(() => null);
    }, ONAY_SURESI).unref();
  } catch (err) {
    bekleyenler.delete(id);
    throw err;
  }
  denetimLogla({ kaynak: 'kanal', aktorId: message.author.id, guildId: guild.id, eylem: arac, hedef: hedef.id, sonuc: 'onay_bekliyor' });
}

export function lunaxOnayButonuMu(customId) {
  return typeof customId === 'string' && customId.startsWith(ONAY_ONEKI);
}

export async function lunaxOnayButonunuIsle(interaction) {
  const [id, secim] = interaction.customId.slice(ONAY_ONEKI.length).split(':');
  const gizli = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const kayit = bekleyenler.get(id);

  if (!kayit || kayit.guildId !== interaction.guild?.id || Date.now() > kayit.bitis) {
    bekleyenler.delete(id);
    return gizli('Bu onayın süresi doldu. Emri yeniden yaz.');
  }
  const kayitla = (sonuc, hata) => denetimLogla({
    kaynak: 'kanal', aktorId: interaction.user.id, guildId: kayit.guildId, eylem: kayit.arac, hedef: kayit.hedefId, sonuc, hata
  });
  if (interaction.user.id !== kayit.userId) {
    kayitla('reddedildi', 'baska_kullanici');
    return gizli('Bu onay sana ait değil.');
  }
  // Çift tıklama ikinci kez çalıştırmasın diye beklemeden önce silinir.
  bekleyenler.delete(id);
  // Yetki, emir ile tıklama arasında geri alınmış olabilir.
  if (!lunaxYetkiliMi(interaction.user.id, interaction.guild)) {
    kayitla('reddedildi', 'yetkisiz');
    return gizli('Artık bu kanalda yetkin yok.');
  }

  await interaction.deferUpdate();
  // Kanalın kendisi silinmişse kart da gitmiştir; düzenleme hatası önemsizdir.
  const guncelle = (baslik, aciklama) => interaction.editReply({ embeds: [kart(baslik, aciklama)], components: [] }).catch(() => null);
  if (secim !== 'evet') {
    kayitla('iptal');
    return guncelle('İptal edildi', 'Hiçbir şey silinmedi.');
  }
  try {
    // Ad onaydan sonra değiştiyse servis `confirmName` uyuşmazlığıyla durur.
    await ARACLAR[kayit.arac].sil(interaction.guild, kayit.hedefId, { confirmName: kayit.hedefAd }, { kaynak: 'kanal', aktorId: interaction.user.id });
    return guncelle('Silindi', `**${guvenli(kayit.hedefAd)}** silindi.`);
  } catch (err) {
    return guncelle('Silinemedi', hatayiCevir(err).message);
  }
}

// ---------------------------------------------------------------- Mesaj girişi

/** messageCreate yalnız kayıtlı `#lunax` kanalındaki insan mesajları için çağırır. */
export async function lunaxKanalMesajiIsle(message) {
  const { guild } = message;
  const ctx = { kaynak: 'kanal', aktorId: message.author.id };
  const kayitla = (eylem, sonuc, hata) => denetimLogla({ ...ctx, guildId: guild.id, eylem, hedef: message.id, sonuc, hata });
  try {
    if (!lunaxYetkiliMi(message.author.id, guild)) {
      kayitla('emir', 'reddedildi', 'yetkisiz');
      await yanitla(message, kart('Yetkin yok', 'Bu kanalda yalnız sunucu sahibi ve izin listesindeki kişiler emir verebilir.'));
      return;
    }
    const emir = String(message.content ?? '').trim();
    if (!emir) return;

    const sade = emir.toLocaleLowerCase('tr').replace(/\s+/g, ' ');
    const anahtar = ES_ANLAM[sade] ?? sade;
    if (Object.hasOwn(HIZLI, anahtar)) {
      await yanitla(message, await HIZLI[anahtar](guild, ctx));
      return;
    }
    if (KAPSAM_DISI.test(emir)) {
      kayitla('emir', 'reddedildi', 'kapsam_disi');
      await yanitla(message, kart('Bunu yapamam', RED_METNI));
      return;
    }
    if (emir.length > MAKS_EMIR) {
      await yanitla(message, kart('Emir çok uzun', `Emir en fazla ${MAKS_EMIR} karakter olabilir.`));
      return;
    }

    await message.channel.sendTyping?.()?.catch(() => null);
    let cagri;
    try {
      cagri = await emriAyristir(emir, message.author.id);
    } catch (err) {
      console.error('[Lunax] Yapay zeka yanıt vermedi:', err?.message);
      kayitla('emir', 'hata', 'yapay_zeka_yok');
      await yanitla(message, kart('Şu an anlayamıyorum', 'Yapay zeka yanıt vermedi. Biraz sonra dene veya `yardım` yaz.'));
      return;
    }
    if (!cagri) {
      kayitla('emir', 'reddedildi', 'gecersiz_arac_cagrisi');
      await yanitla(message, kart('Emri anlayamadım', 'Tek bir işlemi açıkça yaz. Örnekler için `yardım` yaz.'));
      return;
    }
    if (cagri.arac === 'red') {
      kayitla('emir', 'reddedildi', 'kapsam_disi_veya_belirsiz');
      await yanitla(message, kart('Bunu yapamam', `${RED_METNI}\nİsteğin bir Discord işlemiyse tek işlem olarak daha açık yaz.`));
      return;
    }
    if (ARACLAR[cagri.arac].yikici) {
      await silmeOnayiIste(message, cagri.arac, cagri.girdi);
      return;
    }
    await yanitla(message, kart('Tamam', await ARACLAR[cagri.arac].calistir(guild, cagri.girdi, ctx)));
  } catch (err) {
    if (!(err instanceof LunaxHata)) console.error('[Lunax] Kanal emri hatası:', err?.code ?? '', err?.message);
    const hata = hatayiCevir(err);
    if (!hata.denetlendi) kayitla('emir', 'hata', `${hata.kod}: ${hata.message}`);
    await yanitla(message, kart('Olmadı', hata.message)).catch(() => null);
  }
}
