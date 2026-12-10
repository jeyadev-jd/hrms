export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: { path: string; message: string }[],
    public retryAfter?: number,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, fields?: AppError['fields']) => new AppError(400, 'VALIDATION_FAILED', message, fields);
export const unauthorized = (message = 'Not signed in or session expired') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'Not allowed') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string, code = 'CONFLICT') => new AppError(409, code, message);
export const unprocessable = (message: string, code = 'RULE_VIOLATION') => new AppError(422, code, message);
