// Types shared by the MealCompare server and web client.
// Every price, rating, ETA, distance and offer in these shapes comes from a live Swiggy MCP response.

export type SaverMode = 'super_saver' | 'balanced' | 'convenience';
export type CompareTab = 'lowest' | 'popular' | 'fastest' | 'nearest';

export interface McpTraceEntry {
  tool: string;
  label: string;
  stage: 1 | 2 | 3;
  ms: number;
  ok: boolean;
  detail: string;
  cached?: boolean;
}

export interface ApiError { error: string; code?: 'SIGN_IN_REQUIRED' | 'TOOL_UNAVAILABLE' | 'CART_NOT_EMPTY' | 'CART_CONSENT_REQUIRED' | 'BAD_REQUEST' | 'SWIGGY_ERROR' | 'NOT_FOUND' | 'FORBIDDEN' | 'DISABLED' | 'RATE_LIMITED' | 'TIMEOUT' | 'CART_OTHER_RESTAURANT' | 'NEEDS_CHOICES'; detail?: unknown }

export interface SwiggyAddress { id: string; label: string; area: string; tag?: string }

export interface SessionStatus {
  signedIn: boolean;
  address: SwiggyAddress | null;
  addresses: SwiggyAddress[];
  cartConsent: boolean;
  orderPlacementEnabled: boolean;
  aiEnabled: boolean;
  tools: string[];
  warning?: string;
}

export interface Intent {
  dish: string;
  flavour?: string;
  vegOnly: boolean;
  budget?: number;
  maxEtaMin?: number;
  quantity: number;
  extras: string[];      // other dishes for a basket, e.g. "fries", "coke"
  avoid: string[];
  source: 'ai' | 'rules';
  summary: string;
  /** dish: compare one dish; similar: cheaper alternatives to a dish; budget_meal: best meal within a budget */
  kind?: 'dish' | 'similar' | 'budget_meal';
  people?: number;
  situation?: 'late_night' | 'quick_lunch' | 'filling' | 'comfort' | 'treat';
  similarTo?: string;
}

export interface MenuHit {
  menuItemId: string;
  name: string;
  price: number | null;
  isVeg: boolean | null;
  restaurantId: string;
  restaurantName: string;
  imageUrl?: string;
  rating?: number | null;
  totalRatings?: string | null;
  isBestseller?: boolean;
  needsCustomisation: boolean;
  inStock: boolean;
}

export interface FlavourChip { token: string; label: string; count: number; imageUrl?: string; minPrice: number | null }

export interface DishSearchResult {
  query: string;
  intent: Intent;
  flavours: FlavourChip[];
  hits: MenuHit[];
  trace: McpTraceEntry[];
}

export interface RestaurantInfo {
  id: string;
  name: string;
  rating: number | null;
  totalRatings: string | null;
  etaMin: number | null;
  etaRange: string | null;
  distanceKm: number | null;
  areaName: string | null;
  open: boolean;
  offerText: string | null;
  imageUrl?: string;
}

export interface BillLine { name: string; quantity: number; total: number }

export interface Bill {
  itemTotal: number;
  deliveryCharge: number;
  deliveryStrikeoff: number | null;
  taxesAndCharges: number;           // Swiggy reports taxes, platform & packaging charges as one figure
  couponCode: string | null;
  couponDiscount: number;
  freeDelivery: boolean;
  toPay: number;
  lines: BillLine[];
}

export interface OfferNudge {
  couponCode: string | null;
  title: string;
  addAmount: number;          // rupees more needed on item total
  estimatedSaving: number | null;
  source: 'swiggy_coupon';
}

export interface PartnerPromo { id: string; headline: string; couponCode: string; window: string; applicable: boolean }

export interface ComparisonOption {
  restaurant: RestaurantInfo;
  items: MenuHit[];
  missing: string[];           // basket items this outlet does not have
  bill: Bill | null;           // null when a live bill could not be produced
  billStatus: 'live' | 'menu_only' | 'error';
  billNote?: string;
  /** Present when no live bill: a payable estimate derived from a real Swiggy bill at this kitchen. */
  estimate?: { toPay: number; basis: string } | null;
  /** Plain-language reasons this option ranks where it does, built only from Swiggy facts shown on screen. */
  reasons?: string[];
  nudge: OfferNudge | null;
  promo: PartnerPromo | null;
  sponsored: boolean;
  overBudget: boolean;
  scores: { lowest: number; popular: number; fastest: number; nearest: number | null };
}

export interface CompareRequest {
  query: string;
  flavour?: string;
  items?: { name: string; quantity: number }[];   // Compare My Usual Order
  saverMode: SaverMode;
  vegOnly?: boolean;
  budget?: number;
  maxEtaMin?: number;
  priceLive?: boolean;
}

export interface CompareResponse {
  query: string;
  mode: 'dish' | 'basket';
  saverMode: SaverMode;
  options: ComparisonOption[];          // organic results, sponsored excluded
  sponsored: ComparisonOption | null;   // Swiggy-labelled "(Ad)" listing, shown in its own slot, never ranked as organic
  picks: Partial<Record<CompareTab, string>>; // restaurant ids
  order: Record<CompareTab, string[]>;
  nearestAvailable: boolean;
  priced: boolean;
  /** idle: live pricing not requested; running: bills are still arriving; done; blocked: see pricingBlockedReason */
  pricingStatus: 'idle' | 'running' | 'done' | 'blocked';
  pricedCount: number;
  pricingTarget: number;
  pricingBlockedReason?: string;
  spread: { min: number; max: number } | null;
  weeklyBudgetLeft: number | null;
  trace: McpTraceEntry[];
  generatedAt: number;
}

