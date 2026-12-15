/** Node SDK rejection provenance; consumers may inspect numeric acknowledgement, never arbitrary transport diagnostics. */
import { classifyApiResponse } from './apiResponse';

export class ApiResponseError extends Error {
  readonly errCode?: number;
  readonly result: unknown;
  readonly rejection?: Readonly<{ ret: number; errCode: number }>;

  constructor(message: string, result: unknown, errCode?: number) {
    super(message);
    this.name = 'ApiResponseError';
    this.errCode = errCode;
    this.result = result;
    const classification = classifyApiResponse(result);
    if (classification.kind === 'rejected') {
      this.rejection = Object.freeze({ ret: classification.ret, errCode: classification.errCode });
    }
  }
}
