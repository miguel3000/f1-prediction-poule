import { Request, Response, NextFunction } from 'express';

// The last stop for an error no route handled. Four arguments, so Express knows it is one.
export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
  // A request body that cannot be read comes with the raw body on the error, and the parser's message
  // quotes a piece of it: on the sign-in forms an address and a password. Only the kind is logged.
  if (err.body !== undefined) {
    console.error('Unreadable request body:', req.method, req.path, err.type);
  } else {
    console.error('Error:', err);
  }
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error'
  });
};
