import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';

import { yoloPressStillOrdinary } from '../extension/lib/browser-control-safety.mjs';
import en from '../extension/lib/locales/en.mjs';

const asks = (name) => yoloPressStillOrdinary({ role: 'button', name }) === false;
const missed = (names) => names.filter((name) => !asks(name));

// guides/security.md: the words YOLO mode always asks about "are checked in the Latin-script languages
// the extension ships". One row per language, one or more button forms per word of that list, plus the
// remove, cancel, discard and reset verbs the English list also asks about.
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

test('ordinary labels still run without a card', () => {
  const ordinary = ['Search', 'Next', 'Open menu', 'Show details', 'Sort by date', 'Filter', 'Suchen', 'Weiter',
    'Buscar', 'Rechercher', 'Cerca', 'Zoeken', 'Szukaj', 'Ara', 'Cari', 'Tìm kiếm', 'Delhi', 'Delivery options',
    'Detalles del envío', 'Ver más del autor', 'Events at 5pm', 'Resumen del 2023', 'Perfil dele', 'Deel 2', 'Del 2',
    'STEM courses', 'Daftar produk', 'Kotak masuk', '12 Folgen', 'Suivre mon colis'];
  assert.deepEqual(ordinary.filter(asks), []);
});
