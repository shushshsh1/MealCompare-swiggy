import { describe, expect, it } from 'vitest';
import { parseIntentRules } from '../server/ai/intent';

describe('rules-based intent parser (used when no AI key is configured)', () => {
  it('extracts dish, veg, budget and time', () => {
    const i = parseIntentRules('veg burger under ₹150 in 25 mins');
    expect(i).toMatchObject({ dish: 'burger', vegOnly: true, budget: 150, maxEtaMin: 25, quantity: 1, source: 'rules' });
  });
  it('treats non-veg as not veg-only and finds extras for a basket', () => {
    const i = parseIntentRules('2 chicken burgers with fries and a coke, non-veg, below rs 300');
    expect(i.vegOnly).toBe(false);
    expect(i.quantity).toBe(2);
    expect(i.budget).toBe(300);
    expect(i.extras).toEqual(['fries', 'coke']);
    expect(i.flavour).toBe('chicken');
  });
  it('captures things to avoid', () => {
    expect(parseIntentRules('biryani without egg').avoid).toEqual(['egg']);
  });
});

describe('natural-language intents from the brief', () => {
  it('understands budget, spice, similarity, people and situations', () => {
    expect(parseIntentRules('spicy burger under ₹200')).toMatchObject({ dish: 'spicy burger', budget: 200, flavour: 'spicy', kind: 'dish' });
    expect(parseIntentRules('something like paneer tikka but cheaper')).toMatchObject({ kind: 'similar', similarTo: 'paneer tikka' });
    expect(parseIntentRules('filling dinner for two under ₹400')).toMatchObject({ kind: 'budget_meal', people: 2, budget: 400, situation: 'filling' });
    expect(parseIntentRules('quick lunch')).toMatchObject({ kind: 'budget_meal', situation: 'quick_lunch', maxEtaMin: 30 });
    expect(parseIntentRules('2 burgers with fries')).toMatchObject({ dish: 'burger', quantity: 2, extras: ['fries'] });
    expect(parseIntentRules('burger under rs 150').budget).toBe(150);
  });
});
