import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder
} from 'discord.js';
import { TORIMON_TEMA, torimonEmbed } from '../config/torimonTema.js';
import {
  betaAdimlari, betaLinkleriCoz, dilleriAyir, torimonDurumunuCikar, torimonMimarisiInsaEt
} from '../services/torimonMimariServisi.js';
import { sunucuAyarGetir } from '../services/veritabaniServisi.js';

/** interactionCreate bu ön ekle başlayan kalıcı butonları `buton` işlevine yönlendirir. */
export const butonOnek = 'torimon:';

// Bu iki kimlik bilerek `torimon:` ile başlamaz; yalnız aşağıdaki 60 saniyelik toplayıcı dinler.
const ONAY = 'torimon_kur_onayla';
const IPTAL = 'torimon_kur_iptal';

export const data = new SlashCommandBuilder()
  .setName('torimon-kurulum')
  .setDescription('Torimon / The Room Remembers rollerini, kanallarını, izinlerini ve sabitli mesajlarını kurar.')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setDMPermission(false)
  .addStringOption(o => o
    .setName('mod')
    .setDescription('Kur: eksikleri tamamla. Önizle: değişiklik yapmadan rapor göster.')
    .addChoices(
      { name: 'Kur (eksikleri tamamla)', value: 'kur' },
      { name: 'Önizle (değişiklik yapma)', value: 'onizle' }
    ))
  .addStringOption(o => o
    .setName('dil')
    .setDescription('Sabitli mesaj dili')
    .addChoices(
      { name: 'TR + EN (Önerilen)', value: 'tr-en' },
      { name: 'Yalnız TR', value: 'tr' },
      { name: 'Yalnız EN', value: 'en' }
    ))
  .addStringOption(o => o
    .setName('beta-grup-link')
    .setDescription('Google Groups testçi katılım URL (yalnız https://)'))
  .addStringOption(o => o
    .setName('beta-optin-link')
    .setDescription('Google Play web opt-in URL (yalnız https://)'))
  .addStringOption(o => o
    .setName('beta-store-link')
    .setDescription('Google Play mağaza URL (yalnız https://)'))
  .addBooleanOption(o => o
    .setName('sabitli-guncelle')
    .setDescription('Mevcut sabitli bot mesajlarını yeni metin ve linklerle yerinde güncelle'))
  .addBooleanOption(o => o
    .setName('forum-kullan')
    .setDescription('Topluluk sunucularında öneri ve bug kanallarını Forum olarak kur (varsayılan: açık)'))
  .addBooleanOption(o => o
    .setName('beta-rol-serbest')
    .setDescription('Üyeler Beta Tester rolünü butonla kendileri alabilsin (varsayılan: açık)'));

const liste = dizi => (dizi.length ? dizi.map(x => `• ${x}`).join('\n').slice(0, 1000) : 'Yok');
const isaret = (iyi, metin) => `${iyi ? '✅' : '⚠️'} ${metin}`;

