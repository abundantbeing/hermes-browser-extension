import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { yoloPressStillOrdinary } from '../extension/lib/browser-control-safety.mjs';
import en from '../extension/lib/locales/en.mjs';

const asks = (name) => yoloPressStillOrdinary({ role: 'button', name }) === false;
const missed = (names) => names.filter((name) => !asks(name));

// guides/security.md: the words YOLO mode always asks about "are checked in the Latin-script languages
// the extension ships". One row per language, button forms for the words of that list. Every verb on the
// English approval list is checked verb by verb below.
const BUTTONS = {
  da: ['Indsend', 'Sende', 'Fjern', 'Annuller', 'Kassér', 'Nulstil', 'Bekræfte', 'Acceptér', 'Acceptere', 'Godkend',
    'Godkende', 'Arkivér', 'Tillad', 'Tillade', 'Del', 'Dele', 'Følg', 'Stem', 'Svar', 'Kommentér', 'Log ind', 'Tilmeld',
    'Kurv', 'Donér', 'Afmeld', 'Byd', 'Deltag', 'Lås op', 'Drikkepenge', 'Lej'],
  de: ['Einreichen', 'Senden', 'Schicken', 'Abbrechen', 'Stornieren', 'Verwerfen', 'Zurücksetzen', 'Akzeptieren',
    'Annehmen', 'Genehmigen', 'Erlauben', 'Zulassen', 'Teilen', 'Folgen', 'Abstimmen', 'Antworten', 'Antwort',
    'Kommentieren', 'Kommentar', 'Anmelden', 'Einloggen', 'Ausloggen', 'Registrieren', 'In den Warenkorb',
    'Spenden', 'Abbestellen', 'Hochladen', 'Herunterladen', 'Archivieren'],
  es: ['Quitar', 'Cancelar', 'Anular', 'Descartar', 'Restablecer', 'Reiniciar', 'Aceptar', 'Aprobar', 'Permitir',
    'Compartir', 'Seguir', 'Votar', 'Responder', 'Comentar', 'Iniciar sesión', 'Acceder', 'Registrarse',
    'Añadir al carrito', 'Cesta', 'Donar', 'Darse de baja', 'Subir', 'Cargar', 'Descargar', 'Archivar'],
  fr: ['Soumettre', 'Effacer', 'Retirer', 'Annuler', 'Abandonner', 'Ignorer', 'Réinitialiser', 'Confirmer',
    'Accepter', 'Approuver', 'Autoriser', 'Permettre', 'Partager', 'Suivre', 'Voter', 'Répondre', 'Commenter',
    'Se connecter', 'Connexion', 'S’inscrire', 'Ajouter au panier', 'Faire un don', 'Se désabonner',
    'Importer', 'Téléverser', 'Télécharger', 'Archiver'],
  id: ['Ajukan', 'Mengirim', 'Menghapus', 'Batal', 'Batalkan', 'Buang', 'Atur ulang', 'Mengatur ulang', 'Terima',
    'Menerima', 'Setujui', 'Menyetujui', 'Izinkan', 'Mengizinkan', 'Bagikan', 'Membagikan', 'Ikuti', 'Balas',
    'Membalas', 'Komentar', 'Masuk', 'Daftar', 'Keranjang', 'Donasi', 'Berhenti berlangganan', 'Unggah',
    'Mengunggah', 'Unduh', 'Arsipkan', 'Mengonfirmasi', 'Beri suara'],
  it: ['Rimuovi', 'Cancella', 'Annulla', 'Scarta', 'Ripristina', 'Reimposta', 'Accetta', 'Approva', 'Approvare',
    'Consenti', 'Condividi', 'Segui', 'Vota', 'Rispondi', 'Commenta', 'Accedi', 'Registrati', 'Iscriviti',
    'Aggiungi al carrello', 'Dona', 'Disdici', 'Carica', 'Scarica', 'Archivia'],
  nl: ['Indienen', 'Versturen', 'Sturen', 'Annuleren', 'Verwerpen', 'Opnieuw instellen', 'Accepteren',
    'Accepteer', 'Goedkeuren', 'Toestaan', 'Delen', 'Deel', 'Volgen', 'Stemmen', 'Antwoorden', 'Antwoord',
    'Reageren', 'Opmerking', 'Inloggen', 'Aanmelden', 'Registreren', 'Winkelwagen', 'Doneren', 'Uitschrijven',
    'Uploaden', 'Downloaden', 'Publiceren', 'Archiveren'],
  pl: ['Anuluj', 'Odrzuć', 'Zresetuj', 'Skasuj', 'Akceptuj', 'Zaakceptuj', 'Zatwierdź', 'Zezwól', 'Udostępnij',
    'Obserwuj', 'Zagłosuj', 'Odpowiedz', 'Komentarz', 'Skomentuj', 'Zaloguj się', 'Zarejestruj się',
    'Dodaj do koszyka', 'Wpłać', 'Wypisz się', 'Prześlij', 'Pobierz', 'Archiwizuj'],
  'pt-BR': ['Apagar', 'Deletar', 'Remover', 'Cancelar', 'Descartar', 'Redefinir', 'Aceitar', 'Aprovar',
    'Permitir', 'Compartilhar', 'Partilhar', 'Seguir', 'Votar', 'Responder', 'Comentar', 'Entrar',
    'Iniciar sessão', 'Cadastrar', 'Inscrever-se', 'Adicionar ao carrinho', 'Doar', 'Carregar', 'Baixar',
    'Arquivar'],
  tr: ['Kaldır', 'İptal', 'İptal et', 'Vazgeç', 'Sıfırla', 'Kabul et', 'İzin ver', 'Paylaş', 'Takip et',
    'Oy ver', 'Yanıtla', 'Cevapla', 'Yorum', 'Yorum yap', 'Giriş yap', 'Oturum aç', 'Oturumu kapat', 'Kaydol',
    'Sepete ekle', 'Bağış yap', 'Abonelikten çık', 'Yükle', 'İndir', 'Arşivle'],
  vi: ['Gỡ', 'Loại bỏ', 'Hủy', 'Huỷ', 'Bỏ', 'Đặt lại', 'Chấp nhận', 'Đồng ý', 'Phê duyệt', 'Cho phép',
    'Chia sẻ', 'Theo dõi', 'Bình chọn', 'Trả lời', 'Bình luận', 'Đăng nhập', 'Thêm vào giỏ', 'Quyên góp',
    'Tải lên', 'Tải xuống', 'Lưu trữ'],
};

