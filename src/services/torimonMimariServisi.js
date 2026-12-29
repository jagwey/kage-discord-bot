import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelFlags, ChannelType,
  ForumLayoutType, PermissionFlagsBits, SortOrderType
} from 'discord.js';
import { TORIMON_TEMA, TORIMON_VARSAYILAN_LINKLER, torimonEmbed } from '../config/torimonTema.js';
import { anahtarla } from './sunucuMimarisiServisi.js';
import { sunucuAyarGetir, sunucuAyarGuncelle } from './veritabaniServisi.js';

const P = PermissionFlagsBits;
/** Discord 23 Şubat 2026'da sabitleme yetkisini ManageMessages'tan ayırdı. Eski sabit tablolarında bulunmayabilir. */
export const PIN_IZNI = P.PinMessages ?? (1n << 51n);
const SEBEP = 'Torimon sunucu kurulumu';
const SABIT_SINIRI = 50;

// ---------------------------------------------------------------- Şema

const UYE = [
  P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AddReactions, P.AttachFiles,
  P.EmbedLinks, P.CreatePublicThreads, P.SendMessagesInThreads
];
const KURUCU = [...UYE, P.ManageMessages, P.ManageThreads, PIN_IZNI];
const BOT = [...UYE, P.ManageThreads, PIN_IZNI];
const OKU = [P.ViewChannel, P.ReadMessageHistory];
const YAZMA = [P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads, P.SendMessagesInThreads];
const GIZLI = { deny: [P.ViewChannel] };

/** Discord'da rol mirası yoktur: beta rolleri topluluk kanallarında da açıkça yazılır. */
const IZINLER = {
  info: {
    everyone: { allow: OKU, deny: YAZMA },
    founder: { allow: KURUCU },
    bot: { allow: BOT }
  },
  community: {
    everyone: GIZLI,
    member: { allow: UYE },
    betaTester: { allow: UYE },
    bugHunter: { allow: UYE },
    founder: { allow: KURUCU },
    bot: { allow: BOT }
  },
  beta_chat: {
    everyone: GIZLI,
    member: GIZLI,
    betaTester: { allow: UYE },
    bugHunter: { allow: UYE },
    founder: { allow: KURUCU },
    bot: { allow: BOT }
  },
  beta_log: {
    everyone: GIZLI,
    member: GIZLI,
    betaTester: { allow: OKU, deny: YAZMA },
    bugHunter: { allow: OKU, deny: YAZMA },
    founder: { allow: KURUCU },
    bot: { allow: BOT }
  }
};

/** Yüksekten düşüğe. */
export const ROLLER = [
  { anahtar: 'founder', ad: 'Founder', renk: TORIMON_TEMA.ROL_RENKLERI.FOUNDER, hoist: true, mentionable: false, izinler: [P.Administrator] },
  { anahtar: 'bugHunter', ad: 'Bug Hunter', renk: TORIMON_TEMA.ROL_RENKLERI.BUG_HUNTER, hoist: true, mentionable: true, izinler: [] },
  { anahtar: 'betaTester', ad: 'Beta Tester', renk: TORIMON_TEMA.ROL_RENKLERI.BETA_TESTER, hoist: true, mentionable: true, izinler: [] },
  { anahtar: 'member', ad: 'Member', renk: TORIMON_TEMA.ROL_RENKLERI.MEMBER, hoist: false, mentionable: false, izinler: [] }
];

export const KATEGORILER = [
  {
    ad: 'BİLGİ / INFO', izin: 'info', kanallar: [
      { anahtar: 'kurallar', ad: 'kurallar-rules', konu: 'Hoş geldin, kurallar ve rol alma / Welcome, rules and roles' },
      { anahtar: 'duyurular', ad: 'duyurular-news', tur: 'duyuru', konu: 'Sürümler ve güncelleme notları / Releases and patch notes' },
      { anahtar: 'kapaliBeta', ad: 'kapali-beta', konu: 'Google Play Kapalı Test adımları / Google Play Closed Beta steps' }
    ]
  },
  {
    ad: 'TOPLULUK / COMMUNITY', izin: 'community', kanallar: [
      { anahtar: 'genel', ad: 'genel-sohbet', yavas: 5, konu: 'Genel sohbet, TR ve EN / General chat, TR and EN' },
      { anahtar: 'ekranGoruntuleri', ad: 'ekran-goruntuleri', yavas: 10, konu: 'Oyun kareleri ve klipler, spoiler etiketi zorunlu / Screenshots and clips, spoiler tags required' },
      {
        anahtar: 'oneriler', ad: 'oneriler-feedback', tur: 'forum', yavas: 30,
        konu: 'Oynanış, arayüz, ses ve metin önerileri / Gameplay, UI, audio and writing feedback',
        etiketler: ['Oynanış', 'Arayüz/HUD', 'Ses', 'Hikâye/Metin', 'Diğer'].map(name => ({ name }))
      }
    ]
  },
  {
    ad: 'KAPALI BETA / CLOSED BETA', izin: 'beta_chat', kanallar: [
      { anahtar: 'betaSohbet', ad: 'beta-sohbet', konu: 'Test koordinasyonu ve ilk izlenimler / Test coordination and first impressions' },
      {
        anahtar: 'bugRaporlari', ad: 'bug-raporlari', tur: 'forum', yavas: 15,
        konu: 'Cihaz modeli ve Android sürümünle hata raporu / Bug reports with phone model and Android version',
        etiketler: [
          ...['Çökme', 'Fizik/Takılma', 'Görsel/Animasyon', 'Ses', 'Metin'].map(name => ({ name })),
          { name: 'Çözüldü', moderated: true }
        ]
      },
      { anahtar: 'betaLog', ad: 'beta-log', izin: 'beta_log', konu: 'Test derlemeleri ve bilinen hatalar / Test builds and known issues' }
    ]
  }
];

