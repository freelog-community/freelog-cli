import { createHttpClient, type HttpClient } from './http/client.js';
import { dispatchScene } from './domain/registry.js';
import { AuthCliError } from './errors.js';
import { isAuthEnv } from './http/env.js';
import type { CreateAuthSessionOptions, SceneRunParams, SceneRunResult } from './types.js';
import { defaultPrompts, type AuthPrompts } from './ui/prompts.js';

export interface AuthSession {
  run(params: SceneRunParams): Promise<SceneRunResult>;
}

export interface CreateAuthSessionInternalOptions extends CreateAuthSessionOptions {
  prompts?: AuthPrompts;
  http?: HttpClient;
}

export function createAuthSession(options: CreateAuthSessionInternalOptions): AuthSession {
  if (!options.token?.trim()) {
    throw new AuthCliError('token 不能为空', 'INVALID_INIT');
  }
  if (!isAuthEnv(options.env)) {
    throw new AuthCliError('env须明确为dev、test或prod', 'INVALID_INIT');
  }
  const http = options.http ?? createHttpClient({ token: options.token, env: options.env, cookie: options.cookie });
  const prompts = options.prompts ?? defaultPrompts;

  return {
    run(params) {
      if (!params?.scene) {
        throw new AuthCliError('scene 不能为空', 'INVALID_SCENE_PARAMS');
      }
      return dispatchScene({ http, prompts }, params);
    },
  };
}
