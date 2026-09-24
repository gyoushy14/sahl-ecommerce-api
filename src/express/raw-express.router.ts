/**
 * RAW EXPRESS ROUTER — the deliberate "escape hatch".
 *
 * Everything under /express is handled by a plain express.Router mounted
 * directly on the underlying Express instance (see main.ts). No NestJS
 * guards/pipes/interceptors run here. This proves the architecture:
 *
 *   NestJS (decorators, DI, guards, pipes) is a LAYER ON TOP of Express;
 *   the underlying HTTP server is still Express, and we can drop into it
 *   whenever a route is simpler as plain Express middleware.
 *
 * When would you actually do this in production?
 *  - mount a legacy Express REST route while the rest of the API migrates,
 *  - serve a module that only exists as Express middleware today,
 *  - debug platform-level behavior (headers, timing) without Nest abstractions.
 */
import { NextFunction, Request, Response, Router } from 'express';

export const rawExpressRouter: Router = Router();

/** Native Express middleware — as plain as it gets. */
export function rawRequestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();
  res.on('finish', () => {
    console.log(
      JSON.stringify({
        scope: 'express',
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        latencyMs: Date.now() - startedAt,
      }),
    );
  });
  next();
}

rawExpressRouter.use(rawRequestLogger);

/**
 * Demonstrates direct access to the raw Express request/response objects —
 * bypassing NestJS entirely for this route.
 */
rawExpressRouter.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    framework: 'express',
    note: 'This route is served by a raw express.Router mounted inside the NestJS app.',
    timestamp: new Date().toISOString(),
    uptime: Math.round(process.uptime()),
  });
});

/**
 * Shows how the SAME Express response object NestJS uses can be manipulated
 * directly, including setting headers and chaining, exactly like any Express
 * handler outside a framework.
 */
rawExpressRouter.get('/demo', (req: Request, res: Response) => {
  res
    .status(200)
    .set('X-Express-Demo', 'true')
    .json({
      message: 'Raw Express handler inside NestJS',
      explanation:
        'NestJS runs on the Express adapter. Controllers are Sugar, the HTTP platform is Express.',
      method: req.method,
      url: req.originalUrl,
      params: req.params,
      query: req.query,
      requestId: (req.headers['x-request-id'] as string) ?? null,
    });
});

/**
 * A POST example: reads the parsed JSON body via native Express body parsing
 * (NestJS configures the same express.json() parser for the whole app).
 */
rawExpressRouter.post('/echo', (req: Request, res: Response) => {
  const body = req.body;
  res.json({
    echo: body,
    type: typeof body,
    receivedAt: new Date().toISOString(),
  });
});