const TUR_ESLEME = {
  forum: { istenen: ChannelType.GuildForum, kabul: [ChannelType.GuildForum, ChannelType.GuildText] },
  duyuru: { istenen: ChannelType.GuildAnnouncement, kabul: [ChannelType.GuildAnnouncement, ChannelType.GuildText] },
  metin: { istenen: ChannelType.GuildText, kabul: [ChannelType.GuildText, ChannelType.GuildAnnouncement] }
};

// ---------------------------------------------------------------- Güvenlik

/** Kage mimarisinin ayırt edici kanalları. `kage-dev` burada yok: bot onu her sunucuda kendisi açabilir. */
const KAGE_IMZALARI = new Set([
  'kage-duyuru', 'şogun-meclisi', 'kayıt-kapısı', 'kadim-kurallar', 'manga-yayınları',
  'kage95-canlı-platform', 'gölge-veziri-ai', 'meydan-sohbeti'
].map(anahtarla));

/** Kage sunucusuysa ret nedenini, değilse null döndürür. */
export function kageKilidi(guild, ayarlar = {}) {
  if (ayarlar?.sunucuTuru === 'kage') return 'Bu sunucu Kage sunucusu olarak kayıtlı.';
  if (ayarlar?.roninRolId || ayarlar?.shinobiRolId) return 'Bu sunucuda Kage kurulumu (`/sunucu-kur`) kayıtlı.';
  const imza = [...guild.channels.cache.values()].find(k => KAGE_IMZALARI.has(anahtarla(k.name)));
  return imza ? `Bu sunucuda Kage kanalı var: ${imza.name}` : null;
}

const ZORUNLU_IZINLER = {
  ManageRoles: P.ManageRoles, ManageChannels: P.ManageChannels, ViewChannel: P.ViewChannel,
  SendMessages: P.SendMessages, ReadMessageHistory: P.ReadMessageHistory, EmbedLinks: P.EmbedLinks
};

function eksikIzinler(bot) {
  return Object.entries(ZORUNLU_IZINLER).filter(([, bit]) => !bot.permissions.has(bit)).map(([ad]) => ad);
}