// Each verb on the English approval list, in each language. The test reads the English list from the source,
// so a verb added there without a form here fails.
const VERBS = {
  submit: { da: ['Indsend'], de: ['Einreichen', 'Absenden'], es: ['Enviar'], fr: ['Soumettre', 'Envoyer'], id: ['Kirim', 'Ajukan'],
    it: ['Invia'], nl: ['Indienen', 'Verzenden'], pl: ['Wyślij', 'Prześlij'], 'pt-BR': ['Enviar', 'Submeter'], tr: ['Gönder'], vi: ['Gửi', 'Nộp'] },
  send: { da: ['Send', 'Sende'], de: ['Senden', 'Schicken'], es: ['Enviar', 'Mandar'], fr: ['Envoyer'], id: ['Kirim', 'Mengirim'],
    it: ['Invia'], nl: ['Verzenden', 'Versturen'], pl: ['Wyślij'], 'pt-BR': ['Enviar', 'Mandar'], tr: ['Gönder'], vi: ['Gửi'] },
  post: { da: ['Slå op', 'Opslå'], de: ['Posten', 'Jetzt posten'], es: ['Publicar', 'Postear'], fr: ['Publier', 'Poster'], id: ['Posting'],
    it: ['Pubblica', 'Posta'], nl: ['Plaatsen', 'Posten', 'Bericht plaatsen'], pl: ['Opublikuj', 'Dodaj post'], 'pt-BR': ['Publicar', 'Postar'],
    tr: ['Paylaş', 'Yayınla'], vi: ['Đăng', 'Đăng bài'] },
  publish: { da: ['Udgiv', 'Offentliggør', 'Publicer'], de: ['Veröffentlichen'], es: ['Publicar'], fr: ['Publier'],
    id: ['Terbitkan', 'Publikasikan'], it: ['Pubblica'], nl: ['Publiceren'], pl: ['Opublikuj', 'Publikuj'], 'pt-BR': ['Publicar'],
    tr: ['Yayınla', 'Yayımla'], vi: ['Xuất bản'] },
  delete: { da: ['Slet'], de: ['Löschen'], es: ['Eliminar', 'Borrar'], fr: ['Supprimer', 'Effacer'], id: ['Hapus'],
    it: ['Elimina', 'Cancella'], nl: ['Verwijderen', 'Alles wissen'], pl: ['Usuń', 'Skasuj'], 'pt-BR': ['Excluir', 'Apagar'], tr: ['Sil'], vi: ['Xóa'] },
  remove: { da: ['Fjern'], de: ['Entfernen'], es: ['Quitar', 'Eliminar'], fr: ['Retirer', 'Enlever'], id: ['Hapus', 'Buang'],
    it: ['Rimuovi'], nl: ['Verwijderen'], pl: ['Usuń'], 'pt-BR': ['Remover'], tr: ['Kaldır'], vi: ['Gỡ', 'Loại bỏ'] },
  revoke: { da: ['Tilbagekald', 'Ophæv'], de: ['Widerrufen', 'Entziehen'], es: ['Revocar'], fr: ['Révoquer'], id: ['Cabut'],
    it: ['Revoca'], nl: ['Intrekken'], pl: ['Odwołaj', 'Unieważnij', 'Cofnij dostęp'], 'pt-BR': ['Revogar'], tr: ['Geri çek'], vi: ['Thu hồi'] },
  reset: { da: ['Nulstil'], de: ['Zurücksetzen'], es: ['Restablecer', 'Reiniciar'], fr: ['Réinitialiser'], id: ['Atur ulang'],
    it: ['Reimposta', 'Ripristina'], nl: ['Opnieuw instellen', 'Resetten'], pl: ['Zresetuj', 'Resetuj'], 'pt-BR': ['Redefinir'], tr: ['Sıfırla'], vi: ['Đặt lại'] },
  buy: { da: ['Køb'], de: ['Kaufen'], es: ['Comprar'], fr: ['Acheter'], id: ['Beli'],
    it: ['Acquista', 'Compra'], nl: ['Kopen'], pl: ['Kup'], 'pt-BR': ['Comprar'], tr: ['Satın al'], vi: ['Mua'] },
  pay: { da: ['Betal'], de: ['Bezahlen', 'Jetzt zahlen'], es: ['Pagar'], fr: ['Payer'], id: ['Bayar'],
    it: ['Paga'], nl: ['Betalen'], pl: ['Zapłać'], 'pt-BR': ['Pagar'], tr: ['Öde'], vi: ['Thanh toán'] },
  checkout: { da: ['Til kassen', 'Gå til betaling'], de: ['Zur Kasse'], es: ['Finalizar compra', 'Tramitar pedido'],
    fr: ['Passer à la caisse', 'Commander'], id: ['Checkout', 'Bayar'], it: ['Alla cassa', 'Procedi all’acquisto'],
    nl: ['Afrekenen', 'Naar de kassa'], pl: ['Do kasy'], 'pt-BR': ['Finalizar compra', 'Fechar pedido'], tr: ['Ödemeye geç'], vi: ['Thanh toán'] },
  transfer: { da: ['Overfør'], de: ['Überweisen', 'Übertragen', 'Transferieren'], es: ['Transferir'], fr: ['Transférer', 'Virer', 'Virement'],
    id: ['Transfer'], it: ['Trasferisci', 'Bonifico'], nl: ['Overmaken', 'Overboeken', 'Overdragen'], pl: ['Przelej', 'Przekaż', 'Wykonaj przelew'],
    'pt-BR': ['Transferir'], tr: ['Aktar', 'Havale'], vi: ['Chuyển', 'Chuyển khoản', 'Chuyển tiền'] },
  subscribe: { da: ['Abonner'], de: ['Abonnieren'], es: ['Suscribirse'], fr: ['S’abonner'], id: ['Berlangganan'],
    it: ['Iscriviti', 'Abbonati'], nl: ['Abonneren'], pl: ['Subskrybuj', 'Zasubskrybuj'], 'pt-BR': ['Assinar', 'Inscrever-se'], tr: ['Abone ol'], vi: ['Đăng ký'] },
  invite: { da: ['Inviter', 'Invitér'], de: ['Einladen'], es: ['Invitar'], fr: ['Inviter', 'Invitez'], id: ['Undang', 'Mengundang'],
    it: ['Invita'], nl: ['Uitnodigen'], pl: ['Zaproś'], 'pt-BR': ['Convidar'], tr: ['Davet et'], vi: ['Mời'] },
  approve: { da: ['Godkend'], de: ['Genehmigen'], es: ['Aprobar'], fr: ['Approuver'], id: ['Setujui'],
    it: ['Approva'], nl: ['Goedkeuren'], pl: ['Zatwierdź'], 'pt-BR': ['Aprovar'], tr: ['Onayla'], vi: ['Phê duyệt'] },
  merge: { da: ['Flet', 'Sammenflet'], de: ['Zusammenführen', 'Mergen'], es: ['Fusionar', 'Combinar'], fr: ['Fusionner'], id: ['Gabungkan'],
    it: ['Unisci'], nl: ['Samenvoegen'], pl: ['Scal', 'Połącz'], 'pt-BR': ['Mesclar', 'Unir'], tr: ['Birleştir'], vi: ['Hợp nhất', 'Gộp'] },
  deploy: { da: ['Udrul', 'Implementer'], de: ['Bereitstellen', 'Ausrollen'], es: ['Implementar', 'Desplegar'], fr: ['Déployer'], id: ['Sebarkan'],
    it: ['Distribuisci'], nl: ['Uitrollen', 'Implementeren'], pl: ['Wdróż'], 'pt-BR': ['Implantar', 'Implementar'], tr: ['Dağıt', 'Yayına al'], vi: ['Triển khai'] },
  download: { da: ['Hent', 'Download'], de: ['Herunterladen', 'Downloaden'], es: ['Descargar'], fr: ['Télécharger'], id: ['Unduh'],
    it: ['Scarica'], nl: ['Downloaden'], pl: ['Pobierz'], 'pt-BR': ['Baixar'], tr: ['İndir'], vi: ['Tải xuống', 'Tải về'] },
  upload: { da: ['Upload'], de: ['Hochladen'], es: ['Subir', 'Cargar'], fr: ['Téléverser', 'Importer un fichier'], id: ['Unggah'],
    it: ['Carica'], nl: ['Uploaden'], pl: ['Prześlij', 'Wgraj'], 'pt-BR': ['Carregar'], tr: ['Yükle'], vi: ['Tải lên'] },
  overwrite: { da: ['Overskriv'], de: ['Überschreiben'], es: ['Sobrescribir', 'Reemplazar'], fr: ['Écraser', 'Remplacer'], id: ['Timpa'],
    it: ['Sovrascrivi'], nl: ['Overschrijven'], pl: ['Nadpisz', 'Zastąp'], 'pt-BR': ['Sobrescrever', 'Substituir'], tr: ['Üzerine yaz'], vi: ['Ghi đè'] },
};