export interface PastOrder {
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  total: number | null;
  itemsText: string;
  orderedAt: string;
  status: string;
  items: { menuItemId?: string; name: string; quantity: number }[];
}

export interface CheaperTwinResult {
  order: PastOrder;
  original: ComparisonOption | null;
  twin: ComparisonOption | null;
  saving: number | null;
  note: string;
  trace: McpTraceEntry[];
}

export interface Preferences {
  saverMode: SaverMode;
  vegOnly: boolean;
  maxEtaMin: number | null;
  favouriteCuisines: string[];
  avoidTerms: string[];
}

export interface BudgetStatus {
  weeklyLimit: number | null;
  spentThisWeek: number | null;
  left: number | null;
  ordersThisWeek: number;
  weekStart: string;
  source: 'swiggy_order_history' | 'unavailable';
  note?: string;
}

export interface UsualOrder { id: string; name: string; items: { name: string; quantity: number }[] }

export interface GroupMember { id: string; name: string; isHost: boolean; isYou: boolean }
export interface GroupItem { id: string; memberId: string; menuItemId: string; name: string; unitPrice: number; quantity: number }
export interface GroupShare { memberId: string; name: string; items: number; feesShare: number; discountShare: number; total: number }
export interface GroupState {
  id: string;
  code: string;
  title: string;
  status: 'open' | 'locked' | 'handed_off';
  restaurant: { id: string; name: string } | null;
  members: GroupMember[];
  items: GroupItem[];
  bill: Bill | null;
  splitMode: 'proportional' | 'equal';
  shares: GroupShare[];
  youAreHost: boolean;
}

export interface TrendBucket { label: string; dish: string; searches: number; users: number }
export interface TrendsResponse { available: boolean; buckets: TrendBucket[]; note: string; minUsers: number }

export interface SaverPassStatus {
  status: 'not_requested' | 'pending_swiggy_authorisation';
  institution?: string;
  benefitsActive: false;
  note: string;
}

export interface AnalyticsSummary {
  windowDays: number;
  searches: number;
  comparisons: number;
  livePricedComparisons: number;
  handoffs: number;
  searchToCompare: number | null;
  compareToHandoff: number | null;
  avgSpread: number | null;             // avg (max - min) payable shown per comparison
  avgSavedVsMax: number | null;
  nudgesShown: number;
  nudgesAccepted: number;
  sponsoredImpressions: number;
  sponsoredClicks: number;
  promoImpressions: number;
  tabUsage: Record<string, number>;
  saverModeUsage: Record<string, number>;
  activeUsers: number;
}

export interface HandoffResult {
  status: 'cart_ready' | 'blocked';
  message: string;
  bill: Bill | null;
  restaurantName: string;
  trace: McpTraceEntry[];
}

export interface ChatTurn { role: 'user' | 'assistant'; text: string }
export interface ChatResponse { reply: string; intent: Intent; compare: CompareResponse | null }

// ---------- Cart (mirrors the user's Swiggy cart) ----------
export interface CartLine {
  key: string;               // identifies the line (item + chosen customisation)
  menuItemId: string;
  name: string;
  quantity: number;
  total: number;             // Swiggy's line total after item-level discounts
  listTotal: number | null;  // pre-discount line total when Swiggy shows a strike-off
  isVeg: boolean | null;
  inStock: boolean;
  imageUrl: string | null;
  customisation: string | null;
}
export interface CartState {
  empty: boolean;
  restaurant: { id: string; name: string } | null;
  items: CartLine[];
  itemCount: number;
  bill: Bill | null;
  issue: string | null;      // e.g. "Restaurant is closed", straight from Swiggy
  addressId: string | null;
  updatedAt: number;
}
export interface CartLineInput {
  restaurantId: string;
  restaurantName: string;
  menuItemId: string;
  name: string;
  quantity?: number;
  variants?: unknown[];
  variantsV2?: unknown[];
  addons?: unknown[];
}
export interface CartChoice { id: string; name: string; price: number; isDefault: boolean }
export interface CartItemOptions {
  available: boolean;
  format: 'variants' | 'variantsV2' | null;
  variantGroups: { groupId: string; name: string; min: number; max: number; choices: CartChoice[] }[];
  addonGroups: { groupId: string; name: string; min: number; max: number; choices: CartChoice[] }[];
  note: string | null;
}

// ---------- Smart discovery ----------
export interface SimilarOption {
  hit: MenuHit;
  restaurant: RestaurantInfo | null;
  similarity: number;            // 0..1 share of name words in common
  shared: string[];              // words both dishes share
  differs: string[];             // words only in the alternative
  saving: number | null;         // menu-price saving vs the reference
  estimate: { toPay: number; basis: string } | null;
}
export interface SimilarResult {
  reference: { name: string; price: number | null; basis: string };
  options: SimilarOption[];
  note: string | null;
  trace: McpTraceEntry[];
}
export interface MealPlan {
  restaurant: RestaurantInfo;
  lines: { hit: MenuHit; quantity: number }[];
  menuTotal: number;
  estimate: { toPay: number; basis: string } | null;
  reasons: string[];
}
export interface BudgetMealResult {
  budget: number;
  people: number;
  query: string;
  plans: MealPlan[];
  headroomNote: string;
  trace: McpTraceEntry[];
}
export interface QuoteResult { bill: Bill | null; note: string | null; trace: McpTraceEntry[] }
export interface Favourite { id: string; kind: 'dish' | 'restaurant'; refId: string; name: string; restaurantId: string | null; restaurantName: string | null; price: number | null; imageUrl: string | null; createdAt: number }
