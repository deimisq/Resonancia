import type { NextFunction, RequestHandler, Response } from "express";

// Express 4 ignores rejected promises, and an unhandled rejection kills the process: send them to the error handler.
export const asyncRoute = (fn: (req: any, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler => (req, res, next) => {
  fn(req, res, next).catch(next);
};
