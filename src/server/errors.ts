export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string): never {
  throw new ApiError(400, 'BAD_REQUEST', message);
}

export function invalid(message: string, details?: Record<string, unknown>): never {
  throw new ApiError(422, 'VALIDATION_ERROR', message, details);
}

export function missing(message: string): never {
  throw new ApiError(404, 'NOT_FOUND', message);
}
