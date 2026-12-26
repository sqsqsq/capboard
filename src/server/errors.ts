export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}, options?: ErrorOptions) {
    super(message, options);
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

/** 手上那份数据已经整库换掉：照它办的一件也不能存进新的一份。 */
export const swapped = () =>
  new ApiError(409, 'DATA_CHANGED', '看板数据已整体更换，这次操作没有保存。请重新打开后再操作', { conflicts: [] });