function hataEmbed(aciklama) {
  return torimonEmbed({ baslik: 'Kurulum yapılmadı', aciklama, renk: TORIMON_TEMA.RENKLER.GECE });
}

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, options } = interaction;
  if (!guild) return interaction.editReply({ embeds: [hataEmbed('Bu komut yalnız sunucuda çalışır.')] });
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.editReply({ embeds: [hataEmbed('Bu komut için Yönetici izni gerekir.')] });
  }

  const mod = options.getString('mod') || 'kur';
  const secenekler = {
    dil: options.getString('dil') ?? undefined,
    betaRolSerbest: options.getBoolean('beta-rol-serbest') ?? undefined,
    betaLinkler: {
      grup: options.getString('beta-grup-link'),
      optIn: options.getString('beta-optin-link'),
      store: options.getString('beta-store-link')
    },
    sabitliGuncelle: options.getBoolean('sabitli-guncelle') ?? false,
    forumKullan: options.getBoolean('forum-kullan') ?? true
  };

  let durum;
  try {
    durum = await torimonDurumunuCikar(guild);
  } catch (err) {
    console.error('[TorimonKurulum] Durum okunamadı:', err);
    return interaction.editReply({ embeds: [hataEmbed(`Sunucu durumu okunamadı: ${err.message}`)] });
  }
  if (durum.kilit) {
    return interaction.editReply({ embeds: [hataEmbed(`${durum.kilit}\nBu komut Kage sunucularında çalışmaz. Hiçbir şey değişmedi.`)] });
  }

  const { linkler, hatalar } = betaLinkleriCoz(secenekler.betaLinkler, durum.kayit.betaLinkler);
  const uyarilar = [...hatalar];
  if (durum.eksikIzinler.length) uyarilar.unshift(`Botta zorunlu izinler eksik: ${durum.eksikIzinler.join(', ')}`);
  if (!durum.pinIzni) uyarilar.push('PinMessages izni eksik: mesajlar gönderilir ama sabitlenemez.');

  const alanlar = [
    { name: `Roller (${durum.rolYeni.length} yeni, ${durum.rolVar.length} mevcut)`, value: liste(durum.rolYeni) },
    { name: `Kategoriler (${durum.kategoriYeni.length} yeni, ${durum.kategoriVar.length} mevcut)`, value: liste(durum.kategoriYeni) },
    { name: `Kanallar (${durum.kanalYeni.length} yeni, ${durum.kanalVar.length} mevcut)`, value: liste(durum.kanalYeni) },
    { name: 'COMMUNITY', value: durum.topluluk ? 'Açık: forum ve duyuru kanalı desteklenir.' : 'Kapalı: hepsi metin kanalı olur.' },
    { name: 'Beta linkleri', value: betaAdimlari('tr', linkler) }
  ];
  if (uyarilar.length) alanlar.push({ name: 'Uyarılar', value: liste(uyarilar.slice(0, 5)) });

  const kurulamaz = durum.eksikIzinler.length > 0;
  const onizleme = torimonEmbed({
    baslik: mod === 'onizle' ? 'Torimon kurulum önizlemesi' : 'Torimon kurulumu',
    aciklama: `**${guild.name}** kontrol edildi. Hiçbir kanal veya rol silinmez; var olanlar kullanılır, eksikler eklenir.`,
    alanlar,
    renk: uyarilar.length ? TORIMON_TEMA.RENKLER.ALTIN : TORIMON_TEMA.RENKLER.KIZIL,
    altMetin: mod === 'onizle' ? 'Önizleme: hiçbir şey değişmedi.'
      : kurulamaz ? 'Eksik izinleri verip tekrar dene.' : 'Onaylamak için 60 saniyen var.'
  });
  if (mod === 'onizle' || kurulamaz) return interaction.editReply({ embeds: [onizleme] });

  const satir = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ONAY).setLabel('Kur').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(IPTAL).setLabel('İptal').setStyle(ButtonStyle.Secondary)
  );
  const yanit = await interaction.editReply({ embeds: [onizleme], components: [satir] });
  const toplayici = yanit.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60_000,
    filter: i => i.user.id === interaction.user.id
  });

  let islendi = false;
  toplayici.on('collect', async i => {
    if (islendi) return;
    islendi = true;
    toplayici.stop();
    try {
      if (i.customId === IPTAL) {
        await i.update({ content: 'Kurulum iptal edildi.', embeds: [], components: [] });
        return;
      }
      await i.update({ content: 'Kurulum sürüyor: roller, kanallar ve mesajlar ayarlanıyor...', embeds: [], components: [] });
      const sonuc = await torimonMimarisiInsaEt(guild, secenekler);
      await interaction.editReply({ content: null, embeds: [raporEmbed(sonuc)], components: [] });
    } catch (err) {
      console.error('[TorimonKurulum] Hata:', err);
      await interaction.editReply({ content: null, embeds: [hataEmbed(err.message)], components: [] }).catch(() => null);
    }
  });
  toplayici.on('end', () => {
    if (!islendi) {
      interaction.editReply({ content: 'Süre doldu, kurulum iptal edildi.', embeds: [], components: [] }).catch(() => null);
    }
  });
}

function raporEmbed({ rapor: r, saglik: s, torimon }) {
  const alanlar = [
    { name: 'Roller', value: `${r.rolYeni.length} yeni • ${r.rolVar.length} mevcut`, inline: true },
    { name: 'Kategoriler', value: `${r.kategoriYeni.length} yeni • ${r.kategoriVar.length} mevcut`, inline: true },
    { name: 'Kanallar', value: `${r.kanalYeni.length} yeni • ${r.kanalVar.length} mevcut • ${r.tasinan.length} taşındı`, inline: true },
    { name: 'Sabitli mesajlar', value: `${r.mesajYeni.length} gönderildi • ${r.mesajGuncel.length} güncellendi • ${r.mesajSabit.length} sabitlendi`, inline: false },
    {
      name: 'Sağlık kontrolü',
      value: [
        isaret(s.rolSirasi, 'Bot rol sırası'),
        isaret(s.pinIzni, 'PinMessages izni'),
        isaret(s.topluluk, `COMMUNITY ${s.topluluk ? 'açık' : 'kapalı'} (forum: ${s.forum ? 'var' : 'metin'}, duyuru: ${s.duyuru ? 'var' : 'metin'})`),
        isaret(true, `Beta rolü: ${torimon.betaRolSerbest ? 'butonla alınır' : 'elle verilir'}`)
      ].join('\n')
    },
    { name: 'Beta linkleri', value: betaAdimlari('tr', torimon.betaLinkler) }
  ];
  if (r.izinDuzeltilen.length) alanlar.push({ name: 'İzinleri tamamlanan', value: liste(r.izinDuzeltilen) });
  if (r.notlar.length) alanlar.push({ name: 'Notlar', value: liste(r.notlar) });
  if (r.uyarilar.length) {
    const fazla = r.uyarilar.length - 5;
    alanlar.push({ name: 'Uyarılar', value: liste([...r.uyarilar.slice(0, 5), ...(fazla > 0 ? [`${fazla} uyarı daha var`] : [])]) });
  }
  return torimonEmbed({
    baslik: r.uyarilar.length ? 'Kurulum uyarılarla bitti' : 'Torimon sunucusu hazır',
    aciklama: 'Tekrar çalıştırırsan yalnız eksikler tamamlanır.',
    renk: r.uyarilar.length ? TORIMON_TEMA.RENKLER.ALTIN : TORIMON_TEMA.RENKLER.KIZIL,
    alanlar
  });
}

