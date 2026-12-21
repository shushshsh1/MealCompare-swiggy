// Ordered migration registry. Add new files as migrations/NNN_name.ts and append them here; never edit applied ones.
import init001 from './migrations/001_init.js';
import pending002 from './migrations/002_pending_cart_cleanup.js';
import favourites003 from './migrations/003_favourites.js';
export const MIGRATIONS: { name: string; sql: string }[] = [
  { name: '001_init', sql: init001 },
  { name: '002_pending_cart_cleanup', sql: pending002 },
  { name: '003_favourites', sql: favourites003 },
];
