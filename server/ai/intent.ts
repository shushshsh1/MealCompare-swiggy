// Natural-language food intent: "veg burger under ₹150 in 20 mins with fries" -> structured filters.
// Uses Gemini when GEMINI_API_KEY is set; otherwise (or on any AI failure) a deterministic parser.
import { GoogleGenAI, Type } from '@google/genai';
import { config } from '../config.js';
import type { Intent } from '../../shared/types.js';

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const FILLER = /\b(i\s*(?:want|need|am craving|crave)|craving|get me|show me|find|order|some|something|please|tonight|today|now|cheap|cheapest|best|good|nearby|near me|for me|for dinner|for lunch|for breakfast|a|an|the|i have|left|have|budget|of|and|only|delivered|to my hostel|hostel)\b/gi;

const MEAL_WORDS = /^(dinner|lunch|breakfast|meal|food|snack|snacks|something|anything|treat|late night snack|midnight snack)$/;
const SITUATIONS: [RegExp, Intent['situation']][] = [
  [/\b(late[\s-]?night|midnight|after 11|night snack)\b/, 'late_night'],
  [/\b(quick lunch|quick bite|in a hurry|fast lunch)\b/, 'quick_lunch'],
  [/\b(filling|heavy|hearty|full meal|stomach full)\b/, 'filling'],
  [/\b(comfort food|comforting|homely|ghar ka)\b/, 'comfort'],
  [/\b(treat|celebrat\w*|party)\b/, 'treat'],
];

