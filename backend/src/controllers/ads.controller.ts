import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { IAdRepository } from '../infrastructure/database/repositories/ad.repository.js';
import { requireRole } from '../middleware/rbac.middleware.js';
import { validateBody } from '../middleware/validation.middleware.js';

const adBodySchema = z.object({
  title: z.string().min(2).max(120),
  description: z.string().min(2).max(400),
  sponsorName: z.string().min(1).max(80).optional(),
  imageUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://') || u.startsWith('http://'), {
      message: 'imageUrl must be an HTTP(S) URL',
    })
    .nullable()
    .optional(),
  ctaText: z.string().min(1).max(40).optional(),
  targetUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://') || u.startsWith('http://'), {
      message: 'targetUrl must be an HTTP(S) URL',
    }),
  placement: z.enum(['all', 'home', 'insights', 'rewards']).default('all'),
  priority: z.number().int().min(0).max(1000).default(0),
  isActive: z.boolean().default(true),
});

const toggleAdSchema = z.object({
  isActive: z.boolean(),
});

export function createAdsRouter(adRepo: IAdRepository): Router {
  const router = Router();

  // Public/Mobile: fetch active ads
  router.get('/active', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const placement = typeof req.query.placement === 'string' ? req.query.placement : undefined;
      const ads = await adRepo.listActive(placement);
      res.status(200).json({ success: true, ads });
    } catch (err) {
      next(err);
    }
  });

  // Public/Mobile: track ad impression
  router.post('/:id/impression', async (req: Request, res: Response, next: NextFunction) => {
    try {
      await adRepo.recordImpression(String(req.params.id));
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // Public/Mobile: track ad click
  router.post('/:id/click', async (req: Request, res: Response, next: NextFunction) => {
    try {
      await adRepo.recordClick(String(req.params.id));
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createAdminAdsRouter(
  adRepo: IAdRepository,
  authMiddleware: any
): Router {
  const router = Router();
  router.use(authMiddleware);
  router.use(requireRole('ADMIN'));

  router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const ads = await adRepo.listAll();
      res.status(200).json({ success: true, data: ads });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    validateBody(adBodySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ad = await adRepo.create(req.body);
        res.status(201).json({ success: true, data: ad });
      } catch (err) {
        next(err);
      }
    }
  );

  router.put(
    '/:id',
    validateBody(adBodySchema.partial()),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const updated = await adRepo.update(String(req.params.id), req.body);
        if (!updated) {
          return res.status(404).json({ success: false, error: { message: 'Ad not found' } });
        }
        res.status(200).json({ success: true, data: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/:id/toggle',
    validateBody(toggleAdSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const updated = await adRepo.toggle(String(req.params.id), req.body.isActive);
        if (!updated) {
          return res.status(404).json({ success: false, error: { message: 'Ad not found' } });
        }
        res.status(200).json({ success: true, data: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const deleted = await adRepo.delete(String(req.params.id));
      if (!deleted) {
        return res.status(404).json({ success: false, error: { message: 'Ad not found' } });
      }
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
