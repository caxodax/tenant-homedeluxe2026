import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPosTicketItemKey, removePosTicketItem } from '@/lib/pos/ticket-items';

const ROOT = path.resolve(import.meta.dirname, '../..');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('UX-02: removePosTicketItem elimina únicamente la línea identificada por itemKey sin borrar otras variantes del mismo producto', () => {
  const itemA = { ticket_item_id: 'prod-1::rojo', product: { id: 'prod-1' }, quantity: 1 };
  const itemB = { ticket_item_id: 'prod-1::azul', product: { id: 'prod-1' }, quantity: 2 };
  const simpleItem = { product: { id: 'prod-2' }, quantity: 1 };

  const afterVariantRemove = removePosTicketItem([itemA, itemB, simpleItem], getPosTicketItemKey(itemA));
  assert.deepEqual(
    afterVariantRemove.map((i) => getPosTicketItemKey(i)),
    ['prod-1::azul', 'prod-2']
  );

  const afterSimpleRemove = removePosTicketItem(afterVariantRemove, 'prod-2');
  assert.deepEqual(
    afterSimpleRemove.map((i) => getPosTicketItemKey(i)),
    ['prod-1::azul']
  );
});

test('UX-02: POS móvil usa removeFromTicket(itemKey), monta ConnectivityIndicator sin alert(), y Storefront elimina xs:', () => {
  const posDir = path.join(ROOT, 'app/t/[slug]/(pos)/pos');
  const posSrc = fs
    .readdirSync(posDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(posDir, entry.name), 'utf8'))
    .join('\n');
  assert.equal(posSrc.includes('removeFromTicket(item.product.id)'), false);
  assert.match(posSrc, /removeFromTicket\(itemKey\)/);
  assert.equal(posSrc.includes('alert('), false);
  assert.match(posSrc, /<ConnectivityIndicator\s*\/>/);

  const headerSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/storefront-header.tsx'),
    'utf8'
  );
  assert.match(headerSrc, /hidden sm:flex/);

  const catalogSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/storefront-catalog.tsx'),
    'utf8'
  );
  assert.match(catalogSrc, /sticky top-\[60px\] sm:top-\[70px\]/);

  const files = [...walkFiles(path.join(ROOT, 'app')), ...walkFiles(path.join(ROOT, 'components'))];
  const xsMatches = files.filter((f) => fs.readFileSync(f, 'utf8').includes('xs:'));
  assert.deepEqual(xsMatches, []);
});
