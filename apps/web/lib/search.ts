/** One hit in the global search. */
export interface SearchHit {
  kind: 'item' | 'customer' | 'receipt' | 'gift-card';
  id: string;
  title: string;
  detail: string;
  href: string;
}