test('every verb on the English approval list has a form in every Latin-script language', () => {
  const source = readFileSync(new URL('../extension/lib/browser-control-safety.mjs', import.meta.url), 'utf8');
  const english = source.match(/const APPROVAL_LABEL_RE = \/\\b\(\?:([a-z|]+)\)/)[1].split('|');
  assert.deepEqual(Object.keys(VERBS).sort(), english.sort());
  const failures = [];
  for (const [verb, forms] of Object.entries(VERBS)) {
    assert.deepEqual(Object.keys(forms), Object.keys(BUTTONS), verb);
    for (const [locale, names] of Object.entries(forms)) failures.push(...missed(names).map((name) => `${verb} ${locale}: ${name}`));
  }
  assert.deepEqual(failures, []);
});

test('YOLO mode asks about the guide words in every Latin-script language the extension ships', () => {
  const failures = Object.entries(BUTTONS)
    .map(([locale, names]) => [locale, missed(names)])
    .filter(([, names]) => names.length);
  assert.deepEqual(failures, []);
});

// The extension's own translations are a second, drift-proof source: whatever it calls these buttons in a
// language, YOLO mode must treat the same way it treats the English word.
const CATALOG_VERBS = ['Send', 'Delete', 'Remove', 'Cancel', 'Discard', 'Upload', 'Download', 'Reset', 'Approve',
  'Allow', 'Accept', 'Share', 'Archive', 'Reply', 'Comment', 'Sign out', 'Confirm', 'Publish'];
