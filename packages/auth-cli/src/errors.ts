export type AuthCliErrorCode =
  | 'INVALID_INIT'
  | 'INVALID_SCENE_PARAMS'
  | 'SCENE_NOT_IMPLEMENTED'
  | 'HTTP_ERROR'
  | 'API_ERROR'
  | 'RESOURCE_NOT_FOUND'
  | 'NODE_NOT_FOUND'
  | 'TYPE_CONFIG_INVALID'
  | 'NO_ENABLED_POLICY'
  | 'POLICY_REQUIRED'
  | 'POLICY_INVALID'
  | 'EXHIBIT_EXISTS'
  | 'EXHIBIT_NAME_INVALID'
  | 'EXHIBIT_NAME_CONFLICT'
  | 'EXHIBIT_NAME_QUERY_INVALID'
  | 'CREATE_FAILED'
  | 'CREATE_RESULT_UNKNOWN'
  | 'CANCELLED';

export class AuthCliError extends Error {
  readonly code: AuthCliErrorCode;
  readonly details?: unknown;

  constructor(message: string, code: AuthCliErrorCode, details?: unknown) {
    super(message);
    this.name = 'AuthCliError';
    this.code = code;
    this.details = details;
  }
}
