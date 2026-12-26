import { env } from 'cloudflare:workers';
import { handleKbRequest, type KbEnv } from './handler';

export default {
  fetch(request: Request): Promise<Response> {
    return handleKbRequest(request, env as unknown as KbEnv);
  }
} satisfies ExportedHandler;
