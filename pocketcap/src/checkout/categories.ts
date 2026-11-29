/**
 * Fixed, known category IDs and the starter English lexicon (M3).
 *
 * KNOWN_CATEGORY_IDS is the only vocabulary that ever leaves the device in an
 * explain payload; any other (user-defined) category ID is projected to `other`.
 * M6 extends the lexicon per locale; the ID set stays fixed.
 */
export const KNOWN_CATEGORY_IDS = [
  'groceries',
  'dining',
  'transport',
  'electronics',
  'entertainment',
  'health',
  'shopping',
  'discretionary',
  'home',
  'subscriptions',
  'travel',
] as const;
export type KnownCategoryId = (typeof KNOWN_CATEGORY_IDS)[number];

/** Egress bucket for any category not in KNOWN_CATEGORY_IDS. */
export const OTHER_CATEGORY_ID = 'other' as const;

export function isKnownCategoryId(id: string): id is KnownCategoryId {
  return (KNOWN_CATEGORY_IDS as readonly string[]).includes(id);
}

/** Order matters: candidate lists and the "primary" candidate follow this order. */
export const ENGLISH_CATEGORY_LEXICON: Readonly<Record<KnownCategoryId, readonly string[]>> = {
  groceries: ['grocery', 'groceries', 'supermarket', 'food shopping', 'produce'],
  dining: ['coffee', 'lunch', 'dinner', 'breakfast', 'restaurant', 'cafe', 'takeaway', 'pizza', 'burger'],
  transport: ['taxi', 'uber', 'bus', 'train', 'tram', 'fuel', 'petrol', 'parking', 'ticket'],
  electronics: ['headphone', 'headphones', 'laptop', 'phone', 'charger', 'tv', 'camera', 'keyboard', 'monitor', 'vr', 'headset', 'console', 'playstation', 'xbox', 'tablet', 'ipad', 'iphone', 'smartwatch', 'speaker', 'drone', 'computer', 'gpu'],
  entertainment: ['movie', 'cinema', 'concert', 'game', 'games', 'netflix', 'spotify'],
  health: ['pharmacy', 'medicine', 'doctor', 'dentist', 'vitamins'],
  shopping: ['shirt', 'shoes', 'jacket', 'clothes', 'jeans', 'dress', 'sneakers'],
  discretionary: ['gift', 'treat', 'fun', 'snack', 'stuff', 'misc'],
  home: ['rent', 'utilities', 'electricity', 'water', 'heating', 'furniture', 'hardware', 'cleaning'],
  subscriptions: ['subscription', 'subscriptions', 'membership', 'icloud', 'gym', 'streaming', 'magazine'],
  travel: ['flight', 'flights', 'hotel', 'hostel', 'airbnb', 'luggage', 'vacation', 'holiday'],
};
