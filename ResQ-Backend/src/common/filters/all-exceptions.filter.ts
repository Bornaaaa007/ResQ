import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';
import { AuthedRequest } from '../types';

/** One error shape for every failure: { statusCode, code, message, details?, requestId, path, timestamp } */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Http');
  catch(e: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp(); const res = http.getResponse<Response>(); const req = http.getRequest<AuthedRequest>();
    let status = 500; let code = 'INTERNAL_ERROR'; let message = 'Something went wrong on our side'; let details: unknown; let active: unknown;
    if (e instanceof HttpException) {
      status = e.getStatus(); const r = e.getResponse() as any;
      if (typeof r === 'string') { message = r; code = codeFor(status); }
      else if (Array.isArray(r?.message)) { code = 'VALIDATION_FAILED'; message = 'The request is not valid'; details = r.message; }
      else { code = r.code ?? codeFor(status); message = r.message ?? e.message; details = r.detail; active = r.active; }
    } else {
      this.log.error(`${req.method} ${req.url} -> ${(e as Error)?.message}`, (e as Error)?.stack);   // never echo internals to the client
    }
    if (status >= 500 && !(e instanceof HttpException)) message = 'Something went wrong on our side';
    res.status(status).json({ statusCode: status, code, message, ...(details ? { details } : {}), ...(active ? { active } : {}), requestId: req.requestId, path: req.url, timestamp: new Date().toISOString() });
  }
}
const codeFor = (s: number) => ({ 400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 422: 'INVALID_INPUT', 429: 'RATE_LIMITED' } as Record<number, string>)[s] ?? 'ERROR';