export function parseIntentRules(text: string): Intent {
  let t = ` ${text.toLowerCase().replace(/\brs\.?\s*(?=\d)|\binr\s*(?=\d)/g, '₹')} `; // not the "rs" in "burgers"
  const pick = (re: RegExp) => { const m = t.match(re); if (m) t = t.replace(m[0], ' '); return m; };
  // "something like paneer tikka but cheaper", "cheaper than X", "similar to X"
  const likeM = pick(/(?:something\s+)?(?:like|similar to)\s+(?:a\s+|an\s+|the\s+)?([a-z][a-z\s'-]{2,40}?)\s+but\s+cheaper\b/) || pick(/\bcheaper\s+(?:than|version of|alternative to)\s+([a-z][a-z\s'-]{2,40}?)(?=\s+(?:under|below|in|within|for|with)\b|\s*$)/) || pick(/\bsimilar to\s+([a-z][a-z\s'-]{2,40}?)(?=\s+(?:under|below|in|within|for|with)\b|\s*$)/);
  const peopleM = pick(/\bfor\s+(two|three|four|five|six|\d)\s*(?:people|persons|of us|friends)?\b/) || pick(/\b(two|three|four|\d)\s+(?:people|persons|of us)\b/);
  const situation = SITUATIONS.find(([re]) => re.test(t))?.[1];
  if (situation) for (const [re] of SITUATIONS) t = t.replace(re, ' ');
  const budgetM = pick(/(?:under|below|within|less than|upto|up to|max|budget(?: of)?|for)\s*₹?\s*(\d{2,5})\b/) || pick(/₹\s*(\d{2,5})\b/);
  const etaM = pick(/(?:in|within|under)\s*(\d{1,3})\s*(?:min|mins|minutes)\b/) || pick(/\b(\d{1,3})\s*(?:min|mins|minutes)\b/);
  const nonVeg = /\bnon[\s-]?veg\b/.test(t);
  const vegOnly = !nonVeg && /\b(veg|vegetarian|pure veg|jain)\b/.test(t);
  t = t.replace(/\bnon[\s-]?veg\b|\bpure veg\b|\bvegetarian\b|\bveg\b|\bjain\b/g, ' ');
  const avoid: string[] = [];
  t = t.replace(/\b(?:no|without|avoid)\s+([a-z]+)/g, (_, w) => { avoid.push(w); return ' '; });
  const parts = t.split(/\s*(?:\bwith\b|\bplus\b|\+|,|&|\band\b)\s*/).map((p) => p.replace(FILLER, ' ').replace(/[^a-z0-9\s'-]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  let quantity = 1;
  let dish = parts[0] || "";
  const qm = dish.match(/^(\d+|one|two|three|four|five|six)\s+(.*)$/);
  if (qm) { quantity = Number(qm[1]) || NUM_WORDS[qm[1]] || 1; dish = qm[2]; }
  dish = dish.replace(/s$/, '') || dish;
  const flavourM = dish.match(/\b(spicy|cheese|cheesy|paneer|chicken|aloo|tikki|korean|peri peri|mutton|egg|mushroom|tandoori|butter)\b/);
  const extras = parts.slice(1).map((p) => p.replace(/^(\d+|one|two)\s+/, '').trim()).filter(Boolean).slice(0, 4);
  const budget = budgetM ? Number(budgetM[1]) : undefined;
  const maxEtaMin = etaM ? Number(etaM[1]) ?? undefined : situation === 'quick_lunch' ? 30 : undefined;
  const people = peopleM ? Number(peopleM[1]) || NUM_WORDS[peopleM[1]] || undefined : undefined;
  const similarTo = likeM ? likeM[1].trim().replace(/s$/, '') : undefined;
  const vague = !dish || MEAL_WORDS.test(dish);
  // Budget meals: "filling dinner for two under ₹400", "dinner under 200": the student wants a meal, not one dish.
  const kind: Intent['kind'] = similarTo ? 'similar' : (vague || (people && people > 1) || situation === 'filling') && (budget || people || situation) ? 'budget_meal' : 'dish';
  const finalDish = similarTo || (vague ? '' : dish) || (situation ? SITUATION_QUERY[situation] : '') || text.trim();
  return {
    dish: finalDish,
    flavour: flavourM ? flavourM[1].replace(' ', '-') : undefined,
    vegOnly, budget, maxEtaMin, quantity, extras, avoid, source: 'rules',
    kind, people, situation, similarTo,
    summary: describe({ dish: finalDish, vegOnly, budget, maxEtaMin, extras, quantity, people, kind }),
  };
}

/** Swiggy search terms used when the student describes a situation rather than a dish. */
export const SITUATION_QUERY: Record<NonNullable<Intent['situation']>, string> = {
  late_night: 'maggi', quick_lunch: 'thali', filling: 'thali', comfort: 'dal khichdi', treat: 'brownie',
};

function describe(i: { dish: string; vegOnly: boolean; budget?: number; maxEtaMin?: number; extras: string[]; quantity: number; people?: number; kind?: Intent['kind'] }) {
  return [
    i.kind === 'similar' ? 'cheaper alternatives to' : i.kind === 'budget_meal' ? 'a meal' : '',
    i.people && i.people > 1 ? `for ${i.people}` : '',
    `${i.quantity > 1 ? i.quantity + ' × ' : ''}${i.vegOnly ? 'veg ' : ''}${i.dish}`,
    i.extras.length ? `with ${i.extras.join(', ')}` : '',
    i.budget ? `under ₹${i.budget}` : '',
    i.maxEtaMin ? `in ${i.maxEtaMin} min` : '',
  ].filter(Boolean).join(' · ');
}

let client: GoogleGenAI | null = null;
function ai() {
  if (!config.geminiApiKey) return null;
  client ??= new GoogleGenAI({ apiKey: config.geminiApiKey });
  return client;
}
export const aiEnabled = () => !!config.geminiApiKey;

const aiCache = new Map<string, Intent>();
/** True when the deterministic parser already understood the message well; then no AI round-trip is spent. */
function rulesAreConfident(i: Intent, text: string) {
  return i.kind !== 'dish' || (i.dish.split(' ').length <= 3 && i.dish.length >= 3 && text.length <= 60);
}

export async function parseIntent(text: string): Promise<Intent> {
  const fallback = parseIntentRules(text);
  const g = ai();
  if (!g || rulesAreConfident(fallback, text)) return fallback;
  const cached = aiCache.get(text.toLowerCase());
  if (cached) return cached;
  try {
    const res = await Promise.race([
      g.models.generateContent({
        model: config.geminiModel,
        contents: `Extract a food-ordering intent from this Indian college student's message. Use short Swiggy search terms for dishes (e.g. "burger", "paneer wrap", "cold coffee"). Message: ${JSON.stringify(text.slice(0, 400))}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              dish: { type: Type.STRING }, flavour: { type: Type.STRING }, vegOnly: { type: Type.BOOLEAN },
              budget: { type: Type.NUMBER }, maxEtaMin: { type: Type.NUMBER }, quantity: { type: Type.NUMBER },
              extras: { type: Type.ARRAY, items: { type: Type.STRING } }, avoid: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['dish'],
          },
        },
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('AI timeout')), 6000)),
    ]);
    const j = JSON.parse(res.text || '{}');
    if (!j.dish) return fallback;
    const intent: Intent = {
      dish: String(j.dish).slice(0, 60),
      flavour: j.flavour ? String(j.flavour).toLowerCase().slice(0, 30) : undefined,
      vegOnly: !!j.vegOnly,
      budget: j.budget > 0 ? Math.round(j.budget) : undefined,
      maxEtaMin: j.maxEtaMin > 0 ? Math.round(j.maxEtaMin) : undefined,
      quantity: Math.max(1, Math.min(10, Math.round(j.quantity || 1))),
      extras: (j.extras || []).map(String).slice(0, 4),
      avoid: (j.avoid || []).map(String).slice(0, 5),
      source: 'ai',
      summary: '',
      kind: fallback.kind, people: fallback.people, situation: fallback.situation, similarTo: fallback.similarTo,
    };
    intent.summary = describe(intent);
    if (aiCache.size > 500) aiCache.clear();
    aiCache.set(text.toLowerCase(), intent);
    return intent;
  } catch {
    return fallback;
  }
}

/** A short assistant reply grounded ONLY in the comparison numbers passed in. */
export async function chatReply(userText: string, facts: string): Promise<string | null> {
  const g = ai();
  if (!g) return null;
  try {
    const res = await Promise.race([
      g.models.generateContent({
        model: config.geminiModel,
        contents: `You are MealCompare inside Swiggy Food. Reply in 2-3 short friendly sentences to the student. Use ONLY these live Swiggy facts; never invent restaurants, prices, ETAs or offers. If facts are empty, say what is missing.\nFACTS:\n${facts}\nSTUDENT: ${userText.slice(0, 400)}`,
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('AI timeout')), 8000)),
    ]);
    return (res.text || '').trim() || null;
  } catch {
    return null;
  }
}