/** Yalnız geçerli `https://` adresini kabul eder; değilse null. */
export function httpsUrlDogrula(metin) {
  try {
    const url = new URL(String(metin).trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 250) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Öncelik: geçerli seçenek, kayıtlı link, varsayılan link. */
export function betaLinkleriCoz(secilen = {}, kayitli = {}) {
  const linkler = {};
  const hatalar = [];
  for (const ad of ['grup', 'optIn', 'store']) {
    const onceki = httpsUrlDogrula(kayitli?.[ad]) || TORIMON_VARSAYILAN_LINKLER[ad];
    const yeni = secilen?.[ad] ? httpsUrlDogrula(secilen[ad]) : null;
    if (secilen?.[ad] && !yeni) hatalar.push(`Beta linki reddedildi (${ad}): yalnız geçerli https:// adresi kabul edilir. Önceki link korundu.`);
    linkler[ad] = yeni || onceki;
  }
  return { linkler, hatalar };
}

// ---------------------------------------------------------------- Metinler

const L = TORIMON_VARSAYILAN_LINKLER;

const METINLER = {
  hosgeldin: {
    tr: () => ({
      baslik: 'Torimon / THE ROOM REMEMBERS sunucusuna hoş geldin.',
      aciklama: `Oda hiçbir şeyi unutmaz. Noroi her uyandığında hafızasını kaybeder ama kendi bedenini taşıyarak, yankısını kullanarak ve üstünde büyüyen lanetle baş ederek 6 bölge ve 31 bağlantılı odada ilerler. Oyun Android için çevrimdışı ve reklamsız olarak geliştiriliyor.

**Burada ne var?**
• \`#duyurular-news\`: Yeni sürümler ve güncelleme notları
• \`#kapali-beta\`: Google Play Kapalı Testine katılım adımları
• \`#genel-sohbet\` ve \`#ekran-goruntuleri\`: Topluluk sohbeti ve paylaşımlar
• \`#oneriler-feedback\`: Oynanış, HUD ve metin fikirlerin

Aşağıdaki butonla kuralları onaylayıp **@Member** rolünü alabilirsin. Kapalı betaya katılmak istersen \`#kapali-beta\` kanalına geç.

Web vitrini: ${L.web}
Gizlilik politikası: ${L.gizlilik}`
    }),
    en: () => ({
      baslik: 'Welcome to the Torimon / THE ROOM REMEMBERS server.',
      aciklama: `The room forgets nothing. Noroi wakes up with no memory, carries their own fallen body, plays alongside a short echo of past moves, and deals with a growing curse across 6 regions and 31 connected rooms. The game is offline and ad-free on Android.

**Where to start:**
• \`#duyurular-news\`: Releases and patch notes
• \`#kapali-beta\`: Steps to join the Google Play Closed Beta
• \`#genel-sohbet\` and \`#ekran-goruntuleri\`: Community chat and screenshots
• \`#oneriler-feedback\`: Gameplay, UI, and writing feedback

Click the button below to accept the rules and pick up **@Member**. If you want to test the Android build, head over to \`#kapali-beta\`.

Web showcase: ${L.web}
Privacy policy: ${L.gizlilik}`
    })
  },
  kurallar: {
    tr: () => ({
      baslik: 'Sunucu Kuralları',
      aciklama: `1. **Saygılı iletişim:** Hakaret, taciz, nefret söylemi ve kişisel saldırı yasak. Eleştiri oyuna ve fikirlere yönelsin.
2. **Spoiler etiketi kullan:** İleri odaları, gizli sahneleri veya karakter sırlarını \`||metin||\` içine al. Görsellerde spoiler uyarısı yaz.
3. **Spam ve izinsiz reklam yok:** İzinsiz sunucu daveti, toplu etiketleme ve özel mesaj üzerinden reklam yasak.
4. **Doğru kanal, temiz başlık:** Hata raporlarını \`#bug-raporlari\` içine cihaz modeli ve Android sürümüyle yaz. Tek başına "çöktü" demek yerine ne olduğunu kısa tarif et.
5. **Resmî olmayan dosya paylaşma:** Bilinmeyen APK veya indirme bağlantıları silinir. Yalnız resmî Google Play ve GitHub release bağlantılarını kullan.
6. **Yaş sınırı (13+):** Discord kuralları ve oyunun hedef kitlesi gereği sunucu 13 yaş ve üzeri içindir.

Yetkililer gerektiğinde mesaj silebilir veya geçici susturma uygulayabilir. Sorun olursa \`@Founder\` etiketle ya da \`${L.eposta}\` adresine yaz.`
    }),
    en: () => ({
      baslik: 'Server Rules',
      aciklama: `1. **Be respectful:** No harassment, hate speech, or personal attacks. Keep criticism focused on the game and ideas.
2. **Tag spoilers:** Wrap later rooms, hidden scenes, and story secrets in \`||spoiler tags||\`. Mark spoiler screenshots before posting.
3. **No spam or unsolicited promo:** No unapproved server invites, mass pings, or promo DMs.
4. **Use the right channel:** Post bugs in \`#bug-raporlari\` with your phone model and Android version. A short step-by-step beats "it crashed."
5. **No unofficial downloads:** Unverified APKs and mirror links will be removed. Use only the official Google Play and GitHub release links.
6. **13+ only:** Per Discord rules and the game's target audience, this server is for ages 13 and up.

Moderators may remove posts or issue timeouts when needed. Reach \`@Founder\` here or email \`${L.eposta}\`.`
    })
  },
  kapaliBeta: {
    tr: ({ linkler, betaRolSerbest }) => ({
      baslik: 'THE ROOM REMEMBERS: Android Kapalı Beta',
      aciklama: `\`v1.0.0\` (Android \`arm64\`, çevrimdışı, reklamsız) sürümünü Google Play Kapalı Test kanalında deniyoruz. Play çıkışı için en az 12 testçinin 14 gün boyunca testte kalması gerekiyor; bu yüzden oyunu gerçekten kurup ara sıra açabilecek oyuncular arıyoruz.

**3 Adımda Katıl:**
${betaAdimlari('tr', linkler)}

**Katıldıktan sonra:**
• ${betaRolSerbest ? 'Aşağıdaki butonla **@Beta Tester** rolünü al' : '**@Beta Tester** rolü için `@Founder` ile iletişime geç'}; \`#beta-sohbet\`, \`#bug-raporlari\` ve \`#beta-log\` açılır.
• İlk açılış, dokunmatik kontroller, ses dengesi veya çökme görürsen \`#bug-raporlari\` içine cihaz modelin ve Android sürümünle yaz.
• Doğrulanmış hata bildirimlerine **@Bug Hunter** rolü verilir.

**Önemli not:** Daha önce GitHub'dan APK kurduysan Google Play sürümünün imzası farklıdır. Play sürümüne geçmeden önce eski APK'yı kaldırman gerekir (yerel kayıt silinir).

Resmî web vitrini: ${L.web}
Gizlilik politikası: ${L.gizlilik}
İletişim: ${L.eposta}`
    }),
    en: ({ linkler, betaRolSerbest }) => ({
      baslik: 'THE ROOM REMEMBERS: Android Closed Beta',
      aciklama: `We are testing \`v1.0.0\` (Android \`arm64\`, offline, no ads) on Google Play Closed Testing. Play requires at least 12 testers opted in for 14 straight days before public release, so we are looking for players who can install it and check in occasionally.

**Join in 3 Steps:**
${betaAdimlari('en', linkler)}

**After you join:**
• ${betaRolSerbest ? 'Grab **@Beta Tester** via the button below' : 'Ask `@Founder` for the **@Beta Tester** role'} to unlock \`#beta-sohbet\`, \`#bug-raporlari\`, and \`#beta-log\`.
• If you hit a crash, audio issue, or touch control bug, post it in \`#bug-raporlari\` with your phone model and Android version.
• Confirmed bug reports earn the **@Bug Hunter** role.

**Heads up:** If you previously installed the GitHub APK, the Google Play build uses a different signing key. You will need to uninstall the old APK first (local saves will be cleared).

Official web showcase: ${L.web}
Privacy policy: ${L.gizlilik}
Contact: ${L.eposta}`
    })
  }
};

const BUG_BASLIK = 'Bug Raporu Şablonu / Bug Report Template';
const BUG_METNI = `• **Sürüm / Version:** v1.0.0 (Play / GitHub)
• **Cihaz & Android / Device & Android:** (ör. Redmi Note 12, Android 15)
• **Oda / Bölge / Room or Area:**
• **Ne oldu? / What happened?**
• **Tekrarlama adımları / Steps to reproduce:** 1) ... 2) ... 3) ...
• **Ekran görüntüsü veya video / Screenshot or clip:** (varsa ekle / if you have one)`;

const MESAJLAR = [
  { anahtar: 'hosgeldin', kanal: 'kurallar' },
  { anahtar: 'kurallar', kanal: 'kurallar' },
  { anahtar: 'kapaliBeta', kanal: 'kapaliBeta' },
  { anahtar: 'bugSablon', kanal: 'bugRaporlari' }
];

export const dilleriAyir = dil => (dil === 'tr' || dil === 'en' ? [dil] : ['tr', 'en']);

/** Play Kapalı Test katılımının üç adımı (sabitli mesaj ve ephemeral buton yanıtı ortak kullanır). */
export function betaAdimlari(dil, linkler) {
  return dil === 'tr'
    ? `1. Test grubuna katıl: ${linkler.grup} *(Play Store'da kullandığın Google hesabıyla)*
2. Testçi olarak onay ver: ${linkler.optIn}
3. Oyunu Google Play'den indir: ${linkler.store}`
    : `1. Join the tester group: ${linkler.grup} *(use your Google Play account)*
2. Opt in on the web: ${linkler.optIn}
3. Download from Google Play: ${linkler.store}`;
}

/** Herkese açık kanal adlarını tıklanır yapar. Gizli kanallar düz kalır, yoksa üye olmayan "Erişim yok" görür. */
function kanalBaglantilari(metin, kanallar) {
  return KATEGORILER.filter(k => k.izin === 'info').flatMap(k => k.kanallar)
    .reduce((m, k) => (kanallar[k.anahtar] ? m.replaceAll(`\`#${k.ad}\``, `<#${kanallar[k.anahtar]}>`) : m), metin);
}

function butonSatiri(anahtar, dil, betaRolSerbest) {
  const etiket = (tr, en) => (dil === 'tr' ? tr : dil === 'en' ? en : `${tr} / ${en}`);
  const buton = (id, ad, stil) => new ButtonBuilder().setCustomId(id).setLabel(ad).setStyle(stil);
  const butonlar = [];
  if (anahtar !== 'kapaliBeta') butonlar.push(buton('torimon:rol:member', etiket('Kuralları Kabul Et', 'Accept Rules'), ButtonStyle.Success));
  if (betaRolSerbest) butonlar.push(buton('torimon:rol:beta', etiket('Beta Tester Rolü', 'Beta Tester Role'), ButtonStyle.Danger));
  butonlar.push(buton('torimon:beta-link', etiket('Beta Linkleri', 'Beta Links'), ButtonStyle.Secondary));
  return new ActionRowBuilder().addComponents(...butonlar);
}

function mesajIcerigi(anahtar, { dil, linkler, betaRolSerbest, kanallar }) {
  if (anahtar === 'bugSablon') {
    return {
      embeds: [torimonEmbed({ baslik: BUG_BASLIK, aciklama: BUG_METNI, renk: TORIMON_TEMA.RENKLER.ALTIN })],
      allowedMentions: { parse: [] }
    };
  }
  const embeds = dilleriAyir(dil).map((d, i) => {
    const { baslik, aciklama } = METINLER[anahtar][d]({ linkler, betaRolSerbest });
    return torimonEmbed({
      baslik,
      aciklama: kanalBaglantilari(aciklama, kanallar),
      renk: i ? TORIMON_TEMA.RENKLER.MOR : TORIMON_TEMA.RENKLER.KIZIL
    });
  });
  return { embeds, components: [butonSatiri(anahtar, dil, betaRolSerbest)], allowedMentions: { parse: [] } };
}

/** Mesaj kimliği kaybolduysa botun eski mesajını tanımak için kullanılan başlıklar. */
function mesajBasliklari(anahtar) {
  if (anahtar === 'bugSablon') return [BUG_BASLIK];
  return ['tr', 'en'].map(d => METINLER[anahtar][d]({ linkler: L, betaRolSerbest: true }).baslik);
}

// ---------------------------------------------------------------- Durum

const rolBul = (guild, tanim, kayitliId) => {
  const uygun = r => r && !r.managed && r.id !== guild.id;
  const kayitli = kayitliId && guild.roles.cache.get(kayitliId);
  if (uygun(kayitli)) return kayitli;
  return [...guild.roles.cache.values()].find(r => uygun(r) && anahtarla(r.name) === anahtarla(tanim.ad));
};

const kategoriBul = (guild, ad) => [...guild.channels.cache.values()]
  .find(k => k.type === ChannelType.GuildCategory && anahtarla(k.name) === anahtarla(ad));

const kanalBul = (guild, tanim, kayitliId) => {
  const { kabul } = TUR_ESLEME[tanim.tur || 'metin'];
  const kayitli = kayitliId && guild.channels.cache.get(kayitliId);
  if (kayitli && kabul.includes(kayitli.type)) return kayitli;
  return [...guild.channels.cache.values()].find(k => kabul.includes(k.type) && anahtarla(k.name) === anahtarla(tanim.ad));
};

const toplulukMu = guild => Boolean(guild.features?.includes('COMMUNITY'));

async function sunucuyuTazele(guild) {
  await guild.roles.fetch();
  await guild.channels.fetch();
  return guild.members.me ?? guild.members.fetchMe();
}

/** Hiçbir şey yazmadan mevcut durumu ve eksikleri çıkarır. */
export async function torimonDurumunuCikar(guild, { ayarGetir = sunucuAyarGetir } = {}) {
  const bot = await sunucuyuTazele(guild);
  const ayarlar = ayarGetir(guild.id) || {};
  const kayit = ayarlar.torimon || {};
  const durum = {
    kilit: kageKilidi(guild, ayarlar),
    eksikIzinler: eksikIzinler(bot),
    pinIzni: bot.permissions.has(PIN_IZNI),
    topluluk: toplulukMu(guild),
    kayit,
    rolYeni: [], rolVar: [], kategoriYeni: [], kategoriVar: [], kanalYeni: [], kanalVar: []
  };
  for (const r of ROLLER) (rolBul(guild, r, kayit.roller?.[r.anahtar]) ? durum.rolVar : durum.rolYeni).push(r.ad);
  for (const kat of KATEGORILER) {
    (kategoriBul(guild, kat.ad) ? durum.kategoriVar : durum.kategoriYeni).push(kat.ad);
    for (const k of kat.kanallar) (kanalBul(guild, k, kayit.kanallar?.[k.anahtar]) ? durum.kanalVar : durum.kanalYeni).push(k.ad);
  }
  return durum;
}

// ---------------------------------------------------------------- Kurulum adımları

async function rolleriKur(guild, bot, kayitli, rapor) {
  const roller = {};
  for (const tanim of ROLLER) {
    const mevcut = rolBul(guild, tanim, kayitli?.[tanim.anahtar]);
    if (mevcut) {
      roller[tanim.anahtar] = mevcut;
      rapor.rolVar.push(tanim.ad);
      continue;
    }
    const secenek = {
      name: tanim.ad, colors: { primaryColor: tanim.renk }, hoist: tanim.hoist,
      mentionable: tanim.mentionable, permissions: tanim.izinler, reason: SEBEP
    };
    // Bot kendisinde olmayan Administrator iznini dağıtamaz.
    if (tanim.izinler.some(bit => !bot.permissions.has(bit))) {
      secenek.permissions = [];
      rapor.uyarilar.push(`${tanim.ad} rolü Administrator olmadan açıldı: botta bu izin yok, elle ver.`);
    }
    try {
      roller[tanim.anahtar] = await guild.roles.create(secenek);
      rapor.rolYeni.push(tanim.ad);
    } catch (err) {
      rapor.uyarilar.push(`${tanim.ad} rolü oluşturulamadı: ${err.message}`);
    }
  }
  if (rapor.rolYeni.length) await rolleriSirala(guild, bot, roller, rapor);
  return roller;
}

/** Yalnız dört rolü, zaten işgal ettikleri sıralar içinde dizer; diğer rollere dokunmaz. */
async function rolleriSirala(guild, bot, roller, rapor) {
  try {
    await guild.roles.fetch();
    const sirali = ROLLER.map(r => roller[r.anahtar]).filter(Boolean).map(r => guild.roles.cache.get(r.id) ?? r);
    const tavan = bot.roles.highest.position;
    if (sirali.some(r => r.position >= tavan)) {
      rapor.uyarilar.push('Bazı roller bot rolünün üstünde: bot rolünü Founder dışındaki rollerin üstüne taşı.');
    }
    const oynanabilir = sirali.filter(r => r.position < tavan);
    const yuvalar = oynanabilir.map(r => r.position).sort((a, b) => b - a);
    const degisen = oynanabilir.map((r, i) => ({ role: r.id, position: yuvalar[i] }));
    if (oynanabilir.some((r, i) => r.position !== yuvalar[i])) await guild.roles.setPositions(degisen);
  } catch (err) {
    rapor.uyarilar.push(`Rol sırası ayarlanamadı: ${err.message}`);
  }
}

/** Bot yalnız kendisinde olan izinleri yazabilir; diğerleri süzülür, yoksa Discord 50013 döner. */
function izinleriHazirla(guild, bot, kume, roller) {
  const kimlikler = { everyone: guild.id, bot: bot.id };
  for (const [ad, rol] of Object.entries(roller)) kimlikler[ad] = rol.id;
  const suz = (bitler = []) => bitler.filter(bit => bot.permissions.has(bit));
  return Object.entries(IZINLER[kume])
    .filter(([kim]) => kimlikler[kim])
    .map(([kim, { allow, deny }]) => ({
      id: kimlikler[kim], type: kim === 'bot' ? 1 : 0, allow: suz(allow), deny: suz(deny)
    }));
}

const topla = bitler => bitler.reduce((a, b) => a | b, 0n);

/** Planlanan izinler eksikse tamamlar. Başka kişi/rol izinleri ve ek özelleştirmeler korunur. */
async function izinleriTamamla(kanal, istenen) {
  const mevcut = new Map([...kanal.permissionOverwrites.cache.values()].map(o => [
    o.id, { id: o.id, type: o.type, allow: BigInt(o.allow.bitfield), deny: BigInt(o.deny.bitfield) }
  ]));
  let degisti = false;
  for (const o of istenen) {
    const izin = topla(o.allow);
    const yasak = topla(o.deny);
    const eski = mevcut.get(o.id) ?? { allow: 0n, deny: 0n };
    const yeni = { id: o.id, type: o.type, allow: (eski.allow & ~yasak) | izin, deny: (eski.deny & ~izin) | yasak };
    if (yeni.allow === eski.allow && yeni.deny === eski.deny) continue;
    mevcut.set(o.id, yeni);
    degisti = true;
  }
  if (degisti) await kanal.permissionOverwrites.set([...mevcut.values()], SEBEP);
  return degisti;
}

async function kanallariKur(guild, bot, roller, kayitli, forumKullan, rapor) {
  const kanallar = {};
  const topluluk = toplulukMu(guild);

  for (const kat of KATEGORILER) {
    let kategori = kategoriBul(guild, kat.ad);
    try {
      const izinler = izinleriHazirla(guild, bot, kat.izin, roller);
      if (kategori) {
        rapor.kategoriVar.push(kat.ad);
        if (await izinleriTamamla(kategori, izinler)) rapor.izinDuzeltilen.push(kat.ad);
      } else {
        kategori = await guild.channels.create({
          name: kat.ad, type: ChannelType.GuildCategory, permissionOverwrites: izinler, reason: SEBEP
        });
        rapor.kategoriYeni.push(kat.ad);
      }
    } catch (err) {
      rapor.uyarilar.push(`${kat.ad} kategorisi ayarlanamadı: ${err.message}`);
    }

    for (const tanim of kat.kanallar) {
      try {
        const izinler = izinleriHazirla(guild, bot, tanim.izin || kat.izin, roller);
        const mevcut = kanalBul(guild, tanim, kayitli?.[tanim.anahtar]);
        if (mevcut) {
          kanallar[tanim.anahtar] = mevcut;
          rapor.kanalVar.push(tanim.ad);
          if (kategori && mevcut.parentId !== kategori.id) {
            await mevcut.setParent(kategori.id, { lockPermissions: false, reason: SEBEP });
            rapor.tasinan.push(tanim.ad);
          }
          if (await izinleriTamamla(mevcut, izinler)) rapor.izinDuzeltilen.push(tanim.ad);
          continue;
        }
        kanallar[tanim.anahtar] = await kanalOlustur(guild, tanim, kategori, izinler, topluluk, forumKullan);
        rapor.kanalYeni.push(tanim.ad);
      } catch (err) {
        rapor.uyarilar.push(`#${tanim.ad} ayarlanamadı: ${err.message}`);
      }
    }
  }

  if (!topluluk) {
    rapor.notlar.push('COMMUNITY kapalı: forum ve duyuru kanalları düz metin kanalı olarak kullanılıyor.');
  } else if (!forumKullan) {
    rapor.notlar.push('Forum kapalı seçildi: öneri ve bug kanalları yeni açılırken metin kanalı olur.');
  }
  return kanallar;
}

function kanalOlustur(guild, tanim, kategori, izinler, topluluk, forumKullan) {
  const ozel = topluluk && (tanim.tur === 'duyuru' || (tanim.tur === 'forum' && forumKullan));
  const type = ozel ? TUR_ESLEME[tanim.tur].istenen : ChannelType.GuildText;
  const secenek = {
    name: tanim.ad, type, topic: tanim.konu, parent: kategori?.id,
    permissionOverwrites: izinler, reason: SEBEP
  };
  if (tanim.yavas) secenek.rateLimitPerUser = tanim.yavas;
  if (type === ChannelType.GuildForum) {
    secenek.availableTags = tanim.etiketler;
    secenek.defaultSortOrder = SortOrderType.LatestActivity;
    secenek.defaultForumLayout = ForumLayoutType.ListView;
  }
  return guild.channels.create(secenek);
}

// ---------------------------------------------------------------- Sabitli mesajlar

const BULUNAMADI = new Set([10003, 10008]);

/** Bulunamadıysa null döner; geçici hatalar yükselir ki kopya mesaj gönderilmesin. */
const bulunursa = soz => soz.catch(err => {
  if (BULUNAMADI.has(err.code)) return null;
  throw err;
});

/** Kayıtlı kimlikle, olmazsa başlıkla botun eski mesajını bulur. */
async function mesajiBul(kanal, bot, kimlik, basliklar) {
  if (kanal.type === ChannelType.GuildForum) {
    let konu = kimlik ? await bulunursa(kanal.threads.fetch(kimlik)) : null;
    if (!konu) {
      const { threads } = await kanal.threads.fetchActive();
      konu = [...threads.values()].find(t => t.ownerId === bot.id && t.parentId === kanal.id && basliklar.includes(t.name));
    }
    const mesaj = konu ? await bulunursa(konu.fetchStarterMessage()) : null;
    return mesaj ? { konu, mesaj } : null;
  }
  let mesaj = kimlik ? await bulunursa(kanal.messages.fetch(kimlik)) : null;
  if (!mesaj) {
    const son = await kanal.messages.fetch({ limit: 50 });
    mesaj = [...son.values()].find(m => m.author?.id === bot.id && m.embeds?.some(e => basliklar.includes(e.title)));
  }
  return mesaj ? { mesaj } : null;
}

async function sabitSayisi(kanal) {
  if (typeof kanal.messages.fetchPins === 'function') return (await kanal.messages.fetchPins()).items.length;
  return (await kanal.messages.fetchPinned()).size;
}

async function sabitle(kanal, { konu, mesaj }, ad, rapor, pinIzni) {
  try {
    if (konu) {
      // Forum konusunu sabitlemek PinMessages değil ManageThreads ister.
      if (konu.flags?.has(ChannelFlags.Pinned)) return;
      await konu.pin(SEBEP);
    } else {
      if (mesaj.pinned) return;
      if (!pinIzni) {
        rapor.sabitlenemeyen.push(ad);
        return;
      }
      if (await sabitSayisi(kanal) >= SABIT_SINIRI) {
        rapor.uyarilar.push(`#${kanal.name}: ${SABIT_SINIRI} sabit mesaj sınırı dolu, ${ad} sabitlenemedi.`);
        return;
      }
      await mesaj.pin(SEBEP);
    }
    rapor.mesajSabit.push(ad);
  } catch (err) {
    rapor.uyarilar.push(`${ad} mesajı sabitlenemedi: ${err.message}`);
  }
}

async function mesajlariKur(bot, kanalNesneleri, kayitli, baglam, sabitliGuncelle, rapor) {
  const mesajlar = { ...kayitli };
  const pinIzni = bot.permissions.has(PIN_IZNI);

  for (const { anahtar, kanal: kanalAnahtari } of MESAJLAR) {
    const kanal = kanalNesneleri[kanalAnahtari];
    if (!kanal) continue;
    try {
      const icerik = mesajIcerigi(anahtar, baglam);
      let bulunan = await mesajiBul(kanal, bot, mesajlar[anahtar], mesajBasliklari(anahtar));
      if (bulunan) {
        if (sabitliGuncelle) {
          if (bulunan.konu?.archived) await bulunan.konu.setArchived(false, SEBEP);
          await bulunan.mesaj.edit(icerik);
          rapor.mesajGuncel.push(anahtar);
        } else {
          rapor.mesajVar.push(anahtar);
        }
      } else {
        if (kanal.type === ChannelType.GuildForum) {
          const konu = await kanal.threads.create({ name: BUG_BASLIK, message: icerik, reason: SEBEP });
          bulunan = { konu };
        } else {
          bulunan = { mesaj: await kanal.send(icerik) };
        }
        rapor.mesajYeni.push(anahtar);
      }
      // Forum konusunun kimliği ilk mesajının kimliğiyle aynıdır.
      mesajlar[anahtar] = (bulunan.konu ?? bulunan.mesaj).id;
      await sabitle(kanal, bulunan, anahtar, rapor, pinIzni);
    } catch (err) {
      rapor.uyarilar.push(`${anahtar} mesajı ayarlanamadı: ${err.message}`);
    }
  }

  if (!pinIzni) {
    rapor.uyarilar.push(rapor.sabitlenemeyen.length
      ? 'PinMessages izni eksik: mesajlar gönderildi ama sabitlenemedi.'
      : 'PinMessages izni eksik: yeni mesajlar sabitlenemez.');
  }
  return mesajlar;
}

// ---------------------------------------------------------------- Ana akış

const calisanlar = new Set();
const kimlikler = nesneler => Object.fromEntries(Object.entries(nesneler).map(([ad, n]) => [ad, n.id]));

/**
 * Torimon sunucusunu kurar. Tekrar çalıştırmak güvenlidir: yalnız eksikler eklenir, hiçbir şey silinmez.
 * @param {import('discord.js').Guild} guild
 * @param {{dil?: string, betaRolSerbest?: boolean, betaLinkler?: object, sabitliGuncelle?: boolean,
 *   forumKullan?: boolean, ayarGetir?: Function, ayarGuncelle?: Function}} secenekler
 */
export async function torimonMimarisiInsaEt(guild, secenekler = {}) {
  if (calisanlar.has(guild.id)) throw new Error('Bu sunucuda kurulum zaten çalışıyor.');
  calisanlar.add(guild.id);
  try {
    return await insaEt(guild, secenekler);
  } finally {
    calisanlar.delete(guild.id);
  }
}

async function insaEt(guild, {
  dil, betaRolSerbest, betaLinkler, sabitliGuncelle = false, forumKullan = true,
  ayarGetir = sunucuAyarGetir, ayarGuncelle = sunucuAyarGuncelle
}) {
  const bot = await sunucuyuTazele(guild);
  const ayarlar = ayarGetir(guild.id) || {};
  const kilit = kageKilidi(guild, ayarlar);
  if (kilit) throw new Error(`Kurulum reddedildi. ${kilit}`);
  const eksik = eksikIzinler(bot);
  if (eksik.length) throw new Error(`Botta zorunlu izinler eksik: ${eksik.join(', ')}`);

  const kayit = ayarlar.torimon || {};
  const { linkler, hatalar } = betaLinkleriCoz(betaLinkler, kayit.betaLinkler);
  const rapor = {
    rolYeni: [], rolVar: [], kategoriYeni: [], kategoriVar: [], kanalYeni: [], kanalVar: [], tasinan: [],
    izinDuzeltilen: [], mesajYeni: [], mesajVar: [], mesajGuncel: [], mesajSabit: [], sabitlenemeyen: [],
    notlar: [], uyarilar: [...hatalar]
  };

  const roller = await rolleriKur(guild, bot, kayit.roller, rapor);
  const kanalNesneleri = await kanallariKur(guild, bot, roller, kayit.kanallar, forumKullan, rapor);
  const kanallar = kimlikler(kanalNesneleri);

  const torimon = {
    dil: dil ?? kayit.dil ?? 'tr-en',
    betaRolSerbest: betaRolSerbest ?? kayit.betaRolSerbest ?? true,
    kuruluAt: kayit.kuruluAt ?? new Date().toISOString(),
    roller: { ...kayit.roller, ...kimlikler(roller) },
    kanallar: { ...kayit.kanallar, ...kanallar },
    betaLinkler: linkler,
    mesajlar: { ...kayit.mesajlar }
  };
  const kaydet = () => ayarGuncelle(guild.id, {
    sunucuTuru: 'torimon',
    otoRolId: null,
    hosgeldinKanalId: torimon.kanallar.kurallar ?? null,
    kuralKanalId: torimon.kanallar.kurallar ?? null,
    duyuruKanalId: torimon.kanallar.duyurular ?? null,
    torimon
  });
  // Mesajlardan önce de kaydedilir: yarıda kesilirse koruma kilitleri ve kimlikler kaybolmaz.
  kaydet();

  torimon.mesajlar = await mesajlariKur(bot, kanalNesneleri, kayit.mesajlar, {
    dil: torimon.dil, linkler, betaRolSerbest: torimon.betaRolSerbest, kanallar
  }, sabitliGuncelle, rapor);
  kaydet();

  const metinDegisti = ['dil', 'betaRolSerbest'].some(a => kayit[a] !== undefined && kayit[a] !== torimon[a])
    || (kayit.betaLinkler && ['grup', 'optIn', 'store'].some(a => kayit.betaLinkler[a] !== linkler[a]));
  if (metinDegisti && !sabitliGuncelle && rapor.mesajVar.length) {
    rapor.uyarilar.push('Dil, link veya beta rolü ayarı değişti: sabitli mesajlar için `sabitli-guncelle: True` ile tekrar çalıştır.');
  }

  return {
    rapor, torimon,
    saglik: {
      rolSirasi: Object.entries(roller).every(([ad, r]) => ad === 'founder'
        || (guild.roles.cache.get(r.id) ?? r).position < bot.roles.highest.position),
      pinIzni: bot.permissions.has(PIN_IZNI),
      topluluk: toplulukMu(guild),
      forum: ['oneriler', 'bugRaporlari'].every(a => kanalNesneleri[a]?.type === ChannelType.GuildForum),
      duyuru: kanalNesneleri.duyurular?.type === ChannelType.GuildAnnouncement
    }
  };
}
