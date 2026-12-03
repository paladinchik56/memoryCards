/**
 * Card pictures on the phone. Every picture has a local copy in
 * <documents>/card_images/ so studying works offline:
 *   cards.image        name on the server (card_images/<user>/<file>), or null
 *   cards.local_image  file:// URI of the local copy, or null (not downloaded yet)
 *   cards.image_dirty  1 = local_image is a new picture not uploaded yet
 * Uploading happens in sync.ts, downloading in cachePictures() after a sync.
 * masks: JSON [[x, y, w, h], ...] as fractions of the picture = the areas
 * (labels) covered on the question side.
 */
import type { SQLiteDatabase } from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

export type Mask = [number, number, number, number];

export function parseMasks(json: string | null | undefined): Mask[] {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((m) => Array.isArray(m) && m.length === 4 && m.every((n) => typeof n === 'number')) : [];
  } catch {
    return [];
  }
}

const folder = () => {
  const dir = new Directory(Paths.document, 'card_images');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
};

/** Copy a picked / photographed picture into the app's folder (the picker's cache can be cleared). */
export function keepPicture(uri: string): string {
  const ext = (uri.split('?')[0].match(/\.(jpe?g|png|webp|gif)$/i)?.[1] ?? 'jpg').toLowerCase();
  const dst = new File(folder(), `${Crypto.randomUUID()}.${ext}`);
  new File(uri).copySync(dst);
  return dst.uri;
}

/** Shown picture: the local copy, else the server file (online only). */
export function pictureUri(card: { image?: string | null; local_image?: string | null }, server: string | null | undefined): string | null {
  if (card.local_image) return card.local_image;
  if (card.image && server) return `${server.replace(/\/+$/, '')}/media/${card.image}`;
  return null;
}

/** Download pictures that have no local copy yet (own and added cards). Errors are skipped. */
export async function cachePictures(db: SQLiteDatabase, server: string) {
  const base = server.replace(/\/+$/, '');
  for (const table of ['cards', 'added_cards'] as const) {
    const rows = await db.getAllAsync<{ uuid: string; image: string }>(
      `SELECT uuid, image FROM ${table} WHERE image IS NOT NULL AND image != '' AND local_image IS NULL`,
    );
    for (const r of rows) {
      try {
        // Copies of a card share the server file, so they share the local one too.
        const file = new File(folder(), r.image.split('/').pop() as string);
        if (!file.exists) await File.downloadFileAsync(`${base}/media/${r.image}`, file);
        await db.runAsync(`UPDATE ${table} SET local_image = ? WHERE uuid = ? AND image = ?`, file.uri, r.uuid, r.image);
      } catch {
        /* offline or gone: try again after the next sync */
      }
    }
  }
}

/** Props for <FlashCard picture>: null for a card without a picture. */
export function cardPicture(
  card: { image?: string | null; local_image?: string | null; masks?: string | null }, server: string | null | undefined,
) {
  if (!card.image && !card.local_image) return null;
  return { uri: pictureUri(card, server), masks: parseMasks(card.masks) };
}
