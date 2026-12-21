// Migration 002: remember a temporary cart MealCompare could not clear (e.g. Swiggy rate limit),
// so it is cleared automatically next time, and only if the cart still holds that restaurant.
export default `
ALTER TABLE sessions ADD COLUMN pending_cart_restaurant TEXT;
`;