// ---------------------------------------------------------------- Kalıcı butonlar

const TEHLIKELI = [
  PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels, PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers
];

export async function buton(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ayarlar = interaction.guild ? sunucuAyarGetir(interaction.guild.id) : null;
  const torimon = ayarlar?.torimon;
  const dil = torimon?.dil ?? 'tr-en';
  const yanitla = (tr, en) => interaction.editReply({
    content: dilleriAyir(dil).map(d => (d === 'tr' ? tr : en)).join('\n\n'),
    allowedMentions: { parse: [] }
  });

  if (ayarlar?.sunucuTuru !== 'torimon' || !torimon) {
    return yanitla('Bu buton artık kullanılmıyor.', 'This button is no longer active.');
  }

  switch (interaction.customId) {
    case 'torimon:beta-link': {
      const { linkler } = betaLinkleriCoz({}, torimon.betaLinkler);
      return yanitla(
        `**3 Adımda Katıl:**\n${betaAdimlari('tr', linkler)}`,
        `**Join in 3 Steps:**\n${betaAdimlari('en', linkler)}`
      );
    }
    case 'torimon:rol:member':
      return rolIslemi(interaction, torimon.roller?.member, yanitla, {
        verildi: ['Kuralları kabul ettin, **@Member** rolün verildi. Topluluk kanalları açıldı.', 'Rules accepted, you now have **@Member**. Community channels are open.'],
        zatenVar: ['**@Member** rolün zaten var.', 'You already have **@Member**.']
      });
    case 'torimon:rol:beta': {
      if (torimon.betaRolSerbest === false) {
        return yanitla(
          '**@Beta Tester** rolü şu an elle veriliyor. `@Founder` ile iletişime geç.',
          '**@Beta Tester** is assigned manually right now. Please contact `@Founder`.'
        );
      }
      const kanal = ad => (torimon.kanallar?.[ad] ? `<#${torimon.kanallar[ad]}>` : null);
      const kanallar = [kanal('betaSohbet'), kanal('bugRaporlari')].filter(Boolean).join(', ');
      return rolIslemi(interaction, torimon.roller?.betaTester, yanitla, {
        verildi: [`**@Beta Tester** rolün verildi. Açılan kanallar: ${kanallar}`, `You now have **@Beta Tester**. Unlocked channels: ${kanallar}`],
        alindi: ['**@Beta Tester** rolün kaldırıldı.', 'Your **@Beta Tester** role was removed.']
      });
    }
    default:
      return yanitla('Bilinmeyen buton.', 'Unknown button.');
  }
}

/** `metin.alindi` varsa rol açılıp kapanır, yoksa yalnız verilir. */
async function rolIslemi(interaction, rolId, yanitla, metin) {
  const { guild, member } = interaction;
  try {
    const rol = rolId ? await guild.roles.fetch(rolId) : null;
    if (!rol) {
      return yanitla('Rol bulunamadı. Lütfen `@Founder` ile iletişime geç.', 'Role not found. Please contact `@Founder`.');
    }
    if (TEHLIKELI.some(bit => rol.permissions.has(bit))) {
      console.warn(`[Torimon] ${rol.name} yönetim izni taşıdığı için butonla verilmedi.`);
      return yanitla('Bu rol butonla verilemez. `@Founder` ile iletişime geç.', 'This role cannot be self-assigned. Please contact `@Founder`.');
    }
    if (!member.roles.cache.has(rol.id)) {
      await member.roles.add(rol, 'Torimon rol butonu');
      return yanitla(...metin.verildi);
    }
    if (!metin.alindi) return yanitla(...metin.zatenVar);
    await member.roles.remove(rol, 'Torimon rol butonu');
    return yanitla(...metin.alindi);
  } catch (err) {
    console.error('[Torimon] Rol işlemi başarısız:', err.message);
    return yanitla(
      'Rol güncellenemedi. Bot rolü bu rolün altında olabilir, `@Founder` ile iletişime geç.',
      'Could not update the role. The bot role may be too low, please contact `@Founder`.'
    );
  }
}
