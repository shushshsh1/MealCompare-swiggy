// Partner/ops console API: restaurant-funded off-peak promotions. Protected by ADMIN_TOKEN (disabled when unset).
import { Router, type NextFunction, type Request, type Response } from 'express';
import { config } from '../config.js';
import { safeEqual } from '../security/crypto.js';
import { createPromotion, deletePromotion, listPromotions, setPromotionActive } from '../features/promotions.js';
import { ah, HttpError, str } from './http.js';

export const adminRouter = Router();

function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!config.adminToken) return next(new HttpError(403, 'Partner console is disabled. Set ADMIN_TOKEN to enable it.', 'DISABLED'));
  const got = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!got || !safeEqual(got, config.adminToken)) return next(new HttpError(403, 'Invalid partner console token', 'FORBIDDEN'));
  next();
}
adminRouter.use(requireAdmin);

const toMin = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new HttpError(400, 'Times must be HH:MM');
  return Number(m[1]) * 60 + Number(m[2]);
};

adminRouter.get('/promotions', ah(async (_req, res) => res.json(listPromotions())));
adminRouter.post('/promotions', ah(async (req, res) => {
  try {
    createPromotion({
      restaurantId: str(req.body?.restaurantId, 40), restaurantName: str(req.body?.restaurantName, 80),
      couponCode: str(req.body?.couponCode, 40), headline: str(req.body?.headline, 120),
      startMinute: toMin(str(req.body?.start, 5)), endMinute: toMin(str(req.body?.end, 5)),
      days: Array.isArray(req.body?.days) ? req.body.days.map(Number) : undefined,
    });
  } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, (e as Error).message); }
  res.json(listPromotions());
}));
adminRouter.patch('/promotions/:id', ah(async (req, res) => { setPromotionActive(String(req.params.id), !!req.body?.active); res.json(listPromotions()); }));
adminRouter.delete('/promotions/:id', ah(async (req, res) => { deletePromotion(String(req.params.id)); res.json(listPromotions()); }));
