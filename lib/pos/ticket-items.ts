export interface PosTicketKeyedItem {
  ticket_item_id?: string;
  product: {
    id: string;
  };
}

export function getPosTicketItemKey(item: PosTicketKeyedItem): string {
  return item.ticket_item_id || item.product.id;
}

export function removePosTicketItem<T extends PosTicketKeyedItem>(
  items: T[],
  itemKeyOrId: string
): T[] {
  return items.filter((item) => getPosTicketItemKey(item) !== itemKeyOrId);
}