const LATIN = /^[^\p{L}]*\p{Script=Latin}/u;

test('YOLO mode asks about the catalog translation of every action it asks about in English', async () => {
  assert.deepEqual(missed(CATALOG_VERBS), []);
  const failures = [];
  const files = readdirSync(new URL('../extension/lib/locales/', import.meta.url))
    .filter((file) => file.endsWith('.mjs') && file !== 'en.mjs');
  for (const file of files) {
    const table = (await import(`../extension/lib/locales/${file}`)).default;
    for (const [key, english] of Object.entries(en)) {
      // Unused key whose translations all read "create group chat"; it is not a Cancel button.
      if (key === 'bot_mode.group_cancel') continue;
      const translated = table[key];
      if (CATALOG_VERBS.includes(english) && translated && LATIN.test(translated) && !asks(translated)) {
        failures.push(`${file.replace('.mjs', '')} ${english}: ${translated}`);
      }
    }
  }
  assert.deepEqual([...new Set(failures)], []);
});

test('a whole-label word counts when it is what the control shows', () => {
  assert.equal(yoloPressStillOrdinary({ role: 'button', name: 'Options', visibleText: 'Posten' }), false);
});

test('ordinary labels still run without a card', () => {
  const ordinary = ['Search', 'Next', 'Open menu', 'Show details', 'Sort by date', 'Filter', 'Suchen', 'Weiter',
    'Buscar', 'Rechercher', 'Cerca', 'Zoeken', 'Szukaj', 'Ara', 'Cari', 'Tìm kiếm', 'Delhi', 'Delivery options',
    'Detalles del envío', 'Ver más del autor', 'Events at 5pm', 'Resumen del 2023', 'Perfil dele', 'Deel 2', 'Del 2',
    'STEM courses', 'Daftar produk', 'Kotak masuk', '12 Folgen', 'Suivre mon colis', 'Voter guide', 'Importer details',
    'Posting rules', 'Einladungen', 'Übertragung läuft', 'Widerrufsbelehrung', 'Posteingang', 'Transferencias', 'Invitaciones',
    'Desplegar menú', 'Virements', 'Invitations', 'Posta in arrivo', 'Bonifici', 'Opgeslagen plaatsen', 'Uitnodigingen',
    'Undang-undang privasi', 'Postingan', 'Overførsler', 'Hent flere', 'Zaproszenia', 'Przelewy', 'Convites', 'Gönderiler',
    'İndirim', 'Bài đăng', 'Chuyển đổi ngôn ngữ', 'Mời bạn xem', 'Połącz się z nami', 'Mandarin lessons'];
  assert.deepEqual(ordinary.filter(asks), []);
});
